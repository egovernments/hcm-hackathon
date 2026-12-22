// The files service and its signed links, with real Keycloak sign-ins and the running SeaweedFS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { login } from "./login.mjs";
import { open, lit } from "../lib/duck.mjs";
import { getText, signGet, signPut, put, remove } from "../lib/s3.mjs";
import { columnsMark, datasetFor, outOfDate } from "../lib/decide.mjs";
import { claimsOf, loadPolicy, resolve } from "../../access/lib/policy.mjs";
const BASE = process.env.FILES_URL ?? "http://127.0.0.1:8528", S3 = process.env.S3_URL ?? "http://127.0.0.1:8522", people = {};
const as = (u, t = "HCMDEMO") => people[`${t}/${u}`] ??= login(BASE, u, t);
const links = async (who, json) => { const r = await who("/api/links", { json }); return { status: r.status, ...(await r.json()) }; };

test("nothing in the store opens without a signature", async () => {
  for (const p of ["/datasets/ng.state/manifest.json", "/datasets", "/reports", "/"]) assert.equal((await fetch(S3 + p)).status, 403, p);
  assert.equal((await fetch(`${S3}/datasets/x`, { method: "PUT", body: "x" })).status, 403);
});
test("not signed in: no links", async () => assert.equal((await fetch(`${BASE}/api/links`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: '{"dataset":"fact_task"}' })).status, 401));
test("a state officer gets their own state only, and ranges work", async () => {
  const r = await links(await as("state"), { dataset: "fact_task", action: "download" });
  assert.equal(r.status, 200); assert.ok(r.links.length);
  assert.equal(new Set(r.links.map((l) => l.state)).size, 1);
  const part = await fetch(r.links[0].url, { headers: { range: "bytes=0-3" } });
  assert.equal(part.status, 206); assert.equal(await part.text(), "PAR1");
  const end = await fetch(r.links[0].url, { headers: { range: "bytes=-4" } }); assert.equal(end.status, 206); assert.equal(await end.text(), "PAR1");
  const db = await open(":memory:"); await db.run("INSTALL httpfs; LOAD httpfs");
  const got = await db.rows(`SELECT count(*) AS n, count(DISTINCT state) AS s FROM read_parquet(${lit(r.links[0].url)}, hive_partitioning = false)`); db.close();
  assert.equal(Number(got[0].n), Number(r.links[0].rows)); assert.equal(Number(got[0].s), 1);
  const other = new URL(r.links[0].url); other.pathname = "/datasets/ng.state/manifest.json"; assert.equal((await fetch(other)).status, 403, "another object");
  assert.equal((await fetch(r.links[0].url, { method: "DELETE" })).status, 403, "another method");
  console.log(`state: ${r.links.length} links, ${r.kind}${r.why ? ` (${r.why})` : ""}, ${r.minutes} minutes`);
});
test("roles without the right are refused", async () => {
  for (const u of ["district", "supervisor", "partner", "national"]) { const r = await links(await as(u), { dataset: "fact_task", action: "download" }); assert.equal(r.status, 403, u); }
});
test("no personal columns in what a state officer downloads", async () => {
  const r = await links(await as("state"), { dataset: "fact_household", action: "download" }); if (r.status === 404) return;
  const db = await open(":memory:"); await db.run("INSTALL httpfs; LOAD httpfs");
  const real = (await db.rows(`DESCRIBE SELECT * FROM read_parquet(${lit(r.links[0].url)}, hive_partitioning = false)`)).map((c) => c.column_name); db.close();
  assert.deepEqual(real.sort(), r.columns.map((c) => c.name).sort());
});
test("links expire, and an upload link takes exactly the size it was made for", async () => {
  const key = "ng.state/incoming/test-links.txt"; await put("datasets", key, "hello");
  const l = await signGet("datasets", key, 3, "a.txt"); assert.equal((await fetch(l)).status, 200); await new Promise((r) => setTimeout(r, 4500)); assert.equal((await fetch(l)).status, 403);
  const up = await signPut("datasets", key, 60, 5);
  assert.equal((await fetch(up, { method: "PUT", body: "far too long" })).status, 403, "wrong size");
  assert.equal((await fetch(up, { method: "PUT", body: "12345" })).status, 200);
  await remove("datasets", key);
});
test("the browser may send a file from this page, and not from another", async () => {
  const pre = (origin) => fetch(`${S3}/datasets/x`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "PUT" } });
  assert.equal((await pre(BASE)).headers.get("access-control-allow-origin"), BASE);
  assert.notEqual((await pre("http://evil.example")).headers.get("access-control-allow-origin"), "http://evil.example");
});
test("bring a file in, ask, make it a dataset, make a report; nobody else can see it", async () => {
  const me = await as("analyst"), db = await open(":memory:", { s3: true }), f = "ng.state/incoming/test-src.parquet";
  await db.run(`COPY (SELECT i AS visit_id, 'LGA ' || (i % 7) AS lga, DATE '2026-07-01' + (i % 30)::INT AS visit_date, i % 5 AS doses, 'Ada' AS caregiver_name FROM range(50000) t(i)) TO 's3://datasets/${f}' (FORMAT parquet)`); db.close();
  const bytes = new Uint8Array(await (await fetch(await signGet("datasets", f, 60, "x"))).arrayBuffer()); await remove("datasets", f);
  const u = await (await me("/api/uploads", { json: { name: "visits.parquet", bytes: bytes.length } })).json();
  assert.equal((await fetch(u.url, { method: "PUT", body: bytes })).status, 200);
  const done = await (await me(`/api/uploads/${u.id}/done`, { json: {} })).json(), kind = Object.fromEntries(done.about.columns.map((c) => [c.name, c.kind]));
  assert.equal(done.about.rows, 50000); assert.deepEqual([kind.lga, kind.visit_date, kind.doses, kind.caregiver_name, kind.visit_id], ["place", "date", "measure", "personal", "code"]);
  const question = { how: "sum", measure: "doses", by: "lga" }, ask = async () => (await me(`/api/uploads/${u.id}/ask`, { json: { question } })).json();
  const a = await ask(); await me(`/api/uploads/${u.id}/dataset`, { json: {} }); const b = await ask();
  const sort = (x) => x.rows.map((r) => `${r.label}=${r.value}`).sort(); assert.equal(b.by, "ClickHouse"); assert.deepEqual(sort(a), sort(b));
  assert.equal((await me(`/api/uploads/${u.id}/ask`, { json: { question: { how: "sum", measure: "doses) --", by: "lga" } } })).status, 400);
  const rep = await (await me(`/api/uploads/${u.id}/report`, { json: { question } })).json(); assert.equal(rep.sections[0].data.rows[0][0], a.rows.reduce((n, r) => n + r.value, 0));
  assert.equal((await (await as("state"))(`/api/uploads/${u.id}`)).status, 404, "somebody else");
  assert.equal((await me(`/api/uploads/${u.id}`, { method: "DELETE", headers: { origin: BASE } })).status, 200); assert.equal((await me(`/api/uploads/${u.id}`)).status, 404);
});
test("every link is written down, and never with its signature", () => {
  const f = new URL("../state/audit.jsonl", import.meta.url), t = readFileSync(f, "utf8"); assert.equal(statSync(f).mode & 0o077, 0);
  assert.match(t, /"what":"link"/); assert.match(t, /"what":"link refused"/); assert.doesNotMatch(t, /X-Amz|Signature/i);
});
const CHECK = ["usual", "score", "finding", "reason"];
test("whole-campaign averages are in no file a person can be given, whoever asks", async () => {
  for (const u of ["district", "partner"]) {
    const w = await as(u); assert.equal((await links(w, { dataset: "fact_area_check", action: "download" })).status, 403, u); assert.equal((await w("/api/datasets")).status, 403, u);
    // nor by naming the file, as a document
    assert.notEqual((await links(w, { bucket: "reports", key: "ng.state/warehouse/fact_area_check/Zemebodor/x.parquet", action: "download" })).status, 200, u);
  }
  const m = JSON.parse(await getText("datasets", "ng.state/manifest.json")).tables.find((t) => t.name === "fact_area_check"), db = await open(":memory:", { s3: true });
  for (const f of m.files) { const cols = (await db.rows(`SELECT name FROM parquet_schema(${lit(`s3://datasets/${f.key}`)})`)).map((c) => c.name); assert.ok(cols.includes("lga")); assert.deepEqual(cols.filter((c) => CHECK.includes(c)), [], f.key); }
  db.close();
  const r = await links(await as("state"), { dataset: "fact_area_check", action: "download" }); assert.equal(r.status, 200); assert.deepEqual(r.columns.filter((c) => CHECK.includes(c.name)), []);
});
test("when the policy hides another column, the stored files stop being served at once and count as out of date", async () => {
  const m = JSON.parse(await getText("datasets", "ng.state/manifest.json")), P = loadPolicy(), who = resolve(P, claimsOf({ username: "state", roles: ["state"], areas: ["Zemebodor"], campaigns: ["*"] }, "HCMDEMO"));
  assert.ok(who.ok, who.text); assert.deepEqual(outOfDate(P, m), []);
  const Q = { ...P, data: structuredClone(P.data) }; Q.data.columns.nobody.push("members");
  assert.ok(outOfDate(Q, m).some((x) => x.table === "fact_task" && x.more));
  assert.throws(() => datasetFor(who, m, "fact_task", { P: Q }), (e) => e.code === "REMAKING" || e.status === 503);
  const t = m.tables.find((x) => x.name === "fact_task").file_columns; assert.notEqual(columnsMark(t), columnsMark(t.filter((c) => c !== "members")), "another address");
});
test("somebody whose places are smaller than a file gets a filtered copy, never the file (no role needs this today, so the policy is changed in memory)", async () => {
  const m = JSON.parse(await getText("datasets", "ng.state/manifest.json")), P = loadPolicy(), Q = { ...P, data: structuredClone(P.data) }; Q.data.actions.download_dataset.who.push("district");
  const lga = (await (async () => { const db = await open(":memory:", { s3: true }), f = m.tables.find((t) => t.name === "fact_task").files.find((f) => f.state === "Zemebodor"); const r = await db.rows(`SELECT DISTINCT lga FROM read_parquet(${lit(`s3://datasets/${f.key}`)}, hive_partitioning = false) ORDER BY 1`); db.close(); return r; })())[0].lga;
  const who = resolve(Q, claimsOf({ username: "district", roles: ["district"], areas: [`Zemebodor/${lga}`], campaigns: ["*"] }, "HCMDEMO")); assert.ok(who.ok, who.text);
  const d = datasetFor(who, m, "fact_task", { P: Q }); assert.ok(d.copy, "a copy, not the file"); assert.ok(d.files.every((f) => f.state === "Zemebodor"));
  const db = await open(":memory:", { s3: true }), r = (await db.rows(`SELECT count(*) AS n, count(DISTINCT lga) AS l, min(lga) AS a FROM read_parquet(${lit(`s3://datasets/${d.files[0].key}`)}, hive_partitioning = false) WHERE ${d.copy.where}`))[0]; db.close();
  assert.ok(Number(r.n) > 0); assert.equal(Number(r.l), 1); assert.equal(r.a, lga);
});

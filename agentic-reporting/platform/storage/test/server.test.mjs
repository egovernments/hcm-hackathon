// The files service (server.mjs): who gets a link, for how long, and whose files are whose. Runs without any service: test/standin.mjs stands in for them.
// What the real file store, DuckDB, ClickHouse and Keycloak do is in test/files.test.mjs, which needs them.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { copy } from "./standin.mjs";

let S, T; const PORT = 8528, TABLE = "fact_performance", COLUMNS = ["tenantid", "date", "campaign", "state", "lga", "ward", "records", "treated"];
const ask = (who, path, o) => S.call(PORT, who, path, o), link = (who, o) => ask(who, "/api/links", { json: { dataset: TABLE, action: "download", ...o } });
const file = (state, cycle = 1) => ({ tenant: "ng.state", campaign: "smc_2026", campaign_name: "SMC 2026", cycle, state, rows: 10 * cycle, bytes: 100, sha256: `${state}${cycle}`, key: `ng.state/internal/${state}/c${cycle}.parquet` });
const manifest = (file_columns = COLUMNS) => T.store.set("datasets/ng.state/manifest.json", { at: Date.now(), body: JSON.stringify({ rows: "ng.state", tables: [{ name: TABLE, label: "Results", columns: COLUMNS.map((name) => ({ name })), file_columns, files: [file("Zemebodor"), file("Zemebodor", 2), file("Kelerizu")] }] }) });
const audit = () => S.lines("storage/state/audit.jsonl"), opened = () => S.lines(`storage/state/${readdirSync(S.at("storage/state")).find((f) => f.startsWith("opened-"))}`);
const timer = (ms) => T.timers.find((t) => t.ms === ms).fn();
const until = async (ok) => { for (let i = 0; i < 400; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error("it never happened"); };
before(async () => { S = await copy(); T = S.T; manifest(); await S.start("storage/server.mjs"); });
beforeEach(() => { T.signed.length = 0; T.duck.length = 0; T.asked.length = 0; T.away = false; });
after(() => S.stop());
/** A file of this person's own, sent and checked. */
const bring = async (who, name = "visits.parquet") => { const { j } = await ask(who, "/api/uploads", { json: { name, bytes: 100 } }); T.store.set(`datasets/ng.state/incoming/${j.id}.parquet`, { bytes: 100, body: "", at: Date.now() }); assert.equal((await ask(who, `/api/uploads/${j.id}/done`, { json: {} })).status, 200); return j.id; };

test("without a sign-in nothing is given, and no link is made", async () => {
  for (const [p, json] of [["/api/datasets"], ["/api/links", { dataset: TABLE }], ["/api/uploads"], ["/api/uploads", { name: "a.parquet", bytes: 20 }], ["/api/uploads/x/link", {}]]) assert.equal((await ask(null, p, { json })).status, 401, p);
  assert.deepEqual((await ask(null, "/api/me")).j.signedIn, false); assert.equal(T.signed.length, 0);
});
test("when the sign-in can't be asked, nobody gets in", async () => { T.away = true; assert.equal((await link("state")).status, 503); assert.equal((await ask("state", "/api/me")).status, 503); assert.equal(T.signed.length, 0); });
test("somebody who opens an address reads a sentence, a program still gets JSON", async () => {
  T.away = true; const page = await ask("state", "/api/me", { headers: { accept: "text/html" } }), data = await ask("state", "/api/me", { headers: { accept: "application/json" } });
  assert.equal(page.status, 503); assert.match(page.text, /<h1[^>]*>That did not work<\/h1><p>[A-Z][^<{]+<\/p>/); assert.equal(data.status, 503); assert.ok(data.j.error.message);
});
test("a state officer gets links to their own state's files, for the policy's time only", async () => {
  const r = await link("state"); assert.equal(r.status, 200); assert.equal(r.j.kind, "original");
  assert.deepEqual(T.signed.map((x) => [x.how, x.at, x.seconds]), [1, 2].map((c) => ["get", `datasets/ng.state/internal/Zemebodor/c${c}.parquet`, 900])); assert.equal(r.j.minutes, 15);
  T.signed.length = 0; await link("state-2"); assert.deepEqual(T.signed.map((x) => x.at), ["datasets/ng.state/internal/Kelerizu/c1.parquet"]);
  T.signed.length = 0; await link("state", { cycle: 2 }); assert.equal(T.signed.length, 1);
});
test("everybody else is refused, and both answers are written down without what was typed", async () => {
  for (const who of ["national", "district", "supervisor", "partner", "admin", "no-role", "HCMOTHER/state"]) { const r = await link(who); assert.ok([403, 404].includes(r.status), `${who}: ${r.status}`); }
  assert.equal(T.signed.length, 0);
  await link("state", { dataset: "<typed words>" }); await link("state");
  const mine = audit().filter((l) => l.who === "HCMDEMO.state"); assert.equal(mine.at(-1).what, "link"); assert.equal(mine.at(-1).action, "download"); assert.ok(Date.parse(mine.at(-1).expires) - Date.parse(mine.at(-1).at) <= 900_000);
  assert.ok(audit().some((l) => l.what === "link refused" && l.who === "HCMDEMO.district"));
  assert.ok(opened().some((l) => l.person === "HCMDEMO.district" && l.what === "dataset" && l.thing === TABLE && l.refused)); assert.ok(opened().some((l) => l.person === "HCMDEMO.state" && l.thing === "unknown" && l.refused)); assert.ok(!JSON.stringify(opened()).includes("typed"));
});
test("somebody whose place is smaller than a file gets a filtered copy, never the file itself", async () => {
  const back = S.policy((t) => t.replace("who: [state, analyst]", "who: [state, analyst, district]"));
  try {
    const r = await link("district", { cycle: 1 }); assert.equal(r.status, 200, r.text); assert.equal(r.j.kind, "copy"); assert.match(T.signed[0].at, /^datasets\/ng\.state\/copies\/[0-9a-f]{32}\/fact_performance\.parquet$/); assert.equal(T.signed.length, 1);
    const made = T.duck.find((q) => q.startsWith("COPY")); assert.match(made, /WHERE .*lga = 'Belepim'/); assert.match(made, /tenantid = 'ng.state'/);
    const list = (await ask("district", "/api/datasets")).j.datasets[0]; assert.equal(list.kind, "copy"); assert.equal(list.rows, null, "the whole file's count isn't theirs"); assert.ok(list.parts.every((p) => p.rows === null));
    T.store.clear(); manifest(); T.signed.length = 0; T.duckSays = () => [{ n: 0 }]; assert.deepEqual((await link("district")).j.links, [], "an empty copy says nothing, not even that there is one"); assert.equal(T.signed.length, 0);
  } finally { back(); T.duckSays = () => [{ n: 5, rows: 5, groups: 1 }]; }
});
test("a made document: only in one's own folder, only if it is there, and an upload has a size", async () => {
  const key = "ng.state/internal/Zemebodor/Belepim/week.pdf", doc = (who, o) => link(who, { bucket: "reports", dataset: undefined, key, ...o });
  assert.equal((await doc("district")).status, 404, "not there yet"); T.store.set(`reports/${key}`, { body: "x", at: Date.now() });
  assert.equal((await doc("district")).status, 200); assert.deepEqual([T.signed[0].at, T.signed[0].seconds], [`reports/${key}`, 900]);
  T.signed.length = 0; for (const who of ["state-2", "partner", "supervisor", "admin", "HCMOTHER/state"]) assert.ok([403, 404].includes((await doc(who)).status), who);
  for (const bytes of [undefined, 0, 1.5, "9", 50_000_001]) assert.equal((await doc("district", { action: "upload", bytes })).status, 400, String(bytes)); assert.equal((await doc("district", { action: "delete" })).status, 400); assert.equal(T.signed.length, 0);
  assert.equal((await doc("district", { action: "upload", bytes: 50_000_000 })).status, 200); assert.equal(T.signed[0].how, "put"); assert.equal(T.signed[0].size, 50_000_000);
});
test("bringing files in is for the roles that may work with whole datasets", async () => {
  for (const who of ["national", "district", "supervisor", "partner", "admin"]) for (const [p, json] of [["/api/uploads"], ["/api/uploads", { name: "a.parquet", bytes: 100 }], ["/api/datasets"]]) assert.equal((await ask(who, p, { json })).status, 403, `${who} ${p}`);
  assert.equal(T.signed.length, 0); assert.equal((await ask("state", "/api/uploads")).status, 200);
});
test("a file has a name, a size and a limit for each person", async () => {
  const up = (o) => ask("state-2", "/api/uploads", { json: { name: "a.parquet", bytes: 100, ...o } });
  for (const o of [{ name: "a.csv" }, { name: 7 }, { name: `${"a".repeat(200)}.parquet` }, { bytes: 11 }, { bytes: "100" }]) assert.equal((await up(o)).status, 400, JSON.stringify(o).slice(0, 40));
  assert.equal((await up({ bytes: 1_500_000_001 })).status, 413); assert.equal((await up({ bytes: 1_500_000_000 })).status, 200); assert.equal(T.signed.at(-1).size, 1_500_000_000); assert.equal((await up({ bytes: 1_500_000_000 })).status, 200); assert.equal((await up()).status, 413, "all together");
});
test("a file counts only when it arrived whole, and moves away from where its upload link points", async () => {
  const { id } = (await ask("state", "/api/uploads", { json: { name: "a.parquet", bytes: 100 } })).j, from = `datasets/ng.state/incoming/${id}.parquet`, to = `datasets/ng.state/files/${id}.parquet`, done = () => ask("state", `/api/uploads/${id}/done`, { json: {} });
  assert.equal(T.signed.at(-1).at, from); assert.equal((await done()).status, 409, "not there"); T.store.set(from, { bytes: 99, body: "", at: 0 }); assert.equal((await done()).status, 409, "too short");
  for (const act of ["link", "ask", "dataset", "superset", "report"]) assert.equal((await ask("state", `/api/uploads/${id}/${act}`, { json: {} })).status, 409, act);
  T.store.set(from, { bytes: 100, body: "", at: 0 }); assert.equal((await done()).status, 200); assert.ok(!T.store.has(from)); assert.ok(T.store.has(to));
});
test("a file that can't be read is thrown away", async () => {
  const { id } = (await ask("state", "/api/uploads", { json: { name: "a.parquet", bytes: 100 } })).j; T.store.set(`datasets/ng.state/incoming/${id}.parquet`, { bytes: 100, body: "", at: 0 }); T.duckSays = () => { throw new Error("not parquet"); };
  try { assert.equal((await ask("state", `/api/uploads/${id}/done`, { json: {} })).status, 422); } finally { T.duckSays = () => [{ n: 5, rows: 5, groups: 1 }]; } assert.ok(![...T.store.keys()].some((k) => k.includes(id))); assert.equal((await ask("state", `/api/uploads/${id}`)).status, 404);
});
test("nobody else can see, open, ask, change or delete somebody's file", async () => {
  const id = await bring("state"); T.signed.length = 0; T.asked.length = 0;
  for (const who of ["analyst", "state-2", "HCMOTHER/state"]) {
    for (const [act, method] of [[""], ["", "DELETE"], ["/done", "POST"], ["/link", "POST"], ["/ask", "POST"], ["/dataset", "POST"], ["/superset", "POST"], ["/report", "POST"]]) assert.equal((await ask(who, `/api/uploads/${id}${act}`, { method, json: method === "POST" ? {} : undefined })).status, 404, `${who} ${method ?? "GET"} ${act}`);
    assert.ok(!(await ask(who, "/api/uploads")).j.files.some((f) => f.id === id));
  }
  assert.equal(T.signed.length, 0); assert.equal(T.asked.length, 0); assert.ok(T.store.has(`datasets/ng.state/files/${id}.parquet`)); assert.ok(opened().some((l) => l.person === "HCMDEMO.analyst" && l.thing === id && l.refused));
  assert.equal((await ask("state", `/api/uploads/${id}/link`, { json: {} })).status, 200); assert.equal(T.signed.at(-1).seconds, 900);
  assert.equal((await ask("state", `/api/uploads/${id}`, { method: "DELETE" })).status, 200); assert.ok(!T.store.has(`datasets/ng.state/files/${id}.parquet`)); assert.match(T.asked.at(-1).sql, new RegExp(`DROP TABLE IF EXISTS uploads.u_${id.replaceAll("-", "")}`)); assert.equal((await ask("state", `/api/uploads/${id}`)).status, 404);
});
test("a dataset is made only when every row arrived, and by the account that can only touch uploads", async () => {
  const id = await bring("analyst"); T.asked.length = 0; T.clickhouse = (sql) => ({ data: [[sql.startsWith("SELECT count()") ? 4 : 0]] });
  try { assert.equal((await ask("analyst", `/api/uploads/${id}/dataset`, { json: {} })).status, 500); assert.match(T.asked.at(-1).sql, /^DROP TABLE uploads\./); } finally { T.clickhouse = () => ({ data: [[5]] }); }
  const r = await ask("analyst", `/api/uploads/${id}/dataset`, { json: {} }); assert.equal(r.j.dataset.rows, 5); assert.ok(T.asked.every((a) => a.user === "uploads_loader"));
});
test("Superset: only for those who may publish, only when it is connected, and without personal columns", async () => {
  const a = await bring("analyst"), s = await bring("state"), send = (who, id) => ask(who, `/api/uploads/${id}/superset`, { json: {} });
  assert.equal((await send("analyst", a)).code, "ACTION"); assert.equal((await send("state", s)).code, "NOT_CONNECTED"); assert.equal(T.sent.length, 0);
  T.superset = true; T.duckSays = (q) => q.startsWith("DESCRIBE") ? [{ column_name: "caregiver_name", column_type: "BLOB" }, { column_name: "doses", column_type: "BLOB" }] : [{ n: 5, rows: 5, groups: 1 }];
  try { const id = await bring("state"); assert.equal((await send("state", id)).status, 200); assert.deepEqual(T.sent[0].columns, ["doses"]); assert.ok(T.store.has(`datasets/superset/${id}.parquet`)); } finally { T.superset = false; T.duckSays = () => [{ n: 5, rows: 5, groups: 1 }]; }
});
test("a page on another address can't act with somebody's cookie", async () => {
  const headers = { origin: "http://elsewhere.example" }; assert.equal((await link("state", {})).status, 200);
  assert.equal((await ask("state", "/api/links", { json: { dataset: TABLE }, cookie: true, headers })).status, 403); assert.equal((await ask("state", "/api/links", { json: { dataset: TABLE }, cookie: true, headers: { origin: S.address(PORT) } })).status, 200);
});
test("the page says what each role may do, and why not", async () => {
  const may = async (who) => { const { j } = await ask(who, "/api/me"); return [!!j.may.files, !!j.may.superset, !!j.why]; };
  assert.deepEqual(await may("state"), [true, true, false]); assert.deepEqual(await may("analyst"), [true, false, false]); assert.deepEqual(await may("district"), [false, false, true]); assert.deepEqual(await may("no-role"), [false, false, true]);
});
test("tasks answer on their own address as well, and the files don't", async () => {
  assert.deepEqual((await S.call(8542, "state", "/tasks")).j.tasks, []); assert.deepEqual((await ask("state", "/tasks")).j.tasks, []); assert.equal((await S.call(8542, null, "/tasks")).status, 401);
  for (const p of ["/api/datasets", "/api/uploads"]) assert.equal((await S.call(8542, "state", p)).status, 404);
});
test("old copies, half-sent files and files after a week are deleted; the rest stays", async () => {
  const id = await bring("state"), old = Date.now() - 3 * 3600_000, keep = ["datasets/ng.state/copies/new.parquet", "datasets/ng.state/incoming/new.parquet"], go = ["datasets/ng.state/copies/old.parquet", "datasets/ng.state/incoming/old.parquet", "datasets/xx.other/copies/old.parquet"];
  for (const k of keep) T.store.set(k, { body: "", at: Date.now() }); for (const k of go) T.store.set(k, { body: "", at: old });
  timer(600_000); await until(() => !go.some((k) => T.store.has(k))); assert.ok(keep.every((k) => T.store.has(k))); assert.ok(T.store.has(`datasets/ng.state/files/${id}.parquet`));
  const now = Date.now; try { Date.now = () => now() + 8 * 86400_000; timer(600_000); await until(() => !T.store.has(`datasets/ng.state/files/${id}.parquet`)); } finally { Date.now = now; } assert.equal((await ask("state", `/api/uploads/${id}`)).status, 404);
});
test("when the policy changes, the copies go at once, and files with a column that is closed now are made again", async () => {
  const copyAt = "datasets/ng.state/copies/x.parquet"; manifest(); // the service has looked once already, when it started
  T.store.set(copyAt, { body: "", at: Date.now() }); timer(5000); await new Promise((r) => setTimeout(r, 50)); assert.ok(T.store.has(copyAt), "nothing changed, so nothing goes"); assert.ok(!existsSync(S.at("storage/state/remade")));
  const back = S.policy((t) => t.replace("  nobody: [", "  nobody: [treated, "));
  try { assert.equal((await link("state")).code, "REMAKING", "refused from the first moment"); timer(5000); await until(() => audit().some((l) => l.what === "remade")); assert.ok(!T.store.has(copyAt)); assert.ok(existsSync(S.at("storage/state/remade"))); } finally { back(); }
});

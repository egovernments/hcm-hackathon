// The files service (8528): signed links, brought-in Parquet files, and the page for both.
// A link is made only after platform/access says yes, for one object, for a few minutes, and every one is written to state/audit.jsonl.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CopyObjectCommand } from "@aws-sdk/client-s3";
import { browser, person, policy, Refused } from "./lib/signin.mjs";
import { audit, body, files as serveFiles, json, serve } from "./lib/web.mjs";
import { client, getText, head, list, put, remove, signGet, signPut } from "./lib/s3.mjs";
import { copyKey, datasetFor, outOfDate, reportFor } from "./lib/decide.mjs";
import { open, id as qid, lit } from "./lib/duck.mjs";
import { connected, toSuperset } from "./lib/superset.mjs";
import { reportMaker, taskRoutes, Tasks } from "./lib/tasks.mjs";
import { opened } from "./lib/opened.mjs";
import { describe, questionSql, questionWords } from "./web/describe.mjs";

const PORT = Number(process.env.PORT ?? 8528), SELF = process.env.FILES_URL ?? `http://127.0.0.1:${PORT}`, here = import.meta.dirname, log = audit(join(here, "state/audit.jsonl")), note = opened(join(here, "state"), { quiet: 60_000 }); // log: what the service did, for us. note: who opened what
export const LIMIT = { bytes: 1_500_000_000, perPerson: 3_000_000_000, keepDays: 7, askSeconds: 60 };
const signIn = browser({ client: "storage", baseUrl: SELF, audience: ["storage", ...(process.env.ALLOW_TEST_TOKENS === "yes" ? ["tests"] : [])] });
/* ---- tasks (docs/TASKS.md): served here for the browser's sign-in, and on 8542 for everybody else */
// SOURCES: other hosts a report may come from, beside this machine. The public names go here when Superset moves to them.
const TASKS = { port: Number(process.env.TASKS_PORT ?? 8542), sources: (process.env.SOURCES ?? "").split(",").filter(Boolean), origins: [process.env.SUPERSET_URL ?? "http://127.0.0.1:8517", process.env.APP_URL ?? "http://127.0.0.1:8518", process.env.BRIDGE_URL ?? "http://127.0.0.1:8521"], renderer: process.env.RENDERER ?? process.env.EXPORT_URL ?? "http://127.0.0.1:8514", bridge: process.env.BRIDGE ?? process.env.BRIDGE_URL ?? "http://127.0.0.1:8521" };
const taskAddress = process.env.TASKS_URL ?? `http://127.0.0.1:${TASKS.port}`; let tasks, onTasks = async () => false;
const minutes = () => policy().data.time_limits.signed_link_minutes, until = (s) => new Date(Date.now() + s * 1000).toISOString();

/* ---- the list of brought-in files: small, so one JSON file */
const FILE = join(here, "state/uploads.json"), uploads = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
const save = () => { writeFileSync(FILE + ".new", JSON.stringify(uploads, null, 1), { mode: 0o600 }); renameSync(FILE + ".new", FILE); };
const mine = (who, id) => { const u = Object.hasOwn(uploads, id) ? uploads[id] : null; if (!u || u.owner !== who.id) { note(who.id, "file", /^[0-9a-f-]{36}$/.test(id) ? id : "unknown", true); throw new Refused(404, "There is no such file for you."); } return u; };
const ready = (u) => { if (u.state !== "ready") throw new Refused(409, "This file is not in yet."); return u; };
const show = ({ id, name, bytes, state, at, about, dataset, superset }) => ({ id, name, bytes, state, at, about, dataset: dataset ? { rows: dataset.rows, ms: dataset.ms } : null, superset: superset ?? null });
/** Bringing files in is for the roles that may work with whole datasets. The policy has no action of its own for it yet (see README). */
const mayBring = (who) => { if (!who.actions.download_dataset?.ok) { note(who.id, "files", "", true); throw new Refused(403, `Working with whole data files is not open to ${who.label.toLowerCase()}s.`, "ACTION"); } };

/* ---- DuckDB: at most two at once, and never longer than a minute */
let busy = 0; const queue = [];
async function duck(fn) {
  if (busy >= 2) { if (queue.length > 20) throw new Refused(503, "Too many files are being read right now. Try again in a minute."); await new Promise((r) => queue.push(r)); }
  busy++;
  const db = await open(":memory:", { s3: true, memory: "1200MB", threads: 6 }); let late = false; const t = setTimeout(() => { late = true; db.interrupt(); }, LIMIT.askSeconds * 1000);
  try { return await fn(db); } catch (e) { if (late) throw new Refused(400, "That took longer than a minute, so it was stopped."); throw e; } finally { clearTimeout(t); db.close(); busy--; queue.shift()?.(); }
}
const s3 = (key) => `s3://datasets/${key}`;

/* ---- ClickHouse, as uploads_loader: it can only touch the database `uploads` */
const CH = Object.fromEntries(readFileSync(join(here, ".env.clickhouse"), "utf8").split("\n").filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
async function ch(sql, settings = {}) {
  const r = await fetch(`${CH.CH_URL}/?${new URLSearchParams({ default_format: "JSONCompact", output_format_json_quote_64bit_integers: "0", ...settings })}`, { method: "POST", body: sql, headers: { "X-ClickHouse-User": CH.CH_UPLOADS_USER, "X-ClickHouse-Key": CH.CH_UPLOADS_PASSWORD }, signal: AbortSignal.timeout(180_000) });
  const t = await r.text(); if (!r.ok) throw new Error(`ClickHouse: ${t.slice(0, 400)}`);
  return t ? JSON.parse(t) : null;
}

let manifests = {};
async function manifest(who) {
  const m = manifests[who.rows]; if (m && Date.now() - m.at < 60_000) return m.body;
  let text; try { text = await getText("datasets", `${who.rows}/manifest.json`); } catch (e) { if (e.name === "NoSuchKey") throw new Refused(404, "There are no datasets for your country yet."); throw e; }
  return (manifests[who.rows] = { at: Date.now(), body: JSON.parse(text) }).body;
}
/** Known place names, so a column of them is recognised even when its name says nothing. */
const placesOf = (m) => [...new Set(m.tables.flatMap((t) => t.files.map((f) => f.state)).filter(Boolean))];

async function datasetLinks(who, { dataset, campaign, cycle }) {
  const d = datasetFor(who, await manifest(who), String(dataset), { campaign, cycle }), seconds = minutes() * 60, links = [];
  for (const f of d.files) {
    let key = f.key, rows = f.rows, bytes = f.bytes;
    if (d.copy) {
      key = copyKey(who, d, f);
      const old = await head("datasets", key);
      if (!old || Date.now() - old.LastModified > seconds * 1000) {
        const cols = d.columns.map(qid).join(", ");
        rows = await duck(async (db) => {
          await db.run(`COPY (SELECT ${cols} FROM read_parquet(${lit(s3(f.key))}, hive_partitioning = false) WHERE ${d.copy.where}) TO ${lit(s3(key))} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 20480, KV_METADATA {note: 'A filtered copy, made for one request. Made-up data.'})`);
          return (await db.rows(`SELECT num_rows AS n FROM parquet_file_metadata(${lit(s3(key))})`))[0].n;
        });
      } else rows = await duck(async (db) => (await db.rows(`SELECT num_rows AS n FROM parquet_file_metadata(${lit(s3(key))})`))[0].n);
      bytes = (await head("datasets", key)).ContentLength;
      if (!rows) continue;
    }
    const name = `${d.table.name}-${f.state ?? "national"}-${f.campaign}-${f.cycle}.parquet`;
    links.push({ url: await signGet("datasets", key, seconds, name), name, rows, bytes, campaign: f.campaign_name, cycle: f.cycle, state: f.state });
    log({ what: "link", who: who.id, role: who.role, action: "download", bucket: "datasets", key, kind: d.copy ? "copy" : "original", why: d.copy?.why, rows, expires: until(seconds) });
  }
  return { links, kind: d.copy ? "copy" : "original", why: d.copy?.why ?? null, minutes: minutes(), columns: d.table.columns.filter((c) => d.columns.includes(c.name)) };
}

const need = async (req) => { const s = await signIn.current(req); if (!s) throw new Refused(401, "Sign in first."); return person(s.person); };
const handler = async (req, res, url) => {
  const p = url.pathname, m = req.method;
  if (p === "/health") { const ok = await Promise.all([fetch(`${CH.CH_URL}/ping`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false), head("datasets", "ng.state/manifest.json").then((x) => !!x, () => false)]); return json(res, ok.every(Boolean) ? 200 : 503, { ok: ok.every(Boolean), clickhouse: ok[0], seaweedfs: ok[1] }); }
  if (p.startsWith("/auth/") && await signIn.handle(req, res)) return;
  if (await onTasks(req, res, url)) return;
  if (p === "/api/me") {
    const s = await signIn.current(req); if (!s) return json(res, 200, { signedIn: false, tenants: signIn.tenants });
    let who; try { who = person(s.person); } catch (e) { return json(res, 200, { signedIn: true, name: s.person.name, may: {}, why: e.message }); }
    const ok = (a) => !!who.actions[a]?.ok;
    return json(res, 200, { signedIn: true, name: who.name, role: who.label, places: who.places === "all" ? null : who.places.map((x) => Object.values(x).join(" / ")), may: { files: ok("download_dataset"), superset: ok("publish_to_superset"), supersetConnected: connected() }, why: ok("download_dataset") ? null : `Working with whole data files is not open to ${who.label.toLowerCase()}s.`, minutes: minutes(), limit: LIMIT });
  }
  if (p.startsWith("/api/")) {
    const who = await need(req);
    if (p === "/api/datasets" && m === "GET") {
      const man = await manifest(who), out = [];
      mayBring(who);
      for (const t of man.tables) { try { const d = datasetFor(who, man, t.name); out.push({ name: t.name, label: t.label, one_row_is: t.one_row_is, rows: d.copy && who.places !== "all" && who.places.some((x) => Object.keys(x).length > 1) ? null : d.files.reduce((a, f) => a + f.rows, 0), bytes: d.files.reduce((a, f) => a + f.bytes, 0), parts: d.files.map((f) => ({ campaign: f.campaign, campaign_name: f.campaign_name, cycle: f.cycle, rows: d.copy ? null : f.rows })), kind: d.copy ? "copy" : "original" }); } catch (e) { if (!(e instanceof Refused)) throw e; } }
      return json(res, 200, { note: man.note, as_of: man.as_of, datasets: out });
    }
    if (p === "/api/links" && m === "POST") {
      const b = await body(req);
      try {
        if (b.bucket === "reports") {
          const r = reportFor(who, b.key, b.action), seconds = minutes() * 60;
          let link;
          if (b.action === "upload") { if (!Number.isInteger(b.bytes) || b.bytes < 1 || b.bytes > 50_000_000) throw new Refused(400, "Say how big the document is, up to 50 MB."); link = await signPut("reports", r.key, seconds, b.bytes); }
          else { if (b.action !== "download") throw new Refused(400, "The action is download or upload."); if (!await head("reports", r.key)) throw new Refused(404, "There is no such document for you.", "REPORT"); link = await signGet("reports", r.key, seconds, r.name); }
          log({ what: "link", who: who.id, role: who.role, action: b.action, bucket: "reports", key: r.key, kind: "original", expires: until(seconds) });
          note(who.id, "document", ""); return json(res, 200, { links: [{ url: link, name: r.name }], minutes: minutes() });
        }
        const links = await datasetLinks(who, b); note(who.id, "dataset", b.dataset); return json(res, 200, links);
      } catch (e) { if (e instanceof Refused) note(who.id, b.bucket === "reports" ? "document" : "dataset", Object.hasOwn(policy().data.tables, b.dataset) ? b.dataset : "unknown", true); if (e instanceof Refused) log({ what: "link refused", who: who.id, role: who.role, asked: { bucket: b.bucket, key: b.key, dataset: b.dataset, action: b.action }, why: e.message }); throw e; }
    }
    mayBring(who);
    if (p === "/api/uploads" && m === "GET") return json(res, 200, { files: Object.values(uploads).filter((u) => u.owner === who.id && u.state === "ready").map(show).reverse() });
    if (p === "/api/uploads" && m === "POST") {
      const { name, bytes } = await body(req);
      if (typeof name !== "string" || !/\.(parquet|pq)$/i.test(name) || name.length > 200) throw new Refused(400, "Choose a Parquet file. Its name ends in .parquet.");
      if (!Number.isInteger(bytes) || bytes < 12) throw new Refused(400, "This file is empty.");
      const used = Object.values(uploads).filter((u) => u.owner === who.id).reduce((a, u) => a + u.bytes, 0);
      if (bytes > LIMIT.bytes || used + bytes > LIMIT.perPerson) throw new Refused(413, `A file can be up to ${LIMIT.bytes / 1e9} GB, and all your files together up to ${LIMIT.perPerson / 1e9} GB.`);
      const id = randomUUID(), key = `${who.rows}/incoming/${id}.parquet`, seconds = minutes() * 60;
      uploads[id] = { id, owner: who.id, rows: who.rows, name: name.replace(/[^\p{L}\p{N} ._()-]+/gu, "-"), bytes, state: "waiting", at: new Date().toISOString() }; save();
      log({ what: "link", who: who.id, role: who.role, action: "upload", bucket: "datasets", key, bytes, expires: until(seconds) });
      return json(res, 200, { id, url: await signPut("datasets", key, seconds, bytes), minutes: minutes() });
    }
    const [, , , id, act] = p.split("/");
    if (p.startsWith("/api/uploads/") && id) {
      const u = mine(who, id), key = `${u.rows}/files/${id}.parquet`, src = `read_parquet(${lit(s3(key))})`;
      if (!act && m === "DELETE") {
        await Promise.all([remove("datasets", key), remove("datasets", `superset/${id}.parquet`), ch(`DROP TABLE IF EXISTS uploads.${qtable(id)}`)]); delete uploads[id]; save(); log({ what: "file deleted", who: who.id, id });
        return json(res, 200, { ok: true });
      }
      if (act === "done" && m === "POST") {
        if (u.state === "ready") return json(res, 200, show(u));
        const from = `${u.rows}/incoming/${id}.parquet`, h = await head("datasets", from);
        if (!h) throw new Refused(409, "The file has not arrived."); if (h.ContentLength !== u.bytes) throw new Refused(409, "The file arrived incomplete. Send it again.");
        // Moved first: the upload link still works for some minutes, and must not be able to change a file that has been checked.
        await client().send(new CopyObjectCommand({ Bucket: "datasets", CopySource: encodeURI(`datasets/${from}`), Key: key })); await remove("datasets", from);
        try { u.about = await duck((db) => describe(db.rows, s3(key))); }
        catch (e) { await remove("datasets", key); delete uploads[id]; save(); if (e instanceof Refused) throw e; console.error(e.message); throw new Refused(422, "This is not a Parquet file we can read. It may be damaged, or locked with a password."); }
        u.state = "ready"; save(); log({ what: "file in", who: who.id, id, bytes: u.bytes, rows: u.about.rows });
        return json(res, 200, show(u));
      }
      ready(u);
      note(who.id, "file", id);
      if (!act && m === "GET") return json(res, 200, show(u));
      if (m !== "POST") throw new Refused(405, "Not here.");
      if (act === "link") { const seconds = minutes() * 60; log({ what: "link", who: who.id, role: who.role, action: "download", bucket: "datasets", key, kind: "own file", expires: until(seconds) }); return json(res, 200, { url: await signGet("datasets", key, seconds, u.name), minutes: minutes() }); }
      if (act === "ask") return json(res, 200, await answer(u, src, (await body(req)).question ?? {}));
      if (act === "dataset") {
        if (!u.dataset) {
          const t0 = performance.now(), t = `uploads.${qtable(id)}`;
          await ch(`DROP TABLE IF EXISTS ${t}`);
          await ch(`CREATE TABLE ${t} ENGINE = MergeTree ORDER BY tuple() AS SELECT * FROM s3(datasets, filename = ${lit(key)})`, { schema_inference_make_columns_nullable: "auto", use_hive_partitioning: "0" });
          const rows = Number((await ch(`SELECT count() FROM ${t}`)).data[0][0]);
          if (rows !== u.about.rows) { await ch(`DROP TABLE ${t}`); throw new Error(`loaded ${rows} of ${u.about.rows}`); }
          u.dataset = { table: t, rows, ms: Math.round(performance.now() - t0) }; save(); log({ what: "dataset made", who: who.id, id, rows, ms: u.dataset.ms });
        }
        return json(res, 200, show(u));
      }
      if (act === "superset") {
        if (!who.actions.publish_to_superset?.ok) throw new Refused(403, `Publishing to Superset is not open to ${who.label.toLowerCase()}s. A programme manager does that.`, "ACTION");
        if (!connected()) throw new Refused(503, "Superset is not connected to this page yet. It needs an account of its own.", "NOT_CONNECTED");
        if (!u.superset) {
          await client().send(new CopyObjectCommand({ Bucket: "datasets", CopySource: encodeURI(`datasets/${key}`), Key: `superset/${id}.parquet` }));
          const cols = u.about.columns.filter((c) => c.kind !== "personal").map((c) => c.name);
          u.superset = await toSuperset({ id, title: u.name.replace(/\.(parquet|pq)$/i, ""), columns: cols, plain: `${u.about.rows.toLocaleString("en")} rows from a Parquet file.`, by: who.name }).catch((e) => { if (e.detail) console.error(e.detail); throw e; }); save(); log({ what: "sent to Superset", who: who.id, id, dataset: u.superset.dataset });
        }
        return json(res, 200, show(u));
      }
      if (act === "report") return json(res, 200, await report(u, src, who, (await body(req)).question ?? {}));
    }
    throw new Refused(404, "Nothing here.");
  }
  if (["GET", "HEAD"].includes(m) && serveFiles(res, [["/shared/", join(here, "../../ui/shared/")], ["/duckdb/", join(here, "vendor/"), "public, max-age=604800"], ["/", join(here, "web/")]], p)) return;
  json(res, 404, { error: { message: "Nothing here." } });
};
const qtable = (id) => `u_${id.replaceAll("-", "")}`;
async function answer(u, src, q) {
  let sql, t0; const make = (from, dialect) => { try { return questionSql(u.about, q, from, dialect); } catch (e) { throw new Refused(400, e.message); } };
  if (u.dataset) { sql = make(u.dataset.table, "clickhouse"); t0 = performance.now(); const r = await ch(sql); return { words: questionWords(q), rows: r.data.map((x) => q.by ? { label: x[0], value: x[1] === null ? null : Number(x[1]) } : { value: Number(x[0]) }), ms: Math.round(performance.now() - t0), by: "ClickHouse" }; }
  sql = make(src); t0 = performance.now();
  const rows = await duck((db) => db.rows(sql)); return { words: questionWords(q), rows: rows.map((r) => ({ ...r, value: r.value === null ? null : Number(r.value) })), ms: Math.round(performance.now() - t0), by: "DuckDB on the server" };
}
/** A report in the neutral model. The answers travel inside it, because the reporting data service doesn't know this file. */
async function report(u, src, who, q) {
  const total = await answer(u, src, { how: q.how === "avg" ? "avg" : q.how, measure: q.measure }), a = await answer(u, src, q), col = u.about.columns.find((c) => c.name === q.by), now = new Date().toISOString(), title = u.name.replace(/\.(parquet|pq)$/i, "");
  const origin = { system: "parquet", ref: { bucket: "datasets", path: `${u.rows}/files/${u.id}.parquet` } }, why = "The reporting data service doesn't hold this file, so the answer is kept in the report.";
  // Ids are the report's own (file_…): nothing here is a measure or split of the reporting pack, and nobody should take it for one.
  const ds = `file_${u.id.slice(0, 8)}`, words = questionWords({ ...q, by: null }), time = col?.kind === "date", mid = `${ds}__value`, did = `${ds}__split`, value = { key: mid, label: words, kind: "measure", format: "number" };
  const head = { note: "", text: "", answerable: false, fidelity: "exact", why, source: origin }, from = { cut: false, from: "parquet", asOf: now };
  return { modelVersion: "1.0", id: `file-${u.id}`, title, subtitle: `${u.about.rows.toLocaleString("en")} rows`, audience: "internal", filters: [], createdBy: who.id, createdAt: now,
    datasets: [{ id: ds, label: title, source: origin }],
    measures: [{ id: mid, label: words, dataset: ds, plain: `${words}, counted in the file ${u.name}.`, formula: { words }, format: "number", direction: "none", adds: q.how === "avg" ? "level" : "adds", partnerSafe: false }],
    dimensions: q.by ? [{ id: did, label: q.by, dataset: ds, column: q.by, type: time ? "time" : "string" }] : [],
    sections: [{ id: "total", title: words, show: "kpi", kind: "number", ...head, query: { kind: "value", measure: mid }, data: { columns: [value], rows: total.rows.map((r) => [r.value]), ...from } },
      ...(q.by ? [{ id: "split", title: a.words, show: time ? "line" : "bar", kind: time ? "trend" : "ranking", ...head, query: time ? { kind: "series", measure: mid, grain: "day" } : { kind: "breakdown", dimension: did, measure: mid, limit: 500 },
        data: { columns: [{ key: time ? "date" : did, label: q.by, kind: time ? "time" : "dimension", ...(time ? { grain: "day" } : {}) }, value], rows: a.rows.map((r) => [r.label, r.value]), ...from } }] : [])],
    provenance: { source: origin, readAt: now, readAs: who.id, data: `A file brought in by ${who.name}: ${u.name}` } };
}
/** When the policy's columns change: every filtered copy goes at once, and tables whose files no longer fit are made again. datasetFor() already refuses them meanwhile.
 *  The new files have other names and the old ones are deleted, so links that were given out before stop working too. */
let seen, making = false;
async function followPolicy() {
  const P = policy(), rules = JSON.stringify(P.data); if (making || rules === seen) return;
  making = true;
  try {
    const all = Object.values(P.data.tenants).map((t) => t.rows), stale = new Set(); manifests = {};
    for (const rows of new Set(all)) {
      for await (const o of list("datasets", `${rows}/copies/`)) { await remove("datasets", o.Key); log({ what: "copy deleted", key: o.Key, why: "the access policy changed" }); }
      const m = await manifest({ rows }).catch((e) => { if (e instanceof Refused) return null; throw e; }); if (m) outOfDate(P, m).forEach((x) => stale.add(x.table));
    }
    if (stale.size) {
      log({ what: "policy changed", remaking: [...stale] });
      await new Promise((ok, no) => execFile("flock", [join(here, "state/export.lock"), process.execPath, join(here, "export.mjs")], { timeout: 300_000 }, (e, out, err) => e ? no(new Error(`remaking failed: ${err.slice(-300)}`)) : ok(log({ what: "remade", said: out.trim().split("\n").slice(-6) }))));
      manifests = {};
    }
    seen = rules;
  } finally { making = false; }
}
/** Copies live a little longer than their links; files nobody finished sending go after an hour; brought-in files after a week. */
async function sweep() {
  for (const tenant of new Set(policy() && Object.values(policy().data.tenants).map((t) => t.rows))) for (const [dir, ms] of [["copies", minutes() * 120_000], ["incoming", 3600_000]])
    for await (const o of list("datasets", `${tenant}/${dir}/`)) if (Date.now() - o.LastModified > ms) await remove("datasets", o.Key);
  for (const u of Object.values(uploads)) if (Date.now() - Date.parse(u.at) > (u.state === "ready" ? LIMIT.keepDays * 86400_000 : 3600_000)) { await Promise.all([remove("datasets", `${u.rows}/files/${u.id}.parquet`), remove("datasets", `superset/${u.id}.parquet`), ch(`DROP TABLE IF EXISTS uploads.${qtable(u.id)}`)]); delete uploads[u.id]; save(); }
}
if (process.argv[1] === import.meta.filename) {
  tasks = new Tasks({ dir: join(here, "state/tasks"), log, note, address: taskAddress, sources: TASKS.sources, makers: { report: reportMaker(TASKS) }, store: { put: (k, b, type) => put("reports", k, b, type), remove: (k) => remove("reports", k), link: (k, name) => signGet("reports", k, 60, name) } });
  onTasks = taskRoutes({ tasks, signIn, login: SELF, pages: TASKS.origins });
  serve({ port: TASKS.port, origins: TASKS.origins, csp: "default-src 'none'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'", handler: async (req, res, url) => {
    if (url.pathname === "/health") return json(res, 200, { ok: true, running: tasks.running.size });
    if (await onTasks(req, res, url)) return;
    if (req.method === "GET" && serveFiles(res, [["/shared/", join(here, "../../ui/shared/")]], url.pathname)) return;
    json(res, 404, { error: { message: "Nothing here." } });
  } });
  const tidy = () => tasks.sweep().catch((e) => console.error("tasks:", e.message)); tidy(); setInterval(tidy, 60_000);
  serve({ port: PORT, handler, csp: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' ${process.env.S3_ORIGIN ?? process.env.S3_URL ?? "http://127.0.0.1:8522"}; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'` });
  if (process.env.REHEARSAL === "yes") console.log("rehearsal: the shared storage is not tidied or remade from here"); else {
  const follow = () => followPolicy().catch((e) => console.error("policy:", e.message)); follow(); setInterval(follow, 5000);
  setInterval(() => sweep().catch((e) => console.error("sweep:", e.message)), 600_000); setTimeout(() => sweep().catch((e) => console.error("sweep:", e.message)), 5000);
  }
}

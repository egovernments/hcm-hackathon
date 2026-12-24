// The calls people made -> the table `fact_call_report`, which the report "What people called in" reads.   node calls.mjs LOG.db   |   node calls.mjs LOG.db once
// The engine's event log is the only source; nothing is ever written here by hand. The whole table is made anew from the log as it is now, so when the
// engine starts again with an empty log, the calls of before are gone here too. No words of the caller, no name, no user id, no role, no event id and no clock time leave the log.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export const TABLE = "fact_call_report";
const DB = process.env.HCM_DATABASE ?? "reporting", TENANT = process.env.CALLS_TENANT ?? "ng.state", EVERY = Number(process.env.CALLS_EVERY ?? 15) * 1000;
if (!/^[a-z][a-z_]*$/.test(DB) || !/^[a-z.]+$/.test(TENANT)) throw new Error("HCM_DATABASE or CALLS_TENANT isn't a usable name");
export const KINDS = { shortage: "Medicine running out", refusal: "People refusing", health: "Side effect or illness", data: "Phone or data problem", other: "Something else" };
const COLUMNS = { tenantid: "String", campaign: "String", state: "Nullable(String)", lga: "Nullable(String)", ward: "Nullable(String)", date: "Date", kind: "String", confirmed: "String", outcome: "String", calls: "Int64" }; // calls: always 1. Its sum is empty when nobody called, where a count would say 0
export const create = (table) => `CREATE TABLE ${table} (${Object.entries(COLUMNS).map(([k, t]) => `${k} ${t}`).join(", ")}) ENGINE = MergeTree ORDER BY tuple()`;
/** What a person can report. A call the engine refused (another area) isn't one of them, and neither is a call that goes out. */
const REPORTS = ["report.received", "stock.reported_out", "refusal.reported", "side_effect.reported"];

const ANSWERED = new Set(["report.taken", "reply.received", "action.approved", "action.rejected", "call.answered"]);
/** What became of a call, from everything in its story. The furthest step counts: answered, asked for, told.
 * That a phone rang tells nobody anything, although the engine then calls its step done: only a call picked up, or a message, does. */
export function outcome(story) {
  const has = (f) => story.some(f);
  if (has((e) => ANSWERED.has(e.type))) return "Answered";
  if (has((e) => e.type === "action.asked")) return "Asked for";
  if (has((e) => e.type === "call.picked_up" || (e.type === "action.done" && e.action === "message.staff"))) return "Told";
  return "Nothing yet";
}
/** One row per call of the present run. A call without a campaign can't be given to anybody by area and campaign: it is counted in `left_out`. */
export function callsIn(db) {
  const run = db.prepare("SELECT run FROM events ORDER BY seq DESC LIMIT 1").get()?.run ?? null, rows = []; let left_out = 0;
  if (run === null) return { rows, left_out };
  const calls = db.prepare(`SELECT json_extract(body, '$.id') AS id, json_extract(body, '$.at') AS at, place, chain, json_extract(body, '$.campaign') AS campaign, 
    json_extract(body, '$.data.kind') AS kind, json_extract(body, '$.data.confirmed') AS confirmed FROM events
    WHERE run = ? AND source = 'capture' AND json_extract(body, '$.data.channel') = 'call' AND type IN (${REPORTS.map((t) => `'${t}'`).join(", ")}) ORDER BY seq`).all(run);
  // The engine may understand a wording a second later than it stored it: then that kind counts.
  const sorted = new Map(db.prepare("SELECT json_extract(body, '$.data.report') AS report, json_extract(body, '$.data.kind') AS kind FROM events WHERE run = ? AND type = 'call.sorted' ORDER BY seq").all(run).map((x) => [x.report, x.kind]));
  const story = db.prepare("SELECT type, json_extract(body, '$.data.action') AS action FROM events WHERE run = ? AND seq IN (SELECT seq FROM stories WHERE chain = ?)");
  for (const c of calls) {
    if (!c.campaign) { left_out++; continue; }
    const [state = null, lga = null, ward = null] = (c.place ?? "").split("/").filter(Boolean);
    rows.push({ tenantid: TENANT, campaign: c.campaign, state, lga, ward, date: c.at.slice(0, 10), kind: KINDS[sorted.get(c.id) ?? c.kind] ?? "Not sorted yet",
      confirmed: c.confirmed === 1 ? "Yes" : c.confirmed === 0 ? "No" : "Not recorded", outcome: outcome(story.all(run, c.chain)), calls: 1 });
  }
  return { rows, left_out };
}
/** The calls in the log file. No file means a new log is about to begin, so there are none. */
export function readLog(file) {
  if (!existsSync(file)) return { rows: [], left_out: 0 };
  // Without a -wal file no engine has it open: read as it lies, so that SQLite puts no file of its own beside it.
  const db = new DatabaseSync(existsSync(`${file}-wal`) ? file : new URL(`${pathToFileURL(file)}?immutable=1`), { readOnly: true, timeout: 3000 });
  try { return db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'events'").get() ? callsIn(db) : { rows: [], left_out: 0 }; } finally { db.close(); }
}
/** Puts the rows in place in one step, if they differ from what is there. The table carries their fingerprint, so a table that a new load left out is made again. */
export async function put(rows, ch) {
  const print = createHash("sha256").update(JSON.stringify([COLUMNS, rows])).digest("hex");
  const there = (await ch(`SELECT comment FROM system.tables WHERE database = '${DB}' AND name = '${TABLE}' FORMAT TabSeparatedRaw`)).trim(); if (there === print) return false;
  const next = `${DB}.${TABLE}_next`; await ch(`DROP TABLE IF EXISTS ${next}`);
  await ch(`${create(next)} COMMENT '${print}'`);
  if (rows.length) await ch(`INSERT INTO ${next} FORMAT JSONEachRow\n${rows.map((r) => JSON.stringify(r)).join("\n")}`);
  await ch(`CREATE TABLE IF NOT EXISTS ${DB}.${TABLE} AS ${next}`);
  await ch(`EXCHANGE TABLES ${next} AND ${DB}.${TABLE}`); await ch(`DROP TABLE ${next}`); return true;
}
if (process.argv[1] === import.meta.filename) {
  const [, , file, once] = process.argv; if (!file) { console.error("node calls.mjs LOG.db [once]"); process.exit(2); }
  const { ch } = await import("./ch.mjs"); let said = "";
  const say = (x) => { if (x !== said) console.log(`${new Date().toISOString()} ${x}`); said = x; };
  const step = async () => { const { rows, left_out } = readLog(file), changed = await put(rows, ch); say(`${rows.length} calls in the table${left_out ? `, ${left_out} without a campaign left out` : ""}`); return changed; };
  if (once) await step(); else for (;;) { try { await step(); } catch (e) { say(`not updated, the last table stays: ${e.message}`); } await new Promise((r) => setTimeout(r, EVERY)); }
}

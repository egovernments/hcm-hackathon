// The table of calls: what comes over from the event log, what stays behind, and that a new log takes the old calls away. Own log in a temporary folder.
import assert from "node:assert/strict"; import { test } from "node:test"; import { mkdtempSync, readdirSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { DatabaseSync } from "node:sqlite";
import { put, readLog } from "../calls.mjs";
const dir = mkdtempSync(join(tmpdir(), "hack-calls-")); process.on("exit", () => rmSync(dir, { recursive: true, force: true })); let n = 0;
/** events: [body, [chains]] */
function log(events) {
  const f = join(dir, `${++n}.db`), db = new DatabaseSync(f), col = (k) => `${k} TEXT GENERATED ALWAYS AS (json_extract(body, '$.${k}')) VIRTUAL`;
  db.exec(`CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT, ${["type", "source", "place", "chain"].map(col).join(", ")}, run INTEGER GENERATED ALWAYS AS (json_extract(body, '$.run')) VIRTUAL); CREATE TABLE stories (chain TEXT, seq INTEGER)`);
  for (const [body, chains] of events) { const { lastInsertRowid: seq } = db.prepare("INSERT INTO events (body) VALUES (?)").run(JSON.stringify({ run: 1, chain: chains[0], ...body })); for (const c of chains) db.prepare("INSERT INTO stories VALUES (?, ?)").run(c, seq); }
  db.close(); return f;
}
const call = (chain, o = {}, data = {}) => [{ type: "report.received", source: "capture", place: "Zemebodor/Belepim/Belozu", campaign: "SMC 2026", at: "2026-07-03T09:12:00.000Z", actor: { kind: "person", id: "u-secret-7", role: "supervisor" }, ...o, data: { channel: "call", text: "secret words", kind: "shortage", confirmed: true, ...data } }, [chain]];
const step = (type, action, ...chains) => [{ type, source: "gate", data: { action } }, chains];

test("a call comes over with place, day, kind and whether it was confirmed; no words, names, ids, role or clock time", () => {
  const { rows } = readLog(log([call("a")])); assert.deepEqual(rows, [{ tenantid: "ng.state", campaign: "SMC 2026", state: "Zemebodor", lga: "Belepim", ward: "Belozu", date: "2026-07-03", kind: "Medicine running out", confirmed: "Yes", outcome: "Nothing yet", calls: 1 }]);
  assert.doesNotMatch(JSON.stringify(rows), /secret|09:12|supervisor/i);
});
test("not confirmed and not recorded are two things; an unknown kind says so; a district call has no ward", () => {
  const { rows } = readLog(log([call("a", { place: "Zemebodor/Belepim" }, { confirmed: false, kind: undefined }), call("b", {}, { confirmed: undefined })]));
  assert.deepEqual(rows.map((r) => [r.ward, r.kind, r.confirmed]), [[null, "Not sorted yet", "No"], ["Belozu", "Medicine running out", "Not recorded"]]);
});
test("a kind the engine understood later takes the place of the first one, for that call only", () => {
  const { rows } = readLog(log([call("a", { id: "ev_a" }, { kind: "other" }), call("b", { id: "ev_b" }, { kind: "other" }), [{ type: "call.sorted", source: "gate", data: { report: "ev_a", kind: "shortage", before: "other" } }, ["a"]]]));
  assert.deepEqual(rows.map((r) => r.kind), ["Medicine running out", "Something else"]); assert.doesNotMatch(JSON.stringify(rows), /ev_/);
});
test("what became of it is the furthest step, and a collected message counts for every call in it", () => {
  const { rows } = readLog(log([call("a"), call("b"), call("c"), call("d"), step("action.done", "message.staff", "a", "b", "c"), step("action.asked", "stock.request", "b", "c"), step("report.taken", undefined, "c"), step("action.logged_only", "message.staff", "d")]));
  assert.deepEqual(rows.map((r) => r.outcome), ["Told", "Asked for", "Answered", "Nothing yet"]);
});
test("the calls out: picked up is told, answered is answered, missed is neither; a refused call is no report", () => {
  const { rows } = readLog(log([call("a"), call("b"), call("c"), call("x", { type: "call.refused" }), step("call.collected", undefined, "a", "b", "c"), step("call.picked_up", undefined, "a", "b"), step("call.not_answered", undefined, "a"), step("call.answered", undefined, "b"), step("action.done", "call.staff", "c"), step("call.missed", undefined, "c")]));
  assert.deepEqual(rows.map((r) => r.outcome), ["Told", "Answered", "Nothing yet"]);
});
test("reading a log nobody has open leaves no file beside it", () => {
  const f = log([call("a")]), db = new DatabaseSync(f); db.exec("PRAGMA journal_mode = WAL"); db.close(); const before = readdirSync(dir);
  assert.equal(readLog(f).rows.length, 1); assert.deepEqual(readdirSync(dir), before);
});
test("only calls, only of the present run; one without a campaign is counted, not shown", () => {
  const r = readLog(log([call("old", { run: 1 }), call("sms", { run: 2 }, { channel: "sms" }), call("new", { run: 2 }), call("none", { run: 2, campaign: null })]));
  assert.equal(r.rows.length, 1); assert.equal(r.left_out, 1);
});
test("a log that is empty or gone has no calls", () => { assert.deepEqual(readLog(log([])).rows, []); assert.deepEqual(readLog(join(dir, "none.db")).rows, []); });
test("the table is changed in one step, only when something changed, and emptied when the calls are gone", async () => {
  let print = ""; const said = [], ch = async (sql) => { said.push(sql); const m = sql.match(/COMMENT '(\w+)'/); if (m) print = m[1]; return sql.startsWith("SELECT comment") ? print : ""; }, { rows } = readLog(log([call("a")]));
  assert.equal(await put(rows, ch), true); assert.ok(said.some((s) => s.startsWith("EXCHANGE TABLES"))); said.length = 0;
  assert.equal(await put(rows, ch), false); assert.equal(said.length, 1);
  assert.equal(await put([], ch), true); assert.ok(!said.some((s) => s.startsWith("INSERT"))); assert.ok(said.some((s) => s.startsWith("EXCHANGE TABLES")));
});

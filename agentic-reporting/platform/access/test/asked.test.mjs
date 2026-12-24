// The log of questions: what a line holds, what stays out, and that trouble with the file never reaches the answer.
import assert from "node:assert/strict"; import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { test } from "node:test";
import { areasOf, askedLog, askedNow, closedNames, dayFiles, filledIn, knownNames, leavesOut, lineOf, namesOne, noStatement, pathOf, questionLine, toolOf, withId } from "../data-service/asked.mjs"; import { knownValues } from "../data-service/known.mjs";
const folder = async (f) => { const d = mkdtempSync(join(tmpdir(), "hack-asked-")); try { await f(d); } finally { rmSync(d, { recursive: true, force: true }); } };

const PACK = { entities: { visits: {}, performance: {} }, measures: [{ key: "treated" }, { key: "records" }], dimensions: ["campaign", "cycle", "ward", "distributor", "reason"].map((key) => ({ key })) };
const known = knownNames([PACK, null], [{ state: "Zemebodor", lga: "Belepim", ward: "Hill" }], ["state", "lga", "ward"], ["distributor"], new Map([["campaign", new Set(["SMC 2026"])], ["reason", new Set(["Absent"])], ["cycle", new Set(["1"])]])), C = { dimension: "campaign", op: "eq", value: "SMC 2026" };
test("a line has the question in the catalogue's words, with its values", () => {
  const q = { kind: "breakdown", measure: "treated", dimension: "ward", by: "cycle", time: { last: "7d" }, filters: [C, { dimension: "ward", op: "in", value: ["Hill"] }] }, l = questionLine(q, "answered", known);
  assert.deepEqual(l, { kind: "breakdown", measures: ["treated"], splits: ["ward", "cycle"], filters: [C, { dimension: "ward", op: "in", value: ["Hill"] }], time: { last: "7d" }, result: "answered" }); assert.equal(leavesOut(q, known), false);
  assert.deepEqual(questionLine({ kind: "rows", entity: "visits", columns: ["ward"], time: { from: "2026-08-01T00:00:00Z", to: "2026-08-31" } }, "answered", known), { kind: "rows", entity: "visits", measures: ["ward"], splits: [], filters: [], time: { from: "2026-08-01T00:00:00Z", to: "2026-08-31" }, result: "answered" });
});
test("whatever isn't known stays out of the line, and the statement with it", () => {
  const M = "mark-471", bad = { distributor: { filters: [{ dimension: "distributor", op: "eq", value: M }] }, typed: { filters: [{ dimension: "ward", op: "contains", value: M }] }, noColumn: { filters: [{ dimension: "beneficiary_name", op: "eq", value: M }] }, noPlace: { filters: [{ dimension: "ward", op: "eq", value: M }] }, placeInList: { filters: [{ dimension: "ward", op: "in", value: ["Hill", M] }] },
    ...Object.fromEntries(["CONTAINS", "starts_with", "like", "matches", M].map((op) => [`op ${op}`, { filters: [{ dimension: "campaign", op, value: M }] }])), object: { filters: [{ dimension: "campaign", op: "eq", value: { a: M } }] }, filterName: { filters: [{ dimension: M, op: "eq", value: 1 }] }, notAList: { filters: { a: M } },
    from: { time: { from: M, to: M } }, last: { time: { last: M } }, period: { time: { period: M } }, offset: { time: { period: "day", offset: M } }, timeText: { time: M }, otherTime: { time: { [M]: M } }, column: { kind: "rows", entity: "visits", columns: [M] }, entity: { kind: "rows", entity: M, columns: ["ward"] }, measure: { measure: M }, more: { measures: [M] }, split: { dimension: M }, by: { by: M }, grain: { kind: "series", grain: M }, kind: { kind: M } };
  for (const [name, x] of Object.entries(bad)) { const q = { kind: "value", measure: "treated", ...x }; for (const r of ["answered", "UNKNOWN_FIELD"]) assert.ok(!JSON.stringify(questionLine(q, r, known)).includes("mark-471"), name); assert.equal(leavesOut(q, known), true, name); }
  for (const x of [null, "mark-471", 5]) { assert.ok(!JSON.stringify(questionLine(x, "answered", known)).includes("mark")); assert.equal(leavesOut(x, known), true); }
  assert.deepEqual(["query", undefined, M].map(pathOf), ["query", "catalogue", "not known"]);
  assert.deepEqual(["v1", "export", "share", "chat", "engine", "bridge", "console", "writer", "tasks", "reading", "reconcile"].filter((x) => toolOf(x) !== x), [], "every program of ours keeps its name");
  assert.deepEqual(["Writer", "chat", undefined, "", M, "chat mark-471", "constructor"].map(toolOf), ["not known", "chat", null, null, "not known", "not known", "not known"]);
  const trap = { kind: "value", get measure() { throw new Error("no"); } }; assert.equal(noStatement({ ok: true, role: "analyst", version: "full" }, { a: trap }, known, new Set()), true, "if it can't be worked out, nothing is written and nothing is thrown");
});
test("a typed word that isn't in the data is never written, though the question was answered", () => {
  const line = (dimension, value, op = "eq") => questionLine({ kind: "value", measure: "treated", filters: [{ dimension, op, value }] }, "answered", known).filters[0].value;
  assert.equal(line("campaign", "mark-471"), "not known"); assert.equal(line("ward", "mark-471"), "not known"); assert.deepEqual(line("campaign", ["SMC 2026", "mark-471"], "in"), ["SMC 2026", "not known"]);
  assert.equal(line("cycle", 1), "1"); assert.equal(line("cycle", 471), "not known"); assert.equal(line("campaign", "smc 2026"), "not known"); assert.equal(line("campaign", { a: "mark-471" }), "not known");
  for (const v of ["mark-471", ["SMC 2026", "mark-471"], [], null]) assert.equal(leavesOut({ kind: "value", measure: "treated", filters: [{ dimension: "campaign", op: "in", value: v }] }, known), true);
  assert.equal(questionLine({ kind: "value", measure: "treated", filters: [C] }, "answered", knownNames([PACK], [], ["ward"], [])).filters[0].value, "not known", "no list of values: nothing is written");
});
test("the data's values: closed splits aren't asked for, one per record isn't kept, one that fails stops nothing", async () => {
  const pack = { entities: { a: { source: "ta" }, b: { source: "tb" } }, dimensions: [{ key: "x", entity: "a", field: "fx", also: { b: { field: "fy" } } }, { key: "who", entity: "a", field: "name" }, { key: "id", entity: "a", field: "id" }, { key: "broken", entity: "a", sql: "nope" }, { key: "yes", entity: "a", sql: { duckdb: "d", clickhouse: "c" } }] }, asked = [], said = [];
  const v = await knownValues(pack, ["who"], async (q) => { asked.push(q); if (q.includes("nope")) throw new Error("no"); return q.includes('"id"') ? Array.from({ length: 1001 }, (_, i) => ({ known_value: `${i}` })) : [{ known_value: q.includes("fy") ? "two" : "one" }, { known_value: null }]; }, (k) => said.push(...k));
  assert.deepEqual([...v.get("x")], ["one", "two"]); assert.equal(v.has("who"), false); assert.ok(!asked.some((q) => q.includes("name"))); assert.equal(v.get("id").size, 0); assert.equal(v.get("broken").size, 0); assert.deepEqual([...v.get("yes")], ["one"]); assert.deepEqual(said, ["broken"]);
});
test("a value is written only when the question was answered and the split is open to that person", () => {
  const q = { kind: "value", measure: "treated", filters: [{ dimension: "reason", op: "eq", value: "Absent" }] }, value = (r, hidden) => questionLine(q, r, known, hidden).filters[0].value;
  assert.equal(value("answered"), "Absent"); assert.equal(value("NOT_ALLOWED"), "left out"); assert.equal(value("answered", new Set(["reason"])), "left out"); assert.equal(leavesOut(q, known, new Set(["reason"])), true); assert.equal(leavesOut(q, known), false);
});
test("a file a day, for its owner only; old ones go, others stay", () => folder(async (d) => {
  writeFileSync(join(d, "asked-2026-11-01.jsonl"), "old"); writeFileSync(join(d, "keep.txt"), "x"); let t = Date.parse("2026-12-24T23:59:00Z"); const f = dayFiles(d, "asked", { now: () => t });
  for (let i = 0; i < 50; i++) f.write({ i }); await f.idle(); t += 120_000; f.write({ i: 50 }); await f.idle();
  assert.deepEqual(readdirSync(d).sort(), ["asked-2026-12-24.jsonl", "asked-2026-12-25.jsonl", "keep.txt"]); assert.equal(readFileSync(join(d, "asked-2026-12-24.jsonl"), "utf8").trim().split("\n").length, 50); assert.equal(statSync(join(d, "asked-2026-12-24.jsonl")).mode & 0o777, 0o600);
}));
test("a folder that can't be written, a full file or a line that can't be made: said once, nothing thrown", () => folder(async (d) => {
  const said = [], tell = (m) => said.push(m); writeFileSync(join(d, "file"), "x"); const bad = dayFiles(join(d, "file"), "asked", { tell }); for (let i = 0; i < 5; i++) { bad.write({ i }); await bad.idle(); } assert.equal(said.length, 1);
  const full = dayFiles(d, "asked", { most: 10, tell }); for (let i = 0; i < 5; i++) { full.write({ i, long: "xxxxxxxxxx" }); await full.idle(); } assert.equal(said.length, 2);
  const round = {}; round.round = round; bad.write(round); assert.equal(typeof said[0], "string");
}));
test("a statement is written with its values, as ClickHouse runs it", () => {
  assert.equal(filledIn("SELECT 1 WHERE a = {p1:String} AND b = {p2:String} AND c = {p3:Date}", "http://x/?database=d&param_p1=ng.state&param_p2=O%27Hara"), "SELECT 1 WHERE a = 'ng.state' AND b = 'O''Hara' AND c = {p3:Date}");
});
test("areas are whole paths, and not known is not the same as everything", () => {
  assert.deepEqual(areasOf({ ok: true, places: [{ state: "Zemebodor", lga: "Belepim" }, { state: "Belepim" }] }), ["Zemebodor/Belepim", "Belepim"]); assert.deepEqual(areasOf({ ok: true, places: "all" }), []);
  for (const w of [undefined, null, { ok: false, code: "NO_AREA" }, { ok: true }]) assert.equal(areasOf(w), null);
});
test("a statement that names a closed column is found, also inside a made-up name; without a list everything counts as closed", async () => {
  const { loadPolicy } = await import("../lib/policy.mjs"), closed = closedNames(loadPolicy().data), hit = namesOne(closed); for (const c of ["latitude", "clientcreatedtime", "outcome", "distributor", "localitycode", "finding"]) assert.ok(closed.includes(c), c);
  assert.ok(hit("SELECT latitude FROM x")); assert.ok(hit('SELECT "__d_longitude" FROM x')); assert.ok(!hit("SELECT sum(treated) FROM fact_performance WHERE lga = 'Belepim'")); assert.ok(namesOne([])("SELECT 1"));
});
test("the chat's turn number stays on its statement; every other statement gets the request's id", () => {
  const turn = "t_00000000-0000-4000-8000-000000000001", u = "http://x/?database=d";
  assert.deepEqual(new URL(withId(`${u}&log_comment=${turn}`, "id-12345678")).searchParams.getAll("log_comment"), [turn]);
  assert.deepEqual(new URL(withId(u, "id-12345678")).searchParams.getAll("log_comment"), ["id-12345678"]);
});
test("statements are written for the analyst only, never for a partner, and never with a value that is left out", () => {
  const q = { a: { kind: "value", measure: "treated" } }, typed = { a: { kind: "value", measure: "treated", filters: [{ dimension: "ward", op: "contains", value: "x" }] } }, who = (role, version = "full") => ({ ok: true, role, version }), out = (w, x = q, roles) => noStatement(w, x, known, new Set(), roles);
  assert.equal(out(who("analyst")), false); assert.equal(out(who("analyst"), typed), true);
  for (const r of ["national", "state", "district", "supervisor", "partner", "admin", undefined]) assert.equal(out(who(r)), true, r);
  assert.equal(out(who("partner", "partner"), q, ["partner"]), true); assert.equal(out(who("state"), q, ["analyst", "state"]), false);
  for (const w of [undefined, null, { ok: false, role: "analyst" }]) assert.equal(out(w), true);
});
test("the line of a whole request: who, what and how it ended, without a figure; without a folder there is no log", () => folder(async (d) => {
  assert.equal(askedLog(null), null); const log = askedLog(d), q = { kind: "value", measure: "treated", filters: [C] };
  log.answered({ t: Date.now(), id: "id-1", who: "HCMDEMO.district", how: "token", tool: "v1", path: "query", account: "sub-1", known, fresh: 1, w: { ok: true, tenant: "HCMDEMO", role: "district", places: [{ state: "Zemebodor", lga: "Belepim" }] }, asked: { queries: { a: q, b: q } }, results: { a: '{"ok":true,"value":4711}', b: { ok: false, code: "TOO_SMALL" } } }, { statusCode: 200 }); await log.idle();
  const text = readFileSync(join(d, readdirSync(d)[0]), "utf8"), l = JSON.parse(text); assert.ok(!text.includes("4711"));
  assert.deepEqual([l.person, l.role, l.areas, l.questions.map((x) => [x.result, x.filters[0].value]), l.account, l.refused, l.status], ["HCMDEMO.district", "district", ["Zemebodor/Belepim"], [["answered", "SMC 2026"], ["TOO_SMALL", "left out"]], "sub-1", null, 200]);
}));
test("what a request asks, in its address or its body, and whether its statement stays out", () => {
  const hide = { HCMDEMO: { analyst: new Set(["reason"]) } }, line = lineOf({ url: "/api/campaign/explain?q=x", headers: { "x-app": "v1" } }), q = { kind: "value", measure: "treated" }, ask = (body, set = { known, hide }) => { askedNow(line, body, new URL(`http://x/?q=${encodeURIComponent(JSON.stringify(q))}`), set); return line.cut; };
  line.w = { ok: true, tenant: "HCMDEMO", role: "analyst", version: "full" }; assert.deepEqual([line.path, line.tool], ["explain", "v1"]);
  assert.equal(ask(null), false); assert.deepEqual(line.asked.queries, { q }); assert.equal(ask({ queries: { a: { ...q, filters: [{ dimension: "reason", op: "eq", value: "x" }] } } }), true); assert.equal(ask(null, { known: undefined, hide }), true, "a fault keeps it out and stops nothing");
});

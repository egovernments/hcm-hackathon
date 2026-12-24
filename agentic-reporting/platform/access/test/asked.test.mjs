// The log of questions: what a line holds, what stays out, and that trouble with the file never reaches the answer.
import assert from "node:assert/strict"; import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { test } from "node:test";
import { areasOf, askedLog, closedNames, dayFiles, filledIn, leavesOut, namesOne, noStatement, questionLine, withId } from "../data-service/asked.mjs";
const folder = async (f) => { const d = mkdtempSync(join(tmpdir(), "hack-asked-")); try { await f(d); } finally { rmSync(d, { recursive: true, force: true }); } };

test("a line has the question and never a figure, a distributor's code or a typed search", () => {
  const q = { kind: "breakdown", measure: "treated", dimension: "ward", by: "cycle", time: { last: "7d" }, filters: [{ dimension: "campaign", op: "eq", value: "SMC 2026" }, { dimension: "distributor", op: "eq", value: "D-0471" }, { dimension: "ward", op: "contains", value: "somebody's name" }] };
  const l = questionLine(q, "answered", new Set(["distributor"])), text = JSON.stringify(l);
  assert.deepEqual([l.kind, l.measures, l.splits, l.time, l.result], ["breakdown", ["treated"], ["ward", "cycle"], { last: "7d" }, "answered"]); assert.ok(text.includes("SMC 2026")); assert.ok(!text.includes("D-0471") && !text.includes("somebody"));
  assert.equal(leavesOut(q, new Set(["distributor"])), true); assert.equal(leavesOut({ filters: [{ dimension: "ward", op: "eq", value: "x" }] }, new Set(["distributor"])), false); assert.equal(leavesOut(null, new Set()), false);
  for (const x of [null, "text", 5, {}, { filters: "x" }, { filters: [null] }, { measure: "a b; DROP" }]) assert.equal(typeof questionLine(x, "answered").kind, "string"); assert.deepEqual(questionLine({ measure: "a b; DROP" }).measures, ["not a key"]);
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
  const q = { a: { measure: "treated" } }, typed = { a: { filters: [{ dimension: "ward", op: "contains", value: "x" }] } }, none = new Set(), who = (role, version = "full") => ({ ok: true, role, version });
  assert.equal(noStatement(who("analyst"), q, none), false); assert.equal(noStatement(who("analyst"), typed, none), true);
  for (const r of ["national", "state", "district", "supervisor", "partner", "admin", undefined]) assert.equal(noStatement(who(r), q, none), true, r);
  assert.equal(noStatement(who("partner", "partner"), q, none, ["partner"]), true); assert.equal(noStatement(who("state"), q, none, ["analyst", "state"]), false);
  for (const w of [undefined, null, { ok: false, role: "analyst" }]) assert.equal(noStatement(w, q, none), true);
});
test("the line of a whole request: who, what and how it ended, without a figure; without a folder there is no log", () => folder(async (d) => {
  assert.equal(askedLog(null), null); const log = askedLog(d), q = { measure: "treated", filters: [] };
  log.answered({ t: Date.now(), id: "id-1", who: "HCMDEMO.district", how: "token", tool: "v1", path: "query", fresh: 1, w: { ok: true, tenant: "HCMDEMO", role: "district", places: [{ state: "Zemebodor", lga: "Belepim" }] }, asked: { queries: { a: q, b: q } }, results: { a: '{"ok":true,"value":4711}', b: { ok: false, code: "TOO_SMALL" } } }, { statusCode: 200 }); await log.idle();
  const text = readFileSync(join(d, readdirSync(d)[0]), "utf8"), l = JSON.parse(text); assert.ok(!text.includes("4711"));
  assert.deepEqual([l.person, l.role, l.areas, l.questions.map((x) => x.result), l.refused, l.status], ["HCMDEMO.district", "district", ["Zemebodor/Belepim"], ["answered", "TOO_SMALL"], null, 200]);
}));

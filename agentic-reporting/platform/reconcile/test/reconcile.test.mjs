// The check itself, with planted differences: it must see each of them and say which two places disagree. Needs no service and no database.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compare, judge } from "../lib/compare.mjs";
import { metricsDiffer, run, supersetFormulas } from "../lib/formulas.mjs";
import { sift } from "../lib/known.mjs";
import { SCOPES, measures, span, where } from "../lib/list.mjs";
import { catalogueNames, dataUpTo, differ } from "../lib/names.mjs";
import { readPack, work } from "../lib/pack.mjs";
import { cut, fromCopy } from "../lib/sql.mjs";
import { rangesDiffer } from "../ranges.mjs";
import { apart, clickhouse } from "../places/copies.mjs";
import { before } from "../places/engine.mjs";
import { fromCards } from "../places/files.mjs";
import { bareCoverage, printed, readPage } from "../places/page.mjs";
import { question } from "../places/writer.mjs";

const pct = () => true, answers = new Map([["smc|target_achievement", { value: 0.8519994632313473 }]]);
test("a planted difference is found and names the place", () => {
  const r = compare(answers, [{ name: "Report page", figures: new Map([["smc|target_achievement", printed("85%")]]) }, { name: "Writer", figures: new Map([["smc|target_achievement", { value: 0.8628 }]]) }], pct);
  assert.deepEqual(r.differences.map((d) => [d.place, d.what]), [["Writer", "another number"]]); assert.equal(r.tally["Report page"].different, 0);
});
test("85% beside 85.2% is reported as rounded differently", () => {
  const f = (t) => new Map([["smc|target_achievement", printed(t)]]);
  assert.equal(compare(answers, [{ name: "a", figures: f("85%") }, { name: "b", figures: f("85.2%") }], pct).rounding.length, 1);
  assert.equal(compare(answers, [{ name: "a", figures: f("85.2%") }, { name: "b", figures: f("85.2%") }], pct).rounding.length, 0);
});
test("no records is not 0%, in both directions", () => {
  assert.match(judge(null, { value: 0 }), /0 where/); assert.match(judge(0, { value: null }), /nothing where/); assert.equal(judge(null, { value: null }), "same");
});
test("tiny differences of adding up are none, real ones are", () => { assert.equal(judge(51256.8, { value: 51256.799999999974 }), "same"); assert.equal(judge(126982, { value: 126983 }), "another number"); });
test("a share under a limit may be written below it, but not a tenth lower elsewhere", () => { assert.equal(judge(0.6996, printed("69.9%"), true), "same"); assert.match(judge(0.6996, printed("70.0%"), true), /limit/); assert.equal(judge(0.8519, printed("85.1%"), true), "another number"); });
test("two copies of the data: another sum or another number of rows shows, a rounding rest doesn't", () => {
  const c = (rows, sum) => new Map([["fact_performance", { rows, sums: { treated: sum } }]]);
  assert.deepEqual(apart(c(5, 100), c(5, 100 + 1e-9)), []); assert.match(apart(c(5, 100), c(5, 101))[0], /treated/); assert.match(apart(c(5, 100), c(6, 100))[0], /5 rows and 6/);
});
test("the pack calls every measure what the catalogue calls it", () => {
  assert.deepEqual(differ(catalogueNames(), [{ name: "Pack", names: new Map(readPack().measures.map((m) => [m.key, m.label])) }]), []);
});
test("names: another name for one measure is found, capitals don't count", () => {
  const one = new Map([["target_achievement", "Target achievement"]]);
  assert.deepEqual(differ(one, [{ name: "Superset", names: new Map([["target_achievement", "Coverage"]]) }, { name: "PDF", names: new Map([["target_achievement", "target achievement"]]) }]).map((d) => d.place), ["Superset"]);
  assert.deepEqual(bareCoverage('<h2>Coverage by cycle</h2><b>Net coverage</b><th>Target achievement</th><style>.coverage{}</style>'), ["Coverage by cycle"]);
});
test("the last data is named in the campaign's own time", () => {
  const d = { day: "2026-08-31", from: "2026-08-31T16:00", to: "2026-08-31T17:00" };
  assert.equal(dataUpTo(d, "Africa/Lagos"), "Data up to 31 August 2026, 5 to 6 pm"); assert.equal(dataUpTo(d, "Africa/Monrovia"), "Data up to 31 August 2026, 4 to 5 pm");
  assert.equal(dataUpTo({ day: "2026-08-31", from: "2026-08-31T10:00" }, "Africa/Lagos"), "Data up to 31 August 2026, 11 am to 12 pm"); assert.equal(dataUpTo({ day: "2026-08-31" }), "Data up to 31 August 2026");
});
test("figures are read off a page and out of a file", () => {
  const f = readPage('<h1>Belepim reached 90% of its target.</h1><p class="rd-verdict"><span>15,190 treatments of 16,950 planned</span></p>', { id: "d", campaign: "SMC 2026" });
  assert.deepEqual([...f].map(([k, v]) => [k, v.value]), [["d|target_achievement", 90], ["d|treated_in_coverage", 15190], ["d|target", 16950]]);
  assert.deepEqual([...fromCards(["  QX000, 24 to 27 August    QX001, 24 to 27 August", "  2026      2026", "", " 97.4%    9,177"])], [["QX000", "97.4%"], ["QX001", "9,177"]]);
  assert.deepEqual(printed("No records"), { value: null, text: "No records" }); assert.equal(printed("−5.7%").value, -5.7);
});
test("the engine is compared on whole days only", () => assert.equal(before([{ group: "2026-07-02", value: 5 }, { group: "2026-07-03", value: 7 }], "2026-07-03"), 5));
test("a figure of the writer is asked for its own place, also inside a report about a district", () => {
  const names = { b: { text: "Belozu", level: "ward", parent: "a" }, a: { text: "Belepim", level: "lga", parent: null } }, pack = { measure: { target: {} } }, s = { campaign: "SMC 2026", path: "Zemebodor/Belepim" }, f = { measure: "target", source: {} };
  assert.equal(question({ ...f, level: "campaign" }, names, s, pack).filters.length, 1);
  assert.deepEqual(question({ ...f, level: "ward", place: "b" }, names, s, pack).filters.map((x) => x.value), ["SMC 2026", "Belozu", "Belepim"]);
});
test("a formula comes from the pack, and an empty part leaves it empty", async () => {
  assert.equal(work("(a / b) * (r / r)", { a: 1, b: 2, r: 0 }), null); assert.equal(work("a / b", { a: 1, b: 2 }), 0.5); assert.throws(() => work("process.exit()", {}));
  const pack = readPack(), asked = [], db = { kind: "duckdb", from: (t) => t, columns: new Map([["fact_performance", new Set(["campaign", "date"])]]), rows: async (q) => { asked.push(q); return [[1, 2, 3, 4, 5, 6]]; } };
  await fromCopy(db, pack, { id: "x", campaign: "O'Neil" }, ["target_achievement"]); assert.match(asked[0], /campaign = 'O''Neil'/);
  assert.equal(cut({ campaign: "SMC 2026", path: "A" }, "fact_performance", db.columns), null, "a table without that column is left out, not asked without the place");
});
test("every measure of the reports is in the pack, for both campaigns, places and dates", () => {
  const list = measures(readPack()); assert.ok(list.length > 150); for (const k of ["target_achievement", "net_coverage", "target", "records"]) assert.ok(list.includes(k), k);
  assert.ok(SCOPES.some((s) => s.dates)); assert.deepEqual(span({ dates: ["2026-08-29", "2026-08-31"] }), { from: "2026-08-29", to: "2026-09-01" }); assert.equal(where(SCOPES.find((s) => s.id === "smc-ward")).length, 4);
});
test("an accepted difference counts again when its time is over, and covers nothing else", () => {
  const known = [{ kind: "name", place: "Superset", measure: "treated", until: "2026-12-28" }], l = [{ place: "Superset", measure: "treated" }, { place: "Superset", measure: "target" }, { place: "Writer", measure: "treated" }];
  assert.equal(sift(l, "name", known, "2026-12-24").open.length, 2); assert.equal(sift(l, "name", known, "2026-12-29").open.length, 3); assert.equal(sift(l, "figure", known, "2026-12-24").open.length, 3);
});
test("date rules that drift apart between pages and files are found", () => {
  assert.equal(rangesDiffer().wrong.length, 0);
  const dir = mkdtempSync(join(tmpdir(), "ranges-")); mkdirSync(join(dir, "exporter")); writeFileSync(join(dir, "exporter/ranges.py"), "def apply_range(query, rule, span, periods, campaign):\n    return query\n");
  try { assert.ok(rangesDiffer(dir).wrong.length > 100); } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("a database that isn't there yet is no copy, and a table missing from a copy shows", async () => {
  assert.equal(await clickhouse("reporting", async () => ({ data: [] })), null); await assert.rejects(clickhouse("x'; DROP", async () => ({ data: [] })));
  const db = await clickhouse("reporting", async () => ({ data: [["fact_x", "treated", "Int64"]] })); assert.equal(db.from("fact_x"), "reporting.fact_x");
  assert.match(apart(new Map([["fact_x", { rows: 1, sums: {} }]]), new Map())[0], /missing/);
});
test("without lenspack, Superset's formulas are said to be unchecked: no pass and no difference", () => {
  const dir = mkdtempSync(join(tmpdir(), "reconcile-test-"));
  try {
    assert.deepEqual(supersetFormulas(dir), { bad: [], skipped: "Superset's formulas not checked: lenspack isn't installed" });
    writeFileSync(join(dir, "broken.mjs"), 'import "./nowhere.mjs";'); assert.match(run("broken.mjs", [], dir), /Cannot find module/);
    mkdirSync(join(dir, "lenspack")); const broken = supersetFormulas(dir); assert.equal(broken.skipped, null); assert.equal(broken.bad.length, 1); // lenspack is there, but the script fails: that is red
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("Superset's saved measures: another name, explanation, format or order is found, not only another formula", () => {
  const m = (name, more = {}) => ({ name, formula: `SUM(${name})`, label: name, description: null, format: ",d", ...more }), set = (...metrics) => ({ datasets: { partner: { metrics } } }), saved = set(m("treated"), m("target"));
  assert.deepEqual(metricsDiffer(saved, set(m("treated"), m("target"))), []);
  assert.deepEqual(metricsDiffer(saved, set(m("treated", { label: "Treated, counted in coverage" }), m("target"))), ["partner, treated: Superset's saved name is not the pack's"]);
  assert.deepEqual(metricsDiffer(saved, set(m("treated", { description: "x", format: ".1%" }), m("target", { formula: "SUM(x)" }))).length, 3);
  assert.deepEqual(metricsDiffer(saved, set(m("treated"))), ["partner, target: only saved for Superset"]);
  assert.match(metricsDiffer(saved, set(m("target"), m("treated")))[0], /another order/);
});

// Beside a target stands the count the share is made of, on the page as in the files. Every ready-made report goes through both rules.   node --test test/onevalue.test.mjs
import assert from "node:assert/strict"; import test from "node:test"; import { spawnSync } from "node:child_process"; import { existsSync, readFileSync } from "node:fs"; import { fileURLToPath } from "node:url";
import { oneValue, pairs } from "../server/onevalue.mjs"; import { MEASURES, split } from "../server/ask-many.mjs";
const at = (p) => fileURLToPath(new URL(p, import.meta.url)), cat = JSON.parse(readFileSync(at("../../../app/catalogue/catalogue.json"), "utf8")), ALL = cat.measures.map((m) => m.key);
const PARTNERS = ALL.filter((k) => !/_(in_coverage|without_target)/.test(k)), label = (k) => "label of " + k, go = (sections, { measures = ALL, partner = false, some = 5 } = {}) => oneValue(sections, { has: new Set(measures), label, partner, ask: async () => some });
const cases = cat.reports.flatMap((r) => ["SMC", "ITN"].map((t) => ({ name: `${r.key}, ${t}`, sections: r.sections.filter((s) => (s.campaignTypes ?? [t]).includes(t)).map((s, i) => ({ ...s, id: "s" + i })) }))).filter((x) => x.sections.length);
const beside = { treated: ["target", "target_achievement"], nets_distributed: ["target_nets", "net_coverage"] }, of = (q) => [q?.measure, ...(q?.measures ?? [])];

test("no part of any ready-made report shows everybody beside a target", async () => {
  let was = 0; for (const c of cases) { const bad = (l) => l.filter((s) => s.query?.kind && !s.query.compute && s.query.kind !== "rows" && Object.entries(beside).some(([k, b]) => of(s.query).includes(k) && b.some((x) => of(s.query).includes(x)))); was += bad(c.sections).length; assert.deepEqual(bad(await go(c.sections)).map((s) => s.title), [], c.name); }
  assert.ok(was > 15, `the ready-made reports still have such parts to repair (${was})`);
});
test("no ready-made report asks for more than the data service takes, and every measure is still asked for", async () => {
  let long = 0; for (const c of cases) for (const s of await go(c.sections)) { if (!s.query?.kind) continue; const l = Object.values(split({ q: s.query }).sent); long += l.length > 1; assert.ok(l.every((q) => (q.measures ?? []).length <= MEASURES), `${c.name}: ${s.title}`); assert.deepEqual(l.flatMap((q) => q.measures ?? []), s.query.measures ?? []); }
  assert.ok(long > 0, "the daily report has a table that needs two questions");
});
test("several answers become one by their rows, in the order of the first; with a row or an answer missing there is none", () => {
  const q = { kind: "breakdown", measure: "m", measures: Array.from({ length: 13 }, (_, i) => "m" + i) }, { sent, whole } = split({ a: q, b: { kind: "value", measure: "x" } }), ok = (...rows) => ({ ok: true, data: { rows, format: "number" } }); assert.deepEqual(Object.keys(sent), ["a", "a part 2", "b"]);
  const got = whole({ a: ok({ group: "P", value: 1, values: { m0: 1 } }, { group: "Q", value: 2, values: { m0: 2 } }), "a part 2": ok({ group: "Q", value: 2, values: { m12: 5 } }, { group: "P", value: 1, values: { m12: 4 } }), b: ok() });
  assert.deepEqual(got, { a: ok({ group: "P", value: 1, values: { m0: 1, m12: 4 } }, { group: "Q", value: 2, values: { m0: 2, m12: 5 } }), b: ok() });
  const refused = { ok: false, kind: "refused" }; assert.equal(whole({ a: ok(), "a part 2": refused }).a, refused); assert.equal(whole({ a: ok({ group: "P" }), "a part 2": ok({ group: "Q" }) }).a.ok, false); assert.equal(whole({ a: ok() }).a, undefined);
});
test("the pairs come from the formulas", () => { assert.deepEqual([...pairs(new Set(ALL))].map(([k, v]) => [k, v.half, v.rest]).sort(), [["nets_distributed", "nets_in_coverage", "nets_without_target"], ["treated", "treated_in_coverage", "treated_without_target"]]); assert.equal(pairs(new Set(PARTNERS)).size, 0); });
test("the page and the files choose the same measures, titles and notes for every ready-made report", (t) => {
  const dir = at("../../../services/export"), py = [dir + "/.venv/bin/python", "python3"].find((p) => p === "python3" || existsSync(p)), all = [{}, { some: 0 }, { some: null }, { partner: true }, { measures: PARTNERS }].flatMap((o) => cases.map((c) => ({ ...c, o: { measures: ALL, partner: false, some: 5, ...o } })));
  const r = spawnSync(py, [at("./onevalue.py"), dir], { input: JSON.stringify(all.map((c) => ({ sections: c.sections, ...c.o }))), encoding: "utf8", maxBuffer: 1e8, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
  if (r.status !== 0 && /ModuleNotFoundError: No module named '(?!exporter)/.test(r.stderr)) return t.skip("the file service's Python packages aren't here"); assert.equal(r.status, 0, r.stderr); const files = JSON.parse(r.stdout);
  return Promise.all(all.map(async (c, i) => assert.deepEqual(JSON.parse(JSON.stringify((await go(c.sections, c.o)).map((s) => [s.title ?? null, s.note || "", s.query ?? null]))), files[i], `${c.name} ${JSON.stringify({ some: c.o.some, partner: c.o.partner })}`)));
});
test("alone it counts everybody; partners and people without the two halves get what they got", async () => {
  const table = (...m) => ({ id: "a", title: "Mine", query: { kind: "breakdown", measure: m[0], measures: m.slice(1) } }), got = async (s, o) => of((await go([s], o))[0].query);
  assert.deepEqual(await got(table("target", "treated", "refused")), ["target", "treated_in_coverage", "treated_without_target", "refused"]); assert.deepEqual(await got(table("target", "treated"), { some: 0 }), ["target", "treated_in_coverage"]); assert.deepEqual(await got(table("treated", "records")), ["treated", "records"]);
  for (const o of [{ partner: true }, { some: null }, { measures: PARTNERS }]) assert.deepEqual(await got(table("target", "treated"), o), ["target", "treated"]);
});
test("a card added for places with no target is marked, so the page doesn't count it as one of the report's own", async () => {
  const one = (id, measure) => ({ id, title: measure, query: { kind: "value", measure } }), l = await go([one("a", "target_achievement"), one("b", "treated"), one("c", "records")]); assert.deepEqual(l.map((s) => [s.query.measure, !!s.added]), [["target_achievement", false], ["treated_in_coverage", false], ["treated_without_target", true], ["records", false]]);
});

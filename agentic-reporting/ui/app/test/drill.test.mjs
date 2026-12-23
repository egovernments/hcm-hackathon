// "Look closer" without a browser or a data service: which questions it asks, what it refuses, and what it says.   node --test test/drill.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { LEVELS, NotThis, drill, readStep, skipSingle } from "../../shared/drill-steps.mjs";
import { draw, percent, questionFor } from "../../shared/drill.js";
import { closerMark, lookCloser, mayBeWhy } from "../server/drill.mjs";

const T = "target", D = "treated_in_coverage", U = "target_without_records", O = "treated_without_target";
// Two districts; "Solo" has one ward with one facility. On its second day facility B sent nothing.
const DAYS = ["2026-07-02", "2026-07-03"], ROWS = [["S", "Low", "W1", "A", [[10, 4, 5], [10, 6, 7]]], ["S", "Low", "W2", "B", [[10, 9, 9], [10, 0, 0]]], ["S", "Solo", "W3", "C", [[20, 19, 20], [20, 19, 21]]], ["S", "Low", "W2", "N", [[null, 3, 4], [null, 2, 2]]]]
  .flatMap(([state, lga, ward, facility, days]) => days.map(([target, treated, records], i) => ({ state, lga, ward, facility, day: DAYS[i], target, treated, records })));
function stand({ lose } = {}) {
  const asked = [], ask = async (queries) => { asked.push(...Object.values(queries)); return Object.fromEntries(Object.entries(queries).map(([k, q]) => {
    let l = ROWS.filter((r) => q.filters.every((f) => f.dimension === "campaign" || [f.value].flat().includes(r[f.dimension])));
    if (q.by) l = l.slice(0, l.length - (lose ?? 0));
    const add = (l, key) => { const s = (f, of = l) => of.reduce((a, r) => a + (f(r) ?? 0), 0), target = l.some((r) => r.target !== null) ? s((r) => r.target) : null; return { [T]: target, [D]: s((r) => r.target === null ? 0 : r.treated), [O]: s((r) => r.target === null ? r.treated : 0), records: s((r) => r.records), [U]: 0, target_achievement: null }[key]; };
    const row = (l, more) => ({ value: add(l, q.measure), values: Object.fromEntries((q.measures ?? []).map((m) => [m, add(l, m)])), ...more }), groups = new Map();
    if (q.kind === "value") return [k, { ok: true, data: { rows: l.length ? [row(l)] : [{ value: null, values: {} }] } }];
    for (const r of l) { const g = JSON.stringify([q.kind === "series" ? r.day : r[q.dimension], q.by ? r[q.by] : undefined]); groups.set(g, [...(groups.get(g) ?? []), r]); }
    return [k, { ok: true, data: { rows: [...groups].map(([g, l]) => { const [group, series] = JSON.parse(g); return row(l, { group, ...(series ? { series } : {}) }); }) } }];
  })); };
  return { ask, asked };
}
const about = { campaign: "SMC 2026", type: "SMC" }, go = (step, s = stand(), a = about) => drill(s.ask, step, a);
const F = (more = {}) => { const place = (path) => ({ path, name: path.split("/").at(-1) || "All areas", level: ["all", ...LEVELS][path ? path.split("/").length : 0], parent: path.split("/").slice(0, -1).join("/") }); return { partner: false, data: { from: DAYS[0], upTo: DAYS[1] }, K: { none: "no treatment" }, get: place, counted: () => ({ target: 40, done: 19 }), found: () => [], reasons: () => ({ list: [] }), ...more }; };

test("only three kinds of step, and only names of places", () => {
  assert.deepEqual(readStep({ view: "days", at: ["S"] }), { view: "days", at: ["S"] });
  for (const bad of [{ view: "households" }, { view: "facility" }, { at: "S" }, { at: ["a", "b", "c", "d", "e"] }, { at: [{ value: "S" }] }, { at: [""] }]) assert.throws(() => readStep(bad), NotThis, JSON.stringify(bad));
});
test("no question names anything finer than a facility and a day, at any level", async () => {
  const s = stand(); for (const at of [[], ["S"], ["S", "Low"], ["S", "Low", "W2"], ["S", "Low", "W2", "B"]]) for (const view of ["places", "days", "rows"]) await go({ view, at, dimension: "household", filters: [{ dimension: "child" }] }, s);
  const words = new Set(s.asked.flatMap((q) => [q.dimension, q.by, q.grain, ...q.filters.map((f) => f.dimension)]).filter(Boolean)), figures = new Set(s.asked.flatMap((q) => [q.measure, ...(q.measures ?? [])]));
  assert.deepEqual([...words].sort(), ["campaign", "day", "facility", "lga", "state", "ward"]); assert.deepEqual([...figures].sort(), ["records", "target", "target_achievement", U, D, O].sort()); assert.ok(s.asked.every((q) => q.kind !== "rows" && q.kind !== "points"));
});
test("every level adds up to the figure it came from", async () => {
  for (const at of [["S"], ["S", "Low"], ["S", "Low", "W1"], ["S", "Low", "W2"]]) for (const view of ["places", "days", "rows"]) { const d = await go({ view, at }); assert.equal(d.adds, true, `${at} ${view}`); assert.equal(d.sum.done, d.figure.done); assert.equal(d.sum.target, d.figure.target); }
  const d = await go({ at: ["S", "Low"] }); assert.deepEqual([d.figure.target, d.figure.done, d.figure.short, d.figure.outside], [40, 19, 21, 5]); assert.equal(d.figure.share, 19 / 40);
});
test("a level with one place is passed over, and the way back still names it", async () => {
  const d = await go({ at: ["S", "Solo"] }); assert.deepEqual(d.at, ["S", "Solo", "W3", "C"]); assert.equal(d.kind, "day");
  assert.deepEqual(await skipSingle(["S"], async () => ["a", "b"]), { at: ["S"], inside: ["a", "b"] });
});
test("no records is said in words, never as 0%", async () => {
  const d = await go({ at: ["S", "Low", "W2", "B"] }), day = d.list.at(-1); assert.deepEqual([day.none, day.share], ["records", null]);
  for (const view of ["places", "rows"]) { const html = draw({ ...(await go({ view, at: ["S", "Low", "W2", "B"] })), name: "B", trail: [{ name: "B", level: "facility", at: [] }], campaign: "SMC 2026", from: DAYS[0], upTo: DAYS[1] }); assert.match(html, /no records/); assert.doesNotMatch(html, /[^\d.]0(\.0)?%</); }
  const n = (await go({ at: ["S", "Low", "W2"] })).list.find((x) => x.name === "N"); assert.deepEqual([n.none, n.share], ["target", null]);
});
test("rows that don't add up are not shown", async () => { await assert.rejects(go({ view: "rows", at: ["S", "Low"] }, stand({ lose: 1 })), /not shown/); });
test("too many facilities at once: choose a smaller place", async () => {
  const ask = async (q) => Object.fromEntries(Object.keys(q).map((k) => [k, { ok: true, data: { rows: q[k].dimension ? Array.from({ length: 121 }, (_, i) => ({ group: "F" + i, value: 1, values: { records: 1, [D]: 1 } })) : [{ value: 121, values: { records: 121, [D]: 121 } }] } }]));
  await assert.rejects(drill(ask, { view: "rows", at: [] }, about), /smaller place/);
});
test("what the data service refuses stays refused, and an empty answer is not a zero", async () => {
  await assert.rejects(drill(async (q) => Object.fromEntries(Object.keys(q).map((k) => [k, { ok: false, kind: "refused" }])), { at: ["S"] }, about), (e) => e.status === 403);
  await assert.rejects(go({ at: ["Elsewhere"] }), (e) => e.status === 404);
});
test("the report's own dates and filters go into every question", async () => {
  const s = stand(), time = { from: "2026-07-02T00:00:00Z", to: "2026-07-04T00:00:00Z" }; for (const view of ["places", "rows"]) await go({ view, at: ["S", "Low"] }, s, { ...about, time, filters: [{ dimension: "lga", op: "in", value: ["Low"] }] });
  assert.ok(s.asked.every((q) => q.time === time && q.filters.some((f) => f.op === "in" && f.value[0] === "Low" && f.dimension === "lga")));
});
test("a rounded share never lands on the other side of a limit", () => { assert.deepEqual([.6996, .9499, .9996, .5086, 1, null].map(percent), ["69.9%", "94.9%", "99.9%", "50.9%", "100.0%", "no target"]); });
test("a name can't bring markup into the panel, and the question names place and share", async () => {
  const d = { ...(await go({ at: ["S", "Low"] })), name: "<img src=x>", trail: [{ name: "<b>", level: "lga", at: [] }], campaign: "SMC 2026", from: DAYS[0], upTo: DAYS[1] }; assert.doesNotMatch(draw(d), /<img|<b>\s*<\/b>|<b aria-current="true"><b>/); assert.equal(questionFor(d), "Why did <img src=x> reach 47.5% of its target?");
});
test("partners: no marker, no answer, no reasons, and nothing is asked", async () => {
  const f = F({ partner: true }), p = f.get("S/Low"); assert.equal(closerMark(f, p, "/r/x"), ""); assert.equal(mayBeWhy(f, p), null); let asked = 0;
  await assert.rejects(lookCloser({ F: f, p, root: p, report: { campaign: { name: "SMC 2026", type: "SMC" } }, questions: async () => { asked++; }, asked: "places" }), (e) => e.status === 403 && e.message === "Not shown to partners."); assert.equal(asked, 0);
});
test("reasons too rare for a small place are never named, and no total gives them away", () => {
  const list = ["died", "referred", "migrated", "failed", "no_stock", "absent", "refused"].map((key) => ({ key, label: key, count: 5 })), w = mayBeWhy(F({ reasons: () => ({ total: 35, list }) }), F().get("S/Low"));
  assert.deepEqual(w.said.map((x) => x.label), ["absent", "refused"]); assert.doesNotMatch(JSON.stringify(w), /died|referred|migrated|failed|no_stock|35/);
});
test("findings around a place stop at the person's own area", () => {
  const f = F({ found: (p, own) => own && p.path === "S/Low" ? [{ theme: "Refusals", text: "x", step: ["", ""] }] : [] }), ward = f.get("S/Low/W1"); assert.equal(mayBeWhy(f, ward, f.get("S")).around.list.length, 1); assert.equal(mayBeWhy(f, ward, ward).around, null);
});
test("the way back starts at the person's own area", async () => {
  const f = F(), at = f.get("S/Low/W2"), root = f.get("S/Low"); f.get = ((g) => (x) => x === root.path ? root : g(x))(f.get); const d = await lookCloser({ F: f, p: at, root, report: { campaign: { name: "SMC 2026", type: "SMC" } }, questions: stand().ask, asked: "places" });
  assert.deepEqual(d.trail.map((x) => x.name), ["Low", "W2"]);
});
test("a target for the whole campaign: the days show what was done, no share, and still have to add up", async () => {
  const s = stand(), ask = async (q) => { const a = await s.ask(q); for (const [k, x] of Object.entries(a)) if (q[k].kind === "series") for (const r of x.data.rows) r.value = null; return a; };
  for (const view of ["days", "rows"]) { const d = await drill(ask, { view, at: ["S", "Low", "W1"] }, about), html = draw({ ...d, name: "W1", trail: [{ name: "W1", level: "ward", at: [] }], campaign: "SMC 2026", from: DAYS[0], upTo: DAYS[1] }); assert.ok(d.adds && d.whole); assert.match(html, /for the whole campaign, not for a day/); assert.doesNotMatch(html.slice(html.indexOf("<section")), /%<|no target/); }
  const half = async (q) => { const a = await ask(q); for (const [k, x] of Object.entries(a)) if (q[k].kind === "series") x.data.rows.pop(); return a; }; await assert.rejects(drill(half, { view: "rows", at: ["S", "Low", "W1"] }, about), /not shown/);
});
test("one wrong number in the rows is enough: people treated, target or records", async () => {
  for (const off of [(r) => { r.values[D] += 1; }, (r) => { r.value += 1; }, (r) => { r.values.records += 1; }]) { const s = stand(), ask = async (q) => { const a = await s.ask(q); for (const [k, x] of Object.entries(a)) if (q[k].by) off(x.data.rows[0]); return a; }; await assert.rejects(drill(ask, { view: "rows", at: ["S", "Low", "W1"] }, about), /not shown/); }
});

// The update rules, without a screen. node src/superset/test/logic.mjs
import assert from "node:assert/strict";
import { fromModel, mayRead, update, webLink } from "../draft.ts";
let id = 0; const uid = () => `n${++id}`, src = (n) => ({ system: "superset", ref: { chart: n }, url: "javascript:alert(1)" });
const num = (id, title, v) => ({ id, title, show: "kpi", query: { kind: "value", measure: "x__m" }, answerable: false, source: src(1), data: { columns: [{ key: "x__m", label: "M", kind: "measure" }], rows: [[v]] } });
const own = (id, title, measure) => ({ id, title, show: "bar", query: { kind: "breakdown", measure, dimension: "ward" }, source: src(2) });
const model = (sections, t = "D") => ({ modelVersion: "1.0", title: t, filters: [], sections, measures: [{ id: "x__m", label: "M", formula: { sql: "COUNT(*)" } }], provenance: { source: { ref: { dashboard: 7 }, changedAt: "1" }, readAt: "2026-12-22T10:00:00Z" }, links: [{ rel: "original", href: "http://s/1", title: t }], draft: { id: "d", person: "T.state" } });
const open = (m) => { const s = fromModel(m, "x"); return { ...s, sections: s.sections.map((p) => ({ ...p, id: uid() })) }; };
const t = (w, f) => { f(); console.log("ok  ", w); };
t("a bridge figure keeps Superset's definition, and its owner is the draft's", () => { const s = open(model([num("a", "A", 5)])).sections[0]; assert.equal(s.data.measures.x__m.sql, "COUNT(*)"); assert.equal(s.data.readBy, "state"); assert.deepEqual(s.query, {}); assert.equal(s.source.url, undefined); });
t("only web links", () => { assert.equal(webLink("javascript:x"), ""); assert.equal(webLink("http://a/b"), "http://a/b"); });
const v1 = open(model([num("a", "A", 5), own("b", "B", "m1"), num("c", "C", 7), own("e", "E", "m1")]));
t("words, order, question and own parts stay; figures are new; new and gone parts follow the dashboard", () => {
  const by = (o) => v1.sections.find((s) => s.origin === o), mine = { id: "own", title: "Mine", show: "text", query: {}, text: "hello" };
  const now = { ...v1, title: "My title", sections: [{ ...by("b"), query: { ...by("b").query, dimension: "lga" } }, { ...by("a"), title: "My A", note: "why" }, mine, by("e")] }; // c taken out
  const r = update(now, open(model([num("a", "A2", 6), num("n", "New", 1), own("b", "B2", "m2"), num("c", "C", 8)], "D2")), uid), g = (o) => r.spec.sections.find((s) => s.origin === o);
  assert.equal(r.spec.title, "My title"); assert.equal(g("a").title, "My A"); assert.equal(g("a").note, "why"); assert.equal(g("a").data.rows[0][0], 6);
  assert.equal(g("b").title, "B2"); assert.equal(g("b").query.dimension, "lga"); assert.equal(g("c"), undefined); assert.deepEqual(r.removed, ["E"]); assert.deepEqual(r.added, ["New"]); assert.deepEqual(r.mine, ["My A"]);
  assert.deepEqual(r.spec.sections.map((s) => s.title), ["B2", "My A", "New", "Mine"]); assert.equal(g("n").internalOnly, true);
  const again = update(r.spec, open(model([num("a", "A2", 9), num("n", "New", 1), own("b", "B2", "m2"), num("c", "C", 8), own("e", "E", "m1")], "D2")), uid);
  assert.deepEqual(again.added, ["E"]); assert.ok(!again.spec.sections.some((s) => s.origin === "c")); assert.equal(again.spec.sections.find((s) => s.origin === "a").title, "My A");
});
t("nothing touched: the update is the dashboard", () => { const n = open(model([num("a", "Z", 1), own("b", "B", "m9")], "D3")), r = update(v1, n, uid); assert.equal(r.spec.title, "D3"); assert.equal(r.spec.sections[1].query.measure, "m9"); assert.deepEqual(r.mine, []); });
t("figures open only inward: a state may read a district's, never the other way", () => {
  const code = { n: null, s: "Z", d: "Z|B", q: "Y" }, V = (id, role) => ({ id, role, code: code[id] }), at = (id) => code[id], made = (id) => ({ id, area: code[id] ?? "*", role: "x" });
  for (const by of [(id) => id, made]) { assert.ok(mayRead(V("s", "state"), by("d"), at)); assert.ok(mayRead(V("n", "national"), by("s"), at)); assert.ok(!mayRead(V("d", "district"), by("s"), at)); assert.ok(!mayRead(V("d", "district"), by("n"), at)); assert.ok(!mayRead(V("q", "state"), by("d"), at)); assert.ok(!mayRead({ id: "p", role: "partner", code: "Z" }, by("d"), at)); }
  assert.ok(!mayRead(V("s", "state"), "ghost", at)); assert.ok(!mayRead(V("s", "state"), undefined, at));
});

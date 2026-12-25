// Which columns limit a figure from Superset (data.limitedBy) decides who may read it, so it has to stay exactly as the bridge gave it.
import assert from "node:assert/strict"; import { test } from "node:test";
import { fromModel, update } from "../src/superset/draft.ts";
import { cleanSpec } from "../../../services/share/store.mjs";

const part = (id, limitedBy, v = 5) => ({ id, title: id, show: "kpi", query: null, answerable: false, data: { columns: [{ key: "m", label: "M", kind: "measure" }], rows: [[v]], ...(limitedBy === undefined ? {} : { limitedBy }) } });
const model = (...sections) => ({ modelVersion: "1.0", title: "Board", filters: [], sections, measures: [], provenance: { source: { ref: { dashboard: 9 }, changedAt: "1" }, readAt: "2026-12-24T10:00:00Z" }, links: [], draft: { id: "d1", person: "HCMDEMO.supervisor" } });
let n = 0; const uid = () => `n${++n}`, make = (...s) => fromModel(model(...s), "HCMDEMO:x"), of = (spec, id) => spec.sections.find((s) => s.origin === id).data;
const cases = { some: ["campaign", "community"], unplaced: ["campaign", null], none: [] };

test("the columns come over as given: names, null for one nobody could place, and the empty list", () => {
  const s = make(...Object.entries(cases).map(([k, v]) => part(k, v)));
  for (const [k, v] of Object.entries(cases)) assert.deepEqual(of(s, k).limitedBy, v);
});
test("not known stays not known: never filled in, also for a wrong shape", () => {
  const s = make(part("old"), part("odd", "community"));
  for (const k of ["old", "odd"]) assert.ok(!("limitedBy" in of(s, k)));
});
test("saving, copying and reading again keep them", () => {
  const s = make(...Object.entries(cases).map(([k, v]) => part(k, v))), again = cleanSpec(JSON.parse(JSON.stringify(s)), { tenant: "HCMDEMO" });
  for (const [k, v] of Object.entries(cases)) assert.deepEqual(of(again, k).limitedBy, v);
});
test("an update takes the new columns, also when the figure is the same and the words are the person's own", () => {
  const now = make(part("a", ["campaign"]), part("b", ["campaign", "community"])); now.sections[0].title = "My own title";
  const { spec } = update(now, make(part("a", ["campaign", "community"]), part("b"), part("c", [null])), uid);
  assert.equal(spec.sections[0].title, "My own title"); assert.deepEqual(of(spec, "a").limitedBy, ["campaign", "community"]);
  assert.ok(!("limitedBy" in of(spec, "b")), "an old answer must not stay beside new figures"); assert.deepEqual(of(spec, "c").limitedBy, [null]);
});

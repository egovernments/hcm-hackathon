// A list that is rightly empty says the shared sentence. Expected words come from the shared list itself, so page and files can't drift apart.
import { test } from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { rightly, some } from "../server/none.mjs"; import { partList } from "../src/read/html.mjs";
const L = JSON.parse(readFileSync(new URL("../../../services/export/empty-lists.json", import.meta.url), "utf8")), ofThem = (value, more = [], op = "in") => ({ kind: "breakdown", dimension: "facility", measure: "records", sort: "asc", limit: 10, sortBy: "x", filters: [{ dimension: "performance_status", op, value }, ...more] });
test("each set of statuses has the shared words, in any order; others are named", () => {
  for (const w of L.words) assert.equal(rightly(ofThem([...w.values].reverse()), "ward").say, w.say.replace("{place}", "ward"));
  assert.equal(rightly(ofThem("Low", [], "eq"), "health facility").say, L.other.replace("{place}", "health facility").replace("{values}", "low"));
});
test("it asks the same without the status, and keeps every other filter", () => {
  const lga = { dimension: "lga", op: "eq", value: "Belepim" }; assert.deepEqual(rightly(ofThem(["Low"], [lga]), "ward").ask, { kind: "breakdown", dimension: "facility", measure: "records", sort: "desc", limit: 2, filters: [lga] });
  assert.equal(some([{ value: 0 }, { value: null }]), false); assert.equal(some([{ value: 3 }]), true);
});
test("not for a list without a status, a report limited to one as well, or another kind", () => {
  assert.equal(rightly({ ...ofThem(["Low"]), filters: [] }, "ward"), null); assert.equal(rightly(ofThem(["Low"], [{ dimension: "day_status", op: "eq", value: "Low" }]), "ward"), null); assert.equal(rightly({ ...ofThem(["Low"]), kind: "value" }, "ward"), null); assert.equal(rightly(ofThem(["Low"], [], "ne"), "ward"), null);
});
test("the reading page shows the sentence, a partner's version doesn't", () => {
  const s = [{ title: "Health facilities to look at", query: ofThem(["Low"]) }], res = [{ ok: true, none: "None. No ward here is low.", data: { rows: [] } }], o = { labels: new Map(), formats: new Map() };
  assert.match(partList(s, res, o).join(""), /None\. No ward here is low\./); assert.doesNotMatch(partList(s, res, { ...o, partner: true }).join(""), /None\. No ward/);
});

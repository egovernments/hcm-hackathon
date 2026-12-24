// The page names the area a report is about, so that a district's report isn't taken for the whole state.
import assert from "node:assert/strict"; import test from "node:test"; import { areaOf, placeFor } from "../server/setup/places.mjs";
const part = (...at) => ({ query: { kind: "value", filters: [{ dimension: "campaign", op: "eq", value: "c" }, ...at.map((value, i) => ({ dimension: ["state", "lga", "ward"][i], op: "eq", value }))] } });
test("the lowest level every part is limited to", () => { assert.equal(areaOf({ sections: [part("S", "D"), { show: "text", text: "words" }, part("S", "D")] }), "D"); });
test("no place is all areas", () => { assert.equal(areaOf({ sections: [part(), part()] }), ""); });
test("parts about different places: nothing is said", () => { assert.equal(areaOf({ sections: [part("S", "D"), part("S")] }), null); assert.equal(areaOf({ sections: [] }), null); });
test("somebody with one district never reads that a report is about all areas", () => {
  const all = { sections: [part(), part()] }, one = { area: { code: "S|D", label: "D" } }; assert.equal(placeFor(all, one), "D"); assert.equal(placeFor(all, { area: { code: "S|D" } }), "D");
  assert.equal(placeFor(all, { area: { code: "*", label: "All areas" } }), ""); assert.equal(placeFor({ sections: [part("S", "D"), part("S")] }, one), null);
});

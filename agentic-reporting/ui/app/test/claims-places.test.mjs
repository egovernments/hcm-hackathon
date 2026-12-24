// What the sentence checker is told about a list of places, and what it then says about "3 of 9 districts".
import { test } from "node:test"; import assert from "node:assert/strict";
import { check } from "../../shared/claims/claims.ts"; import { placesOf } from "../src/claims/places.ts";
const three = [["Kelo", .81], ["Bruen", .9], ["Dova", .97]], at = (dimension, value, op = "eq") => ({ dimension, op, value });
const ask = (q = {}, limits = [], r = {}, s = {}) => placesOf({ query: { kind: "breakdown", dimension: "lga", ...q }, ...s }, limits, { rows: three, ...r }, 1, "LGA or district");
test("a whole list of places names its kind", () => { assert.equal(ask().kind, "LGA or district"); assert.equal(ask({}, [at("campaign", "SMC 2026"), at("cycle", ["1", "2"], "in"), at("state", "Zemebodor")]).kind, "LGA or district"); });
test("a list with something left out doesn't", () => {
  for (const [why, a] of Object.entries({ "cut short": [{ limit: 3 }], "limited to some of them": [{}, [at("lga", ["Kelo", "Bruen"], "in")]], "limited by a result": [{}, [at("lga_status", "Low")]], "a gap": [{}, [], { rows: [...three, ["Sarn", null]] }],
    "places without records": [{}, [], { silent: ["Sarn"] }], "places with few records": [{}, [], { low: ["Sarn"] }], "zeros dropped": [{}, [], {}, { dropZeros: true }], "a comparison": [{ compare: "previous_period" }], "two dimensions": [{ by: "cycle" }], "not places": [{ dimension: "cycle" }] })) assert.equal(ask(...a).kind, undefined, why);
  assert.equal(placesOf({ query: { kind: "breakdown", dimension: "ward" } }, [], { rows: Array.from({ length: 12 }, (_, i) => ["W" + i, .5]) }, 1, "Ward").kind, undefined, "twelve rows without a limit of its own: there may be more");
});
test("a list inside one place names that place, the nearest one", () => {
  assert.equal(ask({ dimension: "ward" }, [at("state", "Zemebodor"), at("lga", ["Kelo"], "in")]).within, "Kelo"); assert.equal(ask({ dimension: "ward" }, [at("lga", ["Kelo", "Bruen"], "in")]).within, undefined); assert.equal(ask({ dimension: "ward" }, [at("lga", "Kelo", "neq")]).within, undefined);
});
test("counted sentences: right ones agree, wrong ones don't pass, and without the whole list nothing is called wrong", () => {
  const facts = (o) => { const figures = three.map(([place, value]) => ({ part: "a", partTitle: "", measure: "target_achievement", label: "Target achievement", value, percent: true, shown: `${(value * 100).toFixed(1)}%`, place, ofTarget: true, ...o })); return { area: ["Zemebodor"], lines: [.7, .95], trends: [], figures, spreads: [{ measure: "target_achievement", part: "a", label: "Target achievement", by: "LGA or district", low: figures[0], high: figures[2], adds: false }] }; };
  const says = (t, f) => check(t, f).sentences.map((v) => v.result).join(), known = facts(ask()), part = facts({});
  assert.equal(says("1 of 3 districts reached 95% of its target or more.", known), "agrees"); assert.equal(says("Kelo is the lowest of 3 districts, at 81.0% of its target.", known), "agrees");
  for (const t of ["2 of 3 districts reached 95% of their target or more.", "1 of 4 districts reached 95% of its target or more.", "Kelo is the lowest of 4 districts, at 81.0% of its target.", "Bruen is the second lowest, at 90.0% of its target."]) assert.notEqual(says(t, known), "agrees", t);
  for (const t of ["1 of 3 districts reached 95% of its target or more.", "Kelo is the lowest of 9 districts, at 81.0% of its target."]) assert.deepEqual(check(t, part).issues, [], t);
});

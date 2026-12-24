// A district or state has no records of its own. It must not read as if nobody had reported when places below it have, and nothing is added up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { verdict } from "../handle.mjs";
import { factsFor } from "../facts.mjs";
import { fill, shown } from "../texts.mjs";
import { BELOZU, PLUARAMBO, TRIAVIZU, world } from "./world.mjs";

const BELEPIM = "Zemebodor/Belepim", STATE = "Zemebodor";
test("counted for the same figure, over the places directly below; never a total", async () => {
  const w = world(), of = (name, place, more) => w.gate.fact(name, { place, ...more });
  assert.deepEqual([of("stock.balance", BELEPIM).below, of("stock.balance", BELEPIM).reason], [{ reported: 0, of: 2 }, "No figure for Belepim itself, and no current one from the places below it."]);
  w.balance(12); await w.rest(); const one = of("stock.balance", BELEPIM);
  assert.equal(one.value, null, "nothing is added up"); assert.deepEqual(one.below, { reported: 1, of: 2 }); assert.equal(one.reason, "No figure for Belepim itself. 1 of the 2 places directly below it has a current one.");
  w.balance(7, { place: TRIAVIZU }); await w.rest(); assert.equal(of("stock.balance", BELEPIM).reason, "No figure for Belepim itself. 2 of the 2 places directly below it have a current one.");
  assert.deepEqual(of("stock.balance", STATE).below, { reported: 1, of: 2 }, "a state counts its districts, through the places below them");
  w.balance(3, { place: PLUARAMBO }); await w.rest(); assert.deepEqual(of("stock.balance", STATE).below, { reported: 2, of: 2 });
  assert.deepEqual(of("refusals.today", BELEPIM).below, { reported: 0, of: 2 }, "another figure has a count of its own");
});
test("places with only older figures aren't said to have reported nothing", async () => {
  const w = world(); w.balance(12); await w.rest(); const f = w.gate.fact("stock.balance", { place: BELEPIM, at: "2026-07-17T09:00:00Z" });
  assert.equal(w.gate.fact("stock.balance", { place: BELOZU, at: "2026-07-17T09:00:00Z" }).reason, "The last value is too old."); assert.deepEqual([f.below, f.reason], [{ reported: 0, of: 2 }, "No figure for Belepim itself, and no current one from the places below it."]);
});
test("the lowest places keep their sentence, and a value of its own counts", async () => {
  const w = world(), f = w.gate.fact("stock.balance", { place: BELOZU }); assert.deepEqual([f.reason, f.below], ["Nobody has told us.", undefined]);
  w.balance(40, { place: BELEPIM }); await w.rest(); const own = w.gate.fact("stock.balance", { place: BELEPIM }); assert.deepEqual([own.value, own.below, own.reason], [40, undefined, undefined]);
});
test("the count is only for people who may see the places below", async () => {
  const w = world(); w.balance(12); await w.rest(); const f = w.gate.fact("stock.balance", { place: BELEPIM });
  for (const area of ["*", STATE, BELEPIM]) assert.deepEqual(factsFor(area, [f])[0].below, { reported: 1, of: 2 }, area);
  for (const area of [BELOZU, TRIAVIZU, "Zemebodor/Kelodor", "Kelerizu", undefined]) { const g = factsFor(area, [f])[0]; assert.deepEqual([g.below, g.reason, g.value], [undefined, "No figure for Belepim itself.", null], `${area}`); }
  // A rule may look at the district because of an event further down. That event is read by people of the place itself.
  const kept = w.gate.fact("stock.balance", { place: BELEPIM, kept_at: BELOZU }); assert.deepEqual([kept.below, kept.reason], [undefined, "No figure for Belepim itself."]);
  const asked = []; const ctx = { facts: { fact: (name, o) => (asked.push(o), w.gate.fact(name, o)) }, placeOf: () => BELEPIM };
  const v = verdict(ctx, { actions: [], check: [{ fact: "stock.balance", for: "event.district", is: "<", value: 5 }] }, { place: BELOZU, event: { chain: "c", data: {} } });
  assert.equal(asked[0].kept_at, BELOZU); assert.doesNotMatch(JSON.stringify(v), /directly below|reported/);
});
test("a rule's own text says the same, and writes a share by the shared rule", async () => {
  const w = world(); w.balance(12); await w.rest(); const f = w.gate.fact("stock.balance", { place: BELEPIM });
  assert.equal(shown(f), "not known (1 of the 2 places directly below has a current one)"); assert.equal(shown(factsFor(BELOZU, [f])[0]), "not known"); assert.equal(shown({ value: 95, unit: "percent" }), "95.0%");
  assert.match(fill("Stock: {fact:stock.balance}", { place: BELEPIM, at: f.as_of, facts: [f], timeZone: "UTC" }), /1 of the 2 places/);
});

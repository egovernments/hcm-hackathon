// Beside a figure that isn't known stands the true reason. "Nobody has told us." only if no record of that kind has come from the place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { factLines } from "../../agents/prompt.mjs";
import { BELOZU, people, TRIAVIZU, world } from "./world.mjs";

const TOLD = "Nobody has told us.", setup = (targets) => { const w = world({ targets }); return { w, why: (name, place = BELOZU) => { const f = w.gate.fact(name, { place }); return f.value === null ? f.reason : f.value; } }; };
const doses = (w, more) => w.add("delivery.recorded_batch", { count: 50, unit: "doses" }, more);
test("without any record nobody has told us, for every figure from records", async () => {
  const { why } = setup(); for (const f of ["stock.balance", "stock.last_received", "sync.up_today", "sync.last_up", "sync.hours_since_up", "refusals.today", "side_effects.today", "coverage.today", "coverage.campaign"]) assert.equal(why(f), TOLD, f);
});
test("refusals: a report without a number, a number, and none today", async () => {
  const { w, why } = setup(); w.add("refusal.reported", { text: "Families refuse" }, { trust: "untrusted" }); await w.rest(); assert.equal(why("refusals.today"), "Refusals were reported today, but without a number.");
  assert.equal(why("refusals.today", TRIAVIZU), TOLD, "another place is told nothing about it");
  w.add("refusal.reported", { count: 3 }); await w.rest(); assert.equal(why("refusals.today"), 3); await w.later(24); assert.equal(why("refusals.today"), "No refusals reported today.");
});
test("records, side effects and deliveries of earlier days only", async () => {
  const { w, why } = setup({ [BELOZU]: { day: 100, campaign: 1000 } }); w.add("sync.up", { count: 5 }); w.add("side_effect.reported", { text: "A child vomited" }, { trust: "untrusted" }); doses(w); await w.rest(); assert.deepEqual(["sync.up_today", "side_effects.today", "coverage.today"].map((f) => why(f)), [5, 1, 50]);
  await w.later(24); assert.deepEqual(["sync.up_today", "side_effects.today", "coverage.today"].map((f) => why(f)), ["No records received today.", "No side effects reported today.", "No deliveries recorded today."]); assert.equal(why("coverage.campaign"), 5);
});
test("deliveries without a target, and with only one of the two targets", async () => {
  const none = setup(); doses(none.w); await none.w.rest(); assert.deepEqual(["coverage.today", "coverage.campaign"].map((f) => none.why(f)), ["No daily target is set for this place.", "No campaign target is set for this place."]);
  const one = setup({ [BELOZU]: { campaign: 1000 } }); doses(one.w); await one.w.rest(); assert.deepEqual([one.why("coverage.today"), one.why("coverage.campaign")], ["No daily target is set for this place.", 5]);
});
test("a delivery without a number doesn't read as a missing target", async () => {
  const { w, why } = setup({ [BELOZU]: { day: 100, campaign: 1000 } }), both = () => ["coverage.today", "coverage.campaign"].map((f) => why(f)); doses(w); w.add("delivery.recorded_batch", { unit: "doses" }); await w.rest();
  assert.deepEqual(both(), ["Deliveries were recorded today, but not all with a number.", "Deliveries were recorded, but not all with a number."]);
  const none = setup(); none.w.add("delivery.recorded_batch", { unit: "doses" }); await none.w.rest(); assert.deepEqual(["coverage.today", "coverage.campaign"].map((f) => none.why(f)), ["No daily target is set for this place.", "No campaign target is set for this place."]);
});
test("syncs that brought nothing, and a figure that is too old", async () => {
  const { w, why } = setup(); w.add("sync.up", { count: 0 }); await w.rest(); assert.equal(why("sync.last_up"), "No records have arrived from this place so far."); assert.equal(why("sync.up_today"), 0);
  w.balance(12); await w.rest(); await w.later(72); assert.equal(why("stock.balance"), "The last value is too old.");
});
test("the model hears none of these reasons", () => {
  const { w } = setup(); w.add("refusal.reported", { text: "Families refuse" }, { trust: "untrusted" }); assert.equal(factLines({ "refusals.today": w.gate.fact("refusals.today", { place: BELOZU }) }), "- refusals.today: not known, for Zemebodor/Belepim/Belozu");
});
test("a reason is only for people who may see that place", async () => {
  const { w } = setup(); w.add("refusal.reported", { count: 3 }); doses(w); await w.rest(); await w.later(24); const of = (name, o) => w.gate.fact(name, { place: BELOZU, ...o }).reason;
  for (const who of [people.national, people.state, people.district, people.supervisor]) assert.deepEqual([of("refusals.today", { who }), of("coverage.campaign", { who })], ["No refusals reported today.", "No campaign target is set for this place."], who.id);
  for (const who of [people.other]) assert.deepEqual([of("refusals.today", { who }), of("coverage.campaign", { who })], ["The place is outside the area.", "The place is outside the area."], who.id);
  // Kept with an event that people without this place may read: the old sentence, and nothing about what came or what is missing.
  for (const kept_at of [TRIAVIZU, "Zemebodor/Kelodor", "Kelerizu"]) assert.deepEqual([of("refusals.today", { kept_at }), of("coverage.campaign", { kept_at })], [TOLD, TOLD], kept_at);
  for (const kept_at of ["Zemebodor/Belepim", "Zemebodor"]) assert.deepEqual([of("refusals.today", { kept_at }), of("coverage.campaign", { kept_at })], ["No refusals reported today.", "No campaign target is set for this place."], kept_at);
});

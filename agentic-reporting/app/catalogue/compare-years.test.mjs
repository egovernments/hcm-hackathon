import assert from "node:assert/strict";
import { it } from "node:test";
import { compareYears as f, compareQueries, fromAnswers, perUserDay } from "./compare-years.mjs";
const N = { year: 2026, coverage: 0.47, target: 1000, days: 10, users: 24 }, P = { year: 2025, coverage: 0.41, target: 1000, days: 8, users: 18 }, base = { place: "X", day: 3, now: N, then: P, madeUp: false };
it("the expert's sentence", () => assert.equal(f(base).sentence, "By day 3, bed net coverage in X had reached 41% in 2025 and 47% in 2026. In 2026 there were 24 field users assigned instead of 18, and 10 days instead of 8."));
it("only what differs, and never as the cause", () => {
  const same = { ...P, days: 10, users: 24 }; assert.equal(f({ ...base, then: same }).sentence, "By day 3, bed net coverage in X had reached 41% in 2025 and 47% in 2026.");
  assert.match(f({ ...base, then: { ...same, target: 880 } }).sentence, /In 2026 there was a target of 1,000 instead of 880\.$/); assert.ok(!/because|due to|caused|so /i.test(f(base).sentence)); assert.match(f({ ...base, then: { ...same, coverage: 0.471 } }).sentence, /47% in both 2025 and 2026\.$/);
});
it("the earlier campaign had ended", () => assert.match(f({ ...base, day: 9 }).sentence, /had already ended, after 8 days, at 41%/));
it("none, or no figures yet, or unknown plan", () => { assert.equal(f({ ...base, then: null }).sentence, "There is no earlier campaign for X to compare with."); assert.equal(f({ ...base, now: null }).known, false); assert.ok(!/field users/.test(f({ ...base, now: { ...N, users: undefined } }).sentence)); });
it("made up is said", () => assert.match(f({ ...base, madeUp: true }).sentence, /2025 figures are made up/));
it("the same day on both sides, and the planned number of people", () => { const q = compareQueries("Bed nets 2026", 3); for (const k of ["now", "then"]) assert.ok(q[k].filters.some((x) => x.value === "Day 03")); assert.equal(q.plan.measure, "field_users_planned"); assert.ok(!JSON.stringify(q).includes("active")); });
it("per field user and day", () => assert.deepEqual(perUserDay({ target: 1000, users: 10, days: 10, coverage: 0.3 }, 3), { needed: 10, achieved: 10 }));
it("answers", () => { const r = fromAnswers({ now: { value: 0.2, values: { target_nets_whole: 5 } }, plan: { value: 3, values: { planned_days: 10 } }, thenEnd: { value: 0.9, values: { past_target_nets_whole: 5, past_planned_days: 2, past_field_users_planned: 3 } } }, { year: 2026, thenYear: 2025 }); assert.equal(r.then.coverage, 0.9); assert.equal(r.now.users, 3); assert.equal(fromAnswers({ now: { value: 1 } }, {}).then, null); });

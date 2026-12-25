// The written-conclusion rules on their own: node --test test/claims.test.mjs
import { test } from "node:test"; import assert from "node:assert/strict";
import { applyFix, check, draft, numbersIn } from "../claims.ts";
const f = (measure, label, value, percent, o = {}) => ({ part: measure, partTitle: label, measure, label, value, percent, shown: percent ? (value * 100).toFixed(1) + "%" : value.toLocaleString("en-GB"), place: "", ...o });
const head = f("cov", "Target achievement", .8152, true, { ofTarget: true, headline: true }), c1 = f("cov", "Target achievement", .84, true, { ofTarget: true, period: "cycle 1" }), c3 = f("cov", "Target achievement", .77, true, { ofTarget: true, period: "cycle 3" });
const lo = f("cov", "Target achievement", .689, true, { ofTarget: true, place: "Galeridor" }), hi = f("cov", "Target achievement", 1.02, true, { ofTarget: true, place: "Tovuvek" }), r1 = f("ref", "Refused visits", .02, true, { period: "cycle 1" }), r3 = f("ref", "Refused visits", .035, true, { period: "cycle 3" });
const facts = { figures: [head, f("treated", "Treated", 20055, false, { headline: true }), f("target_day", "Daily target", 24600, false, { period: "the latest day" }), c1, c3, lo, hi, r1, r3], lines: [.7, .95],
  trends: [{ part: "t", partTitle: "", measure: "cov", label: "Target achievement", from: c1, to: c3, lowIsGood: false }, { part: "r", partTitle: "", measure: "ref", label: "Refused visits", from: r1, to: r3, lowIsGood: true }], spreads: [{ measure: "cov", part: "cov", label: "Target achievement", by: "Health facility", low: lo, high: hi, adds: false }] };
const kinds = (t, x = facts) => check(t, x).issues.map((i) => i.kind), fixed = (t) => { const i = check(t, facts).issues.find((i) => i.fix); return i ? applyFix(t, i.fix) : t; };
test("the daily report's sentence: 81.5% did not surpass the target", () => { const t = "Coverage of 81.5% surpassed the target."; assert.deepEqual(kinds(t), ["target"]); assert.equal(fixed(t), "Coverage of 81.5% fell short of the target."); assert.deepEqual(kinds(fixed(t)), []); });
test("the daily report's target: a day's figure is not the overall one", () => assert.deepEqual(kinds("The overall target was 24,600."), ["period"]));
test("true words pass", () => { for (const t of ["Coverage of 81.5% did not reach the target.", "Tovuvek exceeded the target at 102%.", "Target achievement fell from 84% to 77%.", "Refused visits worsened from 2% to 3.5%.", "We should exceed the target next time.", "Galeridor is at 68.9%, 31.1 points below the target.", "Two facilities are under 70%."]) assert.deepEqual(kinds(t), [], t); });
test("wrong words are caught", () => { assert.deepEqual(kinds("Target achievement improved from 84% to 77%."), ["direction"]); assert.deepEqual(kinds("Refused visits improved."), ["direction"]); assert.deepEqual(kinds("Target achievement rose over the campaign."), ["direction"]); assert.deepEqual(kinds("The team exceeded the target."), ["target"]); assert.deepEqual(kinds("20,055 children were treated, above the target of 24,600."), ["target"]); assert.deepEqual(kinds("Tovuvek missed the target."), ["target"]); });
test("a number that isn't there, with the closest one", () => { const t = "Target achievement was 82.5%."; assert.deepEqual(kinds(t), ["number"]); assert.equal(fixed(t), "Target achievement was 81.5%."); });
test("a right number on the wrong place", () => { const t = "Galeridor reached 102%."; assert.deepEqual(kinds(t), ["place"]); assert.equal(fixed(t), "Galeridor reached 69%."); });
test("dates, cycles, codes and lists are not claims", () => assert.deepEqual(numbersIn("1. In SMC 2026, cycle 2, day 1 of 4 (31 Aug 2026, 17:00), CDD-0412 worked for 3 days.\n2) See the 2nd round.").map((n) => n.said), []));
test("the draft passes its own check", () => { const d = draft(facts); assert.match(d, /81\.5%\*\*, 18\.5 points below/); assert.match(d, /fell from 84\.0% in cycle 1 to 77\.0% in cycle 3/); assert.deepEqual(check(d, facts).issues, []); assert.ok(check(d, facts).matches.length >= 7); });

/* Rule by rule: what must fail and what must pass. */
const day = f("cov_day", "Coverage of the day's target", .815, true, { ofTarget: true, headline: true }), far = f("cov_far", "Coverage of the whole campaign's target so far", .204, true, { ofTarget: true, headline: true });
const og = f("cov_day", "Coverage of the day's target", .924, true, { ofTarget: true, place: "Ovelu" }), an = f("cov_day", "Coverage of the day's target", .62, true, { ofTarget: true, place: "Avélo" });
const daily = { figures: [day, far, f("target_day", "Day's target", 24600, false, { headline: true }), f("sync17", "Phones synced by 17:00", 412, false, { headline: true }), og, an], trends: [], lines: [.7, .95], spreads: [{ measure: "cov_day", part: "cov_day", label: "Coverage of the day's target", by: "District", low: an, high: og, adds: false }] };
const rows = [[1, "target", "Coverage of 81.5% surpassed the target.", "81.5% of the day's target was reached, 18.5 points short."], [2, "period", "The overall target of 24,600.", "The day's target of 24,600."], [3, "measure", "Coverage of the whole campaign's target so far is 81.5%.", "Coverage of the whole campaign's target so far is 20.4%."],
  [4, "number", "About 25,000 children were targeted.", "24,600 children were targeted for the day."], [5, "number", "Synced by 17:00: 398.", "Synced by 17:00: 412."], [6, "cutoff", "412 phones synced.", "412 phones synced by 17:00."], [7, "compare", "Better than yesterday.", "This is the first day, so there is nothing to compare with yet."],
  [11, "band", "81.5% of the day's target was reached (Low).", "81.5% of the day's target was reached (Moderate)."], [11, "band", "81.5% of the day's target was reached (High).", "81.5% of the day's target was reached."], [8, "rank", "Ovelu was lowest.", "Avélo was lowest, with 62%, and Ovelu highest, with 92.4%."], [9, "name", "Ovelu and ovelu both need support.", "Ovelu needs support."], [10, "unknown", "Unknown had low coverage.", "Some records did not say where they were made. They count in the total but in no LGA."], [11, "band", "92.4%, a high result.", "92.4%, a moderate result."],
  [13, "cause", "Coverage was low because of rain.", "Coverage was low. Check phone syncs first."], [14, "missing", "All issues were resolved.", "Issue status is not recorded yet."]];
for (const [n, kind, bad, good] of rows) test(`rule ${n}: ${bad}`, () => { assert.ok(kinds(bad, daily).includes(kind), JSON.stringify(check(bad, daily).issues)); assert.deepEqual(check(good, daily).issues, [], good); });
test("the whole conclusion fails 1, 2 and 3; the corrected one passes", () => {
  const i = check("The campaign surpassed its overall target of 24,600, with cumulative coverage of 81.5%.", daily).issues; assert.deepEqual(i.map((x) => x.said), ["surpassed", "overall", "cumulative"], JSON.stringify(i));
  assert.deepEqual(check("On Day 1 of 4, 81.5% of the day's target of 24,600 was reached. That is 20.4% of the whole campaign's target so far.", daily).issues, []);
});

import { A, B, D, facts as seen, given, givenTrue } from "./claims.unseen.mjs";
const silent = (t) => check(t, seen).sentences.every((v) => v.result === "agrees" || v.result === "plain");
test("no false sentence passes in silence", () => assert.deepEqual([...given, ...A.bad, ...B.bad, ...D.bad].filter(silent), []));
test("no true sentence is called wrong", () => assert.deepEqual([...givenTrue, ...A.good, ...B.good, ...D.good].filter((t) => check(t, seen).issues.length), []));
test("the draft agrees with every figure it uses", () => { for (const x of [facts, daily, seen]) { const d = draft(x); assert.ok(d); assert.ok(check(d + "\n\n*Figures as of 31 Aug 2026. They don't update by themselves.*", x).sentences.every((v) => v.result === "agrees" || v.result === "plain"), JSON.stringify(check(d, x).sentences)); } });
test("how many places there are, or a second place, is never passed in silence", () => {
  const says = (t) => check(t, facts).sentences.map((v) => v.result).join(); assert.equal(says("Galeridor is the lowest, at 68.9% of its target."), "agrees");
  for (const t of ["Galeridor is the lowest of 4 districts, at 68.9% of its target.", "Tovuvek is the highest of 7 districts, at 102.0% of its target.", "Galeridor is the second lowest, at 68.9% of its target.", "Galeridor is the 3rd-lowest district, at 68.9% of its target."]) assert.equal(says(t), "unchecked", t);
  assert.deepEqual(numbersIn("The lowest 3 wards and the top 5."), []);
});
test("what can't be proven here is not checked, never called wrong", () => {
  const says = (t) => check(t, facts).sentences.map((v) => v.result).join(); // nothing says that these two places are all there are
  for (const t of ["1 of 3 districts reached 95% of its target or more.", "None of the 9 districts ended under 70% of their target.", "Tovuvek is the second lowest, at 102.0% of its target.", "Galeridor is the second highest, at 68.9% of its target."]) assert.equal(says(t), "unchecked", t);
});
test("a share is right as the reports write it, and the correction offers that spelling", () => {
  const cov = { figures: [{ ...head, value: .6996, shown: "69.9%" }], lines: [.7, .95], trends: [], spreads: [] }, wrong = (t) => check(t, cov).issues.filter((i) => i.kind === "number");
  for (const t of ["69.9%", "70%"]) assert.equal(wrong(`Target achievement was ${t}.`).length, 0, t);
  const [i] = wrong("Target achievement was 69.8%."); assert.match(JSON.stringify(i), /69\.9%/); assert.doesNotMatch(JSON.stringify(i), /70\.0%/); // the old copy offered 70.0%, over a limit nobody reached
});
test("the share missed is written by the same rule", () => {
  const cov = { figures: [{ ...head, value: .3004, shown: "30.0%" }], lines: [.7, .95], trends: [], spreads: [] }, said = (t) => check(t, cov).issues.map((i) => i.why + (i.fix?.text ?? "")).join(" ");
  assert.equal(said("69.9% of the target was missed."), ""); assert.match(said("30.0% of the target was missed."), /69\.9%/); assert.doesNotMatch(said("30.0% of the target was missed."), /70/);
});

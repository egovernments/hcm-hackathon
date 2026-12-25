// node --test anomalies.test.mjs
import assert from "node:assert/strict";
import { it } from "node:test";
import { anomalySentence as full } from "./anomalies.mjs";
import src from "./source/anomalies.mjs";
const R = src["campaign-review"][0].sentence, D = src["daily-progress"][0].sentence, KEY = { "Too fast": "rounds_too_fast", "Outside working hours": "rounds_outside_hours", "No location": "rounds_no_location", "Same place": "rounds_one_spot" }, row = (value, checked) => ({ value, values: { distributor_rounds: checked } }), g = (group, value) => [KEY[group], value];
const say = (s, r, list) => (list ? full(s, { ...r, values: { ...r.values, ...Object.fromEntries(list) } }) : full(s, r));
it("the sentence", () => {
  assert.equal(say(R, row(86, 2608), [g("Too fast", 75), g("Outside working hours", 8), g("No location", 4)]), "86 of 2,608 rounds (3.3%) are worth checking; most were too fast.");
  assert.equal(say(R, row(7, 318), [g("Too fast", 3), g("Same place", 4)]), "7 of 318 rounds (2.2%) are worth checking; most were too many at one spot.");
  assert.equal(say(R, row(1, 40), [g("No location", 1)]), "1 of 40 rounds (2.5%) is worth checking: without a location.");
  assert.equal(say(R, row(0, 40)), "None of 40 rounds is worth checking."); assert.equal(say(R, undefined), "No rounds to check here.");
  assert.equal(say(R, row(4, 40), [g("Too fast", 2), g("No location", 2)]), "4 of 40 rounds (10%) are worth checking, for more than one reason.");
  assert.equal(say(D, { value: 5, values: { distributor_days_checked: 700, days_too_fast: 2, days_no_location: 1, days_one_spot: 1, days_outside_hours: 1 } }), "5 of 700 distributor days (0.7%) are worth checking; the most common reason was too fast.");
});
it("no codes, no homes, nothing a partner could read as plain text", () => {
  for (const s of [...src["daily-progress"], ...src["campaign-review"]]) {
    const t = JSON.stringify(s); assert.ok(!/"(distributor|team|sop_\w+|finding_reason|visit_id)"/.test(t), s.title); assert.ok(s.query?.kind && s.show !== "text", s.title); assert.ok(["dates", "cycle", "none"].includes(s.over));
    if (s.query.kind === "points") assert.equal(s.query.entity, "facility_cycles"); assert.ok(!/fraud|cheat|fake|violation|guilty/i.test(t));
  }
});
it("a replayed daily report says which days each part covers", () => { for (const s of src["daily-progress"]) assert.ok(["day", "to date", "cycle"].includes(s.replay), s.title); });
it("one block: the caution once, the sentence first, five places at most", () => { for (const k of ["daily-progress", "campaign-review"]) { const l = src[k]; assert.equal(l.filter((s) => /never proof/.test(s.note)).length, 1); assert.ok(l[0].sentence); assert.equal(l[1].query.limit, 5); assert.equal(new Set(l.map((s) => s.part)).size, 1); } });

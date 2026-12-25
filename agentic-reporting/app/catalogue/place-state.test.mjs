import assert from "node:assert/strict";
import { it } from "node:test";
import { FIRST, STATES, placeState as f, together } from "./place-state.mjs";
const S = "2026-08-27", on = "2026-08-31", k = { records: 0, startDate: S, loginsKnown: true }, s = (p, a = on) => f(p, a).state;
it("each state", () => {
  assert.equal(s({ ...k, records: 3 }), "data"); assert.equal(s({ ...k, firstLogin: "2026-08-27" }), "silent"); assert.equal(s(k), "waiting");
  const p = f({ ...k, movedTo: "2026-09-05" }, on); assert.equal(p.state, "postponed"); assert.match(p.sentence, /5 September 2026/); assert.equal(p.newDate, "2026-09-05");
  assert.deepEqual(Object.keys(STATES).sort(), [...FIRST].sort()); assert.equal(FIRST[0], "silent");
});
it("no login information is never 'not started'", () => { for (const p of [{ ...k, loginsKnown: false }, { records: 0, startDate: S }, { records: 0 }, { ...k, movedTo: S, loginsKnown: undefined }]) { const r = f(p, on); assert.equal(r.state, "unknown"); assert.ok(!/not started/i.test(r.sentence)); } });
it("a login beats a moved date, and records beat everything", () => { assert.equal(s({ ...k, movedTo: "2026-09-05", firstLogin: S }), "silent"); assert.equal(s({ records: 1, movedTo: "2026-09-05" }), "data"); });
it("the reader's date decides", () => { assert.equal(s({ ...k, firstLogin: "2026-08-30" }, "2026-08-28"), "waiting"); assert.equal(s({ ...k, movedTo: "2026-08-29" }, "2026-08-28"), "postponed"); assert.equal(s({ ...k, movedTo: "2026-08-29" }), "waiting"); assert.equal(s(k, "2026-08-20"), "later"); });
it("places together", () => {
  assert.equal(s(together([k, { ...k, firstLogin: S }])), "silent"); assert.equal(s(together([k, { ...k, movedTo: "2026-09-05" }])), "waiting"); assert.equal(s(together([{ ...k, movedTo: "2026-09-06" }, { ...k, movedTo: "2026-09-05" }])), "postponed");
  assert.equal(s(together([k, { records: 0, startDate: S }])), "unknown"); assert.equal(s(together([])), "unknown");
});
import { coverageWhereStarted as cws } from "./place-state.mjs";
it("coverage where started", () => {
  const left = { Postponed: 2, "Not started yet, as far as we can tell": 6, "Started, with data": 900 };
  assert.deepEqual(cws({ overall: 0.8073, started: 0.8163, left }), { both: true, sentence: "80.7% of the whole target; 81.6% where the campaign has started. Left out of the second: 2 communities postponed, 6 not started.", left: "2 communities postponed, 6 not started" });
  assert.equal(cws({ overall: 0.901, started: 0.902, left }).both, false); assert.equal(cws({ overall: 0.5, started: 0.5, left: { "Started, with data": 3 } }).sentence, "");
  assert.match(cws({ overall: 0, started: null, left: { postponed: 1 } }).sentence, /1 community postponed\. The campaign has not started/);
});
it("a registered phone is not a login", () => {
  const q = { records: 0, startDate: S, phoneRegistered: true }, r = f(q, on); assert.equal(r.state, "unknown"); assert.equal(r.sentence, "A phone is registered, but no records have arrived."); assert.ok(!/start/i.test(r.sentence));
  assert.equal(s({ ...q, loginsKnown: true }), "waiting"); assert.equal(s({ ...q, movedTo: "2026-09-05" }), "postponed"); assert.equal(s({ ...q, records: 2 }), "data"); assert.equal(f(together([q, { records: 0, startDate: S }]), on).phoneRegistered, true);
});
it("sentences give the evidence, with no number of people and no sign-in date", () => {
  assert.equal(f({ ...k, firstLogin: S }, on).label, "Started, no data synced yet"); assert.equal(f({ ...k, firstLogin: S }, on).sentence, "Someone here has signed in, but no records have arrived."); assert.equal(f(k, on).sentence, "Nobody here has signed in yet, as far as we can tell.");
  for (const p of [k, { ...k, firstLogin: S }]) assert.ok(!/\d/.test(f(p, on).sentence));
});

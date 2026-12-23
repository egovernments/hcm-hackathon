// What the chat fills in beside the sections (src/fill.ts): only what this person may choose goes out, no name of a person does, and Undo takes back just that.
//   node test/fill.mjs     needs nothing running
import assert from "node:assert/strict";
import { before, filledIn, forChat, stepOf } from "../src/fill.ts";
const plan = { to: ["u-1", "role:state", "u-7"], partner: true, yes: ["x"], last: 0, when: { type: "daily", time: "07:00", endsOn: "2027-01-31" }, formats: ["pdf"] };
const d = { me: { id: "u-1", label: "Some Person" }, can: { others: true }, lastDays: ["2027-01-31"], sending: { once: true }, names: [{ key: "u-7", label: "Another Person" }],
  groups: [{ key: "role:state", label: "State programme managers" }, { key: "role:partner", label: "Partners" }, { key: "role:supervisor", label: "Field supervisors" }] };
const c = { formats: ["link", "pdf"], when: ["daily", "weekly", "once"], times: ["07:00"], last: [0, 1, 7, 30], tomorrow: "2026-12-24" };

const out = forChat(d, plan, c);
assert.deepEqual(out.to, ["me", "role:state"]); assert.equal(out.others, 1);
assert.deepEqual(out.choices.to.map((x) => x.key), ["me", "role:state", "role:supervisor"]);
assert.ok(!/Person|u-1|u-7|partner/i.test(JSON.stringify(out))); console.log("1. no person's name or id goes to the chat, and partners are no choice");
assert.deepEqual(forChat({ ...d, can: { others: false }, sending: null }, plan, c).choices.to, [{ key: "me", label: "you" }]);
assert.equal(forChat({ ...d, sending: null }, plan, c).choices.tomorrow, undefined); console.log("2. who may send only to themselves is offered only that, and a later date only where it can be sent");

const f = { to: ["me", "role:supervisor"], when: { type: "weekly", weekday: "monday", time: "07:00", endsOn: "2027-01-31" }, last: 7 }, now = filledIn(plan, f, "u-1");
assert.deepEqual(now, { ...plan, to: ["u-1", "role:supervisor", "u-7"], when: f.when, last: 7 }); console.log("3. filled in; people chosen by name, partners and formats stay");
assert.deepEqual({ ...now, formats: ["xlsx"], ...before(plan, f) }, { ...plan, formats: ["xlsx"] }); console.log("4. Undo takes back what was filled in, and not what was clicked since");
assert.deepEqual(filledIn(plan, { last: 0 }, "u-1").last, 0); assert.deepEqual(Object.keys(before(plan, { last: 0 })), ["last"]);
assert.deepEqual([stepOf(f), stepOf({ last: 0 }), stepOf({ formats: ["pdf"] })], [0, 1, 2]); console.log("5. the whole campaign counts as a choice, and the right step opens");

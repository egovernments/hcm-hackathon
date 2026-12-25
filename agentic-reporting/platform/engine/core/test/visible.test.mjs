// `joined` means two things in the log: the coordinator's list of findings, and the request that a second report has joined.
import assert from "node:assert/strict";
import test from "node:test";
import { demoPerson } from "../people.mjs";
import { makeView } from "../visible.mjs";

const BELOZU = "Zemebodor/Belepim/Belozu", strict = (id) => { if (typeof id !== "string") throw new TypeError("Provided value cannot be bound to SQLite parameter 1."); }; // as the real log does
const event = (id, type, place, data) => ({ id, type, at: "2026-07-03T06:00:00Z", recorded_at: "2026-07-03T06:00:00Z", source: "agents", stand_in: true, trust: "trusted", based_on_untrusted: false, place, campaign: "x", actor: { kind: "agent", id: "a", role: null }, cause: null, causes: [], chain: id, data });
const far = event("ev_far", "report.received", "Zemebodor/Kelodor/Pluarambo", {}), near = event("ev_near", "report.received", BELOZU, {}), all = new Map([far, near].map((e) => [e.id, e]));
const view = makeView({ log: { byId: (id) => (strict(id), all.get(id)) }, seal: { seal: (_, x) => (strict(x), Buffer.from(x).toString("hex")), open: () => null } }), label = (r) => r, show = (joined, who = "supervisor-3") => { const e = event("ev_x", "agent.answered", BELOZU, { joined }); all.set(e.id, e); return view.show(e, demoPerson(who), label).data; };

test("the coordinator's list of findings goes out as it is, whatever else `joined` holds doesn't break the page", () => {
  for (const joined of [["ev_near", "ev_far"], [], undefined, null, {}, { chain: null }, "x", 3]) assert.deepEqual(show(joined), { joined });
});
test("a joined request leads to its story; whoever may not see that place gets a stand-in id", () => {
  assert.deepEqual(show({ chain: "ev_near", request: "act_1", waiting: true }).joined, { chain: "ev_near", request: "act_1", waiting: true });
  assert.match(show({ chain: "ev_far", request: "act_1", waiting: true }).joined.chain, /^x_/); assert.equal(show({ chain: "ev_far", request: "act_1", waiting: true }, "national").joined.chain, "ev_far");
});

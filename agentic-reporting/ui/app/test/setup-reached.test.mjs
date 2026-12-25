// Who got a report that was sent once: somebody left out on purpose is named and is no failure; somebody it didn't reach is one.
import assert from "node:assert/strict"; import test from "node:test"; import { reached } from "../server/setup/save.mjs";
const to = (id, status) => ({ to: { id, label: id }, status }), out = { id: "b", label: "State programme manager, B", why: "B has no part in this campaign." };
const short = (s) => { const r = reached(s); return [r.sent, r.meant.length, r.leftOut]; };
test("left out on purpose: sent to everyone it was meant for, with the reason", () => { assert.deepEqual(short({ deliveries: [to("a", "sent"), to("b", "skipped")], leftOut: [out] }), [1, 1, ["State programme manager, B was left out: B has no part in this campaign."]]); assert.deepEqual(short({ deliveries: [to("a", "sent")], leftOut: [out] }).slice(0, 2), [1, 1]); });
test("not delivered counts as missing", () => assert.deepEqual(short({ deliveries: [to("a", "sent"), to("b", "failed")] }), [1, 2, []]));
test("nobody was meant", () => assert.deepEqual(short({ deliveries: [to("b", "skipped")], leftOut: [out] }).slice(0, 2), [0, 0]));

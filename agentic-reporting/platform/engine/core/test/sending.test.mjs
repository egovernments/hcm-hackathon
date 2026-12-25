// What the status says about sending and about who answers. The pages repeat only this, so it may never claim more than is known.
import assert from "node:assert/strict";
import test from "node:test";
import { answersOf, sendingOf } from "../status.mjs";

test("what the gate doesn't say stays unknown, and nothing else of it is passed on", () => {
  const channels = { sms: "preview", email: "test_inbox" };
  assert.deepEqual(sendingOf({ simulated: false, nobody_real: true, channels, halted: true }), { simulated: false, nobody_real: true, channels });
  assert.deepEqual(sendingOf({ simulated: true }), { simulated: true });
  assert.deepEqual(sendingOf(undefined), { simulated: null });
});
test("the status says whether a model answers or prepared answers do", () => {
  const settings = [{}, { ENGINE_THINK: "stand-in" }, { ENGINE_THINK: "nonsense" }, { ENGINE_THINK: "off" }, { ENGINE_REAL_MODEL: "claude-sonnet-5-6" }];
  assert.deepEqual(settings.map(answersOf), ["prepared", "prepared", "prepared", "off", "model"]);
});

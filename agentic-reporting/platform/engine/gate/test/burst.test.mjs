// In a file of its own, because it takes a few seconds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./world.mjs";

test("500 reports at once: every one has an outcome, and the limits hold", async () => {
  const w = world(); w.balance(12); for (let i = 0; i < 500; i++) w.says(`ran out ${i}`); const before = process.cpuUsage(); await w.rest(60_000); const { user, system } = process.cpuUsage(before), ms = (user + system) / 1000;
  assert.equal(w.all("rule.skipped").filter((e) => e.data.again).length, 499); assert.equal(w.sent.length, 1); assert.ok(ms < 10_000, `${ms} ms of computing time`); // not the clock's time: that depends on what else the machine does
});

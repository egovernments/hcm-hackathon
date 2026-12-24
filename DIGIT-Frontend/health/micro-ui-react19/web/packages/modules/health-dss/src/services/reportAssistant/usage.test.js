import { expect, test } from "vitest";
import { canSeeUsage, usageTotals } from "./usage";

test("usage rows add up field by field", () => {
  const totals = usageTotals([
    { calls: 2, inputTokens: 100, outputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 1, costEstimate: 0.25, fallbackCalls: 1, failedCalls: 0, refusedCalls: 2 },
    { calls: 3, inputTokens: 200, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 2, costEstimate: 0.5, fallbackCalls: 0, failedCalls: 1 },
  ]);
  expect(totals).toEqual({ calls: 5, inputTokens: 300, outputTokens: 30, cacheReadTokens: 5, cacheWriteTokens: 3, costEstimate: 0.75, fallbackCalls: 1, failedCalls: 1, refusedCalls: 2 });
  expect(usageTotals([]).costEstimate).toBe(0);
});

test("AI usage is for audit roles only", () => {
  expect(canSeeUsage({ features: ["CHAT", "AUDIT"] })).toBe(true);
  expect(canSeeUsage({ features: ["CHAT", "SHARE"] })).toBe(false);
});

import { expect, test } from "vitest";
import { canSeeUsage, usageKeyLabel, usageTotals } from "./usage";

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

const words = { me: "aaaaaaaa-1111", t: (code) => code, locale: "en-GB" };

test("a user row is named as you, another user or a scheduled run", () => {
  expect(usageKeyLabel("USER", "aaaaaaaa-1111", words)).toBe("HCM_RA_AI_YOU");
  expect(usageKeyLabel("USER", "bbbbbbbb-2222-3333", words)).toBe("HCM_RA_AI_GROUP_USER bbbbbbbb");
  expect(usageKeyLabel("USER", "", words)).toBe("HCM_RA_AI_SCHEDULED");
});

test("task, day and model rows are readable", () => {
  expect(usageKeyLabel("TASK", "CHAT", words)).toBe("HCM_RA_AI_TASK_CHAT");
  expect(usageKeyLabel("TASK", "WORDING", words)).toBe("HCM_RA_AI_TASK_WORDING");
  expect(usageKeyLabel("TASK", "OTHER", words)).toBe("OTHER");
  expect(usageKeyLabel("DAY", "2026-03-05", words)).toBe("5 Mar 2026");
  expect(usageKeyLabel("MODEL", "model-x", words)).toBe("model-x");
  expect(usageKeyLabel("MODEL", "", words)).toBe("—");
});

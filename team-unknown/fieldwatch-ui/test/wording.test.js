import { expect, test } from "vitest";
import { formatDeadline, ruleSentence, timerFor } from "../src/utils/format.js";

test("a deadline at midnight is the end of the day before", () => {
  const midnight = Date.parse("2026-06-15T18:30:00Z"); // 16 June, 00:00 in India
  expect(formatDeadline(midnight, "Asia/Kolkata")).toBe("end of 15 Jun");
  expect(formatDeadline(midnight - 60000, "Asia/Kolkata")).toBe("15 Jun, 23:59");
  expect(timerFor({ status: "IN_REVIEW", closeDueAt: midnight }, null, "Asia/Kolkata").text).toBe("Close by end of 15 Jun");
});

test("the rule about two doses reads as one sentence", () => {
  expect(ruleSentence({ when: [{ metric: "two_strengths", op: "GT", limit: 0 }] })).toBe("Any record with a different dose of the medicine in the same round.");
});

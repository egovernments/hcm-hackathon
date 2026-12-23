import { expect, test } from "vitest";
import { fillHours, formatEvidence, paramValue, safeEvidence } from "../src/utils/format.js";

test("private or nested evidence is held back, known counts are not", () => {
  const { shown, hidden } = safeEvidence({
    deliveries: 21, households_visited: 9, new_count: 3, linked: [1, 2],
    worker_name: "a", gpsLat: 1, child_age: 2, rows: [{}], extra: { a: 1 },
  });
  expect(shown.map(([key]) => key)).toEqual(["deliveries", "households_visited", "new_count", "linked"]);
  expect(hidden).toBe(5);
  expect(safeEvidence(null)).toEqual({ shown: [], hidden: 0 });
});

test("hours without deliveries come back as zero", () => {
  expect(fillHours([{ hour: 9, deliveries: 4 }, { hour: 12, deliveries: 2 }]).map((h) => h.deliveries)).toEqual([4, 0, 0, 2]);
  expect(fillHours([])).toEqual([]);
});

test("the coverage check's counts are shown, though their names say children", () => {
  const { shown, hidden } = safeEvidence({ children_target: 120, children_expected: 72, children_visited: 50, round_day: 3, uncovered_pct: 30 });
  expect(shown).toHaveLength(5);
  expect(hidden).toBe(0);
});

test("stock evidence reads as words: round codes, yes or no, empty times", () => {
  expect(formatEvidence("round_closed_by", "next_round_started").text).toBe("The next round started");
  expect(formatEvidence("round_closed_by", "a_new_code").text).toBe("a_new_code");
  expect(formatEvidence("never_issued", true)).toEqual({ label: "Never issued this product", text: "Yes" });
  expect(formatEvidence("last_issue_at", null).text).toBe("–");
  expect(formatEvidence("block_flagged_median_pct", 12.5).text).toBe("12.5%");
});

test("rule settings that are codes or yes-or-no read as words", () => {
  expect(paramValue({ value: true, unit: "" })).toBe("Yes");
  expect(paramValue({ value: "gave_out_more", unit: "" })).toBe("More given out than received");
  expect(paramValue({ value: "a_new_mode", unit: "" })).toBe("a_new_mode");
  expect(paramValue({ value: 1, unit: "units" })).toBe("1 unit");
  expect(paramValue({ value: 1, unit: "deliveries" })).toBe("1 delivery");
  expect(paramValue({ value: 2, unit: "days" })).toBe("2 days");
  expect(paramValue({ value: 1, unit: "m" })).toBe("1 m");
});

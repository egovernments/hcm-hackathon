import { expect, test } from "vitest";
import { fillHours, safeEvidence } from "../src/utils/format.js";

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

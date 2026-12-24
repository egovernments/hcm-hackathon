import { expect, test } from "vitest";
import { conditionText, fillHours, formatDateTime, formatEvidence, formatHappened, isWholeDay, paramValue, ruleChanges, ruleSentence, safeEvidence, timeLeft } from "../src/utils/format.js";

test("private or nested evidence is held back, known counts are not", () => {
  const { shown, hidden } = safeEvidence({
    deliveries: 21, households_visited: 9, new_count: 3, linked: [1, 2],
    worker_name: "a", gpsLat: 1, child_age: 2, rows: [{}], extra: { a: 1 },
  });
  expect(shown.map(([key]) => key)).toEqual(["deliveries", "households_visited", "new_count", "linked"]);
  expect(hidden).toBe(5);
  expect(safeEvidence(null)).toEqual({ shown: [], hidden: 0 });
});

test("a check of the whole day shows its day, not midnight of the next one", () => {
  const midnight = Date.parse("2026-06-12T18:30:00Z"); // 13 June 00:00 in India, the end of 12 June
  expect(formatHappened(midnight, "Asia/Kolkata")).toBe("12 Jun, whole day");
  expect(isWholeDay(midnight, "Africa/Lagos")).toBe(false);
  expect(formatHappened(midnight + 1733, "Asia/Kolkata")).toBe("13 Jun, 00:00"); // a real visit just after midnight
  expect(formatHappened(midnight - 60000, "Asia/Kolkata")).toBe("12 Jun, 23:59");
  expect(formatHappened(null)).toBe("–");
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

test("times come as milliseconds or ISO text, and read the same", () => {
  const ms = Date.parse("2026-06-12T05:08:00Z");
  expect(formatDateTime(ms, "Asia/Kolkata")).toBe(formatDateTime("2026-06-12T05:08:00Z", "Asia/Kolkata"));
  expect(formatDateTime(ms, "Asia/Kolkata")).toMatch(/12 Jun.*10:38/);
  expect(formatDateTime(null)).toBe("–");
});

test("a rule condition reads as words with its unit", () => {
  expect(conditionText({ metric: "deliveries_in_window", op: "GT", limit: 20 }, "deliveries")).toBe("Deliveries in the window over 20 deliveries");
  expect(conditionText({ metric: "packs", op: "GTE", limit: 1 }, "packs")).toBe("Packs involved at least 1 pack");
  expect(conditionText({ metric: "uncovered_pct", op: "GT", limit: 20 }, "%")).toBe("Share with no recorded visit over 20%");
});

test("a rule draft lists only what it changes against the version that runs", () => {
  const runs = {
    params: { window_minutes: 10, start_hour: 5 }, severity: "high", skipWhen: [],
    when: [{ metric: "deliveries_in_window", op: "GT", limit: 20 }, { metric: "packs", op: "GTE", limit: 10 }],
  };
  expect(ruleChanges(runs, runs)).toEqual([]);
  const draft = {
    ...runs, params: { window_minutes: 15, start_hour: 5 }, severity: "medium",
    when: [{ metric: "deliveries_in_window", op: "GTE", limit: 24 }],
  };
  expect(ruleChanges(draft, runs, (m) => (m === "deliveries_in_window" ? "deliveries" : ""))).toEqual([
    "Deliveries in the window over 20 deliveries → at least 24 deliveries",
    "No longer checked: Packs involved at least 10",
    "Window length 10 minutes → 15 minutes",
    "Severity high → medium",
  ]);
  expect(ruleChanges(draft, null)).toEqual([]);
});

test("a rule says when it flags in one sentence", () => {
  const rule = (when, params) => ({ when: when.map(([metric, op, limit]) => ({ metric, op, limit })), params });
  expect(ruleSentence(rule([["deliveries_in_window", "GT", 20]], { window_minutes: 10 }))).toBe("More than 20 deliveries in 10 minutes.");
  expect(ruleSentence(rule([["deliveries_outside_hours", "GT", 4]], { start_hour: 5, end_hour: 22 }))).toBe("More than 4 deliveries outside 05:00 to 22:00.");
  expect(ruleSentence(rule([["given_over_received_pct", "GT", 5], ["packs", "GTE", 10]]))).toBe("More than 5% over what was received, and at least 10 packs.");
  expect(ruleSentence(rule([["repeats", "GT", 0]]))).toBe("Any repeated records of a child in the same round.");
  // Unknown metrics, other ways to compare and missing settings fall back to the plain condition.
  expect(ruleSentence(rule([["new_metric", "GT", 3]]))).toBe("New metric over 3.");
  expect(ruleSentence(rule([["packs", "LT", 3]]))).toBe("Packs involved LT 3.");
  expect(ruleSentence(rule([["deliveries_in_window", "GT", 20]], {}))).toBe("Deliveries in the window over 20.");
  expect(ruleSentence({ when: [] })).toBe("Nothing to measure yet.");
});

test("the time left counts from when the flag was raised to the limit that runs now", () => {
  const h = (n) => 1_000_000 + n * 3_600_000;
  const f = { status: "ACTION", level: 1, detectedAt: h(0), ackDueAt: h(1), closeDueAt: h(48) };
  expect(timeLeft(f, h(3))).toMatchObject({ part: 0.0625, left: "1 day 21 h", short: "1 d", tone: "calm" });
  expect(timeLeft(f, h(40))).toMatchObject({ left: "8 h", short: "8 h", tone: "soon" });
  expect(timeLeft(f, h(50))).toMatchObject({ part: 1, short: "0 min", tone: "overdue" });
  expect(timeLeft({ ...f, status: "NEW" }, h(0.5))).toMatchObject({ part: 0.5, left: "30 min" });
  for (const none of [{ level: 2 }, { status: "CLOSED" }, { closeDueAt: null }, { detectedAt: null }]) expect(timeLeft({ ...f, ...none }, h(3))).toBeNull();
  expect(timeLeft(f, null)).toBeNull();
});

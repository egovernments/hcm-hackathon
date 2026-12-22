// Run from the campaign-manager folder: node --test src/utils/campaignCalendar.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  addMonths,
  buildMonthWeeks,
  buildOverlapFilter,
  campaignsInRange,
  isDayKey,
  isMonthKey,
  layoutWeek,
  readPrefillDates,
  resolveNewCampaignDates,
  toCalendarCampaigns,
  toDayKey,
} from "./campaignCalendar.js";

const epoch = (y, m, d, h = 0) => new Date(y, m - 1, d, h).getTime();
const campaign = (id, start, end) => ({ id, startDay: start, endDay: end });
const WEEK = buildMonthWeeks("2027-01")[3]; // 18-24 January 2027

test("day and month arithmetic crosses boundaries", () => {
  assert.equal(addDays("2027-12-31", 1), "2028-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addMonths("2027-01", -1), "2026-12");
  assert.equal(addMonths("2027-12", 1), "2028-01");
});

test("day and month keys are validated", () => {
  assert.equal(isDayKey("2027-01-22"), true);
  assert.equal(isDayKey("2027-02-30"), false);
  assert.equal(isDayKey("2027-13-01"), false);
  assert.equal(isDayKey(null), false);
  assert.equal(isMonthKey("2027-12"), true);
  assert.equal(isMonthKey("2027-13"), false);
});

test("a month is covered by whole Monday-first weeks", () => {
  const weeks = buildMonthWeeks("2027-01"); // 1 January 2027 is a Friday
  assert.equal(weeks[0][0], "2026-12-28");
  assert.equal(weeks.at(-1).at(-1), "2027-01-31");
  assert.ok(weeks.every((week) => week.length === 7));
  assert.equal(buildMonthWeeks("2027-02").length, 4); // starts Monday, 28 days
  assert.equal(buildMonthWeeks("2027-05").length, 6); // starts Saturday, 31 days
});

test("the search window is swapped so the API returns overlaps, for all users", () => {
  const filter = buildOverlapFilter("2027-01-01", "2027-01-31");
  assert.equal(filter.campaignsIncludeDates, true);
  assert.equal(filter.startDate, epoch(2027, 2, 1) - 1);
  assert.equal(filter.endDate, epoch(2027, 1, 1));
  assert.equal("createdBy" in filter, false);
});

test("campaigns without usable dates are left out", () => {
  const result = toCalendarCampaigns([
    { id: "ok", startDate: epoch(2027, 1, 22), endDate: epoch(2027, 1, 26, 23) },
    { id: "undated", startDate: null, endDate: null },
    { id: "reversed", startDate: epoch(2027, 1, 26), endDate: epoch(2027, 1, 22) },
  ]);
  assert.deepEqual(result.map((c) => [c.id, c.startDay, c.endDay]), [["ok", "2027-01-22", "2027-01-26"]]);
  assert.equal(toDayKey(undefined), null);
});

test("range search includes campaigns that touch either edge", () => {
  const all = [campaign("a", "2027-01-20", "2027-01-22"), campaign("b", "2027-01-26", "2027-01-30"), campaign("c", "2027-01-27", "2027-01-30")];
  assert.deepEqual(campaignsInRange(all, "2027-01-22", "2027-01-26").map((c) => c.id), ["a", "b"]);
});

test("two campaigns on the same dates get their own rows, across both weeks", () => {
  const same = [campaign("a", "2027-01-22", "2027-01-26"), campaign("b", "2027-01-22", "2027-01-26")];
  const first = layoutWeek(same, WEEK, 4).bars;
  assert.deepEqual(first.map((b) => [b.campaign.id, b.lane, b.startCol, b.span]), [["a", 0, 4, 3], ["b", 1, 4, 3]]);
  assert.ok(first.every((b) => b.continuesAfter && !b.continuesBefore));
  const second = layoutWeek(same, buildMonthWeeks("2027-01")[4], 4).bars;
  assert.deepEqual(second.map((b) => [b.lane, b.startCol, b.span, b.continuesBefore]), [[0, 0, 2, true], [1, 0, 2, true]]);
});

test("a row is reused once the earlier campaign has ended", () => {
  const { bars } = layoutWeek([campaign("a", "2027-01-18", "2027-01-19"), campaign("b", "2027-01-20", "2027-01-21")], WEEK, 4);
  assert.deepEqual(bars.map((b) => b.lane), [0, 0]);
});

test("campaigns beyond the row limit are counted, not lost", () => {
  const many = ["a", "b", "c"].map((id) => campaign(id, "2027-01-22", "2027-01-23"));
  const { bars, hiddenByDay } = layoutWeek(many, WEEK, 2);
  assert.equal(bars.length, 2);
  assert.deepEqual(hiddenByDay, [0, 0, 0, 0, 1, 1, 0]);
});

test("new campaign dates follow the server rules", () => {
  assert.deepEqual(resolveNewCampaignDates("2027-01-22", "2027-01-26", "2027-01-10"), { startDate: "2027-01-22", endDate: "2027-01-26", startMoved: false });
  // already running: starts tomorrow
  assert.deepEqual(resolveNewCampaignDates("2027-01-22", "2027-01-26", "2027-01-23"), { startDate: "2027-01-24", endDate: "2027-01-26", startMoved: true });
  // single day: shortest valid campaign
  assert.deepEqual(resolveNewCampaignDates("2027-01-22", "2027-01-22", "2027-01-10"), { startDate: "2027-01-22", endDate: "2027-01-23", startMoved: false });
  // nothing left, today, and past
  assert.equal(resolveNewCampaignDates("2027-01-22", "2027-01-26", "2027-01-25"), null);
  assert.equal(resolveNewCampaignDates("2027-01-22", "2027-01-22", "2027-01-22"), null);
  assert.equal(resolveNewCampaignDates("2027-01-02", "2027-01-05", "2027-01-22"), null);
});

test("prefill dates from the URL are ignored unless both are valid", () => {
  const read = (query) => readPrefillDates(new URLSearchParams(query));
  assert.deepEqual(read("startDate=2027-01-22&endDate=2027-01-26"), { startDate: "2027-01-22", endDate: "2027-01-26" });
  assert.equal(read("startDate=2027-01-22"), null);
  assert.equal(read("startDate=2027-01-26&endDate=2027-01-22"), null);
  assert.equal(read("startDate=<script>&endDate=2027-01-22"), null);
});

import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import { alertOff, datesOf, isOver, patchOf, previewRows, runToJob, runToOutageJob, scheduleToJob, toReport, toSchedule } from "./liveData";

test("a period becomes dates, and the whole campaign none", () => {
  const now = new Date(2026, 11, 23, 12);
  expect(datesOf({ period: RA.OPT_CAMPAIGN }, now)).toEqual({});
  expect(datesOf({ period: RA.OPT_WEEK }, now)).toEqual({ from: "2026-12-17", to: "2026-12-23" });
  expect(datesOf({ period: RA.OPT_CUSTOM, range: "2026-12-01 → 2026-12-02" })).toEqual({ from: "2026-12-01", to: "2026-12-02" });
});

test("a column repeated per area level is shown once", () => {
  const preview = { columns: [{ code: "boundary" }, { code: "boundary" }, { code: "target" }], sampleRows: [["State", "Ward", 5]] };
  expect(previewRows(preview)).toEqual([{ boundary: "State / Ward", target: "5" }]);
});

test("a run takes its table state from its status", () => {
  expect(runToJob({ id: "1", templateCode: "A", status: "QUEUED" }, { A: "Coverage" }, "en_IN")).toMatchObject({
    name: "Coverage",
    state: "running",
  });
  expect(runToJob({ id: "2", templateCode: "B", status: "CANCELLED" }, {}).state).toBe("cancelled");
  expect(runToJob({ id: "4", templateCode: "B", status: "COMPLETED", summary: { text: "Two\nlines" } }, {}).summary).toBe("Two\nlines");
  expect(runToJob({ id: "5", templateCode: "B", status: "COMPLETED" }, {}).summary).toBeUndefined();
  expect(runToJob({ id: "3", templateCode: "B", status: "COMPLETED" }, {}, "en_IN", false).actions).toEqual(["download", "rerun"]);
});

test("a weekly schedule names its weekday and end date", () => {
  const schedule = toSchedule({ repeat: "week", date: "2026-12-28", time: "08:00", until: "2027-01-10" }, {}, "u-1", "UTC");
  expect(schedule).toMatchObject({
    type: "WEEKLY",
    parameters: { timeOfDay: "08:00", weekday: "MONDAY" },
    endDate: "2027-01-10",
    recipients: ["u-1"],
  });
});

test("made-up area codes in a preview read as words", () => {
  const preview = { columns: [{ code: "boundary" }, { code: "name" }], sampleRows: [["BND_ADMINISTRATIVE_POST_2", "SAMPLE_PRODUCT_NAME_1"]] };
  expect(previewRows(preview)).toEqual([{ boundary: "Administrative post 2", name: "Product name 1" }]);
});

test.each(["ONCE", "DAILY", "WEEKLY", "MONTHLY"])("a schedule of type %s is shown in words", (type) => {
  expect(scheduleToJob({ id: "s", templateCode: "A", type }, {}, "en_IN", (code) => `<${code}>`).when).toBe(`<HCM_RA_${type}>`);
});

test("a schedule shows the file type it will make", () => {
  expect(scheduleToJob({ id: "s", templateCode: "A", type: "DAILY", spec: { format: "CSV" } }, {}).format).toBe("CSV");
  expect(scheduleToJob({ id: "s", templateCode: "A", type: "DAILY" }, {}).format).toBeUndefined();
});

test("a repeating schedule stops with a running campaign, and at the user's date once it is over", () => {
  const form = { repeat: "day", date: "2026-12-28", time: "08:00", until: "2027-01-10" };
  const endOf = (campaignEnd) => toSchedule(form, {}, "u-1", "UTC", campaignEnd, "2026-12-24").endDate;
  expect(endOf("2026-12-31")).toBe("2026-12-31");
  expect(endOf("2026-12-01")).toBe("2027-01-10");
});

test("a campaign is over from the day after its last", () => {
  expect(isOver("2026-12-24", "2026-12-24")).toBe(false);
  expect(isOver("2026-12-23", "2026-12-24")).toBe(true);
  expect(isOver(undefined, "2026-12-24")).toBe(false);
});

test("the reason for no alert is given", () => {
  const running = { features: ["ALERT"], campaignEndDate: "2026-12-31" };
  const today = "2026-12-24";
  expect(alertOff(running, true, today)).toBeNull();
  expect(alertOff(running, false, today)).toBe(RA.ALERT_OFF_COLUMN);
  expect(alertOff({ ...running, campaignEndDate: "2026-12-01" }, true, today)).toBe(RA.ALERT_OFF_ENDED);
  expect(alertOff({ ...running, features: [] }, true, today)).toBe(RA.ALERT_OFF_ROLE);
});

test("a report without its own explanation is described by its name in the user's language", () => {
  const t = (code) => ({ TITLE: "Couverture" })[code] || code;
  const template = { code: "A", titleCode: "TITLE", explainCode: "HCM_REPORT_A_LOGIC", filters: [], sheets: [{ columns: [] }] };
  expect(toReport(t, template, []).description).toBe("Couverture");
});

test("an answer picked on a tag is kept as the thread's own steps keep it", () => {
  const now = new Date("2026-03-10T08:00:00Z");
  const areas = [{ code: "AREA_1", label: "Area 1" }, { code: "AREA_2" }];
  const patch = (id, value, range) => patchOf({ id, value, range }, areas, now);
  expect(patch("area", RA.OPT_CAMPAIGN)).toEqual({ area: "*" });
  expect(patch("area", "Area 1")).toEqual({ area: "AREA_1" });
  expect(patch("area", "AREA_2")).toEqual({ area: "AREA_2" });
  expect(patch("period", RA.OPT_CAMPAIGN)).toEqual({ period: RA.OPT_CAMPAIGN, from: "", to: "" });
  expect(patch("period", RA.OPT_WEEK)).toEqual({ period: RA.OPT_CUSTOM, from: "2026-03-04", to: "2026-03-10" });
  // A campaign that is over has its last week, not this one.
  const week = { from: "2026-01-25", to: "2026-01-31" };
  expect(patchOf({ id: "period", value: RA.OPT_WEEK }, areas, now, week)).toEqual({ period: RA.OPT_CUSTOM, ...week });
  expect(patch("period", RA.OPT_CUSTOM, "2026-03-01 → 2026-03-05")).toEqual({ period: RA.OPT_CUSTOM, from: "2026-03-01", to: "2026-03-05" });
});

test("without campaigns a finished report can only be downloaded, and others offer nothing", () => {
  expect(runToOutageJob({ id: "1", templateCode: "A", status: "COMPLETED" }, "en_IN")).toMatchObject({ name: "A", actions: ["download"] });
  expect(runToOutageJob({ id: "2", templateCode: "A", status: "FAILED" }, "en_IN").actions).toEqual([]);
});

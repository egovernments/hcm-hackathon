import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import { datesOf, previewRows, runToJob, scheduleToJob, toSchedule } from "./liveData";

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

test("a schedule shows the file type it will make", () => {
  expect(scheduleToJob({ id: "s", templateCode: "A", type: "DAILY", spec: { format: "CSV" } }, {}).format).toBe("CSV");
  expect(scheduleToJob({ id: "s", templateCode: "A", type: "DAILY" }, {}).format).toBeUndefined();
});

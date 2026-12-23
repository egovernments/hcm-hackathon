import { isoDay } from "./addCampaign";
import { findFreeDates, moveTo } from "./freeDates";

const day = (iso) => Date.parse(`${iso}T12:00:00Z`);
/** The calendar's check with one campaign on it: it clashes on shared days and within `gap` days of them. */
const calendarWith = (from, to, gap) =>
  jest.fn(async (start, end) => {
    const [a, b, s, e] = [from, to, start, end].map(isoDay);
    const sharedDays = Math.max(0, Math.min(b, e) - Math.max(a, s) + 1);
    const apart = sharedDays ? 0 : Math.max(a - e, s - b);
    return apart > gap ? [] : [{ match: { sharedDays }, otherCampaign: { startDate: day(from), endDate: day(to) } }];
  });

describe("findFreeDates", () => {
  const find = async (check, today = "2027-01-01") =>
    findFreeDates({ check, start: "2027-02-10", end: "2027-02-12", results: await check("2027-02-10", "2027-02-12"), today });

  it("gives the nearest days before and after that the calendar finds free, of the same length", async () => {
    const check = calendarWith("2027-02-11", "2027-02-20", 0);
    expect(await find(check)).toEqual({ before: { start: "2027-02-08", end: "2027-02-10" }, after: { start: "2027-02-21", end: "2027-02-23" } });
  });

  it("keeps the distance the calendar asks for", async () => {
    const check = calendarWith("2027-02-11", "2027-02-12", 14);
    expect(await find(check)).toEqual({ before: { start: "2027-01-25", end: "2027-01-27" }, after: { start: "2027-02-27", end: "2027-03-01" } });
  });

  it("offers nothing that has started, and stops after 60 days", async () => {
    expect((await find(calendarWith("2027-02-11", "2027-02-12", 14), "2027-01-26")).before).toBeNull();
    const busy = calendarWith("2026-01-01", "2028-01-01", 0);
    expect(await find(busy)).toEqual({ before: null, after: null });
    expect(busy.mock.calls.length).toBeLessThan(5);
  });
});

describe("moveTo", () => {
  it("moves the events by as many days as the campaign", () => {
    const d = { start: "2027-02-10", end: "2027-02-12", events: [{ id: 1, start: "2027-02-11", end: "2027-02-11" }, { id: 2, start: "", end: "" }] };
    expect(moveTo(d, { start: "2027-02-27", end: "2027-03-01" })).toEqual({
      start: "2027-02-27",
      end: "2027-03-01",
      events: [{ id: 1, start: "2027-02-28", end: "2027-02-28" }, { id: 2, start: "", end: "" }],
    });
  });
});

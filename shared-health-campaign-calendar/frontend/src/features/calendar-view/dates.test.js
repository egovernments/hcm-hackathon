import {
  fmt,
  fmtLong,
  fmtMonth,
  fmtRange,
  fromDay,
  isoOf,
  mk,
  monthName,
  parts,
  toDay,
  todayDay,
  toLocale,
  weekdayName,
  weekStart,
} from "./dates";

describe("day numbers", () => {
  it("reads ISO dates as calendar dates", () => {
    expect(isoOf(toDay("2027-03-01"))).toBe("2027-03-01");
    expect(toDay("2027-03-01T10:00:00Z")).toBe(mk(2027, 2, 1));
  });

  it("reads a whole day as the day that was entered, whatever this browser's time zone", () => {
    const day = (moment) => isoOf(toDay(Date.parse(moment)));
    expect(day("2027-02-01T00:00:00.000Z")).toBe("2027-02-01");
    expect(day("2027-03-05T23:59:59.999Z")).toBe("2027-03-05");
    expect(day("2026-12-24T18:30:00.000Z")).toBe("2026-12-25"); // midnight in India
    expect(day("2026-12-31T18:29:59.999Z")).toBe("2026-12-31");
    expect(day("2027-01-31T22:00:00.000Z")).toBe("2027-02-01"); // midnight in Mozambique
  });

  it("reads midday UTC, as the calendar's own forms save a day, as that day", () => {
    expect(isoOf(toDay(Date.parse("2027-01-10T12:00:00.000Z")))).toBe("2027-01-10");
    expect(isoOf(toDay(String(Date.parse("2026-12-31T12:00:00.000Z"))))).toBe("2026-12-31");
  });

  it("reads any other moment as the local calendar date", () => {
    expect(toDay(new Date(2027, 2, 1, 10, 7, 3).getTime())).toBe(mk(2027, 2, 1));
  });

  it("returns null for anything that is not a date", () => {
    [null, undefined, "", "soon", Number.NaN, {}].forEach((value) => expect(toDay(value)).toBeNull());
  });

  it("lets months overflow like Date.UTC", () => {
    expect(isoOf(mk(2027, 12, 1))).toBe("2028-01-01");
    expect(isoOf(mk(2027, 2, 0))).toBe("2027-02-28");
  });

  it("splits a day into parts with Monday as weekday 0", () => {
    expect(parts(toDay("2027-03-01"))).toEqual({ y: 2027, m: 2, d: 1, wd: 0 });
    expect(parts(toDay("2027-03-07")).wd).toBe(6);
    expect(isoOf(weekStart(toDay("2027-03-04")))).toBe("2027-03-01");
  });

  it("knows today in local time", () => {
    expect(isoOf(todayDay(new Date(2026, 11, 22, 23, 59)))).toBe("2026-12-22");
    expect(typeof todayDay()).toBe("number");
    expect(fromDay(0).toISOString()).toBe("1970-01-01T00:00:00.000Z");
  });
});

describe("names and formats", () => {
  it("turns DIGIT locales into browser locales", () => {
    expect(toLocale("en_IN")).toBe("en-IN");
    expect(toLocale("fr_FR")).toBe("fr-FR");
    expect(toLocale(undefined)).toBe("en");
    expect(toLocale("!!")).toBe("en");
  });

  it("names months and weekdays in the reader's language", () => {
    expect(monthName(2, "en")).toBe("March");
    expect(monthName(2, "en", "short")).toBe("Mar");
    expect(monthName(2, "fr")).toBe("mars");
    expect(weekdayName(0, "en")).toBe("Mon");
    expect(weekdayName(6, "en", "long")).toBe("Sunday");
  });

  it("formats single days, ranges, long dates and months", () => {
    const a = toDay("2027-03-01");
    expect(fmt(a, "en-GB")).toBe("1 Mar 2027");
    expect(fmt(a, "en-GB", false)).toBe("1 Mar");
    expect(fmtRange(a, a, "en-GB")).toBe("1 Mar 2027");
    expect(fmtRange(a, toDay("2027-03-05"), "en-GB")).toMatch(/^1\s*–\s*5 Mar 2027$/);
    expect(fmtLong(a, "en-GB")).toMatch(/^Monday,? 1 March 2027$/);
    expect(fmtMonth(a, "en-GB")).toBe("March 2027");
  });

  it("joins the two ends itself when the browser cannot format ranges", () => {
    const original = Intl.DateTimeFormat.prototype.formatRange;
    delete Intl.DateTimeFormat.prototype.formatRange;
    try {
      expect(fmtRange(toDay("2027-03-01"), toDay("2027-03-05"), "en-CA")).toMatch(/ – /);
    } finally {
      Intl.DateTimeFormat.prototype.formatRange = original;
    }
  });
});

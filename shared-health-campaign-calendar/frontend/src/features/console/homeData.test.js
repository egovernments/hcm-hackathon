import { todayDay } from "../calendar-view/dates";
import { comingUp, countriesOf, keysForCountry, myCounts, recentChanges, sameDays, unreadOf } from "./homeData";
import { mine } from "../../../tests/features/console/helpers";

const today = todayDay();

describe("console home data", () => {
  const a = mine({ id: "a", from: 0, days: 10 });
  const later = mine({ id: "later", from: 30, countryKey: "nigeria" });
  const noCountry = mine({ id: "x", countryKey: "" });

  it("lists the partner's known countries once", () => {
    expect(countriesOf([a, later, noCountry, mine({ id: "b" })])).toEqual(["mozambique", "nigeria"]);
  });

  it("counts the partner's campaigns running today and not started yet", () => {
    expect(myCounts([a, later, mine({ id: "done", from: -20 })], today)).toEqual({ running: 1, later: 1 });
  });

  it("finds campaigns others added in the same country on the same days, a colleague's too", () => {
    const other = mine({ id: "o", from: 3, days: 20, organisation: "Health For All" });
    const elsewhere = mine({ id: "e", from: 3, countryKey: "nigeria", organisation: "Health For All" });
    const colleague = mine({ id: "s", from: 3, days: 20 });
    const before = mine({ id: "b", from: 40, organisation: "Health For All" });
    const pairs = sameDays([a, noCountry], [a, other, elsewhere, colleague, before, noCountry], today);
    expect(pairs).toEqual([
      { id: "a-o", mine: a, other, from: today + 3, to: today + 9 },
      { id: "a-s", mine: a, other: colleague, from: today + 3, to: today + 9 },
    ]);
  });

  it("does not count days already past", () => {
    const old = mine({ id: "m", from: -5, days: 10 });
    const other = mine({ id: "o", from: -5, days: 10, organisation: "" });
    expect(sameDays([old], [other], today)[0]).toMatchObject({ from: today, to: today + 4 });
  });

  it("lists other campaigns running now or within 3 months, in the partner's country", () => {
    const soon = mine({ id: "soon", from: 10, organisation: "Health For All" });
    const now = mine({ id: "now", from: -1, days: 5, organisation: "Health For All" });
    const far = mine({ id: "far", from: 120 });
    const done = mine({ id: "done", from: -30 });
    const away = mine({ id: "away", from: 2, countryKey: "nigeria" });
    expect(comingUp([a], [a, soon, now, far, done, away], today, ["mozambique"]).map((c) => c.id)).toEqual(["now", "soon"]);
  });

  it("looks in every country when the partner has not given one", () => {
    const away = mine({ id: "away", from: 2, countryKey: "nigeria" });
    expect(comingUp([a], [a, away], today).map((c) => c.id)).toEqual(["away"]);
  });

  it("finds the calendar's keys for a country the partner chose", () => {
    const list = [mine({ countryKey: "mozambique" }), mine({ countryKey: "NGA" }), mine({ countryKey: "cote d ivoire" })];
    expect(keysForCountry("MOZ", list)).toEqual(["mozambique"]);
    expect(keysForCountry("NGA", list)).toEqual(["NGA"]);
    expect(keysForCountry("KEN", list, (k) => ({ code: k === "cote d ivoire" ? "CIV" : null }))).toEqual(["kenya"]); // none there yet: the service's key
    expect(keysForCountry("CIV", list, (k) => ({ code: k === "cote d ivoire" ? "CIV" : null }))).toEqual(["cote d ivoire"]);
    expect(keysForCountry("", list)).toEqual([]);
  });

  it("counts as new only the last 7 days' changes after Mark All as Read", () => {
    const now = Date.UTC(2026, 11, 23, 12);
    const day = 24 * 3600 * 1000;
    const items = [{ time: now - day }, { time: now - 3 * day }, { time: now - 9 * day }];
    expect(unreadOf(items, 0, now)).toHaveLength(2);
    expect(unreadOf(items, now - 2 * day, now)).toEqual([{ time: now - day }]);
    expect(unreadOf(items, now, now)).toEqual([]);
  });

  it("keeps the changes of the last 7 days", () => {
    const now = Date.UTC(2026, 11, 23, 12);
    const day = 24 * 3600 * 1000;
    const items = [{ time: now - day }, { time: now - 7 * day }, { time: now - 8 * day }, { time: now + day }, { time: null }];
    expect(recentChanges(items, now).map((h) => (now - h.time) / day)).toEqual([1, 7]);
  });
});

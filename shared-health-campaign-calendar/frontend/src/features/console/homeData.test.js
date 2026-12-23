import { todayDay } from "../calendar-view/dates";
import { comingUp, countriesOf, myCounts, sameDays } from "./homeData";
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

  it("finds other organisations' campaigns in the same country on the same days", () => {
    const other = mine({ id: "o", from: 3, days: 20, organisation: "UNICEF" });
    const elsewhere = mine({ id: "e", from: 3, countryKey: "nigeria", organisation: "UNICEF" });
    const sameOrg = mine({ id: "s", from: 3 });
    const before = mine({ id: "b", from: 40, organisation: "UNICEF" });
    const pairs = sameDays([a, noCountry], [a, other, elsewhere, sameOrg, before, noCountry], today);
    expect(pairs).toEqual([{ id: "a-o", mine: a, other, from: today + 3, to: today + 9 }]);
  });

  it("does not count days already past", () => {
    const old = mine({ id: "m", from: -5, days: 10 });
    const other = mine({ id: "o", from: -5, days: 10, organisation: "" });
    expect(sameDays([old], [other], today)[0]).toMatchObject({ from: today, to: today + 4 });
  });

  it("lists other campaigns running now or within 3 months, in the partner's countries", () => {
    const soon = mine({ id: "soon", from: 10, organisation: "UNICEF" });
    const now = mine({ id: "now", from: -1, days: 5, organisation: "UNICEF" });
    const far = mine({ id: "far", from: 120 });
    const done = mine({ id: "done", from: -30 });
    const away = mine({ id: "away", from: 2, countryKey: "nigeria" });
    expect(comingUp([a], [a, soon, now, far, done, away], today).map((c) => c.id)).toEqual(["now", "soon"]);
  });

  it("looks in every country when the partner has none yet", () => {
    const away = mine({ id: "away", from: 2, countryKey: "nigeria" });
    expect(comingUp([], [away], today).map((c) => c.id)).toEqual(["away"]);
  });
});

import { day, campaign } from "../../tests/features/calendar-view/fixtures";
import { answerQuestion, anyOf, readQuestion } from "./kalenda";

const today = day("2027-02-03");
const vocab = {
  who: anyOf("who"),
  next: anyOf("next, upcoming"),
  today: anyOf("today, now, running"),
  thisWeek: anyOf("this week"),
  thisMonth: anyOf("this month"),
  nextMonth: anyOf("next month"),
  everywhere: anyOf("everywhere, all countries"),
  months: [["January", "Jan"], ["February", "Feb"], ["March", "Mar"], ["April", "Apr"], ["May", "May"], ["June", "Jun"], ["July", "Jul"], ["August", "Aug"], ["September", "Sep"], ["October", "Oct"], ["November", "Nov"], ["December", "Dec"]],
  diseases: [["polio", ["Polio"]], ["malaria", ["Malaria"]], ["vita", ["Vitamin A"]]],
};
const countries = [
  { key: "nigeria", name: "Nigeria" },
  { key: "chad", name: "Chad" },
];
const read = (text, here = null) => readQuestion(text, { here, today, countries, vocab });

describe("anyOf", () => {
  it("finds whole words and phrases only, in any case", () => {
    const test = anyOf("next, this week");
    expect(test("When is the NEXT one?")).toBe(true);
    expect(test("what runs this week")).toBe(true);
    expect(test("nextday")).toBe(false);
    expect(anyOf("")("anything")).toBe(false);
  });
});

describe("readQuestion", () => {
  it("reads the place: a country named, everywhere, or the page's country", () => {
    expect(read("What runs in Chad?", "nigeria").place).toBe("chad");
    expect(read("What runs everywhere?", "nigeria").place).toBeNull();
    expect(read("What runs here?", "nigeria").place).toBe("nigeria");
    expect(read("What runs?").place).toBeNull();
  });

  it("reads the disease by its name or by the words campaigns use", () => {
    expect(read("Vitamin A this month").disease).toBe("vita");
    expect(read("nOPV2 rounds").disease).toBe("polio");
    expect(read("What runs?").disease).toBeNull();
  });

  it("reads the dates", () => {
    expect(read("Who runs campaigns in Nigeria?")).toMatchObject({ mode: "who", place: "nigeria", from: today });
    expect(read("When is the next campaign?")).toMatchObject({ mode: "next", from: today + 1 });
    expect(read("What runs next month?")).toMatchObject({ mode: "range", from: day("2027-03-01"), to: day("2027-03-31") });
    expect(read("Polio campaigns in March")).toMatchObject({ mode: "range", disease: "polio", from: day("2027-03-01"), to: day("2027-03-31") });
    // A month already past this year means next year's, unless a year is given.
    expect(read("Campaigns in January")).toMatchObject({ from: day("2028-01-01") });
    expect(read("Campaigns in January 2027")).toMatchObject({ from: day("2027-01-01") });
    expect(read("What runs this week?")).toMatchObject({ from: today, to: today + 6 });
    expect(read("What runs this month?")).toMatchObject({ from: day("2027-02-01"), to: day("2027-02-28") });
    expect(read("Which campaigns are running today?")).toMatchObject({ mode: "today", from: today, to: today });
    expect(read("Anything for me?")).toMatchObject({ mode: "range", from: today, to: today + 30 });
  });
});

describe("answerQuestion", () => {
  const campaigns = [
    campaign({ id: "a", rounds: [{ s: day("2027-02-01"), e: day("2027-02-05") }] }), // running today
    campaign({ id: "b", disease: "malaria", organisation: "Org B", rounds: [{ s: day("2027-02-10"), e: day("2027-02-12") }, { s: day("2027-03-10"), e: day("2027-03-12") }] }),
    campaign({ id: "c", countryKey: "chad", rounds: [{ s: day("2027-02-20"), e: day("2027-02-20") }] }),
    campaign({ id: "d", rounds: [{ s: day("2026-01-01"), e: day("2026-01-05") }] }), // over
  ];

  it("lists rounds that begin, run or end in the dates, by day", () => {
    const a = answerQuestion(read("What runs this month in Nigeria?"), campaigns);
    expect(a).toMatchObject({ count: 2, begin: 2, end: 2 });
    expect(a.rows.map((r) => [r.c.id, r.what.kind])).toEqual([
      ["a", "begins"],
      ["a", "last"],
      ["b", "round"],
      ["b", "last"],
    ]);
    expect(a.rows[2].what).toMatchObject({ n: 1, until: day("2027-02-12") });
  });

  it("says what is running today", () => {
    const a = answerQuestion(read("What is running today?"), campaigns);
    expect(a).toMatchObject({ mode: "today", count: 1 });
    expect(a.rows).toEqual([{ day: today, c: campaigns[0], what: { kind: "running", until: day("2027-02-05") } }]);
  });

  it("finds the next round to begin, or none", () => {
    expect(answerQuestion(read("Next campaign in Chad?"), campaigns).next).toMatchObject({ s: day("2027-02-20") });
    const none = answerQuestion(read("Next polio campaign in Chad?"), [campaigns[0]]);
    expect(none).toMatchObject({ count: 0, rows: [] });
    expect(none.next).toBeUndefined();
  });

  it("counts who runs the campaigns that are not over, most first", () => {
    const a = answerQuestion(read("Who runs campaigns in Nigeria?"), campaigns);
    expect(a.orgs).toEqual([
      { key: "Org A", n: 1 },
      { key: "Org B", n: 1 },
    ]);
    expect(a.count).toBe(2);
  });
});

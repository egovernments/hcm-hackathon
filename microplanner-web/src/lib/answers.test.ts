import { describe, expect, it } from "vitest";
import type { Answers } from "../api/collectTypes";
import { LAYOUT, makeQuestion, NOTHING, VILLAGES } from "../test/collectFixtures";
import {
  addNamed,
  farFromLast,
  isAtDepot,
  problemsOf,
  readNumber,
  removeListed,
  renameSite,
  sameName,
  setEmpty,
  setVillage,
  valueProblem,
  villageCount,
  withValue,
} from "./answers";

const PEOPLE = makeQuestion();
const KM = makeQuestion({
  key: "distance_to_site_km",
  required: false,
  unit: "km",
  whole: false,
  minimum: 0,
  maximum: 500,
});
const DONE: Answers = {
  sites: [{ name: "School" }],
  villages: { TST_A_V1: { population: 900, site: "School" }, TST_A_V2: { population: 50, site: "School" } },
  new_villages: [],
  empty: [],
};

describe("typing a number", () => {
  it.each([
    [PEOPLE, "1200", 1200],
    [PEOPLE, " 1 200 ", 1200],
    [PEOPLE, "1,200", 1200],
    [PEOPLE, "1,20", "1,20"],
    [PEOPLE, "9oo", "9oo"],
    [PEOPLE, " ", undefined],
    [KM, "3,5", 3.5],
    [KM, "3.", 3],
  ])("%#: %s", (question, text, value) => {
    expect(readNumber(question, text)).toBe(value);
  });

  it.each([
    ["9oo", "Type a number"],
    [12.5, "Type a whole number"],
    [0, "Must be 1 or more"],
    [2_000_000, "Can't be more than 1,000,000"],
    [900, null],
    [undefined, null],
  ])("says what is wrong with %s", (value, words) => {
    expect(valueProblem(PEOPLE, value)).toBe(words);
  });
});

it("warns only about a number that is far from the last campaign", () => {
  const [village, unknown] = VILLAGES as [(typeof VILLAGES)[number], (typeof VILLAGES)[number]];
  expect(farFromLast({ population: 1500 }, village, 50)).toBeNull(); // just not more than 50%
  expect(farFromLast({ population: 1501 }, village, 50)).toEqual({ percent: 50, more: true });
  expect(farFromLast({ population: 100 }, village, 50)).toEqual({ percent: 90, more: false });
  expect(farFromLast({}, village, 50)).toBeNull();
  expect(farFromLast({ population: 5 }, unknown, 50)).toBeNull();
});

describe("what is still to do", () => {
  const texts = (answers: Answers) => problemsOf(answers, LAYOUT, VILLAGES).map((p) => `${p.name}: ${p.text}`);

  const count = (answers: Answers) => villageCount(problemsOf(answers, LAYOUT, VILLAGES), VILLAGES, answers);

  it("is every village at the start, and nothing at the end", () => {
    expect(texts(NOTHING)).toEqual(["Kalgoa 1: Not answered yet", "Kalgoa 2: Not answered yet"]);
    expect(count(NOTHING)).toEqual({ done: 0, all: 2 });
    expect(texts(DONE)).toEqual([]);
  });

  it("a village where nobody lives needs no answer", () => {
    expect(texts(setEmpty(setVillage(DONE, "TST_A_V2", {}), "TST_A_V2", true))).toEqual([]);
  });

  it("names what is missing or wrong", () => {
    const half = setVillage(DONE, "TST_A_V1", { population: "9oo" });
    expect(texts(half)).toEqual([
      "Kalgoa 1: Still needed: Distribution site",
      "Kalgoa 1: People living there: type a number",
    ]);
    expect(count(half)).toEqual({ done: 1, all: 2 });
    const added = addNamed(DONE, "new_villages", "New Kalgoa");
    expect(count(added)).toEqual({ done: 2, all: 3 }); // not done as long as an added one is not
    expect(texts(added)).toEqual(["New Kalgoa: Still needed: People living there, Distribution site, Position"]);
  });

  it("a site without a village is of no use", () => {
    expect(texts(addNamed(DONE, "sites", "Church"))).toEqual([
      "Church: No village uses this site. Choose it for a village, or remove it",
    ]);
  });

  it("a position needs both numbers", () => {
    const layout = {
      sites: [],
      villages: [
        { ...KM, key: "lat" },
        { ...KM, key: "lon" },
      ],
      new_villages: [],
    };
    const answers = { ...NOTHING, villages: { TST_A_V1: { lat: 1 }, TST_A_V2: { lat: 1, lon: 2 } } };
    expect(problemsOf(answers, layout, VILLAGES).map((p) => p.item)).toEqual(["TST_A_V1"]);
  });
});

describe("the distance from the depot", () => {
  it("is only asked about when it is 0, not when it is empty", () => {
    expect(isAtDepot({ name: "School", depot_distance_km: 0 })).toBe(true);
    expect(isAtDepot({ name: "School", depot_distance_km: 12 })).toBe(false);
    expect(isAtDepot({ name: "School" })).toBe(false);
  });
});

describe("changing a site", () => {
  it("keeps the villages with it", () => {
    const renamed = renameSite(DONE, 0, "Big school");
    expect(renamed.sites).toEqual([{ name: "Big school" }]);
    expect(renamed.villages.TST_A_V1).toEqual({ population: 900, site: "Big school" });
    expect(DONE.villages.TST_A_V1?.site).toBe("School"); // nothing is changed in place
  });

  it("leaves the villages without a site when it goes", () => {
    const removed = removeListed(DONE, "sites", 0);
    expect(removed.sites).toEqual([]);
    expect(removed.villages.TST_A_V1).toEqual({ population: 900 });
  });
});

it("an empty value is not kept", () => {
  expect(withValue({ population: 5 }, "population", undefined)).toEqual({});
  expect(withValue(undefined, "population", 5)).toEqual({ population: 5 });
  expect(withValue({}, "open", false)).toEqual({ open: false });
});

it("compares names as people read them", () => {
  expect(sameName("  Dembé ", "dembe")).toBe(true);
  expect(sameName("Kalgoa 1", "Kalgoa 2")).toBe(false);
});

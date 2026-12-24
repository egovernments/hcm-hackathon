import { describe, expect, it } from "vitest";
import type { Action } from "../api/types";
import { makeStory } from "../test/fixtures";
import { actionWords, headline, notesByPlace, topNumbers, totalWords } from "./story";

const action = (a: Partial<Action>): Action => ({
  command: "set_override",
  location_id: "v1",
  place: "Dembe",
  field: null,
  before: null,
  after: null,
  ...a,
});

describe("actionWords", () => {
  it.each([
    [action({ field: "population", before: 600, after: 900 }), "Dembe: population 600 → 900"],
    [
      action({ place: "Site Beta 1", field: "access", before: "dirt_road", after: "dirt_road" }),
      "Site Beta 1: access Dirt road (confirmed)",
    ],
    [action({ command: "add_settlement", place: "Tikem Sud", after: 480 }), "Village Tikem Sud added with 480 people"],
    [
      action({ command: "move_settlement", before: "Site Alpha 1", after: "Site Beta 1" }),
      "Dembe is served by Site Beta 1 (before: Site Alpha 1)",
    ],
    [action({ command: "remove_place" }), "Dembe removed"],
    [action({ command: "something_new" }), "Dembe changed"],
  ])("%#", (a, words) => expect(actionWords(a)).toBe(words));
});

describe("headline", () => {
  it("says it when nothing was changed", () => {
    expect(headline(makeStory({ decision: "rejected", actions: [] }))).toBe("Nothing changed");
    expect(headline(makeStory({ decision: "accepted", actions: [] }))).toBe("Checked, nothing changed");
  });

  it("counts the other things done", () => {
    const removed = action({ command: "remove_place" });
    expect(headline(makeStory({ actions: [removed, removed, removed] }))).toBe("Dembe removed, and 2 more");
  });
});

it("puts the numbers a planner cares about first", () => {
  const n = (field: string) => ({ location_id: "s", place: "S", level: "site" as const, field, before: 1, after: 2 });
  expect(topNumbers([n("households"), n("something"), n("trips"), n("nets")]).map((x) => x.field)).toEqual([
    "trips",
    "nets",
    "households",
  ]);
});

it("names only the totals that move", () => {
  const total = { unit: null, before: 15, after: 5 };
  expect(
    totalWords([
      { field: "trips", label: "Transport trips", ...total },
      { field: "nets", label: "Nets", ...total, after: 15 },
    ]),
  ).toEqual(["Transport trips: 15 → 5"]);
});

it("collects why each place looks as it does, for the map", () => {
  const notes = notesByPlace([makeStory({ reason: "The road is good" }), makeStory({ actions: [] })]);
  expect([...notes.keys()]).toEqual(["loc_site_a1"]);
  expect(notes.get("loc_site_a1")?.[0]).toMatch(/Site Alpha 1: .*Tricycle.* 12 → 2\. Why: The road is good$/);
});

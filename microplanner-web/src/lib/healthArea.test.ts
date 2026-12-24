import { describe, expect, it } from "vitest";
import { NOTHING, OUTLINE, VILLAGES } from "../test/collectFixtures";
import { isOutside, namesOutside, outlineToDraw } from "./healthArea";

const AREA = { name: "HA Alpha", outline: OUTLINE };
const HOLE = [
  [15.4, 10.4],
  [15.6, 10.4],
  [15.6, 10.6],
  [15.4, 10.6],
  [15.4, 10.4],
];

describe("a position", () => {
  it.each([
    ["inside", { lat: 10.5, lon: 15.5 }, false],
    ["in the next area", { lat: 10.5, lon: 16.5 }, true],
    ["with the two numbers mixed up", { lat: 15.5, lon: 10.5 }, true],
    ["half typed", { lat: 40 }, false],
    ["with a typing error", { lat: "4o", lon: 40 }, false],
  ])("%s", (_, values, outside) => {
    expect(isOutside(values, AREA)).toBe(outside);
  });

  it("in a hole of the outline, or in one of its other parts", () => {
    const middle = { lat: 10.5, lon: 15.5 };
    const withHole = { type: "Polygon" as const, coordinates: [...OUTLINE.coordinates, HOLE] };
    expect(isOutside(middle, { name: "", outline: withHole })).toBe(true);
    const parts = { type: "MultiPolygon" as const, coordinates: [withHole.coordinates, [HOLE]] };
    expect(isOutside(middle, { name: "", outline: parts })).toBe(false);
  });

  it("is never outside when HCM has no outline", () => {
    expect(isOutside({ lat: 80, lon: 80 }, { name: "HA Alpha", outline: null })).toBe(false);
    expect(outlineToDraw({ name: "HA Alpha", outline: null })).toBeNull();
  });
});

it("names the villages that are outside, but not where nobody lives", () => {
  const far = { lat: 1, lon: 1 };
  const answers = {
    ...NOTHING,
    villages: { TST_A_V1: far, TST_A_V2: far },
    empty: ["TST_A_V2"],
    new_villages: [{ name: "New Kalgoa", ...far }],
  };
  expect(namesOutside(answers, VILLAGES, AREA)).toEqual(["Kalgoa 1", "New Kalgoa"]);
});

import { describe, expect, it } from "vitest";
import { makeArea, makeComparison, makeDashboard } from "../test/fixtures";
import { comparisonRows, comparisonSentence, gapWords } from "./comparison";

const near = makeComparison();
const far = makeComparison({
  boundary_code: "V2",
  location_name: "Dembe",
  plan_value: 600,
  value: 900,
  gap_percent: 50,
});
const missing = makeComparison({
  boundary_code: "V9",
  boundary_name: "Tikem Sud",
  location_id: null,
  location_name: null,
  plan_value: null,
  gap_percent: null,
});
const unknown = { location_id: "v7", name: "Kalgoa 7", health_area: "HA Alpha", boundary_code: null, population: 310 };

describe("comparisonRows", () => {
  it("puts what needs a look first: not in the plan, different, fine, no past data", () => {
    const { villages } = comparisonRows(makeDashboard(), [near, far, missing], [unknown]);
    expect(villages.map((v) => [v.name, v.verdict])).toEqual([
      ["Tikem Sud", "missing"],
      ["Dembe", "check"],
      ["Kalgoa 1", "ok"],
      ["Kalgoa 7", "no_data"],
    ]);
    expect(villages[1]).toMatchObject({ ours: 600, campaign: 900, gap: 50 });
  });

  it("compares people only: households and WorldPop squares are not villages of the table", () => {
    const { villages } = comparisonRows(
      makeDashboard(),
      [makeComparison({ field: "households" }), makeComparison({ source: "worldpop" })],
      [unknown],
    );
    expect(villages).toEqual([]);
  });

  it("shows health areas with the source that is furthest away", () => {
    const area = makeArea({
      registered: { value: 1550, gap_percent: 3.3 },
      worldpop: { value: 1100, gap_percent: -26.7 },
    });
    const { areas } = comparisonRows(makeDashboard({ total: area, areas: [area] }), [], []);
    expect(areas).toHaveLength(1); // one health area is the whole plan: no second line with the same numbers
    expect(areas[0]).toMatchObject({
      kind: "area",
      campaign: 1550,
      worldpop: 1100,
      gap: -26.7,
      gapSource: "worldpop",
      verdict: "check",
    });
    expect(gapWords(areas[0]!)).toBe("WorldPop has 26.7% fewer people");
  });
});

describe("comparisonSentence", () => {
  it("says how many agree, and the rest", () => {
    const { villages } = comparisonRows(makeDashboard(), [near, far, missing], [unknown]);
    expect(comparisonSentence(villages, 15)).toBe(
      "1 of 3 villages agree with the last campaign (at most 15% apart). 1 is different, 1 is not in the plan, 1 has no past data.",
    );
  });

  it("is empty when there is nothing to compare with", () => {
    expect(comparisonSentence([], 15)).toBeNull();
  });
});

describe("gapWords", () => {
  it("says which source differs, by how much, and which way", () => {
    expect(gapWords({ gap: 25, gapSource: "worldpop" })).toBe("WorldPop has 25% more people");
    expect(gapWords({ gap: -7.84, gapSource: "campaign" })).toBe("The last campaign has 7.8% fewer people");
    expect(gapWords({ gap: null, gapSource: null })).toBe("");
  });
});

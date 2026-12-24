import { describe, expect, it } from "vitest";
import type { Outline } from "../api/types";
import { makeArea, makeComparison, makeDashboard, makePlace } from "../test/fixtures";
import { countMap } from "./countMap";

const square = (code: string, x: number, isVillage = false): Outline => ({
  boundary_code: code,
  name: code,
  in_plan: true,
  is_village: isVillage,
  shape: {
    type: "MultiPolygon",
    coordinates: [
      [
        [
          [x, 9],
          [x + 1, 9],
          [x + 1, 10],
          [x, 10],
          [x, 9],
        ],
      ],
    ],
  },
});
const alpha = makePlace({ id: "loc_ha_a", level: "health_area", name: "HA Alpha", boundary_code: "TST_A" });
const beta = makePlace({ id: "loc_ha_b", level: "health_area", name: "HA Beta", boundary_code: "TST_B" });
const village = makePlace();

describe("countMap", () => {
  it("draws the health areas when there are several, by how close they are to the last campaign", () => {
    const dashboard = makeDashboard({
      areas: [
        makeArea({ registered: { value: 1450, gap_percent: -3.3 } }),
        makeArea({ location_id: "loc_ha_b", boundary_code: "TST_B", registered: { value: 1000, gap_percent: -33 } }),
      ],
    });
    const map = countMap(
      [square("TST_A", 15), square("TST_B", 16), square("TST_A_V1", 15, true)],
      [alpha, beta, village],
      dashboard,
      [],
    );
    expect(map?.shapes.map((s) => [s.name, s.verdict, s.picks])).toEqual([
      ["HA Alpha", "ok", "loc_ha_a"],
      ["HA Beta", "check", "loc_ha_b"],
    ]);
    expect(map?.frame).toBeNull();
  });

  it("draws the villages of the only health area, and a click chooses their site", () => {
    const map = countMap([square("TST_A", 15), square("TST_A_V1", 15, true)], [alpha, village], makeDashboard(), [
      makeComparison({ value: 1200, gap_percent: 33 }),
    ]);
    expect(map?.shapes.map((s) => [s.name, s.verdict, s.picks])).toEqual([["Kalgoa 1", "check", "loc_site_a1"]]);
    expect(map?.frame).toMatch(/^M/);
  });

  it("is empty without outlines", () => {
    expect(countMap([], [alpha, village], makeDashboard(), [])).toBeNull();
  });
});

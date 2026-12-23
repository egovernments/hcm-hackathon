import { describe, expect, it } from "vitest";
import { makeRate } from "../test/fixtures";
import { groupOf, groupRates, workersPer100 } from "./figures";

describe("the standard figures", () => {
  it("says households per team day as workers per 100 households", () => {
    expect(workersPer100(70, 2)).toBe(2.9);
    expect(workersPer100(40, 2)).toBe(5);
    expect(workersPer100(70, null)).toBeNull();
    expect(workersPer100(0, 2)).toBeNull();
  });

  it("groups the plan's rates the way a planner thinks, leaving facts out", () => {
    const rate = (key: string, category: string, location_id: string | null = null) => ({
      ...makeRate(key, 1),
      category,
      location_id,
    });
    expect(groupOf(rate("area_class.urban.min_buildings_per_km2", "facts"))).toBeNull();
    const groups = groupRates([
      rate("people_per_household", "targets"),
      rate("net_cost", "cost"),
      rate("vehicle.truck_6t.cost_per_km", "logistics"),
      rate("area_norm.urban.households_per_team_day", "workforce"),
      rate("area_norm.urban.households_per_team_day", "workforce", "loc_ha_a"),
      rate("road.paved.cost_factor", "logistics"),
      rate("area_class.urban.min_buildings_per_km2", "facts"),
    ]);
    expect(groups.map((g) => [g.group, g.rates.map((r) => r.key)])).toEqual([
      ["area_norm", ["area_norm.urban.households_per_team_day"]],
      ["vehicle", ["vehicle.truck_6t.cost_per_km"]],
      ["road", ["road.paved.cost_factor"]],
      ["cost", ["net_cost"]],
      ["other", ["people_per_household"]],
    ]);
  });
});

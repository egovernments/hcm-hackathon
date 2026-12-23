import { describe, expect, it } from "vitest";
import { makeRate } from "../test/fixtures";
import { changedFigures, groupOf, groupRates, keyFigures, workersPer100 } from "./figures";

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

describe("checking the figures before the first build", () => {
  const rates = [
    makeRate("net_cost", 2.1),
    makeRate("agent_day_cost", 8),
    makeRate("nets_per_bale", 50), // not a key figure
    makeRate("area_norm.urban.households_per_team_day", 90),
    makeRate("vehicle.truck_6t.cost_per_km", 1.7),
    makeRate("vehicle.truck_6t.bales_per_trip", 110), // not a cost
    { ...makeRate("net_cost", 2.5), location_id: "loc_ha_b", location_name: "HA Beta" }, // a health area's own
  ];

  it("shows the costs, the work per area type and the vehicle costs, for the whole plan", () => {
    expect(keyFigures(rates).map((g) => [g.title, g.rates.map((r) => r.key)])).toEqual([
      ["Unit costs and days", ["net_cost", "agent_day_cost"]],
      ["Households a team covers in a day", ["area_norm.urban.households_per_team_day"]],
      ["Vehicle cost per km", ["vehicle.truck_6t.cost_per_km"]],
    ]);
    expect(keyFigures([makeRate("nets_per_bale", 50)])).toEqual([]); // a plan without standard figures
  });

  it("saves only what was typed differently, and only real numbers", () => {
    expect(
      changedFigures(rates, { net_cost: "2.4", agent_day_cost: "8", "vehicle.truck_6t.cost_per_km": "abc", x: "" }),
    ).toEqual([{ key: "net_cost", value: 2.4 }]);
    expect(changedFigures(rates, { net_cost: "-1" })).toEqual([]);
  });
});

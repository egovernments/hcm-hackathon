import { describe, expect, it } from "vitest";
import type { Tried } from "../api/types";
import { makeRate, makeScenario, makeTried } from "../test/fixtures";
import {
  areasThatChangeMost,
  changesOf,
  changeTone,
  cheapestScenario,
  compareRows,
  currentValue,
  dropEdit,
  comparedScenarios,
  editsOf,
  MAX_COMPARED,
  togglePicked,
  setEdit,
  sitesThatChangeMost,
} from "./tryOut";

const rates = [
  makeRate("net_cost", 1250),
  makeRate("agents_per_team", 2),
  { ...makeRate("agents_per_team", 3), location_id: "loc_ha_b", location_name: "HA Beta" },
];

describe("trying figures", () => {
  it("knows the value the plan uses now, a health area's own first", () => {
    expect(currentValue(rates, "agents_per_team", "loc_ha_b")).toBe(3);
    expect(currentValue(rates, "agents_per_team", "loc_ha_a")).toBe(2);
    expect(currentValue(rates, "unknown", null)).toBeNull();
  });

  it("sends only numbers that differ from what the plan uses", () => {
    const edits = [
      { key: "net_cost", areaId: null, text: "1500" },
      { key: "agents_per_team", areaId: null, text: "2" }, // the same as now
      { key: "agents_per_team", areaId: "loc_ha_a", text: "3" },
      { key: "agents_per_team", areaId: "loc_ha_b", text: "abc" }, // not a number
    ];
    expect(changesOf(edits, rates)).toEqual([
      { key: "net_cost", location_id: null, value: 1500 },
      { key: "agents_per_team", location_id: "loc_ha_a", value: 3 },
    ]);
  });

  it("goes back to the usual figure only where that changes something", () => {
    const changed = [{ ...makeRate("net_cost", 1400), default_value: 1250 }, ...rates.slice(1)];
    const back = [
      { key: "net_cost", areaId: null, text: "", toDefault: true },
      { key: "agents_per_team", areaId: null, text: "", toDefault: true }, // already the usual one
      { key: "agents_per_team", areaId: "loc_ha_b", text: "", toDefault: true }, // drops HA Beta's own
      { key: "agents_per_team", areaId: "loc_ha_a", text: "", toDefault: true }, // has none of its own
    ];
    expect(changesOf(back, changed)).toEqual([
      { key: "net_cost", location_id: null, value: null },
      { key: "agents_per_team", location_id: "loc_ha_b", value: null },
    ]);
  });

  it("replaces an edit in its place, and drops it only when asked", () => {
    const a = { key: "a", areaId: null, text: "1" };
    const b = { key: "b", areaId: null, text: "2" };
    expect(setEdit([a, b], { ...a, text: "5" })).toEqual([{ ...a, text: "5" }, b]);
    expect(setEdit([a, b], { ...a, text: "" })).toEqual([{ ...a, text: "" }, b]);
    expect(setEdit([a], { key: "a", areaId: "loc_ha_a", text: "3" })).toHaveLength(2);
    expect(dropEdit([a, b], a)).toEqual([b]);
  });
});

describe("scenarios", () => {
  const four = ["a", "b", "c", "d"].map((id) => makeScenario({ id, name: `Scenario ${id}` }));

  it("puts a kept scenario's figures back on the left, a value or back to the usual one", () => {
    const kept = makeScenario({
      changes: [
        { key: "net_cost", location_id: null, value: 900 },
        { key: "agent_day_cost", location_id: "loc_ha_b", value: null },
      ],
    });
    expect(editsOf(kept)).toEqual([
      { key: "net_cost", areaId: null, text: "900" },
      { key: "agent_day_cost", areaId: "loc_ha_b", text: "", toDefault: true },
    ]);
  });

  it("compares the newest three until the user picks, and never more than three", () => {
    expect(comparedScenarios(four, null).map((s) => s.id)).toEqual(["b", "c", "d"]);
    expect(MAX_COMPARED).toBe(3);
    const picked = togglePicked(four, null, "c"); // untick c
    expect(picked).toEqual(["b", "d"]);
    expect(togglePicked(four, picked, "a")).toEqual(["b", "d", "a"]);
    expect(togglePicked(four, ["b", "d", "a"], "c")).toEqual(["a", "b", "d"]); // full: unchanged, in their order
    expect(comparedScenarios(four, ["a", "d"]).map((s) => s.id)).toEqual(["a", "d"]);
  });

  it("compares the totals now with each scenario, only those that move", () => {
    const cheaper = makeTried();
    const dearer = makeTried({
      totals: [
        { field: "trips", label: "Transport trips", unit: "trips", before: 12, after: 12 },
        { field: "total_cost", label: "Total cost", unit: "money", before: 1_500_000, after: 1_600_000 },
      ],
    });
    expect(compareRows([cheaper, dearer])).toEqual([
      { field: "trips", label: "Transport trips", unit: "trips", now: 12, tried: [2, 12] },
      { field: "total_cost", label: "Total cost", unit: "money", now: 1_500_000, tried: [1_468_800, 1_600_000] },
      { field: "transport_cost", label: "Transport cost", unit: "money", now: 45_000, tried: [13_800, null] },
    ]);
  });
});

describe("what changes most", () => {
  it("puts the health areas and sites whose cost moves most first", () => {
    const total = (before: number, after: number) => [
      { field: "total_cost", label: "Total cost", unit: "money", before, after },
    ];
    const areas = [
      { location_id: "a", name: "A", totals: total(100, 110) },
      { location_id: "b", name: "B", totals: total(100, 40) },
      { location_id: "c", name: "C", totals: total(100, 100) },
    ];
    expect(areasThatChangeMost(areas).map((a) => a.name)).toEqual(["B", "A"]);
    const site = (name: string, before: number, after: number) => ({
      location_id: name,
      name,
      health_area_id: null,
      changes: [{ field: "transport_cost", before, after }],
    });
    expect(sitesThatChangeMost([site("S1", 10, 20), site("S2", 10, 500)]).map((s) => s.name)).toEqual(["S2", "S1"]);
  });
});

describe("comparing scenarios", () => {
  const tried = (before: number, after: number) =>
    ({
      totals: [{ field: "total_cost", label: "Total cost", unit: "money", before, after }],
      areas: [],
      sites: [],
      currency: "USD",
    }) as Tried;

  it("marks the scenario with the lowest total cost, only if it costs less than now", () => {
    expect(cheapestScenario([tried(5000, 5200), tried(5000, 4800), tried(5000, 4900)])).toBe(1);
    expect(cheapestScenario([tried(5000, 5200), tried(5000, 5000)])).toBeNull();
    expect(cheapestScenario([])).toBeNull();
  });

  it("colours a cost that goes down as good, up as bad, and counts as neither", () => {
    expect(changeTone("money", -50)).toBe("good");
    expect(changeTone("money", 50)).toBe("bad");
    expect(changeTone("money", 0)).toBeNull();
    expect(changeTone("trips", -3)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { categoryLabel, rateLabel, unitLabel } from "../labels";
import { changeWords, costFirst, costParts, formatAmount, formatMoney, formatMoneyChange } from "./money";

describe("money", () => {
  it("shows whole amounts with the currency after", () => {
    expect(formatMoney(107250.4, "XAF")).toBe("107,250 XAF");
    expect(formatMoney(19500, null)).toBe("19,500");
    expect(formatMoney(null, "XAF")).toBe("—");
  });

  it("gives a difference its sign", () => {
    expect(formatMoneyChange(-31200, "XAF")).toBe("−31,200 XAF");
    expect(formatMoneyChange(1000, "XAF")).toBe("+1,000 XAF");
    expect(formatMoneyChange(0.2, "XAF")).toBe("no change");
  });

  it("formats only money as money", () => {
    expect(formatAmount(1250, "money", "XAF")).toBe("1,250 XAF");
    expect(formatAmount(2.5, "people", "XAF")).toBe("2.5");
  });

  it("puts the cost first, the total before its parts", () => {
    const t = (field: string, unit: string | null = null) => ({ field, unit });
    expect(
      costFirst([t("trips"), t("transport_cost", "money"), t("teams"), t("total_cost", "money")]).map((x) => x.field),
    ).toEqual(["total_cost", "transport_cost", "trips", "teams"]);
  });

  it("says what a change does: the cost in money first, only what moves", () => {
    expect(
      changeWords(
        [
          { field: "trips", label: "Transport trips", unit: "trips", before: 12, after: 2 },
          { field: "population", label: "Population", unit: "people", before: 100, after: 100 },
          { field: "transport_cost", label: "Transport cost", unit: "money", before: 45000, after: 13800 },
        ],
        "XAF",
      ),
    ).toEqual(["Transport cost: −31,200 XAF (45,000 XAF → 13,800 XAF)", "Transport trips: 12 → 2"]);
  });
});

describe("words for the standard figures", () => {
  it("names a figure of a table by its row and column", () => {
    expect(rateLabel("area_norm.urban.households_per_team_day")).toBe("Households a team covers in a day — urban");
    expect(rateLabel("vehicle.truck_6t.cost_per_km")).toBe("Truck (6 t): cost per km");
    expect(rateLabel("road.dirt_road.cost_factor")).toBe("Dirt road: cost factor");
    expect(rateLabel("net_cost")).toBe("One net, delivered");
    expect(rateLabel("some_new_rate")).toBe("Some new rate");
  });

  it("reads money as the plan's currency", () => {
    expect(unitLabel("money", "XAF")).toBe("XAF");
    expect(unitLabel("km", "XAF")).toBe("km");
    expect(unitLabel(null)).toBe("");
    expect(categoryLabel("cost")).toBe("Unit costs");
  });
});

describe("the parts of the cost", () => {
  it("gives each part its share of the total, biggest first", () => {
    const parts = costParts([
      { field: "population", label: "Population", value: 2110 },
      { field: "transport_cost", label: "Transport cost", value: 25_000 },
      { field: "commodity_cost", label: "Cost of the nets", value: 75_000 },
      { field: "total_cost", label: "Total cost", value: 100_000 },
    ]);
    expect(parts.map((p) => [p.field, p.share])).toEqual([
      ["commodity_cost", 75],
      ["transport_cost", 25],
    ]);
  });

  it("is empty for a plan without cost", () => {
    expect(costParts([{ field: "nets", label: "Nets", value: 10 }])).toEqual([]);
  });
});

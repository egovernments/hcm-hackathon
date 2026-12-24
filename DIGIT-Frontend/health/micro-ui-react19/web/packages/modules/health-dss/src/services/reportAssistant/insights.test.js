import { describe, expect, it } from "vitest";
import { focusArea, headline, usageLines, worthShowing } from "./insights";

const client = (children) => ({
  boundaries: async ({ parentCode = "" }) => ({ boundaries: (children[parentCode] || []).map((code) => ({ code })) }),
});

describe("insights", () => {
  it("looks at the deepest area that everything sits under", async () => {
    expect(await focusArea(client({ "": ["C"], C: ["S"], S: ["D1", "D2"] }), {})).toEqual({ code: "S" });
    expect(await focusArea(client({ "": ["S1", "S2"] }), {})).toBeUndefined();
  });

  it("drops a forecast that repeats today's coverage", () => {
    expect(worthShowing({ rule: "FORECAST_TO_TARGET", values: { forecastPct: 83.4, coveragePct: 83.4 } })).toBe(false);
    expect(worthShowing({ rule: "FORECAST_TO_TARGET", values: { forecastPct: 91, coveragePct: 70 } })).toBe(true);
    expect(worthShowing({ rule: "BOUNDARIES_BEHIND_TARGET" })).toBe(true);
  });

  it("words a finding from its values", () => {
    const card = { rule: "BOUNDARIES_BEHIND_TARGET", boundaryCode: "S", values: { behindCount: 2, areaCount: 8 } };
    const found = headline(
      card,
      () => "State",
      () => "{area}: {behindCount} of {areaCount}"
    );
    expect(found).toMatchObject({ figure: "2/8", share: 25, sentence: "State: 2 of 8" });
    expect(headline({ rule: "STOCK_RISK" }, () => "", String)).toEqual({});
  });

  it("words what others ask for and leaves out a report without a name", () => {
    const texts = { HCM_RA_USAGE_MOST_REQUESTED: "{report} x{runs} {window}", HCM_RA_USAGE_LAST_6_HOURS: "lately" };
    const popular = { rule: "MOST_REQUESTED", templateCode: "STOCK", window: "LAST_6_HOURS", runs: 7, text: "" };
    const unknown = [
      { ...popular, templateCode: "GONE" },
      { ...popular, rule: "NEW_RULE" },
    ];
    expect(usageLines([popular, ...unknown], { STOCK: "Stock report" }, (key) => texts[key] || key)).toEqual([
      { key: "MOST_REQUESTED-STOCK", templateCode: "STOCK", text: "Stock report x7 lately" },
    ]);
    expect(usageLines(undefined, {}, String)).toEqual([]);
  });
});

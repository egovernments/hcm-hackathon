import { describe, expect, it } from "vitest";
import en from "../../configs/reportAssistant/en.json";
import fr from "../../configs/reportAssistant/fr.json";
import pt from "../../configs/reportAssistant/pt.json";
import { focusArea, headline, summaryLine, usageLines, worthShowing } from "./insights";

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

  it("sums the findings up in the words of the first one", () => {
    const behind = { rule: "BOUNDARIES_BEHIND_TARGET", boundaryCode: "S", values: { behindCount: 7, areaCount: 20, expectedPct: 50 } };
    const t = (key) => en[key] || key;
    expect(summaryLine([behind, { rule: "STOCK_RISK" }], () => "State", t)).toBe("State: 7 of 20 areas are below 50% coverage");
    expect(summaryLine([{ rule: "STOCK_RISK", titleCode: "HCM_INSIGHT_STOCK_RISK_TITLE" }], String, t)).toBe("Stock to watch");
    expect(summaryLine([], String, t)).toBe("What others are using");
  });

  it.each([
    ["en", en],
    ["fr", fr],
    ["pt", pt],
  ])("words every finding of the service in %s", (_, texts) => {
    const cards = [
      { rule: "BOUNDARIES_BEHIND_TARGET", values: { behindCount: 2, areaCount: 8, expectedPct: 50 } },
      { rule: "FORECAST_TO_TARGET", values: { forecastPct: 60, coveragePct: 40, daysLeft: 5 } },
      { rule: "STOCK_RISK", values: { lowCount: 1, negativeCount: 2, balanceCount: 12, minDays: 7 } },
    ].map((card) =>
      headline(
        { ...card, boundaryCode: "S" },
        () => "State",
        (key) => texts[key] || key
      )
    );
    cards.forEach(({ caption, sentence }) => {
      expect(sentence).toMatch(/^State/);
      expect(`${caption} ${sentence}`).not.toMatch(/[{}]|HCM_|undefined/);
    });
    expect(cards[2]).toMatchObject({ figure: "3/12", share: 25 });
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

  it.each([
    ["en", en],
    ["fr", fr],
    ["pt", pt],
  ])("builds every usage sentence in %s", (_, texts) => {
    const usage = ["MOST_REQUESTED", "SAME_ROLE"].flatMap((rule) =>
      ["LAST_6_HOURS", "LAST_24_HOURS", "CAMPAIGN"].map((window) => ({ rule, window, templateCode: "STOCK", runs: 7, text: "Service text" }))
    );
    const lines = usageLines(usage, { STOCK: "Stock report" }, (key) => texts[key] || key).map(({ text }) => text);
    expect(new Set(lines).size).toBe(6);
    lines.forEach((line) => {
      expect(line).toMatch(/Stock report.*7|7.*Stock report/);
      expect(line).not.toMatch(/[{}]|HCM_|Service text/);
    });
  });
});

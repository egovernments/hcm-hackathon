import { expect, test, vi } from "vitest";
import en from "../../configs/reportAssistant/en.json";
import { loadOpening, openingLines } from "./opening";

vi.stubGlobal("window", {});
const t = (key) => en[key] || key;
const names = { STOCK: "Stock report" };
const button = { kind: "button", action: "GENERATE_REPORT", ref: "insight-1" };
const behind = {
  id: "1",
  rule: "BOUNDARIES_BEHIND_TARGET",
  boundaryCode: "A",
  values: { behindCount: 2, areaCount: 8, expectedPct: 50 },
  actions: [button],
};
const flat = { id: "2", rule: "FORECAST_TO_TARGET", boundaryCode: "A", values: { forecastPct: 60, coveragePct: 60 } };
const other = { id: "3", rule: "NEW_RULE", boundaryCode: "A", text: "Words of the service" };
const usage = [{ rule: "MOST_REQUESTED", templateCode: "STOCK", window: "CAMPAIGN", runs: 7 }];
const client = { insights: async () => ({ usage }), boundaries: async () => ({ boundaries: [{ code: "A", label: "Area A" }, { code: "B" }] }) };

test("the findings come first in the service's order, then what others ask for", async () => {
  const opening = await loadOpening(client, {}, [behind, flat, other]);
  const lines = openingLines(opening, names, [], t);
  expect(lines.map(({ key }) => key)).toEqual(["1", "3", "MOST_REQUESTED-STOCK"]);
  expect(lines[0]).toMatchObject({
    text: "Area A: 2 of 8 areas are below 50% coverage",
    question: "Which areas in Area A have the lowest coverage?",
    report: button,
  });
  expect(lines[1]).toMatchObject({ text: "Words of the service", question: undefined, report: undefined });
});

test("a finding dismissed or already told stays away, and without any the chat opens as before", async () => {
  const opening = await loadOpening(client, {}, [behind, other]);
  expect(openingLines(opening, names, ["1"], t).map(({ key }) => key)).toEqual(["3", "MOST_REQUESTED-STOCK"]);
  expect(openingLines(opening, names, ["1", "3"], t)).toEqual([]);
  expect(await loadOpening(client, {}, [flat])).toBeNull();
  expect(await loadOpening(client, {})).toBeNull();
});

test("a finding is still told when what others ask for cannot be read", async () => {
  const failing = { ...client, insights: () => Promise.reject(new Error("off")) };
  expect(openingLines(await loadOpening(failing, {}, [behind]), names, [], t)).toHaveLength(1);
});

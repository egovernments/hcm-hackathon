import { expect, test, vi } from "vitest";
import en from "../../configs/reportAssistant/en.json";
import { RA } from "../../configs/reportAssistant/keys";
import { answerText, forTags, keptLines, openFlow } from "./ask";
import { barsOf, filtersIn, openCard, surprise, tilesOf, withTile } from "./guide";
import { SAME } from "./required";
import { notLast } from "./shown";

vi.stubGlobal("window", {});
const t = (key) => en[key] || key;
const coverage = {
  code: "COVERAGE_BY_BOUNDARY",
  filters: ["boundary", "date_range", "cycle"],
  sheets: [{ key: "coverage", layout: "aggregate", columns: ["boundary", "coverage_pct", "gap"] }],
};
const children = {
  code: "MINE",
  extends: "BENEFICIARY_LIST",
  filters: ["boundary", "administration_status"],
  sheets: [{ key: "data", columns: ["boundary"] }],
};
const behind = (id) => ({ id, rule: "BOUNDARIES_BEHIND_TARGET", values: { behindCount: 2, areaCount: 8 } });
const week = { from: "2026-05-04", to: "2026-05-10" };

test("each opening of a report asks another question and offers other tiles, until all were shown", () => {
  const tiles = tilesOf(coverage, week);
  const history = [];
  const cards = [1, 2, 3].map(() => {
    const card = openCard({ template: coverage, tiles, findings: [], history, told: [] });
    history.push(card.hook, ...card.tiles.map(({ key }) => key));
    return card;
  });
  expect(new Set(cards.map(({ hook }) => hook)).size).toBe(3);
  expect(new Set(cards.flatMap((card) => card.tiles)).size).toBe(6);
  expect(openCard({ template: coverage, tiles, findings: [], history, told: [] }).hook).toBe(cards[0].hook);
});

test("the finding told last time is not told again while there is another", () => {
  const open = (findings, told) => openCard({ template: coverage, tiles: [], findings, history: [], told }).finding?.id;
  expect(open([behind("1"), behind("2")], [])).toBe("1");
  expect(open([behind("1"), behind("2")], ["1", "READY-9"])).toBe("2");
  expect(open([behind("1")], ["1"])).toBe("1");
  expect(notLast(["a", "b", "c"], ["c", "a"], String)).toEqual(["b", "c", "a"]);
});

test("only tiles that work in the report are offered, and a surprise is not one already on the card", () => {
  const tiles = tilesOf(children, week);
  expect(tiles.map(({ key }) => key)).toEqual(["NOT_TREATED", "REFERRED", "CLOSED", "REFUSED"]);
  expect(surprise(tiles, tiles.slice(0, 2), ["CLOSED"], () => 0).key).toBe("REFUSED");
  expect(surprise(tiles, tiles.slice(0, 2), ["CLOSED", "REFUSED"], () => 0).key).toBe("CLOSED");
});

test("a finding without figures gives no bars", () => {
  expect(barsOf(behind("1"), String, t)).toEqual([{ label: "areas behind", figure: "2/8", share: 25 }]);
  expect(barsOf({ rule: "FORECAST_TO_TARGET", values: { forecastPct: 60 } }, String, t)).toHaveLength(1);
  expect(barsOf({ rule: "STOCK_RISK", values: { balanceCount: 4 } }, String, t)).toEqual([]);
  expect(barsOf({ rule: "NEW_RULE" }, String, t)).toEqual([]);
});

test("a tile's choice is in the request, with the column it needs, and is said in words", () => {
  const below = tilesOf(coverage, null).find(({ key }) => key === "BELOW_80");
  const spec = withTile({ templateCode: "COVERAGE_BY_BOUNDARY" }, coverage, ["boundary"], below);
  expect(spec.sheets).toEqual([
    { key: "coverage", columns: ["boundary", "coverage_pct"], rowFilter: { column: "coverage_pct", op: "LT", value: 80 } },
  ]);
  const dated = withTile({ filters: { cycle: { values: [1] } } }, coverage, ["boundary"], { dates: week });
  expect(dated.filters).toEqual({ cycle: { values: [1] }, date_range: week });
  const [refused] = tilesOf(children, null).slice(-1);
  const asked = withTile({}, children, ["boundary"], refused);
  expect(filtersIn(asked, t)).toEqual([["administration_status", "Refused"]]);
  expect(keptLines({ template: children, preview: { columns: [], spec: asked }, areas: [], spec: asked }, t, "en_IN")).toEqual([
    ["Administration status", "Refused"],
  ]);
});

test("the tags show the same choices as the thread, and keep what no tag shows", () => {
  const rowFilter = { column: "coverage_pct", op: "LT", value: 80 };
  const spec = {
    templateCode: "COVERAGE_BY_BOUNDARY",
    boundaryCodes: ["DEEP"],
    filters: { cycle: { values: [1, 2] }, date_range: week },
    sheets: [{ key: "coverage", rowFilter }],
  };
  const flow = openFlow({ preview: { columns: [] }, spec, template: coverage, areas: [], context: {} });
  const { answers, rest, kept } = forTags(flow, t);
  expect(answers).toEqual({ area: answerText(flow, "area", t), period: RA.OPT_CUSTOM, range: "2026-05-04 → 2026-05-10" });
  expect(rest.cycles).toBe(SAME);
  expect(kept).toEqual({ area: answers.area, codes: ["DEEP"], filters: { cycle: { values: [1, 2] } }, sheet: { rowFilter } });
});

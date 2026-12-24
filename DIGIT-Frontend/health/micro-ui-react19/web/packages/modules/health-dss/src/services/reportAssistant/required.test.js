import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import en from "../../configs/reportAssistant/en.json";
import reportsEn from "../../configs/reportAssistant/reports.en.json";
import { ALL, missingChoices, ONE, requestOf, requiredChoices, SAME, startingChoices, wrongChoice } from "./required";

const context = { campaignStartDate: "2026-11-01", campaignEndDate: "2027-01-31" };
const template = { filters: ["campaign", "boundary", "date_range", "cycle", "product"] };
const start = (spec, asking = true, of = template) => startingChoices({ template: of, spec, context, asking });
const ids = (...args) => missingChoices(...args).map(({ id }) => id);
const all = { area: ALL, period: RA.OPT_CAMPAIGN, cycles: ALL, format: "xlsx" };

test("with nothing chosen, every required choice is missing, in the order to ask", () => {
  expect(ids(template, start({}))).toEqual(["area", "period", "cycle", "format"]);
});

test("one of the two dates is not a period, and is not sent", () => {
  const half = { ...all, period: RA.OPT_CUSTOM, from: "2026-11-05" };
  expect(ids(template, half)).toEqual(["period"]);
  expect(requestOf(half)).not.toHaveProperty("from");
  expect(ids(template, { ...half, to: "2026-11-09" })).toEqual([]);
  expect(wrongChoice({ ...half, to: "2026-11-01" })).toBe(RA.BAD_END);
});

test("the whole campaign, all areas and all cycles are choices like any other", () => {
  expect(ids(template, all)).toEqual([]);
  expect(requestOf(all)).toEqual({ areaCode: null, cycle: "" });
  expect(ids(template, { ...all, cycles: ONE })).toEqual(["cycle"]);
  expect(wrongChoice({ ...all, cycles: ONE, cycle: "0" })).toBe(RA.BAD_CYCLE);
});

test("what the report already carries counts as chosen", () => {
  const spec = { boundaryCodes: ["A"], filters: { date_range: { from: "2026-11-05", to: "2026-11-09" }, cycle: { values: [2] } } };
  expect(ids(template, { ...start(spec), format: "xlsx" })).toEqual([]);
  expect(requestOf(start(spec))).toEqual({ areaCode: undefined, cycle: "2", from: "2026-11-05", to: "2026-11-09" });
  expect(start({ filters: { cycle: { values: [1, 2] } } }).cycles).toBe(SAME);
});

test("an earlier report without choices shows everything as chosen; the campaign's own days are not the user's", () => {
  const spec = { filters: { date_range: { from: "2026-11-01", to: "2027-01-31" } } };
  expect(start(spec).period).toBe("");
  expect(start(spec, false)).toMatchObject({ area: ALL, period: RA.OPT_CAMPAIGN, cycles: ALL });
  const openEnded = start({ filters: { date_range: { from: "2026-11-05" } } }, false);
  expect(ids(template, { ...openEnded, format: "xlsx" })).toEqual(["period"]);
});

test("a schedule needs its own fields, and an end date when it repeats", () => {
  expect(ids(template, all, {})).toEqual(["repeat", "date", "time", "until"]);
  expect(ids(template, all, { repeat: "once", date: "2026-12-30", time: "08:00" })).toEqual([]);
  expect(ids(template, all, { repeat: "week", date: "2026-12-30", time: "08:00" })).toEqual(["until"]);
});

describe("the templates of the service", () => {
  const file = `${"../".repeat(10)}hackathon/hcm_report_templates.json`;
  const { templates } = JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
  const enabled = templates
    .filter((item) => item.enabled !== false)
    .map(({ code, filters }) => {
      const filterRules = filters.map((filter) => (typeof filter === "string" ? { key: filter } : filter));
      return { code, filters: filterRules.map(({ key }) => key), filterRules };
    });

  test.each(enabled.map((item) => [item.code, item]))("%s asks for what it needs, in words", (_, item) => {
    const required = requiredChoices(item, start({}, true, item));
    const words = { ...reportsEn, ...en };
    required.forEach(({ label }) => expect(words, label).toHaveProperty([label]));
    const asked = required.map(({ id }) => id);
    expect(asked.includes("area")).toBe(item.filters.includes("boundary"));
    expect(asked.includes("period")).toBe(item.filters.includes("date_range"));
    expect(asked.includes("cycle")).toBe(item.filters.includes("cycle"));
    item.filterRules.filter(({ required: must }) => must).forEach(({ key }) => expect(asked).toContain(key === "boundary" ? "area" : key));
  });

  const named = (code) => enabled.find((item) => item.code === code);

  test("a report by district needs one district, never all areas", () => {
    const item = named("ITN_HOUSEHOLD_DISTRIBUTION_BY_DISTRICT");
    expect(ids(item, all)).toEqual(["area"]);
    expect(ids(item, { ...all, area: "A" })).toEqual([]);
    expect(start({}, false, item).area).toBe("");
  });

  test("a report over all cycles has them set", () => {
    const item = named("SMC_CHILDREN_COHORT_ACROSS_CYCLES");
    expect(start({}, true, item).cycles).toBe(ALL);
    expect(ids(item, start({}, true, item))).toEqual(["area", "format"]);
  });
});

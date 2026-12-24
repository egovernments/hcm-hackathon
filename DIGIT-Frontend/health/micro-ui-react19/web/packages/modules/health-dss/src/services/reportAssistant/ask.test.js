import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import {
  answered,
  back,
  choicesMade,
  forTags,
  keptLines,
  lastWeek,
  nextStep,
  openFlow,
  questionText,
  rangeOption,
  specOf,
  suggested,
  suggestionAnswered,
  suggestionRequest,
  SUMMARY,
  wantsMore,
} from "./ask";
import { ALL } from "./required";

const NOW = new Date("2026-05-10T09:00:00");
const t = (key) => key;
const template = { code: "COVERAGE", filters: ["boundary", "date_range", "cycle"], formats: ["XLSX", "CSV"] };
const context = { campaignStartDate: "2026-05-01", campaignEndDate: "2026-05-31" };
const areas = [{ code: "A-1", label: "Area one" }];
const open = (spec = {}, more = {}) =>
  openFlow({ preview: { columns: [] }, spec: { templateCode: "COVERAGE", ...spec }, template, areas, context, ...more });
const say = (flow, id, patch) => answered(flow, id, patch, NOW);
const EVERYTHING = [
  ["area", { area: ALL }],
  ["period", { period: RA.OPT_CAMPAIGN }],
  ["cycle", { cycles: ALL }],
  ["format", { format: "CSV" }],
];
const complete = () => EVERYTHING.reduce((flow, [id, patch]) => say(flow, id, patch), open());

test("asks one question at a time, in order, then shows the summary", () => {
  let flow = open();
  const asked = EVERYTHING.map(([id, patch]) => {
    const step = nextStep(flow).id;
    flow = say(flow, id, patch);
    return step;
  });
  expect(asked).toEqual(["area", "period", "cycle", "format"]);
  expect(nextStep(flow).id).toBe(SUMMARY);
});

test("what the request already says is not asked, but the campaign's own days do not count as said", () => {
  const known = open({ boundaryCodes: ["A-1"], filters: { cycle: { values: [2] }, date_range: { from: "2026-05-01", to: "2026-05-31" } } });
  expect(nextStep(known).id).toBe("period");
  expect(choicesMade(known, t).map(({ text }) => text)).toEqual(["Area one", "2"]);
});

test("a changed answer comes back to the summary and is in the request", () => {
  const flow = { ...complete(), editing: "area" };
  expect(nextStep(flow).id).toBe("area");
  const changed = say(flow, "area", { area: "A-1" });
  expect(nextStep(changed).id).toBe(SUMMARY);
  expect(specOf(changed)).toEqual({ templateCode: "COVERAGE", format: "CSV", boundaryCodes: ["A-1"] });
});

test("after free text the steps go on from the new request and keep what it cannot say", () => {
  const before = say(say(open(), "area", { area: ALL }), "period", { period: RA.OPT_CAMPAIGN });
  const after = open({ filters: { cycle: { values: [3] } } }, { before });
  expect(after.choices).toMatchObject({ area: ALL, period: RA.OPT_CAMPAIGN, cycle: "3" });
  expect(nextStep(after).id).toBe("format");
  expect(nextStep(openFlow({ ...before, preview: {}, spec: { templateCode: "OTHER" }, context, before })).id).toBe("area");
});

test("a schedule asks for its own answers, and again for those a new first day makes wrong", () => {
  let flow = { ...complete(), schedule: {} };
  expect(nextStep(flow).id).toBe("repeat");
  flow = say(say(flow, "repeat", { repeat: "week" }), "date", { date: "2026-05-12" });
  flow = say(say(flow, "time", { time: "08:00" }), "until", { until: "2026-05-20" });
  expect(nextStep(flow).id).toBe(SUMMARY);
  expect(nextStep(say(flow, "date", { date: "2026-05-10" })).id).toBe("time");
  expect(nextStep(say(flow, "date", { date: "2026-05-25" })).id).toBe("until");
  expect(nextStep(say(flow, "repeat", { repeat: "once" })).id).toBe(SUMMARY);
});

test("back leaves an unfinished schedule or change for the summary, and the first questions altogether", () => {
  expect(back(open())).toBeNull();
  expect(back({ ...complete(), schedule: { repeat: "week" } })).toMatchObject({ schedule: null });
  expect(nextStep(back({ ...complete(), editing: "area" })).id).toBe(SUMMARY);
});

test("the last 7 days stay inside the campaign", () => {
  expect(lastWeek(context, NOW)).toEqual({ from: "2026-05-04", to: "2026-05-10" });
  expect(lastWeek(context, new Date("2026-07-01T09:00:00"))).toEqual({ from: "2026-05-25", to: "2026-05-31" });
  expect(lastWeek(context, new Date("2026-04-01T09:00:00"))).toBeNull();
});

const LEVEL = {
  key: "boundary_level",
  kind: "GROUP",
  text: "One row for each of which area type?",
  options: [{ code: "DISTRICT", text: "District", specPatch: { filters: { boundary_level: { values: ["DISTRICT"] } } } }],
};
const below = (columns) => ({
  key: "rows_below",
  kind: "ROW_FILTER",
  text: "Only the areas that are behind?",
  options: [
    {
      code: "below",
      text: "Only below 80%",
      specPatch: { sheets: [{ key: "main", columns, rowFilter: { column: "coverage_pct", op: "LT", value: 80 } }] },
    },
  ],
});
const FEWER = {
  key: "fewer_groups",
  kind: "GROUP",
  text: "Would one total per area be enough?",
  options: [{ code: "by_area", text: "One total per area", specPatch: { sheets: [{ key: "main", columns: ["boundary", "coverage_pct"] }] } }],
};
const pick = (flow, question) => suggestionAnswered(suggested(flow, { questions: [question] }), question, question.options[0]);
const labels = (flow) => choicesMade(flow, t).map(({ label, text }) => [label, text]);

test("a suggestion comes after the required choices, and the summary after at most three of them", () => {
  expect(wantsMore(open())).toBe(false);
  let flow = complete();
  ["one", "two", "three"].forEach((key) => {
    expect(wantsMore(flow)).toBe(true);
    flow = suggested(flow, {
      questions: [
        { ...LEVEL, key: "one" },
        { ...LEVEL, key: "two" },
        { ...LEVEL, key },
      ],
    });
    expect(questionText(flow, t)).toBe(LEVEL.text);
    expect(nextStep(flow).question.key).toBe(key);
    flow = suggestionAnswered(flow, nextStep(flow).question, null);
  });
  flow = suggested(flow, { questions: [LEVEL] });
  expect([nextStep(flow).id, wantsMore(flow)]).toEqual([SUMMARY, false]);
  expect(specOf(flow)).toEqual(specOf(complete()));
});

test("a preview without questions, or none at all, goes to the summary", () => {
  [{}, null, { questions: [] }, { questions: [{ ...LEVEL, options: [] }] }].forEach((preview) =>
    expect(nextStep(suggested(complete(), preview)).id).toBe(SUMMARY),
  );
  expect(wantsMore(open({}, { asking: false }))).toBe(false);
});

test("the service is told what was asked, and its own default does not count as chosen", () => {
  const rules = { ...template, filterRules: [{ key: "hours", required: false, default: 24 }] };
  const flow = { ...complete(), spec: { templateCode: "COVERAGE", filters: { hours: { values: [24] }, role: { values: ["X"] } } }, template: rules };
  const [spec, asked] = suggestionRequest(suggestionAnswered(flow, LEVEL, null));
  expect(spec.filters).toEqual({ role: { values: ["X"] } });
  expect(asked).toEqual(["date_range", "cycle", "boundary_level"]);
});

test("a picked suggestion is in the request and the summary, and can be changed or dropped there", () => {
  const flow = suggested(pick(complete(), LEVEL), {});
  expect(specOf(flow).filters).toEqual({ boundary_level: { values: ["DISTRICT"] } });
  expect(labels(flow).at(-1)).toEqual([RA.GROUPING, "District"]);
  const editing = { ...flow, editing: "suggested:boundary_level" };
  expect(nextStep(editing).question).toBe(LEVEL);
  expect(nextStep(back(editing)).id).toBe(SUMMARY);
  const village = suggestionAnswered(editing, LEVEL, { text: "Village", specPatch: { filters: { boundary_level: { values: ["VILLAGE"] } } } });
  expect(specOf(village).filters.boundary_level.values).toEqual(["VILLAGE"]);
  expect(village.picked).toHaveLength(1);
  const dropped = suggestionAnswered(village, LEVEL, null);
  expect(specOf(dropped)).toEqual(specOf(complete()));
  expect(nextStep(dropped).id).toBe(SUMMARY);
});

test("dropping a suggestion restores the sheets, with what was built on them, and leaves the filters", () => {
  const sheets = [{ key: "main", columns: ["boundary", "reached", "coverage_pct"] }];
  const start = { ...complete(), spec: { templateCode: "COVERAGE", sheets } };
  const both = pick(pick(pick(start, FEWER), LEVEL), below(["boundary", "coverage_pct"]));
  expect(forTags(both, t).columns).toEqual(["boundary", "coverage_pct"]);
  expect(keptLines({ ...both, preview: { columns: [], spec: both.spec } }, t, "en")).toEqual([]);
  const dropped = suggestionAnswered(both, FEWER, null);
  expect(specOf(dropped).sheets).toEqual(sheets);
  expect(dropped.picked.map(({ question }) => question.key)).toEqual(["boundary_level"]);
});

test("a summary instead of a list keeps the choices, asks for a file type it lacks, and can be undone", () => {
  const TOTALS = {
    key: "summary",
    kind: "SUMMARY",
    text: "Totals?",
    options: [{ code: "summary", text: "Show totals", spec: { templateCode: "TOTALS" } }],
  };
  const list = say({ ...complete(), editing: "area" }, "area", { area: "A-1" });
  const other = { template: { ...template, code: "TOTALS", formats: ["XLSX"] }, preview: { columns: [] } };
  const flow = suggestionAnswered(list, TOTALS, TOTALS.options[0], other);
  expect(nextStep(flow).id).toBe("format");
  const done = say(flow, "format", { format: "XLSX" });
  expect(specOf(done)).toEqual({ templateCode: "TOTALS", format: "XLSX", boundaryCodes: ["A-1"] });
  const undone = suggestionAnswered(done, TOTALS, null);
  expect(specOf(undone)).toEqual({ templateCode: "COVERAGE", format: "XLSX", boundaryCodes: ["A-1"] });
  expect([undone.template.code, undone.picked]).toEqual(["COVERAGE", []]);
});

test("free text keeps the suggestions its new request still has, and does not ask them again", () => {
  const before = pick(pick(complete(), LEVEL), below(["boundary"]));
  const after = open({ sheets: before.spec.sheets }, { before });
  expect(after.picked.map(({ question }) => question.key)).toEqual(["rows_below"]);
  expect(suggestionRequest(after)[1]).toContain("boundary_level");
});

test("a range picked for a suggestion is sent as its filter", () => {
  const range = { from: "2026-05-02", to: "2026-05-04" };
  const question = { key: "record_date", kind: "FILTER", input: "DATE_RANGE", text: "Which days?" };
  const flow = suggestionAnswered(suggested(complete(), { questions: [question] }), question, rangeOption(question, range));
  expect(specOf(flow).filters).toEqual({ record_date: range });
  expect(labels(flow).at(-1)[1]).toBe("2026-05-02 → 2026-05-04");
});

test("a cycle the report must cover in full is not asked and cannot be changed", () => {
  const all = {
    ...template,
    filterRules: [
      { key: "cycle", required: false, mustCoverAll: true },
      { key: "boundary", required: true, boundaryType: "DISTRICT" },
    ],
  };
  const flow = openFlow({ preview: {}, spec: { templateCode: "COVERAGE" }, template: all, areas, context });
  expect(choicesMade(flow, t).map(({ id, fixed }) => [id, fixed])).toEqual([["cycle", true]]);
  expect(nextStep(say(flow, "area", { area: ALL })).id).toBe("area");
  expect(nextStep(say(say(flow, "area", { area: "A-1" }), "period", { period: RA.OPT_CAMPAIGN })).id).toBe("format");
});

import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import { answered, back, choicesMade, lastWeek, nextStep, openFlow, specOf, SUMMARY } from "./ask";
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

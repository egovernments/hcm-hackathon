/**
 * What the chat asks before a report is made, as plain functions. `flow` is the report so far:
 * { spec, template, areas, preview, choices, schedule, editing }, with `choices` and `schedule` as in required.js.
 * What the service suggests on top is in `question`, the one open now, `seen`, the keys of those answered or skipped,
 * and `picked`, the answers. `settled` is true once there is nothing more to suggest.
 */
import { RA } from "../../configs/reportAssistant/keys";
import { FORMATS, isoDay } from "../../components/ReportAssistant/format";
import { previewFacts } from "./chat";
import { contentsOf } from "./contents";
import { filtersIn } from "./guide";
import { fill } from "./insights";
import { ALL, missingChoices, onlyAll, requestOf, requiredChoices, SAME, startingChoices } from "./required";
import { applyPatch, labelOf, readable, rerunSpec, templateDescription, templateName } from "./reportSpec";

export const SUMMARY = "summary";
export const REPEATS = { once: RA.ONCE, day: RA.DAILY, week: RA.WEEKLY, month: RA.MONTHLY };
const SCHEDULED = ["repeat", "date", "time", "until"];
const NOT_A_FILTER = ["campaign", "boundary", "date_range", "cycle"];
const DAY_MS = 86400000;
const MOST_SUGGESTED = 3;
/** Both are asked for in the thread already, where "Whole campaign" and "All cycles" leave no trace in the request. */
const ASKED_HERE = ["date_range", "cycle"];

const joined = (value) => (value?.values || []).join(", ");

const filtersOf = (spec) =>
  Object.fromEntries(
    Object.entries(spec.filters || {})
      .filter(([key, value]) => !NOT_A_FILTER.includes(key) && joined(value))
      .map(([key, value]) => [key, joined(value)]),
  );

/** "Everything" was chosen on purpose, but a request cannot say so: it is kept from the choices made before. */
const carried = (found, before) => ({
  ...found,
  ...(!found.area && before.area === ALL && { area: ALL }),
  ...(!found.period && before.period === RA.OPT_CAMPAIGN && { period: before.period }),
  ...(!found.cycles && before.cycles === ALL && { cycles: ALL }),
});

/** Whether the request has what an answer put in it. */
const holds = (spec, { patch }) => !patch || JSON.stringify(applyPatch(spec, patch)) === JSON.stringify(spec);

/**
 * The steps of a report from what its request already says. `before` is the flow it goes on from,
 * `chosen` what was answered elsewhere: { templateCode, choices }. */
export const openFlow = ({ preview, spec, template, areas, context, format = "", schedule = null, asking = true, before, chosen }) => {
  const same = before?.spec.templateCode === spec.templateCode ? before : null;
  const earlier = same?.choices || (chosen?.templateCode === spec.templateCode ? chosen.choices : null);
  const found = startingChoices({ template, spec, context, asking });
  return {
    spec,
    template,
    areas,
    preview,
    choices: { ...(earlier ? carried(found, earlier) : found), filters: filtersOf(spec), format: format || same?.choices.format || "" },
    schedule: same ? same.schedule : schedule,
    editing: "",
    question: null,
    seen: same?.seen || [],
    picked: (same?.picked || []).filter((pick) => holds(spec, pick)),
    settled: same ? same.settled : !asking || Boolean(schedule),
  };
};

/** The key of a suggestion may be that of a filter which is asked for as well. */
const stepOf = (question) => ({ id: `suggested:${question.key}`, question });

/** The next question, or the summary once nothing is missing. A choice being changed comes first. */
export const nextStep = ({ template, choices, schedule, editing, question, picked = [] }) => {
  const asked = requiredChoices(template, choices, schedule || undefined);
  return (
    [...asked, ...picked.map((pick) => stepOf(pick.question))].find(({ id }) => id === editing) ||
    asked.find(({ done }) => !done) ||
    (question ? stepOf(question) : { id: SUMMARY })
  );
};

export const inPast = ({ date, time }, now) => Boolean(date && time) && new Date(`${date}T${time}`) <= now;

/** The flow after an answer. What no longer fits a new first day is asked again. */
export const answered = (flow, id, patch, now) => {
  if (SCHEDULED.includes(id)) {
    const schedule = { ...flow.schedule, ...patch };
    if (inPast(schedule, now)) schedule.time = "";
    if (schedule.until < schedule.date) schedule.until = "";
    return { ...flow, schedule, editing: "" };
  }
  const { filters, ...choices } = patch;
  // What was suggested, and the rows counted, were for the choices before.
  return {
    ...flow,
    choices: { ...flow.choices, ...choices, filters: { ...flow.choices.filters, ...filters } },
    editing: "",
    question: null,
    fresh: undefined,
  };
};

/** One step back: from a change or an unfinished schedule to the summary, else out of the steps (null). */
export const back = (flow) => {
  if (missingChoices(flow.template, flow.choices).length) return null;
  const unfinished = flow.schedule && missingChoices(flow.template, flow.choices, flow.schedule).length;
  return { ...flow, editing: "", schedule: unfinished ? null : flow.schedule };
};

/** The request with the choices so far. */
export const specOf = ({ spec, choices }) => {
  const next = rerunSpec(spec, { format: choices.format || undefined, ...requestOf(choices) });
  const had = filtersOf(spec);
  const changed = Object.entries(choices.filters).filter(([key, value]) => value && value !== had[key]);
  if (!changed.length) return next;
  return { ...next, filters: { ...next.filters, ...Object.fromEntries(changed.map(([key, value]) => [key, { values: [value] }])) } };
};

/** Whether the service is to be asked for a suggestion before the summary. */
export const wantsMore = (flow) => !flow.settled && nextStep(flow).id === SUMMARY;

/**
 * What to ask the service with: the request and the keys not to suggest. Its own defaults are left out, as a value
 * that is sent counts as chosen.
 */
export const suggestionRequest = (flow) => {
  const { filters = {}, ...spec } = specOf(flow);
  const isDefault = (key, value) => (flow.template.filterRules || []).some((rule) => rule.key === key && String(rule.default) === joined(value));
  const kept = Object.entries(filters).filter(([key, value]) => !isDefault(key, value));
  return [{ ...spec, ...(kept.length && { filters: Object.fromEntries(kept) }) }, [...new Set([...ASKED_HERE, ...flow.seen])]];
};

/** The flow with the best suggestion of a preview, or settled when there is none, also when the preview failed (null). */
export const suggested = (flow, preview) => {
  const left = flow.seen.length < MOST_SUGGESTED ? preview?.questions || [] : [];
  const question = left.find(({ key, input, options }) => !flow.seen.includes(key) && (input === "DATE_RANGE" || options?.length));
  const next = { ...flow, preview: preview || flow.preview };
  return question ? { ...next, question } : { ...next, question: null, settled: true, fresh: preview || undefined };
};

/** The flow before a suggestion was taken. Later ones that changed the same sheets go with it. */
const without = (flow, key) => {
  const at = flow.picked.findIndex(({ question }) => question.key === key);
  if (at < 0) return flow;
  const { from, patch, before } = flow.picked[at];
  if (from) {
    const { filters: _, format, ...choices } = flow.choices;
    return {
      ...flow,
      ...from,
      seen: flow.seen,
      settled: flow.settled,
      schedule: flow.schedule,
      choices: { ...from.choices, ...choices, format: from.template.formats.includes(format) ? format : "" },
    };
  }
  const { sheets, filters, ...rest } = flow.spec;
  const keys = Object.keys(patch.filters || {});
  const back = Object.fromEntries(keys.map((item) => [item, before.filters?.[item]]));
  const others = Object.fromEntries(Object.entries({ ...filters, ...back }).filter(([, value]) => value));
  const had = patch.sheets ? before.sheets : sheets;
  return {
    ...flow,
    spec: { ...rest, ...(Object.keys(others).length && { filters: others }), ...(had && { sheets: had }) },
    choices: { ...flow.choices, filters: { ...flow.choices.filters, ...Object.fromEntries(keys.map((item) => [item, joined(back[item])])) } },
    picked: flow.picked.filter((pick, index) => index !== at && !(index > at && patch.sheets && pick.patch?.sheets)),
  };
};

/**
 * The flow after a suggestion: `option` is what was picked, or null when it was skipped. An option with another
 * report needs that report's `template` and `preview`.
 */
export const suggestionAnswered = (flow, question, option, { template, preview } = {}) => {
  const start = without(flow, question.key);
  const base = { ...start, question: null, editing: "", fresh: undefined, seen: [...new Set([...flow.seen, question.key])] };
  if (!option) return base;
  const { text, spec, specPatch: patch } = option;
  if (spec) {
    const { format } = base.choices;
    return {
      ...base,
      spec,
      template,
      preview,
      choices: { ...base.choices, filters: filtersOf(spec), format: template.formats.includes(format) ? format : "" },
      picked: [{ question, text, from: base }],
    };
  }
  return {
    ...base,
    spec: applyPatch(base.spec, patch),
    choices: { ...base.choices, filters: { ...base.choices.filters, ...filtersOf(patch) } },
    picked: [...base.picked, { question, text, patch, before: { filters: base.spec.filters, sheets: base.spec.sheets } }],
  };
};

/** A range picked for a question of the service, as one of its options. */
export const rangeOption = ({ key }, { from, to }) => ({ text: `${from} → ${to}`, specPatch: { filters: { [key]: { from, to } } } });

/** What a suggestion is about, in a word or two. */
export const suggestionLabel = ({ key, kind }, t) => {
  if (kind === "FILTER") return labelOf(t, `HCM_REPORT_FILTER_${key.toUpperCase()}`, readable(key));
  return t(kind === "ROW_FILTER" ? RA.WHICH_ROWS : RA.GROUPING);
};

/** The areas the report already had, in words. */
export const sameAreas = ({ spec, areas }, t) => {
  const names = previewFacts({ columns: [], spec }, areas, t).areas;
  return names ? names.join(", ") : t(RA.RERUN_SAME_AREAS);
};

/** A choice in words. */
export const answerText = (flow, id, t) => {
  const { choices, schedule, areas, spec } = flow;
  if (id === "area") {
    if (choices.area === ALL) return t(RA.ALL_AREAS);
    return choices.area === SAME ? sameAreas(flow, t) : areas.find(({ code }) => code === choices.area)?.label || choices.area;
  }
  if (id === "period") return choices.period === RA.OPT_CUSTOM ? `${choices.from} → ${choices.to}` : t(RA.OPT_CAMPAIGN);
  if (id === "cycle") {
    if (choices.cycles === SAME) return joined(spec.filters.cycle);
    return choices.cycles === ALL ? t(RA.ALL_CYCLES) : choices.cycle;
  }
  if (id === "format") return FORMATS[choices.format.toLowerCase()] || choices.format;
  if (id === "repeat") return t(REPEATS[schedule.repeat]);
  return SCHEDULED.includes(id) ? schedule[id] : choices.filters[id];
};

const labelText = (t, { id, label }) => (NOT_A_FILTER.includes(id) || !label.startsWith("HCM_REPORT_FILTER_") ? t(label) : labelOf(t, label));

/** Every choice made so far: [{ id, label, text, fixed }]. A fixed one has no other answer. */
export const choicesMade = (flow, t) => {
  const made = requiredChoices(flow.template, flow.choices, flow.schedule || undefined)
    .filter(({ done }) => done)
    .map((choice) => ({
      id: choice.id,
      label: labelText(t, choice),
      text: answerText(flow, choice.id, t),
      fixed: choice.id === "cycle" && onlyAll(flow.template, "cycle"),
    }));
  const picked = flow.picked.map(({ question, text }) => ({ id: stepOf(question).id, label: suggestionLabel(question, t), text }));
  return [...made, ...picked];
};

const QUESTIONS = {
  area: RA.Q_AREA,
  period: RA.Q_PERIOD,
  cycle: RA.ASK_CYCLE,
  format: RA.ASK_FORMAT,
  repeat: RA.ASK_REPEAT,
  date: RA.ASK_DATE,
  time: RA.ASK_TIME,
  until: RA.ASK_UNTIL,
  [SUMMARY]: RA.ASK_SUMMARY,
};

export const questionText = (flow, t) => {
  const step = nextStep(flow);
  if (step.question) return step.question.text;
  return QUESTIONS[step.id] ? t(QUESTIONS[step.id]) : fill(t(RA.ASK_OTHER), { name: labelText(t, step) });
};

/** What the report is, before the first question: its name, what it shows and its columns. */
export const introText = ({ template, preview }, t) => {
  const columns = previewFacts(preview, [], t).columns.map(({ labelCode, label }) => labelOf(t, labelCode, label));
  return `${templateName(t, template)}: ${templateDescription(t, template)}\n${t(RA.COLUMNS)}: ${columns.join(", ")}`;
};

/** What else the request asks for, which no question covers: its rows and their order, as [label, text]. */
export const keptLines = ({ template, preview, areas, spec, picked = [] }, t, language) => {
  const labels = [!picked.some(({ question }) => question.kind === "ROW_FILTER") && RA.ONLY_ROWS, RA.ORDER];
  const kept = contentsOf({ preview, spec, template, areas, missing: [] }, t, language).filter(([label]) => labels.includes(label));
  const filters = filtersIn(spec, t).filter(([key]) => !picked.some(({ question }) => question.key === key));
  return [
    ...filters.map(([key, text]) => [labelOf(t, `HCM_REPORT_FILTER_${key.toUpperCase()}`, readable(key)), text]),
    ...kept.map(([label, text]) => [t(label), text]),
  ];
};

/** What the user has said already and is not asked again, or "". */
export const understoodText = (flow, t, language) => {
  const known = [...choicesMade(flow, t).map(({ label, text }) => [label, text]), ...keptLines(flow, t, language)];
  return known.length ? fill(t(RA.ALREADY_CLEAR), { choices: known.map(([label, text]) => `${label}: ${text}`).join("; ") }) : "";
};

/** The last 7 days of the campaign so far, or null before it starts. */
export const lastWeek = ({ campaignStartDate: start, campaignEndDate: end }, now) => {
  const today = isoDay(now);
  const to = end && end < today ? end : today;
  const first = new Date(Date.parse(to) - 6 * DAY_MS).toISOString().slice(0, 10);
  const from = start && start > first ? start : first;
  return from <= to ? { from, to } : null;
};

/**
 * The choices of the thread as the window keeps them: { answers, rest, kept, columns, format }. `kept` is what no tag
 * shows.
 */
export const forTags = (flow, t) => {
  const { choices, spec, areas } = flow;
  const { area, period, from, to, cycles, cycle } = choices;
  const { date_range: _dates, cycle: several, ...filters } = specOf(flow).filters || {};
  const [{ rowFilter, sort, columns } = {}] = spec.sheets || [];
  const name = area === SAME ? sameAreas(flow, t) : areas.find(({ code }) => code === area)?.label;
  return {
    answers: {
      area: area === ALL ? RA.OPT_CAMPAIGN : name,
      period: period || undefined,
      range: period === RA.OPT_CUSTOM && from && to ? `${from} → ${to}` : undefined,
    },
    rest: { area, cycles, cycle },
    columns,
    format: choices.format,
    kept: {
      ...(area === SAME && { area: name, codes: spec.boundaryCodes }),
      filters: { ...filters, ...(cycles === SAME && { cycle: several }) },
      sheet: { ...(rowFilter && { rowFilter }), ...(sort?.length && { sort }) },
    },
  };
};

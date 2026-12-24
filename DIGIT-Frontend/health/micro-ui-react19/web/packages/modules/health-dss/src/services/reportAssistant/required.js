/** What the user has to choose before a report can be made or scheduled. Every screen that does either asks here. */
import { RA } from "../../configs/reportAssistant/keys";

/** The areas or cycles the report already has, all of them, and one cycle to be named. */
export const SAME = "same";
export const ALL = "*";
export const ONE = "one";

/**
 * What the template says about one of its filters: { key, required, mustCoverAll, default }. The service does not
 * send these rules yet; without them a filter has none.
 */
const ruleOf = (template, key) => (template.filterRules || []).find((rule) => rule.key === key) || {};

/** Whether "All areas" or "All cycles" may be chosen. */
export const offersAll = (template, key) => !ruleOf(template, key).required;

/** Whether the filter has one valid choice, all of it, which is then set and cannot be changed. */
export const onlyAll = (template, key) => Boolean(ruleOf(template, key).mustCoverAll);

const ASKED = ["boundary", "date_range", "cycle"];
/** The campaign is chosen on the page, not for a report. */
const NOT_ASKED = ["campaign", ...ASKED];

/**
 * The required choices of a report, in the order to ask for them: [{ id, label, done }]. `label` is a translation
 * key. `choices` is { area, period, from, to, cycles, cycle, filters, format }: `filters` has the other filters by
 * their key. `schedule` is { repeat, date, time, until }; leave it out when the report runs now.
 */
export const requiredChoices = (template, choices, schedule) => {
  const { area, period, from, to, cycles, cycle, filters = {}, format } = choices;
  const has = (key) => template.filters.includes(key);
  return [
    has("boundary") && { id: "area", label: RA.A_AREA, done: Boolean(area) && (area !== ALL || offersAll(template, "boundary")) },
    has("date_range") && { id: "period", label: RA.A_PERIOD, done: period === RA.OPT_CUSTOM ? Boolean(from && to) : Boolean(period) },
    has("cycle") && { id: "cycle", label: RA.CYCLE, done: onlyAll(template, "cycle") || (cycles === ONE ? Boolean(cycle) : Boolean(cycles)) },
    ...template.filters
      .filter((key) => !NOT_ASKED.includes(key) && ruleOf(template, key).required && ruleOf(template, key).default === undefined)
      .map((key) => ({ id: key, label: `HCM_REPORT_FILTER_${key.toUpperCase()}`, done: ![undefined, null, ""].includes(filters[key]) })),
    { id: "format", label: RA.FILE_TYPE, done: Boolean(format) },
    ...(schedule
      ? [
          { id: "repeat", label: RA.HOW_OFTEN, done: Boolean(schedule.repeat) },
          { id: "date", label: RA.DATE, done: Boolean(schedule.date) },
          { id: "time", label: RA.TIME, done: Boolean(schedule.time) },
          schedule.repeat !== "once" && { id: "until", label: RA.UNTIL, done: Boolean(schedule.until) },
        ]
      : []),
  ].filter(Boolean);
};

/** Those not made yet. Nothing may be created or scheduled while there is one. */
export const missingChoices = (...args) => requiredChoices(...args).filter(({ done }) => !done);

/**
 * The choices to open with. With `asking`, only what the report already carries is filled in, so that the user
 * chooses the rest; without it, what an earlier report left open is shown as everything, which is what it had.
 */
export const startingChoices = ({ template, spec, context, asking }) => {
  const { from = "", to = "" } = spec.filters?.date_range || {};
  // The service fills in the campaign's own days when nobody chose any.
  const dated = Boolean(from && to) && !(from === context.campaignStartDate && to === context.campaignEndDate);
  const values = spec.filters?.cycle?.values || [];
  const open = (key) => (asking || !offersAll(template, key) ? "" : ALL);
  return {
    area: spec.boundaryCodes?.length ? SAME : open("boundary"),
    period: dated ? RA.OPT_CUSTOM : asking ? "" : RA.OPT_CAMPAIGN,
    from: dated ? from : "",
    to: dated ? to : "",
    // One box cannot show several cycles: they stay as they are.
    cycles: onlyAll(template, "cycle") ? ALL : values.length > 1 ? SAME : values.length ? ONE : open("cycle"),
    cycle: values.length === 1 ? String(values[0]) : "",
  };
};

/** What is wrong with a choice that was made, as the key of its message; null when nothing is. */
export const wrongChoice = ({ period, from, to, cycles, cycle }) => {
  if (period === RA.OPT_CUSTOM && from && to && from > to) return RA.BAD_END;
  return cycles === ONE && cycle && !/^[1-9]\d*$/.test(cycle) ? RA.BAD_CYCLE : null;
};

/** The choices as `rerunSpec` takes them. One not made yet leaves the report as it is. */
export const requestOf = ({ area, period, from, to, cycles, cycle }) => ({
  areaCode: area === ALL ? null : area && area !== SAME ? area : undefined,
  cycle: cycles === ALL ? "" : (cycles === ONE && cycle) || undefined,
  ...(period === RA.OPT_CUSTOM && from && to && { from, to }),
});

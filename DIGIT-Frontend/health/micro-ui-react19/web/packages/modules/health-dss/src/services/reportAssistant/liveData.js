/** Turns the report service's answers into what the assistant's components show, and back. */
import { RA } from "../../configs/reportAssistant/keys";
import { isoDay } from "../../components/ReportAssistant/format";
import { now as clockNow } from "./clock";
import { ALL, offersAll } from "./required";
import { ACTIVE_STATUSES, labelOf, templateName, readable } from "./reportSpec";

const DAY_MS = 86400000;
const PERIODS = [RA.OPT_CAMPAIGN, RA.OPT_TODAY, RA.OPT_WEEK, RA.OPT_CUSTOM];
const MAX_AREAS = 40;

/** A template as the conversation and the preview know a report: its questions and columns. */
export const toReport = (t, template, areas) => ({
  id: template.code,
  name: templateName(t, template),
  description: template.explainCode ? labelOf(t, template.explainCode, templateName(t, template)) : templateName(t, template),
  prompts: [
    template.filters.includes("date_range") && { id: "period", label: RA.A_PERIOD, text: RA.Q_PERIOD, options: PERIODS },
    areas.length > 0 && {
      id: "area",
      label: RA.A_AREA,
      text: RA.Q_AREA,
      options: [...(offersAll(template, "boundary") ? [RA.OPT_CAMPAIGN] : []), ...areas.slice(0, MAX_AREAS).map((area) => area.label || area.code)],
    },
  ].filter(Boolean),
  columns: template.sheets[0].columns.map((key) => ({ key, label: labelOf(t, `HCM_REPORT_COLUMN_${key.toUpperCase()}`) })),
});

/** The dates a period answer stands for; none means the whole campaign. */
export const datesOf = ({ period, range }, now = new Date()) => {
  if (range) {
    const [from, to] = range.split(" → ");
    return { from, to };
  }
  if (period === RA.OPT_TODAY) return { from: isoDay(now), to: isoDay(now) };
  if (period === RA.OPT_WEEK) return { from: isoDay(new Date(now.getTime() - 6 * DAY_MS)), to: isoDay(now) };
  return {};
};

export const areaCodeOf = (answers, areas) => areas.find((area) => (area.label || area.code) === answers.area)?.code;

/** An answer picked on a tag, as the thread's own steps keep it. `week` is the campaign's own last 7 days, if it has begun. */
export const patchOf = ({ id, value, range }, areas, now, week) => {
  if (id === "area") return { area: value === RA.OPT_CAMPAIGN ? ALL : areaCodeOf({ area: value }, areas) };
  const { from = "", to = "" } = (value === RA.OPT_WEEK && week) || datesOf({ period: value, range }, now);
  return { period: from ? RA.OPT_CUSTOM : RA.OPT_CAMPAIGN, from, to };
};

/** The preview's rows by column code. A column repeated per area level is joined into one. */
/* The preview's rows are made up: "BND_DISTRICT_1" reads "District 1", "SAMPLE_USERNAME_1" reads "Username 1". */
const placeholder = (value) => value.replace(/^(?:BND|SAMPLE)_([A-Z_]+)_(\d+)$/, (_, name, number) => `${readable(name)} ${number}`);

export const previewRows = (preview) =>
  preview.sampleRows.map((row) =>
    preview.columns.reduce((found, { code }, index) => {
      const value = placeholder(String(row[index] ?? ""));
      return { ...found, [code]: found[code] === undefined ? value : `${found[code]} / ${value}` };
    }, {}),
  );

const STATES = { COMPLETED: "done", FAILED: "failed", CANCELLED: "cancelled" };
const when = (value, language) => (value ? new Date(value).toLocaleString((language || "en_IN").replace("_", "-")) : "");

/** A run as a row of the reports table. */
export const runToJob = (run, names, language, canShare = true) => ({
  id: run.id,
  run,
  name: names[run.templateCode] || run.templateCode,
  state: ACTIVE_STATUSES.includes(run.status) ? "running" : STATES[run.status],
  format: run.format,
  when: when(run.createdAt, language),
  summary: run.status === "COMPLETED" ? run.summary?.text : undefined,
  // A finished report can also be sent to colleagues, by a role that may share.
  ...(run.status === "COMPLETED" && { actions: ["download", "rerun", ...(canShare ? ["share"] : [])] }),
});

/** A run while no campaign can load: nothing that needs one is offered. */
export const runToOutageJob = (run, language) => ({
  ...runToJob(run, {}, language),
  actions: run.status === "COMPLETED" ? ["download"] : [],
});

export const notificationRows = (t, notifications, language) =>
  (notifications || []).map((item) => ({
    ...item,
    titleCode: labelOf(t, item.titleCode),
    createdAt: new Date(item.createdAt).toLocaleString((language || "en_IN").replace("_", "-")),
  }));

export const scheduleToJob = (schedule, names, language, t = (code) => code) => ({
  id: schedule.id,
  schedule,
  name: names[schedule.templateCode] || schedule.templateCode,
  state: "scheduled",
  format: schedule.spec?.format,
  actions: ["cancel"],
  when: [t(RA[schedule.type] || schedule.type), when(schedule.nextRunAt, language)].filter(Boolean).join(" · "),
});

const TYPES = { once: "ONCE", day: "DAILY", week: "WEEKLY", month: "MONTHLY" };
const WEEKDAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

/** Whether the campaign's last day is before today. */
export const isOver = (campaignEnd, today = isoDay(clockNow())) => Boolean(campaignEnd) && campaignEnd < today;

/** Why no alert can be set on this report; null when one can. */
export const alertOff = (context, hasPercentage, today) => {
  if (!context.features.includes("ALERT")) return RA.ALERT_OFF_ROLE;
  if (isOver(context.campaignEndDate, today)) return RA.ALERT_OFF_ENDED;
  return hasPercentage ? null : RA.ALERT_OFF_COLUMN;
};

/**
 * The schedule form as the service takes it. The user is the only recipient. A repeating schedule stops with
 * the campaign; once that is over, the user's own end date counts.
 */
export const toSchedule = ({ repeat, date, time, until }, spec, userUuid, timezone, campaignEnd, today) => {
  const start = new Date(`${date}T${time}`);
  const parameters = {
    once: { runAt: start.toISOString() },
    day: { timeOfDay: time },
    week: { timeOfDay: time, weekday: WEEKDAYS[start.getDay()] },
    month: { timeOfDay: time, dayOfMonth: start.getDate() },
  }[repeat];
  return {
    type: TYPES[repeat],
    parameters,
    timezone,
    recipients: [userUuid],
    channels: ["IN_APP"],
    spec: { ...spec, timezone },
    ...(repeat !== "once" && { endDate: campaignEnd && until > campaignEnd && !isOver(campaignEnd, today) ? campaignEnd : until }),
  };
};

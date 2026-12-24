import { EVIDENCE_LABELS, METRIC_LABELS, OPS, PARAM_LABELS, PARAM_VALUES, ROUND_CLOSED_BY } from "./constants.js";

const DEFAULT_TZ = "Asia/Kolkata";
const formatters = new Map();
const fmt = (tz, opts) => {
  const key = tz + JSON.stringify(opts);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }));
  return formatters.get(key);
};

// Times from the API are epoch ms (evidence keeps ISO strings); new Date() reads both.

/** "10:38" in the campaign's time zone. */
export function formatTime(time, tz = DEFAULT_TZ) {
  if (time == null || time === "") return "–";
  return fmt(tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(time));
}

/** "12 Jun, 10:38". */
export function formatDateTime(time, tz = DEFAULT_TZ) {
  if (time == null || time === "") return "–";
  return fmt(tz, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(time));
}

/** Whether a flag is about a whole day. The engine dates those at the end of the day, which is midnight sharp. */
export const isWholeDay = (time, tz = DEFAULT_TZ) => time != null && time !== "" && new Date(time) % 60000 === 0 && formatTime(time, tz) === "00:00";

/** The day that ends at this midnight: "12 Jun". */
const dayBefore = (midnight, tz) => fmt(tz, { day: "numeric", month: "short" }).format(new Date(new Date(midnight) - 1));

/** When a flag happened: "12 Jun, 10:38", or "12 Jun, whole day". */
export const formatHappened = (time, tz = DEFAULT_TZ) => (isWholeDay(time, tz) ? `${dayBefore(time, tz)}, whole day` : formatDateTime(time, tz));

/** A time limit: "12 Jun, 10:38", or "end of 12 Jun" when it is midnight, which reads as the start of a day too. */
export const formatDeadline = (time, tz = DEFAULT_TZ) => (isWholeDay(time, tz) ? `end of ${dayBefore(time, tz)}` : formatDateTime(time, tz));

/** The YYYY-MM-DD date of a moment, as a date field takes it. */
export const isoDay = (time, tz = DEFAULT_TZ) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(time));

/** "13 Jun 2026" for a YYYY-MM-DD date. */
export function formatDate(date) {
  if (!date) return "–";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

/** Minutes as "45 min", "2 h 5 min" or "1 day 3 h". */
export function formatDuration(minutes) {
  if (minutes == null || Number.isNaN(minutes)) return "–";
  const m = Math.round(Math.abs(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h < 24) return rest ? `${h} h ${rest} min` : `${h} h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d} day${d > 1 ? "s" : ""} ${rh} h` : `${d} day${d > 1 ? "s" : ""}`;
}

export const minutesBetween = (from, to) => (new Date(to) - new Date(from)) / 60000;

/** 0.667 to "66.7%"; null to "–". */
export function formatPct(value, digits = 1) {
  if (value == null) return "–";
  return `${(value * 100).toFixed(digits).replace(/\.0$/, "")}%`;
}

export const formatNumber = (n) => (n == null ? "–" : Number(n).toLocaleString("en-GB", { maximumFractionDigits: 1 }));

/**
 * What the flag's timer says right now, for the list and the card.
 * Returns { text, tone } where tone is "overdue", "soon" or "calm"; null when no timer runs.
 * Without a campaign clock (the engine has no replay yet) it shows the deadline itself.
 */
export function timerFor(flag, now, tz = DEFAULT_TZ) {
  if (!flag || flag.level > 1) return null; // a reported flag waits for nobody
  if (now == null) {
    if (flag.status === "NEW" && flag.ackDueAt) return { text: `Start review by ${formatDeadline(flag.ackDueAt, tz)}`, tone: "calm" };
    if (flag.closeDueAt && !["CLOSED", "DISMISSED"].includes(flag.status)) return { text: `Close by ${formatDeadline(flag.closeDueAt, tz)}`, tone: "calm" };
    return null;
  }
  if (flag.status === "NEW" && flag.ackDueAt) {
    const left = minutesBetween(now, flag.ackDueAt);
    if (left < 0) return { text: `Start review overdue by ${formatDuration(left)}`, tone: "overdue" };
    return { text: `${formatDuration(left)} left to start review`, tone: left <= 10 ? "soon" : "calm" };
  }
  if (flag.closeDueAt && !["CLOSED", "DISMISSED"].includes(flag.status)) {
    const left = minutesBetween(now, flag.closeDueAt);
    if (left < 0) return { text: `Close overdue by ${formatDuration(left)}`, tone: "overdue" };
    return { text: `${formatDuration(left)} left to close`, tone: left <= 30 ? "soon" : "calm" };
  }
  return null;
}

/**
 * The time limit that runs on a flag now, from when it was raised: { part (0 to 1, used up), left ("1 day 21 h"),
 * short ("1 d", for a small space), tone }. Null when none runs or a time is not known.
 */
export function timeLeft(flag, now) {
  if (!flag || !now || flag.level > 1 || ["CLOSED", "DISMISSED"].includes(flag.status)) return null;
  const due = flag.status === "NEW" && flag.ackDueAt ? flag.ackDueAt : flag.closeDueAt;
  const total = due && flag.detectedAt ? minutesBetween(flag.detectedAt, due) : 0;
  if (!(total > 0)) return null;
  const left = Math.min(total, Math.max(0, minutesBetween(now, due)));
  const part = 1 - left / total;
  const short = left >= 1440 ? `${Math.floor(left / 1440)} d` : left >= 60 ? `${Math.floor(left / 60)} h` : `${Math.ceil(left)} min`;
  return { part, left: left > 0 && left < 1 ? "Under 1 min" : formatDuration(left), short, tone: left === 0 ? "overdue" : part >= 0.75 ? "soon" : "calm" };
}

/** Last part of an area path, for when no name is known: "d1/b1/a1/" to "a1". */
export const areaShort = (path) => (path || "").split("/").filter(Boolean).pop() || path;

/** A text with each known area path written as its name. `names` maps paths ("d1/b1/") to names. */
export function withAreaNames(text, names) {
  const paths = Object.keys(names).sort((a, b) => b.length - a.length); // the longest first: "d1/b1/" also holds "d1/"
  return paths.reduce((out, path) => {
    const code = path.replace(/^\/+|\/+$/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return code ? out.replace(new RegExp(`(?<![\\w/-])${code}(?:/(?![\\w-])|(?![\\w/-]))`, "g"), () => names[path]) : out;
  }, text);
}

// The engine should never send these. This is a second guard, on the words in an evidence key.
const PRIVATE_WORDS = new Set(
  ("name names lat latitude lon lng long longitude gps geo location locations coordinate coordinates point points child children " +
    "beneficiary beneficiaries household households phone mobile email address age dob birth gender").split(" "),
);
const isObject = (v) => v !== null && typeof v === "object";

/** Evidence that may be shown, and how many entries were held back. Keys with a label above are known counts and times. */
export function safeEvidence(evidence) {
  const all = Object.entries(evidence || {});
  const shown = all.filter(([key, value]) => {
    if (isObject(value) && !(Array.isArray(value) && !value.some(isObject))) return false;
    if (Object.hasOwn(EVIDENCE_LABELS, key)) return true;
    const words = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z]+/);
    return !words.some((w) => PRIVATE_WORDS.has(w));
  });
  return { shown, hidden: all.length - shown.length };
}

/** The engine leaves out hours with no deliveries. Put them back as 0, so the chart shows a gap as a gap. */
export function fillHours(hours = []) {
  if (!hours.length) return [];
  const count = new Map(hours.map((h) => [h.hour, h.deliveries]));
  const first = Math.min(...count.keys());
  const last = Math.max(...count.keys());
  return Array.from({ length: last - first + 1 }, (_, i) => ({ hour: first + i, deliveries: count.get(first + i) ?? 0 }));
}

/** Human label and value for one evidence entry. */
export function formatEvidence(key, value, tz) {
  const label = EVIDENCE_LABELS[key] || key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  let text;
  if (key === "round_closed_by") text = ROUND_CLOSED_BY[value] || value;
  else if (typeof value === "boolean") text = value ? "Yes" : "No";
  else if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) text = formatDateTime(value, tz);
  else if (typeof value === "number" && key.endsWith("_pct")) text = `${formatNumber(value)}%`;
  else if (typeof value === "number" && key.endsWith("_m")) text = `${formatNumber(value)} m`;
  else if (typeof value === "number") text = formatNumber(value);
  else if (Array.isArray(value)) text = value.join(", ");
  else if (value && typeof value === "object") text = JSON.stringify(value);
  else text = value ?? "–";
  return { label, text };
}

/** "1 flag", "3 flags". Pass the singular noun phrase. */
export const plural = (n, noun) => `${n ?? 0} ${noun}${n === 1 ? "" : "s"}`;

/**
 * Rule parameters as label, value and unit. The rule's `tunable` list wins;
 * PARAM_LABELS covers the rest; an unknown key is shown in words.
 */
export function paramList(params = {}, tunable = []) {
  return Object.entries(params || {}).map(([key, value]) => {
    const spec = tunable?.find((t) => t.param === key) || PARAM_LABELS[key];
    const label = spec?.label || key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
    return { key, label, value, unit: spec?.unit || "" };
  });
}

/** "20 deliveries", "50%", "2×", "09:00" for one parameter value. */
export function paramValue({ value, unit }) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" && PARAM_VALUES[value]) return PARAM_VALUES[value];
  if (unit === "%" || unit === "×") return `${value}${unit}`;
  if (unit === "hour") return `${String(value).padStart(2, "0")}:00`;
  return unit ? `${value} ${value === 1 ? singular(unit) : unit}` : String(value);
}

/** "deliveries" to "delivery", "days" to "day"; other units stay. */
const singular = (unit) => (unit.endsWith("ies") ? `${unit.slice(0, -3)}y` : unit.endsWith("s") ? unit.slice(0, -1) : unit);

/** "Window length 10 minutes, Most deliveries allowed 20 deliveries". */
export const paramText = (params, tunable) =>
  paramList(params, tunable).map((p) => `${p.label} ${paramValue(p)}`).join(", ");

/** A code in words: "deliveries_in_window" to "Deliveries in window". */
const words = (code) => String(code).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Two conditions of a rule may measure the same, one for workers and one for areas, each with its own limit. */
export const sameCondition = (a, b) => a.metric === b.metric && (a.subject ?? null) === (b.subject ?? null);
const SUBJECTS = { days_open: { WORKER: " to or from a worker", AREA: " between two stores" } };
/** Who a condition is for, to follow its words; empty when it is for all. */
export const subjectText = (c) => (c.subject ? SUBJECTS[c.metric]?.[c.subject] ?? { WORKER: " for a worker", AREA: " for an area" }[c.subject] ?? "" : "");

/** "Deliveries in the window over 20" or "Share with no recorded visit over 20%" for one rule condition. */
export function conditionText(c, unit = "") {
  const limit = unit === "%" ? `${c.limit}%` : unit ? `${c.limit} ${c.limit === 1 ? singular(unit) : unit}` : String(c.limit);
  return `${METRIC_LABELS[c.metric] || words(c.metric)}${subjectText(c)} ${OPS[c.op] || c.op} ${limit}`;
}

// What a condition measures, to follow "More than 20" or "At least 3%".
const hourOf = (h) => paramValue({ value: h, unit: "hour" });
const PHRASES = {
  deliveries_in_window: (p) => `deliveries in ${p.window_minutes} minutes`,
  deliveries_outside_hours: (p) => `deliveries outside ${hourOf(p.start_hour)} to ${hourOf(p.end_hour)}`,
  given_over_received_pct: () => "over what was received",
  not_returned_pct: () => "of the stock not given out or returned",
  packs: () => "packs",
  days_open: () => "days without confirmation",
  hours_without_sync: () => "hours without a sync",
  uncovered_pct: () => "of expected visits missing",
  repeats: () => "repeated records of a child in the same round",
  two_strengths: () => "record with a different dose of the medicine in the same round",
  share_outside_pct: () => "of deliveries far from the area centre",
  homes_at_spot: () => "homes recorded at one spot",
  spot_share_pct: () => "of the worker's homes that day at that spot",
  children_changed: (p) => `children whose age was changed up to ${p.minutes_before} minutes before the medicine`,
  not_returned_packs: () => "packs",
  difference_packs: () => "packs between the count and the records",
  difference_pct: () => "of the packs in the records",
};

/**
 * When a rule flags, in one short sentence: "More than 20 deliveries in 10 minutes."
 * A condition without a phrase of its own keeps its label and limit.
 */
export function ruleSentence(rule, unitOf = () => "") {
  if (!rule.when?.length) return "Nothing to measure yet.";
  const parts = rule.when.map((c) => {
    const phrase = PHRASES[c.metric]?.(rule.params || {});
    if (!phrase || !["GT", "GTE"].includes(c.op) || phrase.includes("undefined")) return conditionText(c, unitOf(c.metric));
    if (c.op === "GT" && c.limit === 0) return `Any ${phrase}`;
    return `${c.op === "GT" ? "More than" : "At least"} ${c.limit}${c.metric.endsWith("_pct") ? "%" : ""} ${phrase}${subjectText(c)}`;
  });
  // Conditions for different subjects never meet, so either one flags.
  const joint = rule.when.length > 1 && rule.when.every((c) => c.subject) ? ", or " : ", and ";
  return `${parts.map((t, i) => (i ? t[0].toLowerCase() + t.slice(1) : t)).join(joint)}.`;
}

/** "AB" for "Aisha Bello". */
export const initials = (name = "") =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a rule draft changes against the version that runs, one line each:
 * "Deliveries in the window over 20 → over 24", "Window length 10 minutes → 15 minutes".
 * `unitOf(metric)` gives a condition's unit, from the signal catalog.
 */
export function ruleChanges(draft, current, unitOf = () => "") {
  if (!draft || !current) return [];
  const out = [];
  const was = current.when || [];
  const now = draft.when || [];
  for (const c of now) {
    const before = was.find((b) => sameCondition(b, c));
    const after = conditionText(c, unitOf(c.metric));
    if (!before) out.push(`New condition: ${after}`);
    else if (before.limit !== c.limit || before.op !== c.op) {
      out.push(`${conditionText(before, unitOf(c.metric))} → ${after.slice(after.indexOf(OPS[c.op] || c.op))}`);
    }
  }
  for (const b of was) if (!now.some((c) => sameCondition(b, c))) out.push(`No longer checked: ${conditionText(b, unitOf(b.metric))}`);
  const before = Object.fromEntries(paramList(current.params).map((p) => [p.key, p]));
  for (const p of paramList(draft.params)) {
    const b = before[p.key];
    if (!b || !same(b.value, p.value)) out.push(`${p.label} ${b ? paramValue(b) : "not set"} → ${paramValue(p)}`);
  }
  if (draft.severity && draft.severity !== current.severity) out.push(`Severity ${current.severity} → ${draft.severity}`);
  if (!same(draft.skipWhen || [], current.skipWhen || [])) out.push("When to skip a flag changes");
  return out;
}

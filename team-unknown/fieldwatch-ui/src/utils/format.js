import { EVIDENCE_LABELS, PARAM_LABELS, PARAM_VALUES, ROUND_CLOSED_BY } from "./constants.js";

const DEFAULT_TZ = "Asia/Kolkata";
const formatters = new Map();
const fmt = (tz, opts) => {
  const key = tz + JSON.stringify(opts);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }));
  return formatters.get(key);
};

/** "10:38" in the campaign's time zone. */
export function formatTime(iso, tz = DEFAULT_TZ) {
  if (!iso) return "–";
  return fmt(tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/** "12 Jun, 10:38". */
export function formatDateTime(iso, tz = DEFAULT_TZ) {
  if (!iso) return "–";
  return fmt(tz, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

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

export const minutesBetween = (fromIso, toIso) => (new Date(toIso) - new Date(fromIso)) / 60000;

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
export function timerFor(flag, nowIso, tz = DEFAULT_TZ) {
  if (!flag) return null;
  if (!nowIso) {
    if (flag.status === "NEW" && flag.ack_due_at) return { text: `Start review by ${formatDateTime(flag.ack_due_at, tz)}`, tone: "calm" };
    if (flag.close_due_at && !["CLOSED", "DISMISSED"].includes(flag.status)) return { text: `Close by ${formatDateTime(flag.close_due_at, tz)}`, tone: "calm" };
    return null;
  }
  if (flag.status === "NEW" && flag.ack_due_at) {
    const left = minutesBetween(nowIso, flag.ack_due_at);
    if (left < 0) return { text: `Start review overdue by ${formatDuration(left)}`, tone: "overdue" };
    return { text: `${formatDuration(left)} left to start review`, tone: left <= 10 ? "soon" : "calm" };
  }
  if (flag.close_due_at && !["CLOSED", "DISMISSED"].includes(flag.status)) {
    const left = minutesBetween(nowIso, flag.close_due_at);
    if (left < 0) return { text: `Close overdue by ${formatDuration(left)}`, tone: "overdue" };
    return { text: `${formatDuration(left)} left to close`, tone: left <= 30 ? "soon" : "calm" };
  }
  return null;
}

/** Last part of an area path, for when no name is known: "d1/b1/a1/" to "a1". */
export const areaShort = (path) => (path || "").split("/").filter(Boolean).pop() || path;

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

/** "AB" for "Aisha Bello". */
export const initials = (name = "") =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";

// Dates as people read them. Campaign time is shown in the campaign's time zone, real time in the reader's own.
let zone = "UTC", known = false;
export function setZone(z) {
  try { new Intl.DateTimeFormat("en-GB", { timeZone: z || undefined }); zone = z || "UTC"; known = Boolean(z); } catch { zone = "UTC"; known = false; }
}
export const zoneNote = () => (known ? "" : " UTC");

const DAY = { day: "numeric", month: "short", year: "numeric" }, CLOCK = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
const f = (iso, opts, timeZone) => new Intl.DateTimeFormat("en-GB", { ...opts, timeZone }).format(new Date(iso));
const bad = (iso) => iso == null || Number.isNaN(Date.parse(iso));

export const day = (iso) => (bad(iso) ? "date not known" : f(iso, DAY, zone));
export const clock = (iso) => (bad(iso) ? "time not known" : f(iso, CLOCK, zone));
export const moment = (iso) => (bad(iso) ? "time not known" : `${day(iso)}, ${clock(iso)}`);
/** From when to when. One moment stays one moment; the day is written once if both are on it. */
export function range(from, to) {
  if (bad(from) || bad(to)) return moment(bad(from) ? to : from);
  if (moment(from) === moment(to)) return moment(from);
  return day(from) === day(to) ? `${moment(from)} to ${clock(to)}` : `${moment(from)} to ${moment(to)}`;
}
/** Plain dates such as 2026-07-02, both included. */
export function days(from, to) {
  if (bad(from) || bad(to)) return "";
  const a = f(from, DAY, "UTC"), b = f(to, DAY, "UTC");
  return a === b ? a : `${a.slice(-4) === b.slice(-4) ? a.slice(0, -5) : a} to ${b}`;
}
export const own = (iso) => (bad(iso) ? "time not known" : `${f(iso, DAY)}, ${f(iso, CLOCK)}`);

/** Beside a list: "Up to date" only while connected, otherwise from when it is, in the reader's own time like the banner. */
export function freshness({ connected, lostAt } = {}, now = Date.now()) {
  if (connected || !lostAt) return "Up to date";
  const at = new Date(lostAt).toISOString(); return `As of ${f(at, DAY) === f(new Date(now).toISOString(), DAY) ? f(at, CLOCK) : own(at)}`;
}

const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export function length(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 1) return "less than a minute";
  if (min < 60) return count(min, "minute");
  const hours = Math.floor(min / 60);
  if (hours < 48) return min % 60 && hours < 10 ? `${count(hours, "hour")} ${count(min % 60, "minute")}` : count(hours, "hour");
  return count(Math.floor(hours / 24), "day");
}
/** How long a request may still be answered. null: it has no known end. */
export function left(iso, now = Date.now()) {
  if (bad(iso)) return null;
  const ms = Date.parse(iso) - now;
  return ms <= 0 ? { over: true, text: "The time to answer is over" } : { over: false, text: `${length(ms).replace(/^l/, "L")} left to answer` };
}
export const ago = (iso, now = Date.now()) => (bad(iso) ? null : length(Math.max(0, now - Date.parse(iso))));
export { count };

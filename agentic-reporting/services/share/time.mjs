// When a schedule runs next, in the campaign's own time zone. Pure functions, no clock inside.
const fmt = new Map();
const parts = (tz) => {
  let f = fmt.get(tz);
  if (!f) fmt.set(tz, (f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })));
  return f;
};
export function validZone(tz) { try { parts(tz); return typeof tz === "string" && tz.length > 0; } catch { return false; } }

function local(ms, tz) {
  const o = Object.fromEntries(parts(tz).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { date: `${o.year}-${o.month}-${o.day}`, time: `${o.hour}:${o.minute}`, asUtc: Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second) };
}
export const localDate = (at, tz) => local(+new Date(at), tz).date;
export const localTime = (at, tz) => local(+new Date(at), tz).time;

/** Local date and time -> instant. In a skipped hour: just after the gap. In a repeated hour: the first one. */
export function toInstant(date, time, tz) {
  const want = Date.parse(`${date}T${time}:00Z`);
  const offsets = [want - 864e5, want + 864e5].map((t) => local(t, tz).asUtc - t);
  const hits = offsets.map((o) => want - o).filter((t) => local(t, tz).asUtc === want);
  return new Date(hits.length ? Math.min(...hits) : want - Math.min(...offsets));
}
export const addDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);

export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export function fits(rule, date, cycles = []) {
  if (rule.type === "campaign_days") return cycles.some((c) => date >= c.from && date <= c.to);
  if (rule.type === "end_of_cycle") return cycles.some((c) => date === c.to);
  if (rule.type === "weekly") return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] === rule.weekday;
  if (rule.type === "monthly") { const [y, m, d] = date.split("-").map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return d === (rule.monthDay === "last" ? last : Math.min(rule.monthDay, last)); } // the 31st is the last day of a shorter month
  return true; // daily, and conditions (looked at once a day)
}

/** The first run strictly after `after`, and never before the rule's own `startsOn`, or null when there is none before `endsOn`. */
export function nextRun(rule, { timezone, cycles = [], endsOn = null }, after) {
  const from = +new Date(after);
  const last = rule.type === "daily" || rule.type === "weekly" || rule.type === "monthly" || rule.type === "condition" ? endsOn : [endsOn, cycles.map((c) => c.to).sort().at(-1) ?? "0000"].filter(Boolean).sort()[0];
  for (let d = localDate(from, timezone), i = 0; i < 1500; i++, d = addDay(d)) {
    if (last && d > last) return null;
    if ((rule.startsOn && d < rule.startsOn) || !fits(rule, d, cycles)) continue;
    const at = toInstant(d, rule.time, timezone);
    if (+at > from) return at.toISOString();
  }
  return null;
}
export function nextRuns(rule, ctx, after, n = 5) {
  const out = [];
  for (let at = nextRun(rule, ctx, after); at && out.length < n; at = nextRun(rule, ctx, at)) out.push(at);
  return out;
}

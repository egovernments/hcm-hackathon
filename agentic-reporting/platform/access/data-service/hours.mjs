// Visits by the hour of a day, and the moment the data goes up to. The data servers count visits by whole days, so that nothing tells the time of a visit
// whose result is kept back. Here the hours come back for the visits that may show theirs; the others are one number beside them, never a point at midnight.
// Every question below goes to the data server as the same person: this file opens nothing.
const plain = (x) => x !== null && typeof x === "object" && !Array.isArray(x), two = (n) => String(n).padStart(2, "0"), HOURS = Array.from({ length: 24 }, (_, i) => `${two(i)}:00`);
export const NO_HOUR = { ok: false, kind: "refused", code: "NO_HOUR", use: "day", error: "Visits can't be counted by the hour in this way. Choose days, or split by Hour captured." };
export const NO_UPTO = { ok: false, kind: "refused", code: "NO_DATA_UP_TO", error: "How far the data goes can be asked for a campaign and a place only." };
/** The measures that count visits, also those worked out from them. */
export function visitMeasures(pack, tables) {
  const visits = (e) => tables.includes(pack.entities[e]?.source), found = new Set(pack.measures.filter((m) => visits(m.entity)).map((m) => m.key));
  for (let n = -1; n !== found.size;) { n = found.size; for (const m of pack.measures) if (m.derived && (m.derived.match(/[A-Za-z_]\w*/g) ?? []).some((w) => found.has(w))) found.add(m.key); }
  return found;
}
/** Does this question count visits by the hour, or in a window of hours, in any way at all? */
export function asksForAnHour(visits, q) {
  if (!plain(q)) return false; let hour = false, visit = false;
  const look = (x, k) => { if (typeof x === "string") { if ((k === "grain" && x === "hour") || (["last", "every"].includes(k) && /^\s*\d+\s*h/i.test(x))) hour = true; if (visits.has(x)) visit = true; } else if (plain(x) || Array.isArray(x)) for (const [i, y] of Object.entries(x)) look(y, Array.isArray(x) ? k : i); };
  look(q, ""); return hour && visit;
}
/** The one shape that is answered with hours: a plain series, over whole days, not split. */
export const canShowHours = (q) => plain(q) && q.kind === "series" && q.grain === "hour" && Object.keys(q).every((k) => ["kind", "measure", "measures", "grain", "time", "filters"].includes(k)) && !/h/i.test(String(q.time?.last ?? "")) && (q.filters === undefined || (Array.isArray(q.filters) && q.filters.length < 20));
const only = (q, op, value) => ({ ...q, filters: [...(q.filters ?? []), { dimension: "capture_hour", op, value }] });
/** `ask(queries)` gives id -> result. `says` is the policy's word for an hour that isn't shown. */
export async function byHour(ask, says, q) {
  const day = { ...q, grain: "day" }, { grain: _, ...value } = { ...q, kind: "value" }, half = (hours) => only({ ...day, by: "capture_hour" }, "in", hours); // twelve lines at most in one series
  const r = await ask({ whole: day, early: half(HOURS.slice(0, 12)), late: half(HOURS.slice(12)), rest: only(value, "eq", says) });
  if (!r.whole?.ok) return r.whole ?? NO_HOUR; if (!r.early?.ok || !r.late?.ok || !r.rest?.ok) return NO_HOUR;
  const rows = []; for (const { group, series, ...x } of [...r.early.data.rows, ...r.late.data.rows]) { if (!HOURS.includes(series)) return NO_HOUR; if (x.count || x.value) rows.push({ group: `${String(group).slice(0, 10)}T${series}`, ...x }); }
  rows.sort((a, b) => (a.group < b.group ? -1 : a.group > b.group ? 1 : 0)); const left = r.rest.data.rows[0], n = left?.count ?? 0;
  return { ...r.whole, data: { ...r.whole.data, rows, hourNotShown: { label: says, value: n ? left.value : 0, count: n } }, ...(r.whole.describes ? { describes: `${r.whole.describes.replace("per day", "per hour")}${n ? ` ${n} more ${n === 1 ? "is" : "are"} counted for the day only: ${says}.` : ""}` } : {}) };
}
/** The last day with a visit, and the last hour of it that may be shown. For a campaign and a place only, so it is never about one visit. */
export async function dataUpTo(ask, places, q) {
  if (Object.keys(q).some((k) => !["kind", "filters"].includes(k)) || (q.filters !== undefined && !(Array.isArray(q.filters) && q.filters.length < 19 && q.filters.every((f) => ["campaign", ...places].includes(f?.dimension) && ["eq", "in"].includes(f.op))))) return NO_UPTO;
  const filters = q.filters ?? [], all = (await ask({ days: { kind: "series", measure: "tasks", grain: "day", filters } })).days; if (!all?.ok) return all ?? NO_UPTO;
  const day = all.data.rows.filter((r) => r.value > 0).map((r) => String(r.group).slice(0, 10)).sort().at(-1) ?? null, extra = all.limitedTo ? { limitedTo: all.limitedTo } : {}; if (!day) return { ok: true, data: { day: null, hour: null, from: null, to: null }, ...extra };
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 864e5).toISOString().slice(0, 10), h = (await ask({ hours: { kind: "breakdown", dimension: "capture_hour", measure: "tasks", limit: 30, filters, time: { from: `${day}T00:00:00Z`, to: `${next}T00:00:00Z` } } })).hours;
  const hour = h?.ok ? h.data.rows.filter((r) => r.value > 0 && HOURS.includes(r.group)).map((r) => r.group).sort().at(-1) ?? null : null, n = hour ? Number(hour.slice(0, 2)) + 1 : 0;
  return { ok: true, data: { day, hour, from: hour ? `${day}T${hour}` : null, to: hour ? (n === 24 ? `${next}T00:00` : `${day}T${two(n)}:00`) : null }, ...extra };
}

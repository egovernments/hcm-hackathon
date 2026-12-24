// The dates a report is about: always from and to, both included. What a figure does with them is the catalogue's rule (app/catalogue/ranges.mjs).
import { applyRange } from "../../app/catalogue/ranges.mjs";

const DAY = /^\d{4}-\d\d-\d\d$/, move = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const long = (d, o) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${d}T00:00:00Z`));
export const isRange = (r) => DAY.test(r?.from ?? "") && DAY.test(r?.to ?? "") && r.from <= r.to;
export const lastDays = (n, upTo) => ({ from: move(upTo, 1 - n), to: upTo });

/** "3 to 5 July 2026", "29 July to 2 August 2026", "3 July 2026" */
export function rangeText({ from, to }) {
  const end = long(to, { day: "numeric", month: "long", year: "numeric" });
  if (from === to) return end;
  return `${long(from, { day: "numeric", ...(from.slice(0, 7) !== to.slice(0, 7) && { month: "long" }), ...(from.slice(0, 4) !== to.slice(0, 4) && { year: "numeric" }) })} to ${end}`;
}
/** A stored time (its end not included, as the data service has it) as first and last day. */
function days(time, upTo) {
  if (!time) return null;
  if (time.last) { const n = /^(\d+)d$/.exec(time.last)?.[1]; return n && upTo ? lastDays(Number(n), upTo) : null; }
  if (!time.from || !time.to) return null;
  const from = time.from.slice(0, 10), to = /T00:00:00(\.000)?Z$/.test(time.to) || DAY.test(time.to) ? move(time.to.slice(0, 10), -1) : time.to.slice(0, 10);
  return isRange({ from, to }) ? { from, to } : null;
}
/** The dates of a report: those it names, or those of its first number. Null means it isn't limited to dates. */
export function rangeOf(spec, upTo, periods = [], campaign) {
  if (isRange(spec.range)) return { from: spec.range.from, to: spec.range.to };
  if (Number.isInteger(spec.range?.last) && upTo) return lastDays(spec.range.last, upTo);
  const asked = spec.sections.filter((s) => s.query?.kind), first = asked.find((s) => s.query.kind === "value") ?? asked[0];
  const byTime = days(first?.query.time, upTo); if (byTime) return byTime;
  const cycle = [...(spec.filters ?? []), ...(first?.query.filters ?? [])].find((f) => f.dimension === "cycle" && (f.op ?? "eq") === "eq"), p = cycle && periods.find((x) => x.campaign === campaign && x.cycle === cycle.value);
  return p ? { from: p.from, to: p.to } : null; // a report about one cycle is about its days
}
/** The dates a link has to name to open as it was sent: null when the report itself is fixed to them, or has none. */
export function linkDates(range, spec, periods, campaign) {
  const fixed = range && rangeOf(spec, null, periods, campaign);
  return !range || (fixed?.from === range.from && fixed.to === range.to) ? null : { from: range.from, to: range.to };
}
/** Every part of the report for these dates, each by its own rule. A part no rule is known for stays as it is. */
export function withRange(spec, range, catalogue, campaign) {
  const rule = new Map(catalogue.measures.map((m) => [m.key, m.overRange]));
  const free = (q) => { const { time, ...rest } = q; return { ...rest, ...(q.filters && { filters: q.filters.filter((f) => f.dimension !== "cycle") }) }; }; // other dates than the report was saved with
  return { ...spec, range, ...(spec.filters && { filters: spec.filters.filter((f) => f.dimension !== "cycle") }), sections: spec.sections.map((s) => s.query?.kind ? { ...s, query: applyRange((s.overRange ?? rule.get(s.query.measure)) === "none" ? s.query : free(s.query), s.overRange ?? rule.get(s.query.measure), range, catalogue.periods ?? [], campaign) } : s) };
}
/** Partners' figures are totals without days, so a partner version is about the whole campaign (or a cycle, which they do have). */
export const NO_DAYS = "Figures in a partner version cover the whole campaign, not single days.";
export function withoutDays(spec) {
  const { range, ...rest } = spec, dated = Boolean(range) || (spec.sections ?? []).some((s) => s.query?.time);
  return { dated, spec: dated ? { ...rest, sections: spec.sections.map((s) => { if (!s.query?.time) return s; const { time, ...query } = s.query; return { ...s, query }; }) } : spec };
}
/**
 * What the figures of a partner version cover: { what: "campaign" | "cycle", cycles, from, to, text, instead }. from and to are the campaign's own days,
 * null where the catalogue doesn't know them; `instead` is the range the report asked for, which partners' figures can't follow.
 */
export function coverage(spec, { periods = [], campaign, upTo, asked } = {}) {
  const cyclesIn = (l) => (l ?? []).filter((f) => f?.dimension === "cycle" && ["eq", "in"].includes(f.op ?? "eq")).flatMap((f) => [f.value].flat()), whole = cyclesIn(spec.filters), parts = (spec.sections ?? []).filter((s) => s.query?.kind).map((s) => cyclesIn(s.query.filters));
  const same = parts.length && parts[0].length && parts.every((p) => String(p) === String(parts[0])) ? parts[0] : [], cycles = whole.length ? whole : same, mine = periods.filter((p) => p.campaign === campaign && (!cycles.length || cycles.includes(p.cycle)));
  const from = mine.map((p) => p.from).sort()[0] ?? null, to = mine.map((p) => p.to).sort().at(-1) ?? null, name = cycles.length ? cycles.join(" and ").replace(/^C/, "c").replaceAll(" and C", " and c") : "whole campaign";
  const dated = withoutDays(spec).dated, instead = asked ? days(asked, upTo) : dated ? rangeOf({ ...spec, filters: [], sections: (spec.sections ?? []).map((s) => s.query ? { ...s, query: { ...s.query, filters: [] } } : s) }, upTo) : null;
  return { what: cycles.length ? "cycle" : "campaign", cycles, from, to, text: `${name}${from ? `, ${rangeText({ from, to })}` : ""}`, instead: instead && (instead.from !== from || instead.to !== to) ? instead : null };
}
export { applyRange };

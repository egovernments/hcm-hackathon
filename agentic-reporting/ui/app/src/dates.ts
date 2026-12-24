/* The dates a report is about: a first and a last day, both included, for every part at once. What a figure does with them is the
   catalogue's rule (app/catalogue/ranges.mjs). The dates go into each part's own question, so files, messages and schedules follow. */
// @ts-ignore plain JavaScript, shared with the catalogue
import { applyRange, periodOf } from "../../../app/catalogue/ranges.mjs";
// @ts-ignore plain JavaScript, shared with the reading page
import { aboutCycle, oneCycle, untimed } from "./untimed.mjs";
import { day } from "./lib";
import type { Dates, OverRange, Pack, Period, ReplayAt, Section, Spec } from "./types";

const plus = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const CUT = ["cycle", "campaign_day"], cap = (t: string) => t ? t[0].toUpperCase() + t.slice(1) : t;
export const campOf = (spec: Pick<Spec, "campaign" | "filters">) => { const f = spec.filters.find((f) => f.dimension === "campaign")?.value; return String((Array.isArray(f) ? f[0] : f) ?? spec.campaign ?? ""); };
export const periodsOf = (pack: Pack, camp: string): Period[] => pack.periods.filter((p) => p.campaign === camp);
export type CampDay = { date: string; group: string; note: string };
/** Every campaign day, for the shared date control: "30 Jul, day 1" under "Cycle 2". */
export const daysOf = (ps: Period[]): CampDay[] => ps.flatMap((p) => Array.from({ length: (Date.parse(p.to) - Date.parse(p.from)) / 864e5 + 1 }, (_, i) => ({ date: plus(p.from, i), group: p.cycle, note: `day ${i + 1}` })));
/** The ready choices, each with its dates in the label. */
export function choicesOf(ps: Period[]): { label: string; from: string; to: string }[] {
  const out: { label: string; from: string; to: string }[] = [], add = (label: string, from: string, to: string) => out.push({ label: `${label}, ${words(from, to, false)}`, from, to }), many = ps.length > 1;
  for (const p of ps) { if (many) add(p.cycle, p.from, p.to); if (p.mopUp) { add(many ? `${p.cycle}, main days` : "Main days", p.main.from, p.main.to); add(many ? `${p.cycle}, mop-up days` : "Mop-up days", p.mopUp.from, p.mopUp.to); } }
  const z = ps.at(-1); if (z) { const a = plus(z.to, -2); add("Last 3 days", a < z.from ? z.from : a, z.to); add("Last day", z.to, z.to); } return out;
}
/** The real first and last day. "The last 3 days" moves with the data. Null when the data's last day isn't known: today's date never stands in for it. */
export function span(pack: Pack, d: Dates): { from: string; to: string } | null {
  if ("from" in d) return d; const end = pack.asOf.lastDay; if (!end) return null; return { from: plus(end, 1 - d.last), to: end };
}
export const words = (from: string, to: string, year = true) => from === to ? day(from, year) : `${from.slice(0, 7) === to.slice(0, 7) ? String(+from.slice(8)) : day(from)} to ${day(to, year)}`;
/** "Cycle 2, 30 Jul to 1 Aug 2026", with "days 1 to 3" beside it. */
export function saying(pack: Pack, spec: Parameters<typeof said>[1], covers?: { what: string; cycles: string[]; from: string | null; to: string | null } | null): { main: string; hint: string } {
  const own = said(pack, spec); return covers?.from && covers.to ? { ...own, main: `${covers.what === "cycle" ? covers.cycles.join(" and ") : "Whole campaign"}, ${words(covers.from, covers.to)}`, ...(covers.what === "cycle" ? { hint: "" } : {}) } : own;
}
function said(pack: Pack, spec: Pick<Spec, "campaign" | "filters" | "range"> & Partial<Pick<Spec, "audience" | "sections">>): { main: string; hint: string } {
  const ps = periodsOf(pack, campOf(spec));
  if (spec.audience === "partner" && ps.length) {
    const c = oneCycle({ filters: spec.filters, sections: spec.sections ?? [] }), p = c ? ps.find((x) => x.cycle === c) : null, whole = !p, target = (spec.sections ?? []).some((s) => [s.query.measure, ...(s.query.measures ?? [])].some((k) => DAY_TARGET.test(k ?? "")));
    return { main: `${p && ps.length > 1 ? p.cycle : "Whole campaign"}, ${words(p?.from ?? ps[0].from, p?.to ?? ps.at(-1)!.to)}`, hint: whole && target ? "against the whole target" : "" };
  }
  const only = spec.range ? null : aboutCycle({ filters: spec.filters, sections: spec.sections ?? [] }), its = ps.length > 1 && ps.find((x) => x.cycle === only);
  if (its) return { main: `${its.cycle}, ${words(its.from, its.to)}`, hint: "" };
  if (!spec.range) return { main: "The whole campaign", hint: ps.length ? words(ps[0].from, ps.at(-1)!.to) : "" };
  const known = span(pack, spec.range); if (!known) return { main: "last" in spec.range ? spec.range.last === 1 ? "The last day" : `The last ${spec.range.last} days` : "", hint: "the last day of the data isn't known" };
  const { from, to } = known, hit = daysOf(ps).filter((d) => d.date >= from && d.date <= to), names = [...new Set(hit.map((d) => d.group))], n = (x?: CampDay) => x?.note.slice(4), a = hit[0], z = hit.at(-1), one = names.length === 1 ? ps.find((p) => p.cycle === names[0])! : null;
  const hint = !a ? "no work in these dates" : !one ? names.join(" and ") : one.from >= from && one.to <= to ? "every day of it" : a === z ? `day ${n(a)}` : `days ${n(a)} to ${n(z)}`;
  return { main: ("last" in spec.range ? `The last ${spec.range.last} days, now ` : one && ps.length > 1 ? one.cycle + ", " : "") + words(from, to), hint };
}

const DAY_TARGET = /^(target_achievement(_once)?|population_coverage|net_coverage|household_coverage|people_coverage)$/;
/** Shares of a full target, and the same share of the target for the chosen days. */
export const FOR_THESE_DAYS: Record<string, string> = { coverage_of_whole_target_so_far: "target_achievement", net_coverage_of_whole_target_so_far: "net_coverage" };
/** A part keeps its own dates when a person chose them for it, or when the report was written around one cycle. */
export const ownDates = (s: Section) => !!s.query.kind && (!!s.ownDates || (!s.replay && !s.dated && !!s.query.filters?.some((f) => CUT.includes(f.dimension))));
/** What this part's figure does with dates: its own rule first, then its number's. */
export const ruleOf = (pack: Pack, s: Section): OverRange => { const q = s.query, m = pack.measures.get(q.measure ?? ""), e = pack.entities.get(q.entity ?? m?.entity ?? ""); return s.overRange && (!s.ruleFor || s.ruleFor === q.measure) ? s.overRange : m?.overRange ?? (e?.hasTime ? "dates" : "none"); };

/** One part's question for these dates, and in `covers` what its figure then means. */
function cut(pack: Pack, s: Section, camp: string, d: Dates | undefined): Section {
  if (!s.query.kind || s.data || ownDates(s)) return s;
  const { covers: _c, dated: _d, ...rest } = s, { time: _t, compare, ...q } = s.query, ours = !!(s.replay || s.dated), kept = (q.filters ?? []).filter((f) => !ours || !CUT.includes(f.dimension)), { filters: _f, ...bare } = q, base = { ...bare, ...(kept.length ? { filters: kept } : {}) };
  if (!d) return { ...rest, query: base };
  const real = span(pack, d); if (!real) return { ...rest, query: ruleOf(pack, s) === "none" ? base : { ...base, time: timeOf(d) } }; // the app's server says why it can't be shown
  const { from, to } = real, ps = periodsOf(pack, camp), rule = ruleOf(pack, s), p = periodOf(pack.periods, camp, to) as Period | undefined, touched = ps.filter((x) => x.from <= to && x.to >= from);
  // One line for each campaign day: over more than one cycle "Day 01" would add up days weeks apart, so list the dates instead.
  const byDate = rule === "dates" && touched.length > 1 && base.kind === "breakdown" && base.dimension === "campaign_day" && !base.by, { dimension: _x, sort: _s, sortBy: _b, ...noDay } = base;
  const query = applyRange(byDate ? { ...noDay, kind: "series", grain: "day" } : base, rule, { from, to }, pack.periods, camp) as Section["query"], end = !p ? to : to > p.to ? p.to : to < p.from ? p.from : to;
  if ("last" in d && query.time) query.time = rule === "dates" ? { last: `${d.last}d` } : rule === "end-day" ? { last: "1d" } : query.time;
  if (query.time && compare) query.compare = compare;
  const partial = !touched.some((x) => x.from >= from && x.to <= to), keys = [query.measure, ...(query.measures ?? [])].join(" ").split(" ");
  const covers = rule === "none" || !p ? "The whole campaign. This isn't recorded by date" : rule === "cycle" ? `${ps.length > 1 ? `All of ${p.cycle}` : "The whole campaign"}, ${words(p.from, p.to)}. This isn't recorded by date` : rule === "to-end" ? `Up to ${day(end, true)}${keys.some((k) => FOR_THESE_DAYS[k]) ? ", against the full target" : ""}` : rule === "end-day" ? `On ${day(end, true)}` : `${cap(words(from, to))}${partial && keys.some((k) => DAY_TARGET.test(k)) ? ", against the target for these days" : ""}`;
  const next: Section = { ...rest, query, covers, ...(rule === "cycle" ? { dated: true } : {}) }; return JSON.stringify(next) === JSON.stringify(s) ? s : next;
}
/** Partners get totals for the whole campaign, or for one cycle, and never for days. So a partner version has no dates: not in its questions, not in what stands beside a figure, not in a title. */
export const PARTNER_DATES = "Partner figures are for the whole campaign or a whole cycle, never for single days.";
/** Equal, whatever order the parts are written in: a report must not count as changed only by being opened. */
const flat = (x: any): any => Array.isArray(x) ? x.map(flat) : x && typeof x === "object" ? Object.keys(x).sort().filter((k) => x[k] !== undefined).map((k) => [k, flat(x[k])]) : x, alike = (a: unknown, b: unknown) => JSON.stringify(flat(a)) === JSON.stringify(flat(b));
/** A note about "the chosen day" says nothing true here, so that sentence goes. */
const undated = (t: string) => t.split(/(?<=[.!?])\s+/).filter((x) => !/\b(chosen|that) days?\b|\bDay \d/i.test(x)).join(" ");
export function forPartners(pack: Pack, spec: Spec): Spec {
  if (spec.audience !== "partner") return spec;
  const { range: _r, at: _a, ...rest } = spec, camp = campOf(spec), ps = periodsOf(pack, camp), whole = ps.length ? words(ps[0].from, ps.at(-1)!.to) : "";
  const sections = spec.sections.map((s) => {
    if (!s.query.kind || s.data) return s; const { ownDates: _o, covers: _c, ...x } = s, { time, compare: _p, ...q } = s.query, dated = !!time || !!s.ownDates || !!s.dated || !!s.covers;
    const y = dated || s.replay ? cut(pack, dated ? { ...x, query: q } : s, camp, undefined) : s, t = { ...y, title: (untimed(y.title, { sections: [y] }, whole) || y.title).replace(/(?<=\S)\s+so far$/i, ""), ...(y.note ? { note: undated(y.note) } : {}) }; return alike(t, s) ? s : t;
  });
  const said = { sections, filters: spec.filters }, next: Spec = { ...rest, title: untimed(spec.title, said, whole) || (spec.title ? "Partner report" : spec.title), subtitle: untimed(spec.subtitle, said, whole), sections };
  return alike(next, spec) ? spec : next;
}
/** Puts the whole report on these dates, or back to the whole campaign. */
export function setDates(pack: Pack, spec: Spec, d: Dates | undefined): Spec {
  if (spec.audience === "partner") return forPartners(pack, spec);
  const { range: _x, at: _y, ...rest } = spec, camp = campOf(spec); return { ...rest, ...(d ? { range: d } : {}), sections: spec.sections.map((s) => cut(pack, s, camp, d)) };
}
/** The dates in a question of its own. */
export const datesIn = (q: Section["query"]): Dates | undefined => { const t = q.time; if (!t) return; if ("last" in t) { const m = /^(\d+)d$/.exec(t.last); return m ? { last: +m[1] } : undefined; } return "from" in t ? { from: t.from.slice(0, 10), to: plus(t.to.slice(0, 10), -1) } : undefined; };
export const timeOf = (d: Dates): Section["query"]["time"] => "last" in d ? { last: `${d.last}d` } : { from: d.from + "T00:00:00Z", to: plus(d.to, 1) + "T00:00:00Z" };
/** A part that was changed or added takes the report's dates again. */
export const inDates = (pack: Pack, spec: Spec): Spec => spec.range || spec.audience === "partner" ? setDates(pack, spec, spec.range) : spec;
/** One part goes back to the report's dates. */
export const followReport = (pack: Pack, spec: Spec, s: Section): Section => { const { ownDates: _o, ...x } = s, { time: _t, ...q } = x.query; return cut(pack, { ...x, query: { ...q, filters: (q.filters ?? []).filter((f) => !CUT.includes(f.dimension)) } }, campOf(spec), spec.range); };
const fromDay = (pack: Pack, spec: Spec, at: ReplayAt): Dates | undefined => { const p = periodsOf(pack, campOf(spec)).find((p) => p.cycle === at.cycle), n = +at.campaign_day.replace(/\D/g, ""); if (!p || !n) return; const d = plus(p.from, n - 1); return { from: d, to: d }; };
/** A ready-made daily report opens on its last days. A report about the finished campaign opens on all of it, like Home. */
export const opening = (pack: Pack, spec: Spec): Spec => { const r = pack.reports.find((x) => x.key === spec.basedOn), d = r?.when === "daily" ? r.rangeDefault?.[campOf(spec)] : undefined; return setDates(pack, spec, d); };
/** Reports saved before there were ranges: a single day becomes a range of one, and a period shared by every part becomes the report's. */
export function modern(pack: Pack, spec: Spec): Spec {
  if (spec.audience === "partner") return forPartners(pack, spec);
  if (spec.range || !pack.periods.length) return spec;
  if (spec.at) { const d = fromDay(pack, spec, spec.at); return d ? setDates(pack, spec, d) : spec; }
  const ts = spec.sections.filter((s) => s.query.kind && !s.ownDates && pack.entities.get(s.query.entity ?? pack.measures.get(s.query.measure ?? "")?.entity ?? "")?.hasTime).map((s) => s.query.time), t = ts[0];
  if (!t || new Set(ts.map((x) => JSON.stringify(x ?? null))).size > 1) return spec;
  if ("last" in t) { const m = /^(\d+)d$/.exec(t.last); return m ? { ...spec, range: { last: +m[1] } } : spec; }
  return "from" in t && /T00:00/.test(t.to) ? { ...spec, range: { from: t.from.slice(0, 10), to: plus(t.to.slice(0, 10), -1) } } : spec;
}

// The thinking part: which choices are valid, how a sentence becomes queries, and how an answer becomes words.
// @ts-ignore plain JavaScript, shared with the catalogue
import { percentValue } from "../../../../app/catalogue/figures.mjs";
// @ts-ignore plain JavaScript, shared with the catalogue
import { applyRange, periodOf } from "../../../../app/catalogue/ranges.mjs";
import type { Ask, CatSection, DimInfo, Filter, MeasureInfo, Model, Place, Query, TimeRange } from "./types.ts";
import { fill, type Strings } from "./strings.ts";
import { reasonName } from "../frame/words.mjs";

// ---- names ----------------------------------------------------------------------------------------------------
export type Ctx = { own?: Place | null; m: Model; s: Strings; lang: string; camp?: string; small?: boolean; };
/** The status lines, read from the data pack when it loads. */
export const limits = { low: 0.7, high: 0.9 };
export const measure = (m: Model, key: string) => m.measures.find((x) => x.key === key);
export const dim = (m: Model, key: string) => m.dims.find((x) => x.key === key);
export const mLabel = (c: Ctx, x: { key: string; label: string }) => c.s.measures[x.key]?.[0] ?? reasonName(x.key, c.lang) ?? x.label;
export const mPlain = (c: Ctx, x: { key: string; plain?: string }) => c.s.measures[x.key]?.[1] ?? x.plain ?? "";
export const dLabel = (c: Ctx, x: { key: string; label: string }) => c.s.dims[x.key] ?? low(x.label);
export const low = (t: string) => /^[A-Z][A-Z]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
export const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Turns codes into words people can read. Real names pass through unchanged. */
export function vLabel(c: Ctx, dimKey: string, v: string): string {
  if (!v || v === "(none)" || /^no .* recorded$/i.test(v)) return c.s.none;
  const why = reasonName(v, c.lang); if (why) return why;
  let r = /^NG_ST_LGA(\d+)(?:_W(\d+))?(?:_L(\d+))?$/.exec(v);
  if (r) return r[3] ? `Community ${r[3]}` : r[2] ? `Ward ${r[2]}` : `LGA ${r[1]}`;
  if ((r = /^W(\d+)$/.exec(v))) return `Ward ${r[1]}`;
  if ((r = /^PRJ-(\w+)-(\d{4})(?:-R(\d+))?$/.exec(v))) return `${r[1] === "BEDNET" ? (c.lang === "fr" ? "Moustiquaires" : "Bed nets") : r[1]} ${r[2]}${r[3] ? ` round ${r[3]}` : ""}`;
  if (/^[A-Z0-9]+(_[A-Z0-9]+)+$/.test(v) && !/\d{3}/.test(v) || /^[A-Z]{4,}$/.test(v)) return cap(v.toLowerCase().replace(/_/g, " ").replace("administration success", "given").replace("administration failed", "failed").replace("beneficiary refused", "refused").replace("closed household", "nobody home").replace("not administered", "not given").replace("beneficiary absent", "absent"));
  void dimKey; return v;
}
export function areaLabel(c: Ctx, p: Place | null, long = false): string {
  if (!p) return c.s.allAreas;
  const own = vLabel(c, p.dim, p.value); if (!long) return own;
  const up = parents(c.m, p).map((q) => vLabel(c, q.dim, q.value)); return [own, ...up].join(", ");
}
export function parents(m: Model, p: Place): Place[] {
  const info = m.places[p.dim]?.[p.value]; if (!info) return [];
  return Object.entries(info.in).map(([d, v]) => ({ dim: d, value: v })).sort((a, b) => (dim(m, b.dim)?.level ?? 0) - (dim(m, a.dim)?.level ?? 0)).slice(0, 1);
}

// ---- numbers and dates ----------------------------------------------------------------------------------------
export const num = (lang: string, n: number, d = 0) => n.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: d });
/** A share, written the pack's one way in every place: one decimal, never on the other side of a limit. */
export const share = (s: Ctx["s"], lang: string, v: number) => fill(s.answer.pct, { n: (percentValue(v) ?? 0).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
export function show(c: Ctx, x: MeasureInfo | undefined, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "–";
  if (x?.format === "percent") return share(c.s, c.lang, v);
  if (x?.format === "duration") return fill(c.s.units.minutes, { n: num(c.lang, v, 0) });
  if (c.small && x?.nature === "adds" && v > 0 && v < 10) return c.s.under10;
  return num(c.lang, v, Math.abs(v) < 100 && !Number.isInteger(v) ? 1 : 0);
}
const D = 86_400_000;
export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export function date(c: Ctx, iso: string, year = false) {
  const d = new Date(iso.slice(0, 10) + "T00:00:00Z"); if (isNaN(+d)) return iso;
  return `${d.getUTCDate()} ${c.s.months[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ""}`;
}
export const weekday = (c: Ctx, iso: string) => `${c.s.days[new Date(iso.slice(0, 10) + "T00:00:00Z").getUTCDay()]} ${date(c, iso)}`;
export const yesterday = (m: Model) => isoDay(Date.parse(m.now) - 1);

// ---- a range of days: "2026-07-02..2026-07-04", first and last day both included
export const asRange = (key: string) => { const r = /^(\d{4}-\d\d-\d\d)\.\.(\d{4}-\d\d-\d\d)$/.exec(key); return r ? { from: r[1], to: r[2] } : null; };
export const periodsFor = (m: Model, camp?: string) => (m.periods ?? []).filter((p) => p.campaign === camp);
const between = (c: Ctx, from: string, to: string) => from === to ? date(c, from) : `${date(c, from)} – ${date(c, to)}`;
/** What a figure covers for the chosen days, when that is not simply those days. Rules: app/catalogue/ranges.mjs. */
export function coversOther(c: Ctx, a: Ask): string {
  const r = asRange(a.time), x = measure(c.m, a.measure), ps = periodsFor(c.m, a.campaign); if (!r || !x) return ""; const p = periodOf(ps, a.campaign, r.to), rule = x.overRange ?? "dates", w = c.s.answer.covers, end = !p ? r.to : r.to > p.to ? p.to : r.to < p.from ? p.from : r.to;
  return rule === "dates" || !p ? "" : rule === "to-end" ? fill(w.upTo, { d: date(c, end) }) : rule === "end-day" ? fill(w.on, { d: date(c, end) }) : rule === "cycle" ? fill(w.cycle, { c: cycleLabel(c, p.cycle), d: between(c, p.from, p.to) }) : w.none;
}
// ---- time -----------------------------------------------------------------------------------------------------
export function timeRange(m: Model, key: string): TimeRange | undefined {
  if (key === "yesterday") return { period: "day", offset: -1 };
  if (key === "lastday") return { from: `${m.lastRecord}T00:00:00Z`, to: isoDay(Date.parse(m.lastRecord) + D) + "T00:00:00Z" };
  const r = /^(\d+)d$/.exec(key); return r ? { last: key } : undefined;
}
const spanDays = (key: string) => key === "yesterday" || key === "lastday" ? 1 : /^(\d+)d$/.test(key) ? parseInt(key, 10) : 0;
/** The dates a time choice covers, so "yesterday" is never a mystery. */
export function timeDates(c: Ctx, key: string, camp?: string): string {
  const cd = camp && c.m.campDates?.[camp]; if (key === "all" && cd) return `${date(c, cd[0])} – ${date(c, cd[1])}`;
  const now = Date.parse(c.m.now), n = spanDays(key);
  const r = asRange(key); if (r) return between(c, r.from, r.to);
  const y = key.startsWith("cycle:") && periodsFor(c.m, camp).find((p) => p.cycle === key.slice(6)); if (y) return between(c, y.from, y.to);
  if (key === "yesterday") return weekday(c, yesterday(c.m));
  if (key === "lastday") return weekday(c, c.m.lastRecord);
  if (n) return `${date(c, isoDay(now - n * D))} – ${date(c, yesterday(c.m))}`;
  if (key === "all" && c.m.firstRecord) return `${date(c, c.m.firstRecord)} – ${date(c, c.m.lastRecord)}`;
  return "";
}
export function timeLabel(c: Ctx, key: string) { const r = asRange(key); if (r) return between(c, r.from, r.to); return key.startsWith("cycle:") ? cycleLabel(c, key.slice(6)) : c.s.times[key] ?? key; }
const cycleLabel = (c: Ctx, v: string) => { const n = /(\d+)$/.exec(v)?.[1]; return n ? fill(c.s.times.cycle, { n: +n }) : low(v); };

// ---- what is valid --------------------------------------------------------------------------------------------
const cyclesFor = (m: Model, x: MeasureInfo, campaign?: string) => { const d = cycleDim(m, x); if (!d) return []; const l = campaign ? m.cyclesOf?.[campaign] : undefined; return (l ?? d.values ?? []).length > 1 ? l ?? d.values! : []; };
export const cycleDim = (m: Model, x: MeasureInfo) => m.dims.find((d) => d.role === "cycle" && x.dims.includes(d.key) && (d.values?.length ?? 0) > 1);
export const campaignDims = (m: Model) => m.dims.filter((d) => d.role === "campaign" && /campaign/.test(d.key) && !/type/.test(d.key));
export function campaignFilter(m: Model, x: MeasureInfo | undefined, dims: string[], v?: string): Filter[] | null {
  if (!v) return []; void x;
  const d = campaignDims(m).find((d) => dims.includes(d.key) && d.values?.includes(v)); return d ? [{ dimension: d.key, op: "eq", value: v }] : null;
}
/** The campaigns this number can cover in this place. Never offered together: their targets count different things. */
export function campaigns(m: Model, x: MeasureInfo, area: Place | null = null): string[] {
  const all = campaignDims(m).find((d) => x.dims.includes(d.key) && (d.values?.length ?? 0) > 1)?.values?.filter((v) => !m.campTypes?.[v] || !x.types.length || x.types.includes(m.campTypes[v])) ?? [];
  const here = area ? campsOf(m, area) : null; return here?.length ? all.filter((c) => here.includes(c)) : all;
}
export function campsOf(m: Model, p: Place): string[] { const i = m.places[p.dim]?.[p.value]; if (!i) return []; return i.camps ?? Object.entries(i.in).map(([d, v]) => m.places[d]?.[v]?.camps).filter(Boolean).sort((a, b) => a!.length - b!.length)[0] ?? []; }

const level = (m: Model, key: string) => dim(m, key)?.level ?? 9;
export function isInside(m: Model, child: Place, parent: Place) { return child.dim === parent.dim || level(m, child.dim) === level(m, parent.dim) ? child.value === parent.value : m.places[child.dim]?.[child.value]?.in[parent.dim] === parent.value; }
/** The filter that keeps one place, using whatever place key this set of records has. Null when it cannot be done. */
export function areaFilter(m: Model, dims: string[], area: Place | null): Filter[] | null {
  if (!area) return [];
  if (dims.includes(area.dim)) return [{ dimension: area.dim, op: "eq", value: area.value }];
  const kids = m.dims.filter((d) => d.role === "place" && !d.coded && dims.includes(d.key) && d.level! >= level(m, area.dim)).sort((a, b) => a.level! - b.level!);
  for (const d of kids) {
    const all = m.places[d.key] ?? {};
    if (d.level === level(m, area.dim) && all[area.value]) return [{ dimension: d.key, op: "eq", value: area.value }];
    const inside = Object.keys(all).filter((v) => all[v].in[area.dim] === area.value);
    if (inside.length && inside.length <= 100) return [{ dimension: d.key, op: "in", value: inside }];
  }
  return null;
}
export type Choice = { key: string; label: string; plain?: string; group: string; note?: string };
export type Blocked = { label: string; why: string };

export const liveMeasures = (m: Model) => m.measures.filter((x) => x.availability === "now" && x.example);
/** Numbers tied to one cycle are covered by the "when" blank, so they aren't offered twice. */
export const pickable = (m: Model) => liveMeasures(m).filter((x) => !/_cycle_\d$/.test(x.key));
export const OFTEN = ["target_achievement", "net_coverage", "success_rate", "refusal_rate", "missed_rate", "undelivered", "sync_rate", "tasks", "side_effects"];
export function byChoices(c: Ctx, x: MeasureInfo, area: Place | null): { ok: Choice[]; no: Blocked[] } {
  const ok: Choice[] = [{ key: "total", label: c.s.byTotal, plain: c.s.byNotes.total, group: "total" }];
  if (x.series) ok.push({ key: "day", label: c.s.byDay, plain: c.s.byNotes.day, group: "total" });
  const aLevel = area ? level(c.m, area.dim) : -1, seen = new Set<string>();
  for (const d of [...c.m.dims].sort((a, b) => (a.level ?? 9) - (b.level ?? 9) || +(a.key === "status") - +(b.key === "status"))) {
    if (!x.dims.includes(d.key) || /^check_reason|^data_version$/.test(d.key) || d.role === "id" || d.coded || (d.values?.length === 1 && d.role !== "campaign")) continue;
    if (d.role === "campaign" || d.key === "campaign_type") continue; // chosen in its own blank: the two are never added together
    if (d.role === "place" && (d.level! <= Math.max(aLevel, 0) || Object.keys(c.m.places[d.key] ?? {}).length < 2)) continue;
    const label = dLabel(c, d); if (seen.has(label)) continue; seen.add(label);
    ok.push({ key: d.key, label: fill(c.s.byX, { x: label }), plain: d.plain, group: d.role === "cycle" ? "other" : d.role === "check" ? "other" : d.role });
  }
  const no: Blocked[] = [];
  for (const d of c.m.dims) { if (d.coded || d.role === "id" || d.role === "place") continue; const code = x.no?.[d.key]; const label = cap(dLabel(c, d)); if (code && d.role !== "check" && !seen.has(dLabel(c, d)) && !no.some((n) => n.label === label)) no.push({ label, why: whyNot(c, code) }); }
  return { ok, no };
}
export const whyNot = (c: Ctx, code: string) => code === "NOT_CONNECTED" ? c.s.notConnected : code === "FANOUT_REFUSED" ? NO(c).twice : NO(c).apart;
const NO = (c: Ctx) => c.lang === "fr" ? { twice: "Certains enregistrements seraient comptés deux fois.", apart: "Enregistré séparément, sans lien avec ce chiffre." } : { twice: "Some records would be counted more than once.", apart: "Recorded separately, with nothing that links it to this number." };
export function timeChoices(c: Ctx, x: MeasureInfo, campaign?: string): Choice[] {
  // The campaigns are over: the whole campaign first, then its cycles. Single days are a replay, under "day by day".
  const out: Choice[] = [{ key: "all", label: c.s.times.all, plain: timeDates(c, "all", campaign), group: "" }];
  for (const v of [...cyclesFor(c.m, x, campaign)].reverse()) out.push({ key: `cycle:${v}`, label: cycleLabel(c, v), group: "" });
  return out;
}
export const isShare = (x: MeasureInfo) => x.format === "percent";
/** Only shares of a target have a target: 100%. "Low" under 70% is agreed; the "high" line is not. */
export const hasTarget = (x: MeasureInfo) => isShare(x) && !/change|diff/.test(x.key) && /target|coverage|achiev/i.test(`${x.key} ${x.label}`) && /target|goal|planned|due/i.test(`${x.formula} ${x.plain} ${x.key}`) && !/^treatment_coverage$/.test(x.key);
export function compareChoices(c: Ctx, a: Ask, x: MeasureInfo): { ok: Choice[]; no: Blocked[] } {
  const ok: Choice[] = [], no: Blocked[] = []; const n = spanDays(a.time);
  if (hasTarget(x)) ok.push({ key: "target", label: cmpLabel(c, "target", a), group: "" }); else no.push({ label: cap(c.s.answer.refs.target), why: c.s.why_no.target.replace(/^[^:]*:\s*/, "") });
  if (isShare(x) || x.nature === "level") if (inside(c, a.area) || !["total", "day"].includes(a.by)) if (!hasTarget(x) || inside(c, a.area)) ok.push({ key: "average", label: cmpLabel(c, "average", a), group: "" });
  const i = a.time.startsWith("cycle:") ? cyclesFor(c.m, x, a.campaign).indexOf(a.time.slice(6)) : -1;
  if (i > 0) ok.push({ key: "last_cycle", label: cmpLabel(c, "last_cycle", a), group: "" });
  if (a.by !== "day") { if (n && x.series && Date.parse(c.m.firstRecord) <= Date.parse(c.m.now) - 2 * n * D) ok.push({ key: "prev", label: cmpLabel(c, "prev", a), group: "" }); else if (i <= 0 && cyclesFor(c.m, x, a.campaign).length) no.push({ label: cap(c.s.answer.refs.last_cycle), why: c.s.why_no.prev }); }
  ok.push({ key: "none", label: c.s.compares.none, group: "" });
  return { ok, no };
}
/** Is this place smaller than the person's own area? Nobody is compared with places they may not see, so "average" means their own area. */
export const inside = (c: Pick<Ctx, "own">, p: Place | null | undefined) => !!p && !(c.own && c.own.value === p.value && c.own.dim === p.dim);
export const cmpLabel = (c: Ctx, k: string, a: Ask) => k === "average" && c.own ? fill(c.s.compareOwn, { x: areaLabel(c, c.own) }) : k === "prev" ? (spanDays(a.time) === 1 ? c.s.compares.prev1 : fill(c.s.compares.prev, { n: spanDays(a.time) })) : c.s.compares[k];

export const defaultCompare = (x: MeasureInfo) => hasTarget(x) ? "target" : "average";
/** The campaign to talk about in a place: the one picked, else the only one there, else the last listed. */
export const campFor = (c: Ctx, area: Place | null): string => { const all = c.m.dims.find((d) => d.key === "campaign")?.values ?? [], here = area ? campsOf(c.m, area) : [], l = here.length ? all.filter((v) => here.includes(v)) : all; return c.camp && l.includes(c.camp) ? c.camp : l.at(-1) ?? ""; };
/** A figure for one campaign, never for both together. */
export const example = (x: MeasureInfo, camp: string) => x.ex?.[camp] ?? x.ex?.[""];
/** The one number that says how a place is doing: medicine and net campaigns are measured differently. */
export function lead(c: Ctx, area: Place | null) {
  const nets = c.m.campTypes?.[campFor(c, area)] === "ITN";
  return [nets ? "net_coverage" : "target_achievement", "success_rate", "tasks"].map((k) => measure(c.m, k)).find((x) => x?.availability === "now" && x.example) ?? pickable(c.m)[0];
}
/** Makes a sentence valid again after one blank changed. `changed` lists the blanks that had to move. */
export function settle(c: Ctx, a: Ask, keep?: keyof Ask): { ask: Ask; changed: (keyof Ask)[] } {
  const x = measure(c.m, a.measure) ?? liveMeasures(c.m)[0]; const out: Ask = { ...a, measure: x.key }, changed: (keyof Ask)[] = [];
  const set = <K extends keyof Ask>(k: K, v: Ask[K]) => { if (out[k] !== v) { out[k] = v; if (k !== keep) changed.push(k); } };
  if (out.area && !areaFilter(c.m, x.dims, out.area)) set("area", null);
  const camps = campaigns(c.m, x, out.area), want = campFor(c, out.area);
  if (!camps.length) out.campaign = undefined; else if (!out.campaign || !camps.includes(out.campaign)) { const v = camps.includes(want) ? want : camps.at(-1); if (out.campaign) set("campaign", v); else out.campaign = v; }
  const times = timeChoices(c, x, out.campaign).map((t) => t.key); if (!times.includes(out.time)) { const r = asRange(out.time), ps = periodsFor(c.m, out.campaign), hit = r && (x.timed || x.overRange === "cycle") && ps.some((p) => p.from <= r.to && p.to >= r.from); if (!hit) set("time", "all"); else { const same = ps.find((p) => p.from === r.from && p.to === r.to && times.includes(`cycle:${p.cycle}`)); if (same) out.time = `cycle:${same.cycle}`; else if (ps[0].from === r.from && ps.at(-1)!.to === r.to) out.time = "all"; } }
  const bys = byChoices(c, x, out.area).ok.map((b) => b.key);
  if (!bys.includes(out.by)) { const same = dim(c.m, out.by); const alt = same && bys.find((b) => dim(c.m, b)?.role === same.role && (same.role !== "place" || dim(c.m, b)!.level! >= level(c.m, same.key))); set("by", alt ?? defaultBy(c, x, out.area)); }
  const cmp = compareChoices(c, out, x).ok.map((k) => k.key); if (!cmp.includes(out.compare)) set("compare", cmp.includes("target") ? "target" : cmp.includes("average") ? "average" : "none");
  return { ask: out, changed };
}
export function defaultBy(c: Ctx, x: MeasureInfo, area: Place | null) {
  const ok = byChoices(c, x, area).ok; return ok.find((b) => b.group === "place" && !/country|state/.test(b.key))?.key ?? ok.find((b) => b.group === "reason")?.key ?? ok.find((b) => b.group === "other")?.key ?? "total";
}
export function newAsk(c: Ctx, key: string, area: Place | null, over: Partial<Ask> = {}): Ask {
  const x = measure(c.m, key) ?? liveMeasures(c.m)[0];
  const camp = over.campaign ?? campaigns(c.m, x, area).find((v) => v === campFor(c, area)) ?? campaigns(c.m, x, area).at(-1), time = over.time ?? "all";
  return settle(c, { measure: x.key, area, by: over.by ?? defaultBy(c, x, area), time, compare: over.compare ?? (hasTarget(x) ? "target" : "average"), ...over, campaign: camp }).ask;
}
export const askKey = (a: Ask) => [a.measure, a.by, a.area?.dim, a.area?.value, a.time, a.compare, a.campaign].join("|");

// ---- queries --------------------------------------------------------------------------------------------------
function where(m: Model, x: MeasureInfo, a: Ask, area: Place | null, time = a.time): Pick<Query, "filters" | "time"> {
  const f = [...(areaFilter(m, x.dims, area) ?? []), ...(campaignFilter(m, x, x.dims, a.campaign) ?? [])];
  if (time.startsWith("cycle:")) { const d = cycleDim(m, x); if (d) f.push({ dimension: d.key, op: "eq", value: time.slice(6) }); }
  const r = asRange(time); if (r) { const { kind: _k, ...q } = applyRange({ kind: "value", ...(f.length ? { filters: f } : {}) }, x.overRange ?? "dates", r, m.periods ?? [], a.campaign); return q; }
  const t = timeRange(m, time); return { ...(f.length ? { filters: f } : {}), ...(t ? { time: t } : {}) };
}
export type Plan = { main: Query; total: Query; ref?: Query; prevRows?: Query };
/** The two counts behind a share, where the data has both. Shown only when they really divide to the share. */
const PARTS: Record<string, [string, string]> = { target_achievement: ["treated", "target"], population_coverage: ["records", "target"], treatment_coverage: ["treated", "records"], net_coverage: ["nets_distributed", "target_nets"], household_coverage: ["itn_households_visited", "target_households"], people_coverage: ["people_covered", "target_people"], sync_rate: ["days_synced", "sync_days_due"], accountability_rate: ["distributor_accounted", "distributor_received"], record_issue_rate: ["records_with_issue", "records"], full_course_rate: ["children_all_cycles", "children_enrolled"] };
/** Counted where there was no target, so not in the share. Someone who may not see this count gets neither of the two parts either: side by side with the share they would give it away. */
const OUTSIDE: Record<string, string> = { target_achievement: "treated_without_target", net_coverage: "nets_without_target" };
export const partsOf = (m: Model, x: MeasureInfo): string[] => OUTSIDE[x.key] && !has(m, OUTSIDE[x.key], x.entity) ? [] : [...(PARTS[x.key] ?? []), ...(OUTSIDE[x.key] ? [OUTSIDE[x.key]] : [])];
/** "12,116 of 13,755" from a row, only where it really divides to the share, and what was counted beside it. */
export const pairOf = (v: number | null, l: (number | null)[]): { of?: [number, number]; beside?: number } => { const [a, b, o] = l; if (v == null || a == null || !b) return {}; const done = a - (o ?? 0); return Math.abs(done / b - v) < 1e-4 ? { of: [done, b], beside: o || undefined } : {}; };
export const has = (m: Model, k: string, e?: string) => m.measures.some((x) => x.key === k && x.availability === "now" && (!e || x.entity === e));
export const partCols = (c: Ctx, x: MeasureInfo) => partsOf(c.m, x).map((k) => measure(c.m, k)?.raw ?? k);
/** Extra counts to fetch with a number: its two parts, and visit records where the rows are not visits. */
export const extras = (m: Model, x: MeasureInfo) => [...new Set([...partsOf(m, x).filter((k) => has(m, k, x.entity)), ...(x.entity === "performance" && has(m, "records", x.entity) ? ["records"] : [])])].filter((k) => k !== x.key);
export function plan(m: Model, a: Ask, own: Place | null = null): Plan {
  const x = measure(m, a.measure)!, w = where(m, x, a, a.area), ex = extras(m, x), more = ex.length ? { measures: ex } : {}, prev = a.compare === "prev" ? { compare: "previous_period" as const } : {};
  const total: Query = { kind: "value", measure: x.key, ...more, ...prev, ...w };
  const main: Query = a.by === "total" ? total : a.by === "day" ? { kind: "series", measure: x.key, grain: "day", ...more, ...w }
    : { kind: "breakdown", dimension: a.by, measure: x.key, limit: 200, sort: worstFirst(x), ...more, ...prev, ...w };
  const out: Plan = { main, total };
  if (a.compare === "average" && inside({ own }, a.area)) out.ref = { kind: "value", measure: x.key, ...more, ...where(m, x, a, own) };
  if (a.compare === "last_cycle") { const l = cyclesFor(m, x, a.campaign), t = `cycle:${l[l.indexOf(a.time.slice(6)) - 1]}`; out.ref = { kind: "value", measure: x.key, ...more, ...where(m, x, a, a.area, t) }; if (a.by !== "total" && a.by !== "day") out.prevRows = { kind: "breakdown", dimension: a.by, measure: x.key, limit: 200, ...more, ...where(m, x, a, a.area, t) }; }
  return out;
}
/** Problems first: lowest when higher is better, highest otherwise. */
export const worstFirst = (x: MeasureInfo): "asc" | "desc" => isShare(x) && x.good === "up" ? "asc" : "desc";

export type Row = { /** The verdict in words, with the points. */ said?: string; key: string; label: string; value: number | null; n: number; of?: [number, number]; /** Counted where there is no target. */ beside?: number; prev?: number | null; verdict?: Verdict; band?: string };
export type Verdict = "worse" | "better" | "same" | "few" | "up" | "down";
export type Answer = { said?: string; ask: Ask; plan: Plan; value: number | null; n: number; of?: [number, number]; ref: number | null; refKey: string; rows: Row[]; verdict?: Verdict; band?: string; minN: number };

/** Same rule as the area checks: 10 points, 3 standard errors, 30 records. */
export const MIN = 30, POINTS = 0.1, SAME = 0.01;
/** The distance between two shares as they are written, so that it always fits the two figures beside it: 85.2% is 14.8 points from 100%. */
export const apart = (c: Pick<Ctx, "s" | "lang">, a: number, b: number) => { const n = Math.round(Math.abs((percentValue(a) ?? 0) - (percentValue(b) ?? 0)) * 10) / 10; return n === 1 ? c.s.answer.point : fill(c.s.answer.points, { n: n.toLocaleString(c.lang === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }); };
/** "Down 6 points" beside an earlier time, "6 points below" beside another place. Under one point is "about the same". */
export function gapWords(c: Ctx, v: Verdict | undefined, now: number | null | undefined, ref: number | null | undefined, overTime: boolean): string | undefined {
  if (!v || now == null || ref == null) return undefined; const w = c.s.verdict, d = now - ref, gap = apart(c, now, ref);
  if (v === "few" || v === "same") return w[v]; const t = fill(overTime ? (d > 0 ? w.up : w.down) : d > 0 ? w.over : w.under, { d: gap }); return v === "better" || v === "worse" ? `${w[v]}: ${t}` : cap(t);
}
export function judge(x: MeasureInfo, v: number | null, n: number, ref: number | null, refN?: number): Verdict | undefined {
  if (v == null || ref == null || !isShare(x) || ref > 1) return undefined;
  if (n < MIN || (refN !== undefined && refN < MIN)) return "few";
  const se = Math.sqrt(ref * (1 - ref) * (1 / n + (refN ? 1 / refN : 0))), diff = v - ref;
  if (Math.abs(diff) < SAME) return "same"; if (Math.abs(diff) < POINTS || Math.abs(diff) < 3 * se) return diff > 0 ? "up" : "down";
  return x.good === "none" ? (diff > 0 ? "up" : "down") : (diff > 0) === (x.good === "up") ? "better" : "worse";
}
export function band(x: MeasureInfo, v: number | null, n: number): string | undefined {
  if (!hasTarget(x) || x.key === "population_coverage") return undefined;
  if (n === 0) return "NOT REPORTED"; if (n < 10) return "LOW ACTIVITY"; if (v == null) return "NO TARGET";
  return v < limits.low ? "LOW" : v < limits.high ? "MODERATE" : "HIGH";
}
const f = (v: string | null | undefined) => v == null || v === "" ? null : Number.isFinite(+v) ? +v : null;

export async function answer(c: Ctx, a: Ask, run: (q: Query) => Promise<string[][]>): Promise<Answer> {
  const x = measure(c.m, a.measure)!, p = plan(c.m, a, c.own), share = isShare(x);
  const raw = (k: string) => { const y = measure(c.m, k); return y?.raw ?? y?.label ?? k; }, parts = partsOf(c.m, x).map(raw), recs = x.entity === "performance" ? raw("records") : "";
  /** Reads columns by their heading, because extra counts and comparisons change the order. */
  const read = (t: string[][]) => { const h = t[0] ?? [], at = (n: string) => h.indexOf(n), iv = at(raw(x.key)), ip = at("Previous period"), ir = at(recs), io = parts.map(at);
    return t.slice(1).map((r) => { const v = f(r[iv]), cnt = f(ir >= 0 ? r[ir] : x.key === "records" ? r[iv] : r.at(-1)), pair = io.length && io.every((i) => i >= 0) ? pairOf(v, io.map((i) => f(r[i]) ?? 0)) : {};
      return { key: r[0], v, n: cnt ?? (share && v ? Infinity : 0) /* a share without its count: held back, not zero */, prev: ip >= 0 ? f(r[ip]) : undefined, ...pair }; }); };
  const [tot, main, ref, prevRows] = await Promise.all([run(p.total), p.main === p.total ? null : run(p.main), p.ref ? run(p.ref) : null, p.prevRows ? run(p.prevRows) : null]);
  const t = read(tot)[0], n = t?.n ?? 0, value = n === 0 && share ? null : t?.v ?? null, prevMode = a.compare === "prev";
  const refV = prevMode ? t?.prev ?? null : a.compare === "target" ? 1 : ref ? read(ref)[0]?.v ?? null : a.compare === "average" ? value : null;
  const old = new Map(prevRows ? read(prevRows).map((r) => [r.key, r] as const) : []);
  let rows: Row[] = main ? read(main).map((r) => {
    const row: Row = { key: r.key, label: a.by === "day" ? date(c, r.key) : vLabel(c, a.by, r.key), value: r.v, n: r.n, of: r.of, beside: r.beside };
    if (prevMode && a.by !== "day") row.prev = r.prev;
    if (a.compare === "last_cycle" && old.size) { const o = old.get(r.key); row.prev = o?.v ?? null; row.verdict = o ? judge(x, r.v, r.n, o.v, o.n) : undefined; }
    else if (prevMode) row.verdict = row.prev == null ? undefined : judge(x, r.v, r.n, row.prev, r.n);
    else if (a.compare === "average" && a.by !== "day") row.verdict = judge(x, r.v, r.n, refV);
    if (a.compare === "target") row.band = band(x, r.v, r.n);
    const from = a.compare === "last_cycle" || prevMode ? row.prev : refV; if (row.verdict) row.said = gapWords(c, row.verdict, r.v, from, a.compare !== "average");
    return row;
  }) : [];
  if (a.by !== "day" && share) { const few = (r: Row) => r.value == null || r.n < (hasTarget(x) ? 10 : MIN) ? 1 : 0; rows = rows.map((r, i) => [r, i] as const).sort((p, q) => few(p[0]) - few(q[0]) || p[1] - q[1]).map((p) => p[0]); }
  if (a.by !== "day" && !share && dim(c.m, a.by)?.role !== "place") rows = rows.filter((r) => !(r.label === c.s.none && !r.value));
  const verdict = a.compare === "target" || (a.compare === "average" && !inside(c, a.area)) ? undefined : judge(x, value, n, refV, prevMode ? n : undefined);
  return { said: gapWords(c, verdict, value, refV, a.compare !== "average"), ask: a, plan: p, value, n, of: t?.of, ref: refV, refKey: a.compare, rows, minN: hasTarget(x) ? 10 : MIN,
    verdict: a.compare === "target" || (a.compare === "average" && !inside(c, a.area)) ? undefined : judge(x, value, n, refV, prevMode ? n : undefined), band: a.compare === "target" ? band(x, value, n) : undefined };
}

/** The answer in words. Every number in it was just counted. */
export const refName = (c: Ctx, k: string) => k === "average" && c.own ? fill(c.s.allOf, { x: areaLabel(c, c.own) }) : c.s.answer.refs[k];
export function headline(c: Ctx, r: Answer): { main: string; rest: string[] } {
  const a = r.ask, x = measure(c.m, a.measure)!, s = c.s.answer, area = areaLabel(c, a.area);
  if (r.value == null || (r.n === 0 && !r.value)) return c.small && r.value == null ? { main: s.held, rest: [s.heldHelp] } : { main: s.none, rest: [s.noneHelp] };
  const v = show(c, x, r.value), say = (a.area ? undefined : c.s.sayAll[x.key]) ?? c.s.say[x.key];
  const main = say ? fill(say, { v, area: a.area ? area : c.s.allAreas }) : a.area ? fill(s.is, { label: mLabel(c, x), area, v }) : fill(s.isAll, { label: mLabel(c, x), v });
  const rest: string[] = [], few = isShare(x) && r.n < r.minN;
  if (few) rest.push(fill(s.few, { n: num(c.lang, r.n) }));
  else if (r.ref != null && a.compare !== "none" && !(a.compare === "average" && !inside(c, a.area))) {
    const d = r.value - r.ref, ref = refName(c, a.compare), rv = show(c, x, r.ref);
    if (isShare(x)) {
      const gap = apart(c, r.value, r.ref);
      rest.push(Math.abs(d) < SAME ? fill(s.same, { ref, v: rv }) : fill(d > 0 ? s.above : s.below, { d: gap, ref, v: rv }));
    } else if (r.ref) { const pc = Math.round(Math.abs(d / r.ref) * 100); rest.push(pc === 0 ? fill(s.same, { ref, v: rv }) : fill(d > 0 ? s.above : s.below, { d: fill(s.pct, { n: num(c.lang, pc) }), ref, v: rv })); }
  }
  if (a.by !== "total" && a.by !== "day") {
    const ok = r.rows.filter((q) => q.value != null && q.label !== c.s.none && (!isShare(x) || q.n >= r.minN));
    if (ok.length > 1) { const top = ok.reduce((p, q) => (worstFirst(x) === "asc" ? q.value! < p.value! : q.value! > p.value!) ? q : p); rest.push(ok.every((q) => q.value === top.value) ? fill(s.equal, { x: dLabel(c, dim(c.m, a.by)!) }) : fill(isShare(x) ? (worstFirst(x) === "asc" ? s.low : s.high) : s.most, { place: top.label, v: show(c, x, top.value) })); }
  }
  return { main: cap(main), rest };
}
/** "29 of 40", only where the share really is that count over the records. */
export function ofN(c: Ctx, x: MeasureInfo, v: number | null, n: number, of?: [number, number]): string {
  if (of) return fill(c.s.answer.ofN, { a: num(c.lang, of[0]), b: num(c.lang, of[1]) }); if (x.entity === "performance") return "";
  if (v == null || !isShare(x)) return ""; const k = v * n; if (v > 1 || v < 0 || Math.abs(k - Math.round(k)) > 1e-4) return "";
  return fill(c.s.answer.ofN, { a: num(c.lang, Math.round(k)), b: num(c.lang, n) });
}

// ---- follow-ups -----------------------------------------------------------------------------------------------
export type Follow = { kind: "ask"; label: string; ask: Ask } | { kind: "map"; label: string } | { kind: "report"; label: string; key: string };
export function followUps(c: Ctx, r: Answer): Follow[] {
  const a = r.ask, m = c.m, x = measure(m, a.measure)!, s = c.s.follow, out: Follow[] = [];
  const go = (label: string, over: Partial<Ask>, need?: (q: Ask) => boolean) => { const q = settle(c, { ...a, ...over }).ask; if (askKey(q) !== askKey(a) && (!need || need(q)) && !out.some((o) => o.kind === "ask" && askKey(o.ask) === askKey(q))) out.push({ kind: "ask", label, ask: q }); };
  // Why: the reasons recorded for the same place and time.
  if (dim(m, a.by)?.role !== "reason") {
    const reason = m.dims.filter((d) => d.role === "reason" && /reason/.test(d.key)); let best: [MeasureInfo, DimInfo] | null = null;
    if (x.good !== "none") for (const d of reason) for (const y of liveMeasures(m)) if (y.nature === "adds" && y.dims.includes(d.key) && y.good === "down" && (!best || y.entity === x.entity)) best = [y, d];
    if (best) go(x.good === "up" ? (r.verdict === "worse" || r.band === "LOW" ? s.whyLow : s.why) : isShare(x) && r.verdict === "worse" ? s.whyHigh : s.reasons, { measure: best[0].key, by: best[1].key, compare: "none" });
  }
  const team = m.dims.find((d) => d.role === "team" && x.dims.includes(d.key)); if (team && a.by !== team.key) go(s.teams, { by: team.key });
  // Look inside the place that stands out.
  if (dim(m, a.by)?.role === "place") {
    const ok = r.rows.filter((q) => q.value != null && q.label !== c.s.none && (!isShare(x) || q.n >= r.minN)), w = worstFirst(x);
    const top = ok.sort((p, q) => w === "asc" ? p.value! - q.value! : q.value! - p.value!)[0];
    if (top) { const area = { dim: a.by, value: top.key }; const q = newAsk(c, x.key, area, { time: a.time, compare: a.compare, campaign: a.campaign }); go(fill(s.inside, { place: top.label }), q, (z) => !!z.area && z.area.value === top.key); }
    if (r.rows.some((q) => m.places[a.by]?.[q.key]?.at)) out.push({ kind: "map", label: s.map });
  } else { const p = byChoices(c, x, a.area).ok.find((b) => b.group === "place" && level(m, b.key) > 1); if (p) go(s.places, { by: p.key }); }
  const cy = cyclesFor(m, x, a.campaign);
  if (a.compare !== "last_cycle" && cy.length) { const t = a.time.startsWith("cycle:") && a.time.slice(6) !== cy[0] ? a.time : `cycle:${cy.at(-1)}`; go(s.cycle, { time: t, compare: "last_cycle" }, (q) => q.compare === "last_cycle"); }
  if (a.by !== "day" && x.series) go(s.days, { by: "day", compare: "none" }, (q) => q.by === "day");
  const rep = m.reports.find((p) => p.availability === "now" && p.sections.some((q) => q.query?.measure === x.key)); if (rep) out.push({ kind: "report", label: fill(s.full, { title: rTitle(c, rep) }), key: rep.key });
  return out;
}
export const rTitle = (_c: Ctx, r: { title: string }) => r.title;
export const qText = (c: Ctx, q: { ask: string; report: string }) => c.s.questions[q.report] ?? q.ask;

// ---- ready-made report sections -------------------------------------------------------------------------------
/** The catalogue's queries cover every area. Narrow one to this person's place where its records allow it. */
export function scope(c: Ctx, sec: CatSection, area: Place | null, camp = ""): { query: Query; scoped: boolean } {
  const by = sec.campaignFilter, q: Query = by && camp && !sec.query.filters?.some((f) => f.dimension === by) ? { ...sec.query, filters: [...(sec.query.filters ?? []), { dimension: by, op: "eq", value: camp }] } : sec.query; if (!area || !q?.kind) return { query: q, scoped: !area };
  const dims = q.measure ? [q.measure, ...(q.measures ?? [])].map((k) => measure(c.m, k)?.dims ?? []).reduce((p, d) => p.filter((k) => d.includes(k))) : c.m.dims.filter((d) => d.entity === q.entity).map((d) => d.key);
  const add = areaFilter(c.m, dims, area); return add ? { query: { ...q, filters: [...(q.filters ?? []), ...add] }, scoped: true } : { query: q, scoped: false };
}
export function askShow(a: Ask) { return a.by === "total" ? "kpi" : a.by === "day" ? "line" : "table"; }
/** What one spoken sentence looks like as plain text: used for titles and screen readers. */
export function askTitle(c: Ctx, a: Ask): string {
  const x = measure(c.m, a.measure)!; const by = a.by === "total" ? "" : a.by === "day" ? `, ${c.s.byDay}` : ` ${fill(c.s.byX, { x: dLabel(c, dim(c.m, a.by)!) })}`;
  return `${mLabel(c, x)}${by}, ${areaLabel(c, a.area)}, ${timeLabel(c, a.time)}${a.campaign ? `, ${vLabel(c, "campaign", a.campaign)}` : ""}`;
}

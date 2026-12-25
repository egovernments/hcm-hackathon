import { AREA, clone, dLabel, explain, isQuality, low, mLabel, periodWords, validFor } from "./lib";
import type { Filter, Pack, Query, Section, Show } from "./types";

const PLACE = [/^(district|lga|county)$/, /^ward$/, /^facility$/, /^(locality|area|community)$/, /^(state|city)$/];
export const placeRank = (k: string) => { const i = PLACE.findIndex((r) => r.test(k)); return i < 0 ? 9 : i; };
export async function bestDimension(pack: Pack, measure: string, want?: string): Promise<string | null> {
  const v = await validFor({ kind: "breakdown", measure, dimension: want ?? "x" }, "dimension");
  if (want && v[want]?.ok) return want;
  return Object.keys(v).filter((k) => v[k].ok).sort((a, b) => placeRank(a) - placeRank(b))[0] ?? null;
}
/* The same, for a part of a report: the split must also stand up once the report is limited to its campaign. */
async function splitFor(pack: Pack, measure: string, want: string | undefined, filters: Filter[] = []): Promise<string | null> {
  const first = await bestDimension(pack, measure, want), camp = pack.campaigns[0]?.name, all = [...filters, ...(camp && !filters.some((f) => f.dimension === "campaign") ? [{ dimension: "campaign", op: "eq", value: camp } as Filter] : [])];
  const fits = async (dimension: string) => (await explain({ kind: "breakdown", measure, dimension, filters: all })).ok; if (!first || await fits(first)) return first;
  const v = await validFor({ kind: "breakdown", measure, dimension: first }, "dimension");
  for (const k of Object.keys(v).filter((k) => v[k].ok && k !== first).sort((a, b) => placeRank(a) - placeRank(b)).slice(0, 8)) if (await fits(k)) return k;
  return first;
}
/* Places a map can pin for this number: the records need positions, and the number has to split by that place. */
export async function mapPlaces(pack: Pack, measure?: string): Promise<{ entity: string; dim: string }[]> {
  const own = pack.measures.get(measure ?? "")?.entity, ents = [...pack.entities.values()].filter((e) => e.hasLocation).sort((a, b) => Number(b.key === own) - Number(a.key === own) || Number(/facilit/.test(b.key)) - Number(/facilit/.test(a.key)));
  const dims = [...pack.dimensions.values()].filter((d) => d.type !== "time" && MAP.some((r) => r.test(d.key))).sort((a, b) => MAP.findIndex((r) => r.test(a.key)) - MAP.findIndex((r) => r.test(b.key)));
  const out: { entity: string; dim: string }[] = [];
  for (const { key: dim } of dims) {
    if (measure && !(await explain({ kind: "breakdown", measure, dimension: dim })).ok) continue;
    const near = [...ents].sort((a, b) => Number(/facilit/.test(b.key)) - Number(/facilit/.test(a.key)));
    for (const e of near) if ((await explain({ kind: "points", entity: e.key, color: dim, limit: 10 })).ok) { out.push({ entity: e.key, dim }); break; }
  }
  return out;
}
const MAP = [/^facility$/, /^ward$/, /^(community|locality|area)$/, /^(lga|district)$/, /^(state|county|city)$/];
const mapDim = async (pack: Pack, measure?: string) => (await mapPlaces(pack, measure))[0] ?? null;
const autoTitle = (pack: Pack, s: Section): string => {
  const q = s.query, m = mLabel(pack, s.mapMeasure ?? q.measure);
  if (q.kind === "breakdown") return `${m} by ${low(dLabel(pack, q.dimension))}`;
  if (q.kind === "series") return `${m} each ${q.grain ?? "day"}`;
  if (q.kind === "points") return s.mapMeasure ? `Where: ${low(m)} by ${low(dLabel(pack, q.color))}` : `Map of ${low(dLabel(pack, q.color))}s`;
  if (q.kind === "rows") return s.title;
  return m;
};
/* Keep a title someone typed; refresh one the app wrote. */
export const retitle = (pack: Pack, before: Section, after: Section): Section => // A title someone typed stays; one that came with the template would now describe the wrong thing.
  (before as any).auto !== false || !before.title ? { ...after, title: autoTitle(pack, after), auto: true } as Section : after;

export type Ways = Record<Show, string | null>; // null = works, else why not
export async function waysToShow(pack: Pack, s: Section): Promise<Ways> {
  const m = s.query.measure ?? s.mapMeasure ?? s.query.size, e = pack.entities.get(pack.measures.get(m ?? "")?.entity ?? "");
  if (!m) return { kpi: "Pick a number first", bar: "Pick a number first", line: "Pick a number first", map: null, table: null, text: null };
  const dim = await bestDimension(pack, m);
  const md = await mapDim(pack, m), split = dim ? null : "Nothing to split this by";
  return { kpi: null, bar: split, table: split, line: e?.hasTime ? null : `${e?.label ?? "These records"} have no dates`, map: md ? null : "No map positions for these records", text: null };
}
/** A map of bare records has no number of its own: count those same records, not something else. */
const countOf = (pack: Pack, entity?: string): string => { const own = [...pack.measures.values()].filter((m) => m.entity === entity); return (own.find((m) => m.nature === "adds") ?? own[0] ?? [...pack.measures.values()][0]).key; };
/** Undo for limits a map took off: the part as it was. */
export const putBack = (s: Section): Section => { const { off, mapMeasure: _m, ...x } = s; return off ? { ...x, ...off.was } as Section : s; };
export async function convert(pack: Pack, s: Section, show: Show): Promise<Section> {
  const { off, ...rest } = s, had = [...(s.query.filters ?? []), ...(off?.filters ?? [])], q: Query = off ? { ...s.query, ...(had.length ? { filters: had } : {}), ...(off.time && !s.query.time ? { time: off.time } : {}) } : s.query, measure = q.measure ?? s.mapMeasure ?? q.size ?? countOf(pack, q.entity), keep = { ...(q.time ? { time: q.time } : {}), ...(q.filters ? { filters: q.filters } : {}) };
  let query: Query = {}, mapMeasure: string | undefined, lost: Section["off"];
  if (show === "kpi") query = { kind: "value", measure, ...(q.measures ? { measures: q.measures } : {}), ...keep };
  if (show === "line") query = { kind: "series", measure, grain: q.grain ?? "day", ...(q.by ? { by: q.by } : {}), ...keep };
  if (show === "bar" || show === "table") {
    // A part about one ward would give one row by district, so split it by what lies inside the ward.
    const at = Math.max(-1, ...(q.filters ?? []).map((f) => f.op === "eq" ? AREA.indexOf(f.dimension) : -1)), inside = at < 0 ? undefined : AREA[at + 1];
    const d = await splitFor(pack, measure, q.dimension ?? q.color ?? inside, q.filters), most = q.kind === "points" ? undefined : q.limit; // a map asks for thousands of positions; a list has at most 500 rows
    query = { kind: "breakdown", dimension: d ?? "", measure, limit: show === "bar" ? Math.min(most ?? 10, 20) : Math.min(Math.max(most ?? 50, 50), 500), ...(q.sort ? { sort: q.sort } : {}), ...(q.measures ? { measures: q.measures } : {}), ...(show === "bar" && q.by ? { by: q.by } : {}), ...keep };
    if (show === "bar") delete query.measures;
  }
  if (show === "map") { const d = await mapDim(pack, measure); query = { kind: "points", entity: d?.entity, color: d?.dim, limit: 5000 }; mapMeasure = measure;
    // What the part is limited to stays, where positions can be limited that way too. Otherwise it would come back from the map about something wider.
    const kept: Filter[] = []; for (const f of q.filters ?? []) if (d && (await explain({ ...query, filters: [...kept, f] })).ok && (await explain({ kind: "breakdown", measure, dimension: d.dim, filters: [...kept, f] })).ok) kept.push(f);
    if (kept.length) query.filters = kept;
    // A limit that positions can't carry changes the figures: the part says so, and it comes back with the next way of showing it.
    const filters = (q.filters ?? []).filter((f) => !kept.includes(f)), fits = !!q.time && !!d && (await explain({ ...query, time: q.time })).ok; if (fits) query.time = q.time; const time = q.time && !fits ? q.time : undefined;
    if (filters.length || time) lost = { filters, ...(time ? { time } : {}), was: { title: s.title, show: s.show, query: s.query, auto: (s as any).auto } }; }
  return retitle(pack, s, { ...rest, show, query, mapMeasure, ...(lost ? { off: lost } : {}) });
}
/* Swap the main number; if the split no longer fits, take the nearest one that does. */
export async function swapMeasure(pack: Pack, s: Section, measure: string): Promise<{ s: Section; said?: string }> {
  if (s.show === "map") { const d = await mapDim(pack, measure); return { s: retitle(pack, s, { ...s, mapMeasure: measure, query: { ...s.query, label: undefined, size: undefined, entity: d?.entity ?? s.query.entity, color: d?.dim ?? s.query.color } }) }; }
  const q: Query = { ...clone(s.query), measure }; const said: string[] = [];
  if (q.measures) { const v = await validFor({ ...q, measures: undefined }, "measures"); const keep = q.measures.filter((k) => k !== measure && v[k]?.ok); if (keep.length < q.measures.filter((k) => k !== measure).length) said.push("Columns that don't fit were removed."); if (keep.length) q.measures = keep; else delete q.measures; }
  if (q.kind === "breakdown") {
    const d = await bestDimension(pack, measure, q.dimension);
    if (d && d !== q.dimension) { said.push(`Now split by ${low(dLabel(pack, d))}, because ${low(dLabel(pack, q.dimension))} doesn't fit this number.`); q.dimension = d; }
  }
  const e = pack.entities.get(pack.measures.get(measure)?.entity ?? "");
  if (q.time && !e?.hasTime) { delete q.time; delete q.compare; said.push(`The period was removed: ${low(e?.label ?? "these records")} have no dates.`); }
  if (q.by && !(await explain(q)).ok) { delete q.by; said.push("The second split was removed."); }
  if (q.filters) { const keep = []; for (const f of q.filters) if ((await explain({ ...q, filters: [f] })).ok) keep.push(f); if (keep.length < q.filters.length) said.push("A filter that doesn't fit was removed."); if (keep.length) q.filters = keep; else delete q.filters; }
  return { s: retitle(pack, s, { ...s, query: q }), said: said.join(" ") || undefined };
}
/* The palette. Each block starts with something that works on the data that is loaded now. */
export type Kind = "number" | "ranking" | "trend" | "bands" | "map" | "issues" | "note" | "conclusion";
export const PALETTE: { kind: Kind; icon: string; label: string; plain: string }[] = [
  { kind: "number", icon: "kpi", label: "Key number", plain: "One figure, large" },
  { kind: "ranking", icon: "bar", label: "Ranking", plain: "Places or reasons, longest first" },
  { kind: "trend", icon: "line", label: "Trend", plain: "How it moves day by day" },
  { kind: "bands", icon: "table", label: "Table with status", plain: "One row per place, with bands" },
  { kind: "map", icon: "map", label: "Map with pins", plain: "One pin per place, coloured" },
  { kind: "issues", icon: "issues", label: "Issues log", plain: "Problem, status, priority" },
  { kind: "note", icon: "text", label: "Written note", plain: "Your own words" },
  { kind: "conclusion", icon: "conclusion", label: "Conclusion", plain: "What it all means" },
];
/** The next smaller kind of place in what this report is about: wards for a district, health facilities for a ward. One row for one's own district says nothing. */
export function inside(area: string | undefined, filters: Filter[]): string {
  const own = area && area !== "*" ? area.split("|").length : 0, one = Math.max(0, ...filters.map((f) => f.op === "eq" || (Array.isArray(f.value) && f.value.length === 1) ? AREA.indexOf(f.dimension) + 1 : 0));
  return AREA[Math.min(Math.max(own, one), AREA.length - 1)];
}
export async function makeBlock(pack: Pack, kind: Kind, place?: string): Promise<Section> {
  const ms = [...pack.measures.values()], pct = ms.filter((m) => m.format === "percent" && !isQuality(m.key));
  const cov = pct.find((m) => m.key === "target_achievement") ?? pct.find((m) => /coverage|achievement/i.test(m.key)) ?? pct.find((m) => /success/.test(m.key)) ?? pct[0] ?? ms[0];
  const count = ms.find((m) => m.key === "treated") ?? ms.find((m) => m.key === "tasks") ?? ms.find((m) => m.nature === "adds") ?? ms[0];
  const base = (q: Query, show: Show, x: Partial<Section> = {}): Section => retitle(pack, { id: "", title: "", show, query: q }, { id: "", title: "", note: "", show, query: q, ...x });
  switch (kind) {
    case "number": return base({ kind: "value", measure: cov.key }, "kpi");
    case "ranking": return base({ kind: "breakdown", dimension: (await bestDimension(pack, cov.key, place)) ?? "", measure: cov.key, limit: 10 }, "bar");
    case "trend": { const t = pack.entities.get(count.entity)?.hasTime ? count : ms.find((m) => pack.entities.get(m.entity)?.hasTime)!; return base({ kind: "series", measure: t.key, grain: "day" }, "line"); }
    case "bands": { const d = await bestDimension(pack, cov.key, place); return base({ kind: "breakdown", dimension: d ?? "", measure: cov.key, limit: 50 }, "table"); }
    case "map": { const d = await mapDim(pack, cov.key); return base({ kind: "points", entity: d?.entity, color: d?.dim, limit: 5000 }, "map", { mapMeasure: d ? cov.key : undefined }); }
    case "issues": return { id: "", title: "Issues log", show: "text", block: "issues", query: {}, text: "" };
    case "conclusion": return { id: "", title: "Conclusion", show: "text", block: "conclusion", query: {}, text: "" };
    default: return { id: "", title: "Note", show: "text", block: "note", query: {}, text: "" };
  }
}
export const period = periodWords;

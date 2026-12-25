// @ts-ignore plain JavaScript, shared with the catalogue
import { percent, percentValue } from "../../../app/catalogue/figures.mjs";
import { ask as net } from "./net"; import { reasonName } from "./frame/words.mjs";
import { CLOSED, closedAnswer, hasClosed, isClosed } from "./closed.mjs";
import { createContext, useContext, useEffect, useState } from "react";
import type { AsOf, Data, Dimension, Entity, Filter, Measure, Pack, Query, Refusal, Report, Result, Section, Spec, TimeRange } from "./types";

export const uid = () => Math.random().toString(36).slice(2, 9);
export const clone = <T,>(x: T): T => structuredClone(x);
export const getJson = async (url: string, init?: RequestInit) => { const r = await net(url, init); return r.json(); };

import { person } from "./access.ts";
/** Answers are kept per person: two people never share one. */
const mine = (k: string) => person.value.id + " " + k;
export const PackCtx = createContext<Pack>(null as unknown as Pack);
export const usePack = () => useContext(PackCtx);

/* ---------- pack + catalogue ---------- */
/* Same rule as services/export/config.json, so the page and the file drop the same columns. */
const QUALITY = /duplicate|missing[ _](hh|household|head|child|gender|gps|net|code|location)|^missing_|manual|scanned|on_file|age_?(over|gt|above|under|zero|eq|is)?_?(59|0)(?!\d)|age_zero|without_(gps|location|gender|age)|data_quality|quality_|no_gps|_gps_|gps_/i;
const unsafe = new Set<string>(); // what the catalogue doesn't open to partners, or doesn't know
export const isQuality = (k: string) => QUALITY.test(k) || unsafe.has(k);
const COVERAGE = /coverage|achievement/i;
/** Visits against the target are not coverage: no status, no target line. */
export const isCoverage = (p: Pack, k: string) => k !== "population_coverage" && COVERAGE.test(k) && !/change|median|treatment/i.test(k) && p.measures.get(k)?.format === "percent";

/** What the catalogue says about a part and this app knows how to use. The rest is passed on too, and named in the console while developing, so nothing goes missing without a word. */
const KNOWN = new Set("title note show query text needs availability replay overRange columnLabels emptyText mayBeEmpty campaignTypes partnerSafe sentence sentenceIfNone small first rowSentence rowSentenceIfNone rowSentenceIfAll opens part dropZeros block status mapMeasure".split(" ")), RENAMED = new Set(["campaignTypes", "partnerSafe", "mayBeEmpty"]), told = new Set<string>();
const keep = (s: any) => Object.fromEntries(Object.entries(s).filter(([k]) => !RENAMED.has(k)));
const notice = (s: any) => { if ((import.meta as any).env?.DEV) for (const k of Object.keys(s)) if (!KNOWN.has(k) && !told.has(k)) { told.add(k); console.warn(`catalogue: this app doesn't use "${k}" of a report part yet`); } };
export async function loadPack(): Promise<Pack> {
  const [p, c] = await Promise.all([getJson("/studio/pack"), getJson("/studio/catalogue").catch(() => null)]);
  if (!p?.catalogue) throw Object.assign(new Error(p?.error ?? "The data service did not answer."), { none: p?.code === "NOT_PERMITTED" });
  const cm = new Map<string, any>((c?.measures ?? []).map((m: any) => [m.key, m]));
  const ce = new Map<string, any>((c?.entities ?? []).map((e: any) => [e.key, e]));
  const cf = new Map<string, any>();
  for (const e of c?.entities ?? []) for (const f of e.fields ?? []) if (!cf.has(f.key)) cf.set(f.key, f);
  const measures = new Map<string, Measure>(p.catalogue.measures.map((m: any) => {
    const x = cm.get(m.key);
    return [m.key, { ...m, packLabel: m.label, label: x?.label || m.label, plain: x?.plain || m.hint, formula: x?.formula, good: x?.goodDirection, overRange: x?.overRange, partnerSafe: c ? x?.partnerSafe : false, groupBy: x?.groupBy, notConnected: x?.notConnected }];
  }));
  unsafe.clear(); for (const m of measures.values()) if (m.partnerSafe !== true) unsafe.add(m.key);
  const dimensions = new Map<string, Dimension>(p.catalogue.dimensions.map((d: any) => {
    const x = cf.get(d.key);
    return [d.key, { ...d, label: x?.label || d.label, plain: x?.plain || d.hint, hint: d.hint, sensitive: !!x?.sensitive, partnerSafe: c ? x?.partnerSafe : false }];
  }));
  for (const d of dimensions.values()) if (d.partnerSafe !== true) unsafe.add(d.key);
  const entities = new Map<string, Entity>(p.catalogue.entities.map((e: any) => {
    const x = ce.get(e.key);
    return [e.key, { key: e.key, grain: e.grain, hasTime: !!e.hasTime, hasLocation: !!e.hasLocation, label: x?.label ?? cap(e.key.replace(/_/g, " ")), plain: x?.plain, group: x?.group ?? "Other", fields: (x?.fields ?? []).map((f: any) => ({ key: f.key, label: f.label, plain: f.plain, sensitive: !!f.sensitive, safe: f.partnerSafe !== false, type: f.type, now: f.availability === "now" })), icon: x?.icon, source: x?.source?.postgres }];
  }));
  const pack: Pack = { measures, dimensions, entities, periods: c?.periods ?? [], reports: [], waiting: [], campaigns: [], links: c?.links ?? [], /* Records this person may not open are not "missing". */ later: (c?.entities ?? []).filter((e: any) => !entities.has(e.key) && e.availability !== "now").map((e: any) => ({ key: e.key, label: e.label, plain: e.plain, group: e.group, icon: e.icon, source: e.source?.postgres })), highLine: Number(/High (?:from )?(\d+)% and over/i.exec(dimensions.get("performance_status")?.hint ?? "")?.[1] ?? 95) / 100, asOf: p.asOf as AsOf, catalogue: !!c, description: p.description, dataLabel: p.dataLabel };
  const all: Report[] = (c?.reports ?? []).map((r: any) => ({ ...r, for: arr(r.for), campaignTypes: arr(r.campaignTypes), sections: (r.sections ?? []).map((s: any) => (notice(s), { ...keep(s), id: uid(), title: s.title, note: s.note ?? "", show: s.show, query: s.query ?? {}, text: written(s.text), ruleFor: s.overRange ? s.query?.measure : undefined, emptyText: s.mayBeEmpty ? s.emptyText : undefined, types: arr(s.campaignTypes), internalOnly: s.partnerSafe === false || undefined, report: r.key })) }));
  all.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const usable = (s: Section) => s.show === "text" || (s.query?.kind && s.availability !== "needs-hackathon-data" && s.availability !== "idea");
  for (const r of all) {
    const live = r.sections.filter((s) => s.show !== "text" && usable(s));
    if (r.availability === "now" || live.length >= 2) pack.reports.push({ ...r, sections: r.sections.map((s) => usable(s) ? s : { ...s, query: {}, needs: s.needs ?? "Data that isn't loaded yet." }) });
    else pack.waiting.push(r);
  }
  // Which campaigns are in the data, and of which type: a report is always filled for one of them.
  if (dimensions.has("campaign") && dimensions.has("campaign_type")) {
    const m = measures.has("records") ? "records" : measures.has("tasks") ? "tasks" : null;
    const r = m && await fetchData({ kind: "breakdown", dimension: "campaign", measure: m, by: "campaign_type", limit: 50 }, true);
    if (r && r.ok) pack.campaigns = r.rows.filter((x) => x[0] && x[1]).map((x) => ({ name: String(x[0]), type: String(x[1]) }));
  }
  if (!c) pack.reports = await fromBoards(p.boards);
  return pack;
}
/* No catalogue yet: turn the API's own boards into starting points. */
async function fromBoards(boards: any[]): Promise<Report[]> {
  const out: Report[] = [];
  for (const b of boards ?? []) {
    const d = await getJson(`/lens/api/campaign/${b.id}`).catch(() => null);
    const cfg = d?.config ?? d?.board?.config; if (!cfg) continue;
    const sections: Section[] = [...cfg.layout].sort((a: any, z: any) => a.y - z.y || a.x - z.x).map((l: any) => ({ w: cfg.widgets[l.i] })).filter((x: any) => x.w).map(({ w }: any) => ({
      id: uid(), title: w.title, query: w.query ?? {}, text: w.body,
      show: w.kind === "chart" ? (w.chart === "map" ? "map" : ["line", "area"].includes(w.chart) ? "line" : "bar") : w.kind,
    }));
    out.push({ key: b.id, title: b.title, for: [], when: "daily", answers: "", sections, campaignTypes: [], availability: "now" });
  }
  return out;
}
const arr = (x: any): string[] => Array.isArray(x) ? x : x ? [x] : [];
export const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s;
export const low = (s: string) => /^([A-Z][a-z]|A )/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;

/* ---------- data ---------- */
const results = new Map<string, Promise<Result>>(), settled = new Map<string, Result>();
/* Everything the page asks for within a few ms goes as one request, and each answer is used as soon as it arrives. */
type Ask = { k: string; ok: (r: Result) => void; no: (e: Error) => void };
const lots: Record<"1" | "0", Ask[]> = { 1: [], 0: [] };
const ask = (k: string, urgent: boolean) => new Promise<Result>((ok, no) => { const lot = lots[urgent ? 1 : 0]; if (!lot.length) setTimeout(() => sendLot(urgent), 8); lot.push({ k, ok, no }); });
async function sendLot(urgent: boolean) {
  const lot = lots[urgent ? 1 : 0].splice(0), left = new Set(lot.keys());
  try {
    const r = await net("/studio/batch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urgent, queries: lot.map((x) => JSON.parse(x.k)) }) });
    if (!r.ok || !r.body) throw new Error(`answered ${r.status}`);
    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = "";
    for (;;) { const { done, value } = await rd.read(); if (done) break; buf += value; const lines = buf.split("\n"); buf = lines.pop()!; for (const l of lines) if (l) { const [i, v] = JSON.parse(l); left.delete(i); lot[i].ok(v); } }
  } catch { /* whatever has not been answered fails below */ }
  for (const i of left) lot[i].no(new Error("no answer"));
}
export function fetchData(q: Query, urgent = false): Promise<Result> {
  const k = JSON.stringify(q);
  const id = mine(k); let p = results.get(id);
  if (!p) {
    p = ask(k, urgent)
      .catch(() => ({ ok: false, code: "DOWN", error: "The server did not answer. Try again." }) as Refusal)
      .then((v: Result) => { if (!v.ok && (v.code === "DOWN" || v.code === "BUSY" || v.code === "NO_LAST_DAY")) results.delete(id); else settled.set(id, v); return v; });
    results.set(id, p);
  }
  return p;
}
export const refreshData = () => { results.clear(); settled.clear(); };

const FKey = (f: Filter) => f.dimension;
export const mergeFilters = (q: Query, extra: Filter[]): Query => {
  const own = q.filters ?? [], add = extra.filter((f) => !own.some((o) => FKey(o) === FKey(f)));
  return own.length + add.length ? { ...q, filters: [...own, ...add] } : q;
};
/* Report-wide filters are applied where the records can be narrowed that way. Where they can't, the section says so. */
export type Sectional = { result: Result | null; query: Query; notNarrowed: Filter[] };
export async function runSection(pack: Pack, q: Query, filters: Filter[], urgent = false, extras: string[] = []): Promise<Sectional> {
  if (hasClosed(filters) || hasClosed(q.filters)) return { result: closedAnswer() as Result, query: q, notNarrowed: [] };
  let use: Filter[] = [], not: Filter[] = [];
  const entity = q.entity ?? pack.measures.get(q.measure ?? "")?.entity;
  for (const f of filters) {
    if ((q.filters ?? []).some((o) => o.dimension === f.dimension)) continue;
    const alias = [...pack.dimensions.values()].filter((d) => d.entity === entity && d.key.endsWith("_" + f.dimension)).map((d) => ({ ...f, dimension: d.key }));
    let hit: Filter | null = null;
    for (const c of [f, ...alias]) { const e = await explain(mergeFilters(q, [c])); if (e.ok) { hit = c; break; } }
    hit ? use.push(hit) : not.push(f);
  }
  const query = mergeFilters(q, use);
  if (extras.length) {
    const more = { ...query, measures: [...(query.measures ?? []), ...extras].slice(0, 11) };
    if ((await explain(more)).ok) { const r = await fetchData(more, urgent); if (r.ok) return { result: { ...r, columns: r.columns.map((c) => extras.includes(c.key) ? { ...c, hidden: true } : c) }, query, notNarrowed: not }; }
  }
  return { result: await fetchData(query, urgent), query, notNarrowed: not };
}
export function useSection(q: Query, filters: Filter[], on = true, urgent = false, extras: string[] = []): Sectional & { loading: boolean } {
  const pack = usePack();
  const k = mine(JSON.stringify([q, filters, extras]));
  const [st, set] = useState<{ k: string; v: Sectional } | null>(() => {
    if (filters.length || extras.length) return null;
    const s = settled.get(mine(JSON.stringify(q))); return s ? { k, v: { result: s, query: q, notNarrowed: [] } } : null;
  });
  useEffect(() => {
    if (!on || !q.kind) return; let live = true;
    runSection(pack, q, filters, urgent, extras).then((v) => { if (live) set({ k, v }); });
    return () => { live = false; };
  }, [k, on, pack]);
  const fresh = st?.k === k;
  return st ? { ...st.v, loading: !fresh } : { result: null, query: q, notNarrowed: [], loading: true };
}
const explains = new Map<string, Promise<any>>();
export type Explained = { ok: boolean; sql?: string; error?: string; code?: string; entities?: string[] };
export function explain(q: Query): Promise<Explained> {
  const k = JSON.stringify(q), id = mine(k);
  if (!explains.has(id)) explains.set(id, getJson(`/studio/explain?${new URLSearchParams({ q: k })}`).catch(() => { explains.delete(id); return { ok: false, code: "DOWN", error: "No answer" }; }));
  return explains.get(id)!;
}
export type Valid = Record<string, { ok: boolean; code?: string; error?: string }>;
const valids = new Map<string, Promise<Valid>>();
export function validFor(q: Query, slot: "measure" | "measures" | "dimension" | "by" | "filter"): Promise<Valid> {
  const k = mine(slot + JSON.stringify(q));
  if (!valids.has(k)) valids.set(k, getJson(`/studio/valid?${new URLSearchParams({ slot, q: JSON.stringify(q) })}`).catch(() => { valids.delete(k); return {}; }));
  return valids.get(k)!;
}
export function useValid(q: Query, slot: "measure" | "measures" | "dimension" | "by" | "filter", on = true) {
  const [v, set] = useState<Valid | null>(null); const k = mine(JSON.stringify(q));
  useEffect(() => { if (!on) return; let live = true; set(null); validFor(q, slot).then((x) => live && set(x)); return () => { live = false; }; }, [k, slot, on]);
  return v;
}
const options = new Map<string, Promise<{ value: string; count: number }[]>>();
export function useOptions(field: string | undefined) {
  const [v, set] = useState<{ value: string; count: number }[] | null>(null);
  useEffect(() => {
    if (!field) return; let live = true; set(null); const id = mine(field);
    if (!options.has(id)) options.set(id, getJson(`/studio/options?field=${encodeURIComponent(field)}`).then((r) => Array.isArray(r) ? r : []).catch(() => []));
    options.get(id)!.then((x) => live && set(x)); return () => { live = false; };
  }, [field, person.value.id]);
  return v;
}

/* ---------- words and numbers ---------- */
const nf = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 }), nf1 = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
export function fmt(v: unknown, m?: Measure, role?: string): string {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v !== "number") return human(String(v));
  if (role === "share" || role === "change") return `${role === "change" && percentValue(v)! > 0 ? "+" : ""}${percent(v)}`;
  if (role === "count") return nf.format(v);
  if (m?.format === "percent") return percent(v);
  if (m?.format === "duration") return `${nf1.format(v)} min`;
  return Number.isInteger(v) ? nf.format(v) : nf1.format(v);
}
/* Codes like BENEFICIARY_REFUSED read better as words; place codes such as NG_ST_LGA2_W6 are left alone. */
export function human(s: string): string {
  if (s === "(none)" || s === "") return "Not recorded";
  if (/^\d{4}-\d\d-\d\d/.test(s)) return day(s);
  const why = reasonName(s); if (why) return why;
  if (/^[A-Z]+(_[A-Z]+)+$/.test(s) || (/^[A-Z]{6,}$/.test(s))) return cap(s.toLowerCase().replace(/_/g, " "));
  return s;
}
export const day = (s: string, year = false) => new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

const shift = (iso: string, d: number) => new Date(Date.parse(iso) + d * 864e5).toISOString();
export function periodDates(t: TimeRange | undefined, asOf: AsOf): string | null {
  if (!t) return null;
  if ("last" in t) { if (!asOf.now) return null; const end = shift(asOf.now, -1), n = days(t.last); if (!n) return null; return n === 1 ? day(end, true) : `${day(shift(asOf.now, -n))} to ${day(end, true)}`; }
  if ("from" in t) return `${day(t.from)} to ${day(shift(t.to, -1), true)}`;
  return null;
}
export const days = (l: string) => { const m = /^(\d+)([hdwmy])$/.exec(l); if (!m) return 0; return Math.max(1, Math.round(+m[1] * ({ h: 1 / 24, d: 1, w: 7, m: 30, y: 365 } as any)[m[2]])); };
export function periodWords(t: TimeRange | undefined): string {
  if (!t) return "the whole campaign";
  if ("last" in t) { const n = days(t.last); return n === 1 ? "the latest day" : `the last ${n} days`; }
  if ("from" in t) return `${day(t.from)} to ${day(shift(t.to, -1))}`;
  return t.offset ? `the ${t.count ?? 1} ${t.period}s before this one` : `this ${t.period} so far`;
}
/** The limits people are told about. That places with few records are left out is said in the list's note. */
export const limitsOf = (l: Filter[] = []) => l.filter((f) => !/(^|_)cycles_compared$/.test(f.dimension));
export const filterWords = (pack: Pack, f: Filter) => {
  const d = low(pack.dimensions.get(f.dimension)?.label ?? f.dimension); if (isClosed(f)) return `${d} ${CLOSED}`;
  // The stock levels are numbered to keep their order; in a sentence the name is enough.
  const say = (x: unknown) => human(f.dimension === "stock_level" ? String(x).replace(/^\d+\s+/, "") : String(x)), v = Array.isArray(f.value) ? f.value.map(say).join(" or ") : say(f.value);
  return `${d} ${{ eq: "is", neq: "is not", in: "is", not_in: "is not", gte: "is at least", lte: "is at most", contains: "contains" }[f.op] ?? f.op} ${v}`;
};
export const mLabel = (p: Pack, k?: string) => p.measures.get(k ?? "")?.label ?? (k === "n" ? "Records" : k ?? "");
export const dLabel = (p: Pack, k?: string) => p.dimensions.get(k ?? "")?.label ?? k ?? "";
export const entityOf = (p: Pack, q: Query) => p.entities.get(q.entity ?? p.measures.get(q.measure ?? "")?.entity ?? "");

/* A share is only shown with the count behind it when the arithmetic comes out whole: some shares are sums of
   other totals, and there the number of rows read is not what the share is out of. */
export const isOutOf = (v: unknown, n: unknown) => typeof v === "number" && typeof n === "number" && n > 0 && Math.abs(v * n - Math.round(v * n)) < 1e-6;
export const outOf = (p: Pack, k?: string) => { const m = p.measures.get(k ?? ""), d = m?.formula?.split(/\s*÷\s*/)[1]; return d ? d.replace(/^all /, "").replace(/ \(.*/, "") : low(p.entities.get(m?.entity ?? "")?.label ?? "records"); };
/* "Treated ÷ target": find the two numbers a share is made of, so they can be shown beside it. */
export function ratioOf(p: Pack, k?: string): { top: string; bottom: string } | null {
  const m = p.measures.get(k ?? ""); if (m?.format !== "percent") return null;
  const same = [...p.measures.values()].filter((x) => x.entity === m.entity && x.format === "number"), norm = (t: string) => t.toLowerCase().replace(/[.,]/g, "").replace(/\b(given|all)\b/g, "").replace(/\s+/g, " ").trim();
  for (const t of [m.hint, m.formula]) { const x = t?.replace(/^[^:/÷]*:/, "").split(/\s*[÷/]\s*/); if (x?.length !== 2) continue; const f = x.map((w) => same.find((s) => [s.key.replace(/_/g, " "), s.packLabel ?? "", s.label].some((l) => norm(l) === norm(w)))?.key); if (f[0] && f[1]) return { top: f[0], bottom: f[1] }; }
  return null;
}
export const isRatio = (v: unknown, top: unknown, bottom: unknown) => typeof v === "number" && typeof top === "number" && typeof bottom === "number" && bottom > 0 && Math.abs(top / bottom - v) < 1e-9;
/* Numbers fetched alongside but not printed as columns: status bands need the record count and the target. */
/** What counts as "how many records" for a status, the first that exists. A ward's row is one: children count. */
const COUNTS = [/^(facility_)?records$/, /^(ward_children|facility_treated)$/, /^treated$/];
const firstOf = <T,>(l: T[], key: (x: T) => string) => { for (const r of COUNTS) { const i = l.findIndex((x) => r.test(key(x))); if (i >= 0) return i; } return -1; };
export function extrasFor(p: Pack, s: { show: string; query: Query; mapMeasure?: string }): string[] {
  const q = s.query, own = [q.measure, ...(q.measures ?? [])], cov = own.find((k) => k && isCoverage(p, k));
  if (q.kind === "value" && !q.measures?.length) { const r = ratioOf(p, q.measure); return r ? [r.top, r.bottom] : []; }
  if (q.kind !== "breakdown" || !cov || q.by) return [];
  const e = p.measures.get(cov)!.entity, near = [...p.measures.values()].filter((m) => m.entity === e), rec = near[firstOf(near, (m) => m.key)]?.key;
  return [rec, ratioOf(p, cov)?.bottom].filter((k): k is string => !!k && !own.includes(k));
}
export const recordsIn = (d: Data, r: (string | number | null)[]) => { const i = firstOf(d.columns, (c) => c.key), n = d.columns.findIndex((c) => c.role === "count"); const k = i >= 0 ? i : n;
  // Held back is not zero: with a share of the target beside it, something was counted. Infinity: never printed.
  return Number(r[k] ?? (d.columns.some((c, j) => j !== k && c.role === "measure" && /achievement|coverage/.test(c.key) && Number(r[j]) > 0) ? Infinity : 0)); };

/* ---------- refusals in plain words, with a way out ---------- */
export type Friendly = { title: string; why: string; measures: string[]; dimensions: string[]; retry?: boolean };
export function friendly(pack: Pack, r: Refusal, q: Query): Friendly {
  const keysAfter = (re: RegExp) => (re.exec(r.error)?.[1] ?? "").split(/,\s*/).map((s) => s.trim());
  const measures = keysAfter(/instead: ([^.]+)\./).filter((k) => pack.measures.has(k)).slice(0, 5);
  const dimensions = keysAfter(/on "[^"]+": ([^.]+)\./).filter((k) => pack.dimensions.has(k)).slice(0, 5);
  const m = mLabel(pack, q.measure), bad = pack.dimensions.get(r.key ?? "") ?? pack.dimensions.get(q.dimension ?? "");
  const things = low(entityOf(pack, q)?.label ?? "records");
  const badThings = low(pack.entities.get(bad?.entity ?? "")?.label ?? "records");
  const out = (title: string, why: string, retry = false): Friendly => ({ title, why, measures, dimensions, retry });
  const A = cap(things), B = badThings;
  switch (r.code) {
    case "NO_LAST_DAY": return out("The last day of this data isn't known just now.", "So the latest days can't be shown. Choose dates, or the whole campaign.", true);
    // Titles and wording follow docs/DESIGN.md, "When things go wrong".
    case "FANOUT_REFUSED": return out(`This would count some ${things} more than once.`, `${m} can't be split by ${low(bad?.label ?? "that")}: one of the ${things} can have many ${B}.`);
    case "NO_JOIN_PATH": case "NEEDS_JOIN": return out("These two cannot be combined.", `${A} and ${B} are recorded separately, with nothing that links them.`);
    case "NO_TIME": return out(`${A} have no dates, so we cannot show a trend.`, "They can't be limited to a period either. Show the total instead.");
    case "UNKNOWN_MEASURE": case "UNKNOWN_DIMENSION": case "UNKNOWN_ENTITY": {
      const near = pack.measures.get(r.nearest ?? "") ?? pack.dimensions.get(r.nearest ?? "");
      if (pack.measures.has(r.nearest ?? "")) measures.push(r.nearest!);
      return out(`We do not measure "${r.key ?? m}" yet.`, near ? `The closest we have: ${low(near.label)}.` : "It may have been renamed, or not loaded yet. Choose something else.");
    }
    case "NOT_PERMITTED": case "ACCESS_HIDDEN": return out("This detail is not open to your role.", "You can still see totals.");
    case "POSITIONS_CLOSED": return out("Exact positions of homes and visits are not shown to anyone.", "Show it by health facility or ward instead.");
    case "OUT_OF_SCOPE": return out("You can see your own area.", "This one is outside it.");
    case "TOO_HEAVY": return out("That is too much to show at once.", "Use weeks instead of days, or pick fewer areas.");
    case "ONE_VISIT": return out("A list of single visits shows the visit result only in groups.", "Choose the grouped visit result for this list. The exact reasons are in totals.");
    case "NO_HOUR": return out("The hour of a visit can't be used this way.", "Some visits have only their day. Show it by day, or show the hours on their own.");
    case "NOT_SUPPORTED": return out("These two cannot be combined.", "The data service can't work this out as asked. Try another split or a different number.");
    default: return out("We cannot reach the data right now.", "Your report is safe.", true);
  }
}

/** Why a part shows nothing, in two sentences: the person's role, or a question that makes no sense. */
export const closedWords = (s: Section): [string, string] => s.misfit ? ["This can't be shown this way.", "These records can't be limited to this campaign or area in that form. Choose another chart or another number."] : ["This detail is not open to your role.", cap(s.hidden ?? "")];

/* ---------- status bands: same order for everyone (ui/shared/README.md) ---------- */
export type Band = "LOW" | "MODERATE" | "HIGH" | "NO TARGET" | "LOW ACTIVITY" | "NOT REPORTED";
export const BANDS: Band[] = ["LOW", "MODERATE", "HIGH", "NO TARGET", "LOW ACTIVITY", "NOT REPORTED"];
export const HIGH_LINE = 0.95; // only used if the pack doesn't state its own line
export function band(pct: number | null, records: number | null, high: number): Band {
  if (!records) return "NOT REPORTED";
  if (records < 10) return "LOW ACTIVITY";
  if (typeof pct !== "number") return "NO TARGET";
  return pct < 0.7 ? "LOW" : pct < high ? "MODERATE" : "HIGH";
}

/** The same words in the files (exports): the first three names, then a number. */
const three = (names: string[]) => { const l = [...names].sort((a, b) => a.localeCompare(b)), more = l.length - 3; return `${l.slice(0, 3).join(", ")}${more > 0 ? ` and ${more} ${more === 1 ? "other" : "others"}` : ""}`; };
export const silentLine = (names: string[], change = false, few: string[] = []) => [names.length ? `${change ? "No records in one of the cycles" : "No records"} from ${names.length} more: ${three(names)}` : "", few.length ? `Low activity: ${three(few)}` : ""].filter(Boolean).join(". ");
/** An empty figure says why it is empty, where that is known. */
export const blankWord = (d: Data, place: unknown, k: string) => ({ records: "No records", target: "No target" } as Record<string, string>)[d.blank?.[String(place ?? "")]?.[k] ?? ""];

/* ---------- parts nobody has written yet ---------- */
/** The catalogue marks a place for the team's own words with a sentence. Nobody wrote it, so it counts as empty. */
export const written = (t?: string) => /^\s*Written by the team(\.| from the tables above)/.test(t ?? "") ? "" : t ?? "";
/** A saved report from before this rule still has that sentence in it. */
export const tidy = <T extends Spec | undefined>(spec: T): T => spec?.sections?.some((s) => s.text && !written(s.text)) ? { ...spec, sections: spec.sections.map((s) => ({ ...s, text: written(s.text) })) } : spec;
/** A words part or issues log with nothing in it: a prompt for its author, kept out of print, previews and files. */
export const unwritten = (s: Section) => s.show === "text" && !s.query?.kind && !s.needs && !written(s.text).trim();

/* ---------- partner copy ---------- */
const byDay = ({ query: q }: Section) => q.kind === "series" ? (q.grain ?? "day") !== "cycle" : [q.dimension, q.by].includes("campaign_day");
export function forAudience(spec: Spec): { sections: Section[]; droppedCols: Map<string, string[]>; droppedSections: Section[] } {
  const droppedCols = new Map<string, string[]>(), droppedSections: Section[] = [];
  if (spec.audience !== "partner") return { sections: spec.sections, droppedCols, droppedSections };
  const sections: Section[] = [];
  for (const s of spec.sections) {
    const main = s.query.measure;
    // A row per distributor, or per anything else marked internal, can't be made partner-safe by dropping a column.
    const split = [s.query.dimension, s.query.by, s.query.color, s.query.label].some((k) => k && isQuality(k)), cols = s.query.columns ?? [];
    // Partners get no days, so a part split by day has nothing for them. Cycles stay.
    if (s.internalOnly || byDay(s) || split || (cols.length && cols.every(isQuality)) || (main && isQuality(main) && !(s.query.measures ?? []).some((k) => !isQuality(k)))) { droppedSections.push(s); continue; }
    const drop = [main, ...(s.query.measures ?? []), ...(s.query.columns ?? [])].filter((k): k is string => !!k && isQuality(k));
    if (!drop.length) { sections.push(s); continue; }
    droppedCols.set(s.id, drop);
    const q = clone(s.query), keep = [q.measure, ...(q.measures ?? [])].filter((k): k is string => !!k && !isQuality(k));
    if (q.measure) { q.measure = keep[0]; q.measures = keep.slice(1); if (!q.measures.length) delete q.measures; }
    if (q.columns) q.columns = q.columns.filter((k) => !isQuality(k));
    sections.push({ ...s, query: q });
  }
  return { sections, droppedCols, droppedSections };
}

/* ---------- theme & small persisted prefs ---------- */
export function usePref<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => { try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : init; } catch { return init; } });
  return [v, (x) => { set(x); try { localStorage.setItem(key, JSON.stringify(x)); } catch {} }];
}
export const whenOrder = ["daily", "end of cycle", "after"];

/* ---------- places, for the area picker ---------- */
export const AREA = ["state", "lga", "ward", "facility"];
export type Place = { code: string; label: string; name: string; level: string };
export const areaFilters = (code: string): Filter[] => code.split("|").map((value, i) => ({ dimension: AREA[i], op: "eq", value })).filter((f) => f.dimension);
export const areaOf = (fs: Filter[]) => fs.filter((f) => AREA.includes(f.dimension) && !isClosed(f)).sort((a, b) => AREA.indexOf(a.dimension) - AREA.indexOf(b.dimension)).map((f) => String(f.value));
/** A moment, in short: "3 Aug, 14:05". */
export const stamp = (iso: string) => { const d = new Date(iso); return Number.isNaN(+d) ? "" : d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };

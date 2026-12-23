// Works out, from the live pack and the catalogue, everything the phone needs to offer only valid choices:
// which groupings compile for each measure, which places exist and sit inside which, and which checks are flagged.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
// @ts-ignore plain JavaScript
// @ts-ignore plain JavaScript
import { ours } from "./ours.mjs";
import { withRecords, withoutZeros } from "./missing.mjs";
import { OWN_ACCOUNT, whatExists, callData, describe, placeList, placeNames, refused, partOf } from "./lens.mjs";
import type { DimInfo, Flag, MeasureInfo, Model, PlaceInfo, Query } from "../src/types.ts";

export const EXPORT = process.env.EXPORT ?? process.env.EXPORT_URL ?? "http://127.0.0.1:8514";
export const SHARE = process.env.SHARE ?? process.env.SHARE_URL ?? "http://127.0.0.1:8515";
const root = new URL("../", import.meta.url).pathname;
const app = join(root, "../../app");
const PACK = process.env.PACK ?? "campaign";

/** The pack runs on its own clock, because its data is a finished campaign. Read it from the server's config. */
export const NOW = process.env.LENS_NOW ?? (() => {
  try { return readFileSync(join(app, "lenspack.yaml"), "utf8").match(/now:\s*"([^"]+)"/)?.[1]; } catch { return undefined; }
})() ?? new Date().toISOString();

let model: Model | null = null;
/** With its own account, this app may use the list only while the data service still confirms it, and never under another policy. */
let confirmed = 0;
export const currentModel = () => (OWN_ACCOUNT && Date.now() - confirmed > 300_000 ? null : model);

async function get(path: string, tries = 3, by = "words"): Promise<Response> {
  for (let i = 0; ; i++) {
    try {
      const r = await describe(path, by);
      if ((r.status === 429 || r.status >= 502) && i < 8) { await r.arrayBuffer(); await new Promise((f) => setTimeout(f, 600 * (i + 1))); continue; }
      return r;
    } catch (e) { if (i >= tries) throw e; await new Promise((f) => setTimeout(f, 900 * (i + 1))); }
  }
}
let board = "gaps";
/** Pack labels, used as column headings. */
let labels = new Map<string, string>(); export const learn = (pc: any) => { labels = new Map([...pc.dimensions, ...pc.measures].map((d: any) => [d.key, d.label])); };
export type Table = { t?: string[][]; d?: string; error?: string; code?: string; key?: string };
/** One answer as headings and rows, the same shape as the data API's own download, last column "Records" included. */
function table(q: Query, r: any, who: any): Table {
  if (!r?.ok) return { error: r?.error ?? "no answer", code: r?.code ?? r?.kind, key: r?.key };
  const str = (v: unknown) => v == null ? "" : String(v), l = (k = "") => labels.get(k) ?? k, d = r.data;
  if (d.records) { const cols: string[] = d.columns ?? Object.keys(d.records[0] ?? {}); return { t: [cols.map(l), ...d.records.map((x: any) => cols.map((c) => str(x[c])))], d: r.describes }; }
  const more = (q.measures ?? []).filter((k) => k !== q.measure), prev = d.rows.some((x: any) => x.compare !== undefined), key = q.kind === "series" ? "Date" : l(q.dimension);
  return { d: r.describes, t: [[...(q.kind === "value" ? [] : [key]), ...(q.by ? [l(q.by)] : []), l(q.measure), ...(prev ? ["Previous period"] : []), ...more.map(l), "Records"],
    ...d.rows.map((x: any) => [...(q.kind === "value" ? [] : [q.kind === "series" ? str(x.group) : partOf(who, q.dimension, q)(str(x.group))]), ...(q.by ? [partOf(who, q.by, q)(str(x.series))] : []), str(x.value), ...(prev ? [str(x.compare?.previous)] : []), ...more.map((k) => str(x.values?.[k])), str(x.count)])] };
}
/** Questions asked at the same moment travel together, up to 40 in one request. */
let waiting: { who: any; q: Query; done: (t: Table) => void; fail: (e: Error) => void }[] = [], timer = false;
export const query = (q: Query, who: any) => new Promise<Table>((done, fail) => { waiting.push({ who, q, done, fail }); if (!timer) { timer = true; setTimeout(flush, 8); } });
async function flush() {
  timer = false; const lots = new Map<string, typeof waiting>(); for (const w of waiting) lots.set(w.who.key, [...(lots.get(w.who.key) ?? []), w]); waiting = [];
  for (const all of lots.values())
  for (let i = 0; i < all.length; i += 40) { const part = all.slice(i, i + 40); const sent = part.map((x) => withRecords(x.q)); void (async () => {
    try {
      const r = await callData(all[0].who, `/api/${PACK}/query`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now: NOW, queries: Object.fromEntries(sent.map((x, j) => [`q${j}`, x.q])) }), signal: AbortSignal.timeout(60_000) });
      const j: any = await r.json().catch(() => ({})); if (!r.ok) { const no = refused(r.status, j); if (no.kind !== "refused") throw new Error(no.error); part.forEach((x) => x.done({ error: no.error, code: no.code })); return; }
      part.forEach((x, k) => { const y = j.results?.[`q${k}`]; if (y && !y.ok && y.kind !== "refused") x.fail(new Error(y.error ?? "the data service is busy")); else x.done(table(x.q, withoutZeros(x.q, sent[k].added, y), x.who)); });
    } catch (e) { part.forEach((x) => x.fail(e as Error)); }
  })(); }
}
/** What exists: names with a rough size, never a figure. Asked together, a few at a time. */
type List = { mark: string; rows?: (string | number)[][]; pins?: [string, number, number, boolean][] } | null;
let asked: { q: Query; done: (l: List) => void; fail: (e: Error) => void }[] = [], busy = 0;
const list = (q: Query) => new Promise<List>((done, fail) => { asked.push({ q, done, fail }); setTimeout(pump, 8); });
async function pump() {
  while (asked.length && busy < 3) { const part = asked.splice(0, 20); busy++; placeList(PACK, part.map((x) => x.q), NOW).then((l: List[]) => l.forEach((x, i) => part[i].done(x)), (e: Error) => part.forEach((x) => x.fail(e))).finally(() => { busy--; pump(); }); }
}
/** What was learnt about this same data before: which places exist and which questions make sense. New wording in the catalogue doesn't ask the data service again. */
const LEARNT = join(root, process.env.LEARNT_FILE ?? "state/learnt.json"); let learnt: { data: string; words?: string; lists: Record<string, List>; no: Record<string, string> } = { data: "", lists: {}, no: {} };
function forData(data: string, words: string) { if (learnt.data === data) return;
  // Which questions make sense depends on the words alone. What exists is asked afresh from the app's own account, so it is never kept.
  if (OWN_ACCOUNT) { if (!learnt.words) try { learnt = JSON.parse(readFileSync(LEARNT, "utf8")); } catch { /* nothing kept yet */ } learnt = { data, words, lists: {}, no: learnt.words === words ? learnt.no : {} }; return; }
  try { const l = JSON.parse(readFileSync(LEARNT, "utf8")); if (l.data === data) { learnt = l; return; } } catch { /* nothing kept yet */ } learnt = { data, lists: {}, no: {} }; }
async function lists(q: Query): Promise<List> { if (OWN_ACCOUNT) return fresh(q); const k = JSON.stringify(q); return learnt.lists[k] !== undefined ? learnt.lists[k] : (learnt.lists[k] = await fresh(q)); }
async function fresh(q: Query): Promise<List> { for (let i = 0; ; i++) try { return await list(q); } catch (e) { if (i > 4) throw e; await new Promise((f) => setTimeout(f, 700 * (i + 1))); } }
const run = async (q: Query): Promise<string[][] | null> => (await lists(q))?.rows?.map((r) => r.map(String)) ?? null;
/** "" when the query compiles, else the refusal code. */
async function refusal(q: Query): Promise<string> { const k = JSON.stringify(q); return learnt.no[k] ??= await asksNo(q); }
async function asksNo(q: Query): Promise<string> {
  const r = await get(`/api/${PACK}/explain?q=${encodeURIComponent(JSON.stringify(q))}`);
  const j: any = await r.json(); return j.ok ? "" : j.code ?? "NOT_SUPPORTED";
}
async function pool<T, R>(items: T[], fn: (t: T) => Promise<R>, size = 6): Promise<R[]> {
  const out = new Array<R>(items.length); let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// What a grouping is about, read from its key and label. New pack keys fall into place by name.
const GROUPS: [RegExp, string][] = [[/performance|target/, "Targets"], [/stock|balance|movement/, "Supplies"], [/quality/, "Data quality"], [/sync/, "Data quality"], [/issue|check/, "Checks"], [/child/, "People"], [/facilit/, "Places"]];
const groupOf = (e: string) => GROUPS.find(([re]) => re.test(e))?.[1] ?? "Other";
const LEVELS: [RegExp, number][] = [[/country|nation/, 0], [/\bstate\b|region|province|county/, 1], [/district|\blga\b|project.?boundary/, 2], [/\bward\b|sub.?district/, 3], [/facility|health.?post|clinic/, 4], [/locality|community|village|settlement|^area$|catchment/, 5]];
function role(d: any): { role: DimInfo["role"]; level?: number } {
  const k = d.key.replace(/_/g, " ").toLowerCase(), s = `${k} ${(d.label ?? "").toLowerCase()}`;
  if (d.type === "time") return { role: "time" };
  if (/ (id|record)$|^issue finding$/.test(k)) return { role: "id" }; // one value per row: nothing to group by
  if (/reason|symptom/.test(k) && !/^check/.test(k)) return { role: "reason" };
  if (/^(cycle|round)$/.test(k)) return { role: "cycle" };
  if (/team|distributor|\bcdd\b|supervisor|\buser\b|worker/.test(k)) return { role: "team" };
  if (/check/.test(k)) return { role: "check" };
  if (/^(area )?campaign$/.test(k)) return { role: "campaign" };
  for (const [re, level] of LEVELS) if (re.test(k.trim())) return { role: "place", level };
  for (const [re, level] of LEVELS) if (re.test(s) && !/type|status|kind/.test(k)) return { role: "place", level };
  return { role: "other" };
}
/** Columns that hold where a home is. Not offered, not listed, not answered. */
export const WHERE_A_HOME_IS = /^(sop_coordinates|sop_spot)$/;
const CAT = join(app, "catalogue/catalogue.json");
const readCat = () => { try { return JSON.parse(readFileSync(CAT, "utf8")); } catch { return null; } };

async function build(raw: any, cat: any, version: string): Promise<Model> {
  const t0 = Date.now(), pc = raw.catalogue; board = raw.boards?.[0]?.id ?? "gaps";
  const ents = new Map<string, any>((cat?.entities ?? []).map((e: any) => [e.key, e]));
  const fields = new Map<string, any>();
  for (const e of cat?.entities ?? []) for (const f of e.fields ?? []) if (!fields.has(f.key) || e.key === pc.dimensions.find((d: any) => d.key === f.key)?.entity) fields.set(f.key, f);
  const catM = new Map<string, any>((cat?.measures ?? []).map((m: any) => [m.key, m]));
  const timed = new Set(pc.entities.filter((e: any) => e.hasTime).map((e: any) => e.key));

  const dims: DimInfo[] = pc.dimensions.filter((d: any) => !WHERE_A_HOME_IS.test(d.key)).map((d: any) => ({ key: d.key, raw: d.label, label: fields.get(d.key)?.label ?? d.label, plain: fields.get(d.key)?.plain ?? d.hint, entity: d.entity, sensitive: !!fields.get(d.key)?.sensitive, safe: fields.get(d.key)?.partnerSafe === true, synonyms: d.synonyms ?? [], ...role(d) }));
  const askable = dims.filter((d) => d.role !== "time" && d.role !== "id");
  // Whether a grouping works depends on what a number counts, so ask once per kind of record, not once per number.
  const fits = new Map<string, Promise<{ ok: string[]; no: Record<string, string> }>>();
  const fit = (entity: string, key: string) => { let p = fits.get(entity); if (!p) fits.set(entity, p = (async () => { const ok: string[] = [], no: Record<string, string> = {}; for (const d of askable) { const code = await refusal({ kind: "breakdown", dimension: d.key, measure: key }); if (code) no[d.key] = code; else ok.push(d.key); } return { ok, no }; })()); return p; };

  const live: MeasureInfo[] = await pool(pc.measures as any[], async (m) => {
    const c = catM.get(m.key) ?? {};
    const { ok: okDims, no: refused } = await fit(m.entity, m.key), no = { ...refused };
    const series = !(await refusal({ kind: "series", measure: m.key, grain: "day" }));
    // One figure per campaign. A figure over both would add children in one to households in the other.
    const ex: Record<string, { value: number; records: number }> = {}, good = (t?: string) => t !== undefined && t !== "" && Number.isFinite(+t), split = okDims.includes("campaign");
    for (const r of (split ? await run({ kind: "breakdown", dimension: "campaign", measure: m.key, limit: 50 }) : await run({ kind: "value", measure: m.key }).then((v) => v?.map((r) => ["", ...r]))) ?? []) if (good(r[1])) ex[r[0]] = { value: +r[1], records: +(r.at(-1) ?? 0) };
    // This app's own list names a measure only where it isn't 0, so it can't tell "nobody died" from "not recorded". Every campaign of the right type counts as having it; the figure itself is always asked for as the person.
    if (OWN_ACCOUNT && split) for (const c2 of (await whatExists()).campaigns) if (!ex[c2.name] && (!c.campaignTypes?.length || c.campaignTypes.includes(c2.type))) ex[c2.name] = { value: 0, records: 0 };
    if (OWN_ACCOUNT && !split && !Object.keys(ex).length) ex[""] = { value: 0, records: 0 };
    const big = Object.values(ex).sort((a, b) => b.records - a.records)[0], ok = !!big;
    const listed = c.groupBy ? okDims.filter((k) => c.groupBy.includes(k)) : okDims; for (const k of c.notConnected ?? []) no[k] = "NOT_CONNECTED";
    return { key: m.key, raw: m.label, label: c.label ?? m.label, plain: c.plain ?? m.hint ?? "", formula: c.formula ?? "", entity: m.entity, group: ents.get(m.entity)?.group ?? groupOf(m.entity), listed: catM.has(m.key),
      good: c.goodDirection ?? "none", format: m.format, nature: m.nature, overRange: c.overRange, synonyms: m.synonyms ?? [], types: c.campaignTypes ?? [], safe: c.partnerSafe === true, dims: listed, no, series,
      timed: series || timed.has(m.entity), example: big ?? null, ex, availability: ok ? "now" : "needs-hackathon-data" } as MeasureInfo;
  }, 40);
  const known = new Set(live.map((m) => m.key));
  const later = (cat?.measures ?? []).filter((m: any) => !known.has(m.key)).map((m: any) => ({ key: m.key, label: m.label, plain: m.plain, formula: m.formula, entity: m.entity, group: ents.get(m.entity)?.group ?? groupOf(m.entity ?? ""), listed: true, needs: m.needs, good: m.goodDirection ?? "none", format: "number", nature: "level", synonyms: [], types: m.campaignTypes ?? [], dims: [], no: {}, series: false, timed: false, example: null, availability: m.availability === "now" ? "needs-hackathon-data" : m.availability }));

  // Places: values at every level, what each sits inside, and one averaged pin per place (never a household's own position).
  const count = (dim: string, other?: string) => live.filter((m) => m.nature === "adds" && m.dims.includes(dim) && (!other || m.dims.includes(other)) && (m.example?.value ?? 0) > 0).sort((a, b) => (b.example?.records ?? 0) - (a.example?.records ?? 0))[0];
  const places: Record<string, Record<string, PlaceInfo>> = {};
  const levels = dims.filter((d) => d.role === "place").sort((a, b) => a.level! - b.level!);
  // Names, levels and what each is inside come from the service's own list of places, in one call. The data is only asked for what that list doesn't have.
  const listed = await placeNames().catch((e: Error) => { console.error("model:", e.message); return []; }), LV = ["state", "lga", "ward", "facility", "community"], names = new Set<string>(listed.map((p: any) => p.name));
  for (const p of listed) { const up = p.parent ? String(p.parent).split("/") : []; if (dims.some((d) => d.key === p.level)) (places[p.level] ??= {})[p.name] = { in: Object.fromEntries(up.map((v, i) => [LV[i], v])) }; }
  if (places.ward && dims.some((d) => d.key === "area")) places.area = Object.fromEntries(Object.entries(places.ward).map(([v, i]) => [v, { in: { ...i.in } }]));
  const given = new Set(Object.keys(places));
  for (const d of [...levels, ...dims.filter((d) => d.role !== "place")]) {
    if (given.has(d.key)) continue;
    if (d.role === "time" || d.role === "check" || d.role === "id") continue;
    const m = count(d.key); if (!m) continue;
    const rows = await run({ kind: "breakdown", dimension: d.key, measure: m.key, limit: 500, sortBy: "group", sort: "asc" });
    if (d.role === "place" && (rows?.length ?? 0) >= 500) { // more places than one answer holds: read them district by district
      const up = levels.find((l) => l.level! < d.level! && l.level! >= 2 && places[l.key] && m.dims.includes(l.key));
      if (up) { rows!.length = 0; for (const v of Object.keys(places[up.key])) rows!.push(...(await run({ kind: "breakdown", dimension: d.key, measure: m.key, limit: 500, filters: [{ dimension: up.key, op: "eq", value: v }] })) ?? []); }
    }
    if (OWN_ACCOUNT && !rows) continue; // not in this app's own list: read as each person, see ownValues and ownPlaces
    const vals = [...new Set((rows ?? []).map((r) => r[0]).filter((v) => v !== "" && v !== "(none)" && v !== "(other)"))];
    // A column can sound like a place and hold something else, such as "High" or "Happened on one day".
    if (d.role === "place" && names.size && d.level! > 0 && !d.coded && !/^(project_boundary|locality)$/.test(d.key) && vals.filter((v) => names.has(v.split(", ")[0])).length < vals.length / 2) { d.role = "other"; delete d.level; }
    if (d.role === "place") places[d.key] = Object.fromEntries(vals.map((v) => [v, { in: {} }]));
    else d.values = vals.slice(0, 200);
  }
  for (const d of [...levels]) if (d.role !== "place" || (names.size && !places[d.key] && !/^(country|state|lga|ward|facility|community|area|locality|project_boundary)$|_where$/.test(d.key))) { d.role = "other"; delete d.level; levels.splice(levels.indexOf(d), 1); }
  // The same places can go by several keys. A key whose places all belong to another level is that level; codes give way to names.
  for (const a of levels) for (const b of levels) {
    const A = Object.keys(places[a.key] ?? {}), B = places[b.key]; if (a === b || a.level === b.level || !B || A.length < 2 || !A.every((v) => B[v])) continue;
    if (/check|area/.test(a.entity + a.key)) { a.level = b.level; a.label = b.label; }
  }
  const coded = (k: string) => { const v = Object.keys(places[k] ?? {}); return v.length > 0 && v.filter((x) => /\d/.test(x)).length > v.length / 2; };
  for (const a of levels) if (coded(a.key) && levels.some((b) => b !== a && b.level === a.level && places[b.key] && !coded(b.key))) a.coded = true;
  for (const child of levels) for (const parent of levels) {
    if (parent.coded || child.coded || parent.role !== "place" || child.role !== "place" || (given.has(child.key) && given.has(parent.key))) continue;
    if (parent.level! >= child.level! || !places[child.key]) continue;
    const m = count(child.key, parent.key); if (!m) continue;
    const rows: string[][] = [], many = Object.keys(places[child.key]).length > 480 && parent.level! >= 2;
    if (many) for (const v of Object.keys(places[parent.key] ?? {})) rows.push(...((await run({ kind: "breakdown", dimension: child.key, measure: m.key, limit: 500, filters: [{ dimension: parent.key, op: "eq", value: v }] })) ?? []).map((r) => [r[0], v, r[1]]));
    else if (Object.keys(places[child.key]).length <= 480) rows.push(...(await run({ kind: "breakdown", dimension: child.key, by: parent.key, measure: m.key, limit: 500 })) ?? []);
    const best: Record<string, [string, number]> = {};
    for (const [c, p, n] of rows ?? []) if (p && p !== "(none)" && (!best[c] || +n > best[c][1])) best[c] = [p, +n];
    for (const [c, [p]] of Object.entries(best)) if (places[child.key][c]) places[child.key][c].in[parent.key] = p;
  }
  // Two keys can hold the same places ("area" in the checks, "locality" on addresses): share what is known.
  for (const a of levels) for (const b of levels) {
    if (a === b || a.level !== b.level || !places[a.key] || !places[b.key]) continue;
    for (const v of Object.keys(places[a.key])) if (places[b.key][v]) { places[a.key][v].in = { ...places[b.key][v].in, ...places[a.key][v].in }; }
  }
  // No positions here: this list is shared, and not everyone may see them. ownPlaces() reads them as the person.
  for (const d of levels) for (const v of Object.values(places[d.key] ?? {})) for (const [k, u] of Object.entries({ ...v.in })) v.in = { ...places[k]?.[u]?.in, ...v.in };

  // Which campaigns run where, and which cycles each has. Targets of two campaigns must never be added together.
  const camp = dims.find((d) => d.role === "campaign" && d.key === "campaign"), cyc = dims.find((d) => d.role === "cycle"), cyclesOf: Record<string, string[]> = {};
  if (camp) {
    for (const d of levels.filter((d) => !d.coded && d.level! <= 2)) { const m = count(d.key, camp.key); if (!m) continue; for (const [v, c, n] of (await run({ kind: "breakdown", dimension: d.key, by: camp.key, measure: m.key, limit: 500 })) ?? []) if (+n > 0 && places[d.key]?.[v]) (places[d.key][v].camps ??= []).push(c); }
    const m = cyc && count(camp.key, cyc.key); if (m) for (const [c, y, n] of (await run({ kind: "breakdown", dimension: camp.key, by: cyc!.key, measure: m.key, limit: 100 })) ?? []) if (+n > 0) (cyclesOf[c] ??= []).push(y);
    for (const c of Object.keys(cyclesOf)) cyclesOf[c].sort();
  }
  const typed = live.find((m) => m.key === "tasks" && m.dims.includes("campaign_type")) ?? live.find((m) => m.nature === "adds" && m.dims.includes("campaign_type") && m.dims.includes("campaign")), campTypes: Record<string, string> = {};
  if (camp && typed) for (const [v, ty, n] of (await run({ kind: "breakdown", dimension: "campaign", by: "campaign_type", measure: typed.key, limit: 50 })) ?? []) if (+n > 0) campTypes[v] = ty;
  // The status lines belong to the pack. Read them from its own words, so a change there changes them here.
  const words = String(pc.dimensions.find((d: any) => d.key === "performance_status")?.hint ?? ""), pick = (re: RegExp, d: number) => { const n = +(re.exec(words)?.[1] ?? NaN); return Number.isFinite(n) ? n / 100 : d; };
  const limits = { low: pick(/low\D{0,12}(\d+)/i, 0.7), high: pick(/high\D{0,12}(\d+)/i, 0.9) };
  const flagRule = pc.measures.find((m: any) => m.key === "areas_flagged")?.hint ?? "";
  // The last record in the data: what "last synced" can honestly mean here.
  let lastRecord = "", firstRecord = "";
  const visit = live.find((m) => m.key === "tasks" && m.series) ?? live.filter((m) => m.series && m.nature === "adds").sort((a, b) => b.example!.records - a.example!.records)[0];
  if (visit) { const rows = await run({ kind: "series", measure: visit.key, grain: "day" }); const days = (rows ?? []).filter((r) => +r[1] > 0).map((r) => r[0].slice(0, 10)); lastRecord = days.at(-1) ?? ""; firstRecord = days[0] ?? ""; }
  const campDates: Record<string, [string, string]> = {};
  if (visit && camp && visit.dims.includes("campaign")) for (const [t, v, n] of (await run({ kind: "series", measure: visit.key, grain: "day", by: "campaign" })) ?? []) if (+n > 0) { const d = t.slice(0, 10), e = (campDates[v] ??= [d, d]); if (d < e[0]) e[0] = d; if (d > e[1]) e[1] = d; }
  console.log(`model ${version}: ${live.length} measures, ${dims.length} groupings, ${Object.keys(places).length} place levels, ${Date.now() - t0} ms`);
  return { periods: cat?.periods ?? [], version, builtAt: new Date().toISOString(), now: NOW, pack: PACK, board, hasCatalogue: !!cat, firstRecord, lastRecord, measures: [...live.map((x) => ({ ...x, example: x.example && {}, ex: Object.fromEntries(Object.keys(x.ex ?? {}).map((k) => [k, {}])) }) as unknown as MeasureInfo), ...later], dims, places, cyclesOf, campTypes, campDates, limits, flags: [], flagRule, issues: [],
    entities: (cat?.entities ?? pc.entities.map((e: any) => ({ key: e.key, label: e.key, plain: e.grain, group: "Other", availability: "now" }))).map((e: any) => ({ key: e.key, label: e.label, plain: e.plain, group: e.group, icon: e.icon, availability: e.availability, needs: e.needs })),
    questions: cat?.questions ?? [], reports: cat?.reports ?? [] };
}

/** What the checks found, as one person may read it. Asks only for columns that person has. */
export async function findings(who: any, pc: any): Promise<{ flags: Flag[]; issues: Flag[] }> {
  const has = (k: string) => pc.dimensions.some((d: any) => d.key === k), ent = (k: string) => pc.dimensions.find((d: any) => d.key === k)?.entity;
  const on = (d: any, e: string) => d.entity === e || (d.alsoOn ?? []).includes(e);
  const read = async (entity: string, cols: string[], filters?: any[]) => { const r = await query({ kind: "rows", entity, columns: cols, limit: 300, ...(filters ? { filters } : {}) } as Query, who); return (r.t?.slice(1) ?? []).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]]))); };
  const ie = ent("issue_theme"), ce = ent("check_result");
  const cols = ie ? [...pc.dimensions.filter((d: any) => /^issue_/.test(d.key)).map((d: any) => d.key), ...["state", "lga", "ward", "facility", "community", "campaign", "cycle"].filter((k) => has(k) && on(pc.dimensions.find((d: any) => d.key === k), ie))].slice(0, 20) : [];
  const [flags, issues] = await Promise.all([ce ? read(ce, pc.dimensions.filter((d: any) => d.entity === ce && d.type !== "time").map((d: any) => d.key).slice(0, 20), [{ dimension: "check_result", op: "eq", value: "Needs a look" }]) : [], ie ? read(ie, cols) : []]);
  // The newer data has the finding in the area's own words under another name; both are read.
  const own = (l: any[], a: string, b: string) => l.map((f) => { const { [a]: x, ...r } = f; return x === undefined ? f : { ...r, [b]: x }; });
  return { flags: own(flags, "check_reason_own", "check_reason"), issues: own(issues, "issue_finding_own", "issue_finding") };
}

/** The values of splits this app's own account isn't told, because not everyone may use them. Read as the person. */
export async function ownValues(who: any, pc: any, m: Model): Promise<Record<string, string[]>> {
  if (!OWN_ACCOUNT) return {};
  const may = new Set(pc.dimensions.map((d: any) => d.key)), mine = new Set(pc.measures.map((x: any) => x.key)), out: Record<string, string[]> = {};
  await Promise.all(m.dims.filter((d) => may.has(d.key) && !d.values && !["place", "time", "check", "id"].includes(d.role)).map(async (d) => {
    const x = m.measures.find((y) => y.nature === "adds" && y.dims.includes(d.key) && mine.has(y.key) && y.availability === "now"); if (!x) return;
    const r = await query({ kind: "breakdown", dimension: d.key, measure: x.key, limit: 500, sortBy: "group", sort: "asc" } as Query, who);
    if (r.t) out[d.key] = [...new Set(r.t.slice(1).map((y) => y[0]).filter((v) => v !== "" && v !== "(none)" && v !== "(other)"))].slice(0, 200);
  }));
  return out;
}

/** Places the shared list can't hold, because not everyone may see them: communities, and where a place is on the map. Read as the person. */
export async function ownPlaces(who: any, pc: any, m: Model): Promise<Record<string, Record<string, PlaceInfo>>> {
  const has = (k: string) => pc.dimensions.some((d: any) => d.key === k), out: Record<string, Record<string, PlaceInfo>> = {};
  const ask = async (q: any) => (await query(q as Query, who)).t?.slice(1) ?? [], camps = (v?: PlaceInfo) => (v?.camps ? { camps: v.camps } : {});
  const mine = (dim: string) => Object.entries(m.places[dim] ?? {}).filter(([v, i]) => (who.area ?? []).every((a: string) => [...Object.values(i.in), v].includes(a)));
  await Promise.all([
    has("community") && !Object.keys(m.places.community ?? {}).length && (async () => { const at = (who.area?.length ?? 0) > 1 ? [null] : mine("lga").map(([v]) => v), l: Record<string, PlaceInfo> = {};
      for (const rows of await Promise.all(at.map((v) => ask({ kind: "breakdown", dimension: "community", by: "ward", measure: "records", limit: 500, ...(v ? { filters: [{ dimension: "lga", op: "eq", value: v }] } : {}) })))) for (const [c, w, n] of rows) if (+n > 0 && c && w && !/^\(/.test(c)) { const up = m.places.ward?.[w]; l[c] = { in: { ...up?.in, ward: w }, ...camps(up) }; }
      if (Object.keys(l).length) out.community = l; })(),
    // Pins come from health facilities, which are public places: a ward or district sits at the middle of its facilities. Homes and visits are never asked for.
    ...([["facility", "facility_cycles"], ["ward", "facility_cycles"], ["lga", "facility_cycles"]] as const).filter(([d, e]) => has(d) && pc.entities.some((x: any) => x.key === e && x.hasLocation)).map(async ([d, e]) => {
      const sum: Record<string, [number, number, number]> = {}; for (const [la, lo, v] of await ask({ kind: "points", entity: e, label: d, limit: 5000 })) { if (!v || !la || !lo) continue; const a = (sum[v] ??= [0, 0, 0]); a[0] += +la; a[1] += +lo; a[2]++; }
      out["at " + d] = Object.fromEntries(Object.entries(sum).map(([v, [la, lo, n]]) => [v, { in: {}, at: [+(la / n).toFixed(4), +(lo / n).toFixed(4)] }])); }),
    // The other lists of places this app's own account isn't told.
    ...(OWN_ACCOUNT ? m.dims.filter((d) => d.role === "place" && has(d.key) && !m.places[d.key] && !["community", "sync_where", "sop_where"].includes(d.key)) : []).map(async (d) => { const x = m.measures.find((y) => y.nature === "adds" && y.dims.includes(d.key) && pc.measures.some((z: any) => z.key === y.key)); if (!x) return;
      out[d.key] = Object.fromEntries((await ask({ kind: "breakdown", dimension: d.key, measure: x.key, limit: 500 })).map(([v]) => d.level === 0 ? v.split(", ")[0] : v).filter((v) => v && !/^\(/.test(v)).map((v) => { if (d.level === 0) return [v, { in: {}, camps: Object.keys(m.campTypes) }]; const f = v.split(", ")[0], up = m.places.facility?.[f] ?? m.places.ward?.[f] ?? m.places.lga?.[f]; return [v, { in: { ...up?.in }, ...camps(up) }]; })); }),
    // Lists that write a place as "Facility, district".
    ...["sync_where", "sop_where"].filter((k) => has(k) && !m.places[k]).map(async (k) => { const x = m.measures.find((y) => y.nature === "adds" && y.dims.includes(k)); if (!x) return; const l: Record<string, PlaceInfo> = {};
      for (const [v] of await ask({ kind: "breakdown", dimension: k, measure: x.key, limit: 500 })) { const f = v.split(", ")[0], up = m.places.facility?.[f]; if (up) l[v] = { in: { ...up.in, facility: f }, ...camps(up) }; } out[k] = l; }),
  ]);
  const bare = (l: Record<string, PlaceInfo>) => Object.fromEntries(Object.entries(l).map(([v, { at: _at, ...i }]) => [v, i])), base = { ...Object.fromEntries(["facility", "ward", "lga", "area"].map((k) => [k, bare(m.places[k] ?? {})])), ...out } as typeof out;
  const pinned: typeof out = {}; for (const [k, l] of Object.entries(base)) { if (k.startsWith("at ")) continue; const pins = out["at " + (k === "area" ? "ward" : /_where$/.test(k) ? "facility" : k)] ?? {}; pinned[k] = Object.fromEntries(Object.entries(l).map(([v, i]) => { const at = pins[/_where$/.test(k) ? v.split(", ")[0] : v]?.at; return [v, at ? { ...i, at } : i]; })); }
  return pinned;
}

/** Raise this when the stored list changes form. Otherwise the last one serves until a fresh one is ready, which takes a minute or two. */
const SHAPE = 5;
const FILE = join(root, process.env.PLACES_FILE ?? "state/places.json");
const code = createHash("sha1").update(readFileSync(new URL(import.meta.url))).digest("hex");
let before: Model | null = null; // the list on disk, used once the data service has confirmed it
async function refresh() {
  const raw = await (await get(`/api/${PACK}`, 3, "places")).json(), more = OWN_ACCOUNT ? null : await (await get(`/api/${PACK}`)).json();
  const policy = OWN_ACCOUNT ? (await whatExists(0)).policyVersion : ""; if (model && OWN_ACCOUNT && model.policy !== policy) model = null;
  // Two readers see different lists; the description covers both, and each person is then sent only their own part.
  if (raw?.catalogue && more?.catalogue) for (const k of ["measures", "dimensions", "entities"]) { const have = new Set(raw.catalogue[k].map((x: any) => x.key)); raw.catalogue[k].push(...more.catalogue[k].filter((x: any) => !have.has(x.key))); }
  if (!raw?.catalogue) throw new Error("no pack");
  const cat = readCat();
  // Data can be rebuilt under the same pack, so a few totals are part of the version.
  board = raw.boards?.[0]?.id ?? board; learn(raw.catalogue);
  const totals = await pool((raw.catalogue.measures as any[]).filter((m) => m.nature === "adds").filter((m) => /^(tasks|records|undelivered)$/.test(m.key)), async (m) => (await fresh({ kind: "value", measure: m.key }))?.mark, 1);
  forData(createHash("sha1").update(JSON.stringify([raw.catalogue, totals, NOW, policy])).digest("hex"), createHash("sha1").update(JSON.stringify(raw.catalogue)).digest("hex"));
  const version = createHash("sha1").update(JSON.stringify([raw.catalogue, cat, totals, NOW, code, ...(policy ? [policy] : [])])).digest("hex").slice(0, 12);
  if (OWN_ACCOUNT && before?.version === version) model ??= before; before = null;
  if (model?.version === version) { confirmed = Date.now(); return; }
  const next = await build(raw, cat, version);
  // Don't replace a good model with one read while the data API was restarting.
  if (!next.measures.some((m) => m.example)) throw new Error("data API answered nothing");
  model = policy ? { ...next, policy } : next; confirmed = Date.now(); mkdirSync(join(root, "state"), { recursive: true }); writeFileSync(FILE + ".tmp", JSON.stringify({ ...model, shape: SHAPE })); renameSync(FILE + ".tmp", FILE); writeFileSync(LEARNT + ".tmp", JSON.stringify(learnt), { mode: 0o600 }); renameSync(LEARNT + ".tmp", LEARNT);
}
/** What is written down about each kind of record, for "What is recorded". Sent only when someone opens it. */
export function things() {
  const cat = readCat(), name = new Map<string, string>((cat?.entities ?? []).map((e: any) => [e.key, e.label]));
  return (cat?.entities ?? []).filter((e: any) => e.availability === "now").map((e: any) => ({ key: e.key, label: e.label, plain: e.plain, grain: e.grain, group: e.group,
    fields: (e.fields ?? []).filter((f: any) => f.availability === "now").map((f: any) => ({ key: f.key, label: f.label, plain: f.plain, sensitive: f.sensitive, safe: f.partnerSafe })),
    links: (cat.links ?? []).filter((l: any) => l.from === e.key || l.to === e.key).map((l: any) => ({ to: name.get(l.from === e.key ? l.to : l.from), plain: l.plain })).filter((l: any) => l.to) }));
}
export function startModel() {
  if (existsSync(FILE)) try { const m = JSON.parse(readFileSync(FILE, "utf8")); if (m.shape === SHAPE) { if (OWN_ACCOUNT) before = m; else model = m; } } catch { /* rebuilt below */ }
  const loop = async () => { try { await refresh(); } catch (e) { console.error("model:", (e as Error).message); } setTimeout(loop, model ? 60_000 : 4_000); };
  loop();
}

let svc = { at: 0, v: { export: null as string[] | null, share: false } };
export async function serviceStatus() {
  if (Date.now() - svc.at < 8000) return svc.v;
  const t = (u: string) => ours(u, { signal: AbortSignal.timeout(2500) });
  const [e, s] = await Promise.allSettled([t(EXPORT + "/formats").then((r) => r.ok ? r.json() : null), t(SHARE + "/roles").then((r) => r.status < 500)]);
  const f: any = e.status === "fulfilled" ? e.value : null;
  const list = f ? (Array.isArray(f) ? f : f.formats ?? Object.entries(f).filter(([, v]) => v).map(([k]) => k)) : null;
  svc = { at: Date.now(), v: { export: list ? list.filter((x: any) => typeof x === "string" || x.available !== false && x.works !== false && x.status !== "planned").map((x: any) => typeof x === "string" ? x : x.key ?? x.format ?? x.id) : null, share: s.status === "fulfilled" && !!s.value } };
  return svc.v;
}

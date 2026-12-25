// Where each figure of a report comes from. Nothing here is written by hand for one report: words and formulas are the catalogue's, the calculation is the
// data pack's own, tables are the ones the catalogue names, and the numbers in a calculation are asked as the person. A calculation is only shown with
// numbers when they give the very figure the data service gives.
import { createRequire } from "node:module";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { coverage, rangeOf, rangeText } from "../../../../services/share/ranges.mjs";
import { percent } from "../../../../app/catalogue/figures.mjs";
import { CLOSED, isClosed } from "../../src/closed.mjs";
const ROOT = join(import.meta.dirname, "../../../.."), YAML = createRequire(join(ROOT, "platform/access/package.json"))("yaml"), FILE = join(ROOT, "app/packs/campaign/pack.yaml");
let pack = null;
export function thePack() {
  const t = statSync(FILE).mtimeMs; if (pack?.t === t) return pack;
  const y = YAML.parse(readFileSync(FILE, "utf8")), by = (l) => new Map((l ?? []).map((x) => [x.key, x]));
  return (pack = { t, entities: y.entities, measures: by(y.measures), dimensions: by(y.dimensions) });
}
const KIND = { kpi: "Figure", table: "Table", bar: "Bar chart", line: "Line chart", map: "Map", text: "Words" };
const COUNTS = new Set(["performance", "facility_cycles", "lga_days", "tasks", "children", "area_households", "resources", "procedure_workers", "procedure_days"]); // all worked out from visits
const low = (s) => (/^[A-Z][A-Z]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
export const num = (v, f) => (v === null || v === undefined ? null : f === "percent" ? percent(v) : new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(v));

/** "(a / b) * (c / c)" -> "a / b". A part divided by itself only keeps the figure empty where there are no records. */
export const bare = (d) => { let s = d, was; do { was = s; s = s.replace(/\s*\*\s*\(\s*(\w+)\s*\/\s*\1\s*\)/g, ""); } while (s !== was); return s.trim().replace(/^\(([^()]*)\)$/, "$1"); };
export const partsOf = (d) => [...new Set(bare(d).match(/[a-z_]\w*/gi) ?? [])];
/** Only numbers, brackets and + - * / are ever worked out. */
export function workOut(d, v) {
  const s = bare(d).replace(/[a-z_]\w*/gi, (k) => (typeof v[k] === "number" ? `(${v[k]})` : "x")); if (!/^[\d.e()+\-*/\s]+$/.test(s)) return null;
  const x = Function(`"use strict";return (${s})`)(); return Number.isFinite(x) ? x : null;
}
const written = (d, f) => bare(d).replace(/[a-z_]\w*/gi, f).replaceAll(" / ", " ÷ ").replaceAll(" * ", " × ").replaceAll(" - ", " − ");

/** The tables of DIGIT that a kind of data comes from, only those the catalogue itself knows as tables. */
function tables(cat) {
  const known = new Set(["project_target", "stock_reconciliation_log"]); for (const e of cat.entities) { const m = /^([a-z][a-z0-9_]*)(?: \(with |$)/.exec(e.source?.postgres ?? ""); if (m) known.add(m[1]); }
  return (text) => [...new Set((text ?? "").match(/[a-z][a-z0-9_]*/g) ?? [])].filter((w) => known.has(w));
}
const dimName = (P, k) => (P.dimensions.get(k)?.label ?? k ?? "").replace("LGA or district", "District"); // as in the report
const OPS = { eq: "is", neq: "isn't", in: "is one of", gt: "is over", gte: "is at least", lt: "is under", lte: "is at most", contains: "contains" };
const filterWords = (P, f) => isClosed(f) ? `${dimName(P, f.dimension)} ${CLOSED}` : `${dimName(P, f.dimension)} ${OPS[f.op ?? "eq"] ?? f.op} ${[].concat(f.value).join(", ")}`, daysOf = (time, upTo) => rangeOf({ sections: [{ query: { kind: "value", time } }] }, upTo);
/** The stored end isn't included, a reader's is: 1 September 00:00 is "to 31 August". */
const dateWords = (r) => (r.from === r.to ? `Date is ${rangeText(r)}` : `Dates are ${rangeText(r)}`);

/** What to ask the data service so that this part's calculation can be shown with its numbers. One question or none. */
export function question(s, P = thePack()) {
  const q = s.query, m = P.measures.get(q?.measure); if (!m?.derived || !["value", "breakdown"].includes(q.kind)) return null;
  const { measures, columns, by, compute, ...rest } = q; return { ...rest, measures: partsOf(m.derived), ...(q.kind === "breakdown" && { limit: 1 }) };
}
export function explain(s, { cat, spec, answer, upTo, P = thePack() }) {
  const q = s.query ?? {}, out = { id: s.id, title: s.title, kind: KIND[s.show] ?? "Part", plain: "", formula: null, calculation: null, steps: [], sources: [], fields: [], filters: [], updated: upTo ?? null, watch: [], also: [] };
  if (!q.kind) return { ...out, plain: "Words written by people. There is no figure in this part." };
  const M = new Map(cat.measures.map((m) => [m.key, m])), dim = (k) => dimName(P, k), mea = (k) => P.measures.get(k)?.label ?? M.get(k)?.label ?? k, c = M.get(q.measure), p = P.measures.get(q.measure);
  const entity = q.entity ?? p?.entity ?? c?.entity, E = cat.entities.find((e) => e.key === entity), inPack = P.entities[entity];
  const each = q.dimension && low(dim(q.dimension));
  // What it says
  out.plain = q.kind === "rows" ? `A list from “${E?.label ?? entity}”: ${low(E?.plain ?? "")}.` : q.kind === "points" ? `One dot on the map for each ${low(dim(q.label ?? entity))}, coloured by “${dim(q.color)}”.` : c?.plain ?? p?.hint ?? "";
  if (c) out.formula = `${c.label} = ${c.formula}`;
  // The calculation, with this report's own numbers
  if (p?.derived) {
    const cols = answer?.ok ? answer.columns.map((x) => x.key) : [], row = answer?.ok && answer.rows[0], v = row && Object.fromEntries(cols.map((k, i) => [k, row[i]])), keys = partsOf(p.derived);
    const got = v && workOut(p.derived, v); // the same figure as the data service's, or no numbers at all
    if (got !== null && got !== undefined && got !== false && typeof v[q.measure] === "number" && Math.abs(got - v[q.measure]) < 1e-9 * Math.max(1, Math.abs(got))) out.calculation = { of: q.kind === "breakdown" ? `${v[q.dimension] ?? ""}${q.sort && (q.sortBy ?? q.measure) === q.measure ? `, the ${q.sort === "asc" ? "lowest" : "highest"}` : ""}` : null, words: written(p.derived, mea), numbers: `${written(p.derived, (k) => num(v[k], P.measures.get(k)?.format))} = ${num(v[q.measure], p.format)}` };
    out.fields.push(...keys.map(mea));
  } else if (p) out.fields.push(p.label);
  // The steps, read from the question itself
  const AGG = { sum: "Adds up", count: "Counts", count_distinct: "Counts each one once", avg: "Takes the average of", max: "Takes the highest of", min: "Takes the lowest of" }, how = (k) => { const m = P.measures.get(k); return m?.derived ? `Works out: ${low(m.label)}` : `${AGG[m?.agg] ?? "Takes"}: ${low(m?.label ?? k)}`; };
  if (q.kind === "rows") { out.fields.push(...(q.columns ?? []).map(dim)); out.steps.push(`Takes the records that match the filters below, ${low(inPack?.grain ?? "one row each")}.`); }
  else if (q.kind === "points") { out.fields.push(dim(q.label), dim(q.color)); out.steps.push("Takes the places that match the filters below.", `Colours each one by “${dim(q.color)}”.`); }
  else {
    const g = q.kind === "breakdown" ? `For each ${each}` : q.kind === "series" ? `For each ${q.grain ?? "day"}` : null, l = p?.derived ? partsOf(p.derived).map(how) : [how(q.measure)];
    out.steps.push(g ? `Sorts the records into groups, one for each ${q.kind === "series" ? q.grain ?? "day" : each}.` : "Takes all records that match the filters below.", ...l.map((x) => `${x}.`)); if (p?.derived) out.steps.push(`Works out ${written(p.derived, (k) => low(mea(k)))}.`);
    if (g && !out.fields.includes(dim(q.dimension)) && q.dimension) out.fields.push(dim(q.dimension));
    if (q.by) out.steps.push(`Splits each one by ${low(dim(q.by))}.`);
  }
  if (q.sort && q.kind !== "value") out.steps.push(q.sortBy === "group" ? `Puts them in order of ${each ?? "group"}.` : `Puts the ${q.sort === "asc" ? "lowest" : "highest"} first, by ${low(mea(q.sortBy ?? q.measure))}.`);
  if (q.limit && q.limit < 100) out.steps.push(`Keeps the first ${q.limit}.`);
  for (const k of q.measures ?? []) { const m = M.get(k); if (m && k !== q.measure) out.also.push({ label: m.label, formula: m.formula }); }
  // Where it is kept
  const T = tables(cat); for (const k of [...new Set([entity, ...(q.measures ?? []).map((x) => P.measures.get(x)?.entity)].filter(Boolean))]) { const e = cat.entities.find((x) => x.key === k); if (!e) continue; const text = e.source?.postgres ?? ""; out.sources.push({ label: e.label, tables: T(text), how: T(text).length === 1 && T(text)[0] === text ? null : text, here: P.entities[k]?.source ?? null }); }
  // What was left in and out
  const seen = new Set(); for (const f of [...(spec.filters ?? []), ...(q.filters ?? [])]) { const t = filterWords(P, f); if (!seen.has(t)) { seen.add(t); out.filters.push(t); } }
  const chosen = daysOf(q.time, upTo); if (chosen) out.filters.push(dateWords(chosen));
  // What to watch out for: the part's own note, the pack's hint, and what the pack says about every count of visits
  const add = (t) => { if (t && !out.watch.includes(t) && t !== out.plain) out.watch.push(t); }; add(s.note); add(p?.hint); if (spec.range && !q.time) add(cat.rangeRules?.[s.overRange]?.plain && s.overRange === "none" ? "This part has no days, so the chosen dates don't change it." : null);
  if (COUNTS.has(entity)) add("Visits still on a phone that hasn't synced aren't counted.");
  return out;
}

// ---- the question itself
const EARLIER = "past_days"; // the made-up earlier campaign: its days aren't in the catalogue's periods
/** Always a range: the days asked for, else those of the cycles or the campaign asked about. Null when the question has dates that can't be read. */
function datesAsked(q, cat, entity) {
  const filters = q.filters ?? [], is = (d) => filters.filter((f) => f.dimension === d), campaign = is("campaign").find((f) => (f.op ?? "eq") === "eq")?.value, mine = (cat.periods ?? []).filter((p) => p.campaign === campaign);
  if (q.time) { const r = daysOf(q.time, mine.map((p) => p.to).sort().at(-1)); return r && rangeText(r); }
  const c = entity === EARLIER ? {} : coverage({ filters }, { periods: mine, campaign }); if (!c.from) return "The whole campaign";
  if (is("campaign_day").length || is("cycle").some((f) => !["eq", "in"].includes(f.op ?? "eq"))) return `${rangeText(c)}, less what the filters leave out`;
  return `${rangeText(c)} (${c.what === "cycle" ? c.cycles.join(", ") : "the whole campaign"})`;
}
const LEVELS = ["state", "lga", "ward", "facility", "community"], TOLD = new Set(["kind", "entity", "measure", "measures", "dimension", "by", "grain", "filters", "time", "sort", "sortBy", "orderBy", "limit", "columns", "color", "label", "size", "compute"]);
/**
 * The question as it goes to the data service, in plain words: [{ label, value }]. `q` is what the sharing service made of it for this person (POST /scope),
 * `area` the person's own place from there, "*" for everywhere. Null when a part of it has no words here, or the area isn't in it: then nothing is claimed.
 */
export function sent(q, { cat, area, P = thePack() }) {
  if (!q?.kind || !area || Object.keys(q).some((k) => !TOLD.has(k)) || (q.compute && !q.compute.steps?.every((s) => s.op === "running_total"))) return null;
  const mea = (k) => P.measures.get(k)?.label ?? cat.measures.find((m) => m.key === k)?.label ?? k, dim = (k) => dimName(P, k), any = (k) => (P.measures.has(k) ? mea(k) : dim(k)), some = (l) => [...new Set(l.filter(Boolean))].join(", "), E = cat.entities.find((e) => e.key === q.entity);
  const mine = area === "*" ? [] : area.split("|").map((value, i) => ({ dimension: LEVELS[i], value })), own = (f) => (f.op ?? "eq") === "eq" && mine.some((m) => m.dimension === f.dimension && m.value === f.value), filters = q.filters ?? [];
  if (!mine.every((m) => filters.some((f) => own(f) && f.dimension === m.dimension))) return null;
  const dates = datesAsked(q, cat, q.entity ?? P.measures.get(q.measure)?.entity); if (!dates) return null;
  const out = [], put = (label, value) => { if (value) out.push({ label, value }); };
  put("Records", E?.label); put(q.kind === "rows" ? "Columns" : "Measures", q.kind === "rows" ? some((q.columns ?? []).map(dim)) : some([q.measure, ...(q.measures ?? [])].map((k) => k && mea(k)).concat(q.size && any(q.size))));
  put("One dot for each", q.label && dim(q.label)); put("Colour", q.color && dim(q.color));
  put("Grouping", some([q.dimension && dim(q.dimension), q.kind === "series" && `Each ${q.grain ?? "day"}`, q.by && dim(q.by)]) || (["value", "breakdown"].includes(q.kind) ? "None, one figure" : null));
  put("Filters", [...new Set(filters.filter((f) => !own(f)).map((f) => filterWords(P, f)))].join("; ") || "None"); put("Dates", dates);
  put("Area limit", mine.length ? `Only ${mine.map((m) => m.value).reverse().join(", ")}. It comes from the sign-in and can't be taken out` : "None. This sign-in covers the whole campaign");
  const o = q.orderBy ?? (q.sort && { key: q.sortBy === "group" ? q.dimension : q.sortBy ?? q.measure, dir: q.sort }); put("Order", o?.key && `By ${low(any(o.key))}, ${o.dir === "asc" ? "lowest or first" : "highest or last"} at the top`); put("Adding up", q.compute && "Each value includes the ones before it"); put("At most", q.limit && `${num(q.limit)} rows`);
  return out;
}

// ---- where on the page each part starts, for its number
const flat = (s) => s.toLowerCase().replace(/&[a-z]+;|&#\d+;/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The file adds the dates to a heading: "Every facility, 31 August 2026", "Facilities by status, whole campaign", "Stock, Cycle 3, 27 to 31 August 2026", "Progress by day, up to 31 August 2026". A narrow tile cuts it off: "Target, Cycle 3, 27 to 3…". */
const DATED = /, (?:once per cycle, )?(?:whole campaign|once per cycle|(?:on |up to )?(?:cycles? [\d, and]+, )?\d{1,2}\b[\p{L}\d ,]*\d{4}|cycles? \d+)$/iu;
const PLAINLY = (raw) => raw.replace(/&[a-z]+;|&#\d+;/g, " ").replace(/\s+/g, " ").trim(), NUMBER = /^\d+\.\s+/;
/** From `pdftotext -bbox-layout`. A title counts only where it stands alone: not in a sentence, and not in the contents, whose lines end with a page number. */
export function endOf(html) {
  let end = null; html.split("<page ").slice(1).forEach((pg, i) => { const [, w, h] = /width="([\d.]+)" height="([\d.]+)"/.exec(pg) ?? []; for (const [, x, y, t] of pg.matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>([\s\S]*?)<\/line>/g)) if (flat([...t.matchAll(/>([^<]+)<\/word>/g)].map((m) => m[1]).join(" ")) === "how the numbers were worked out") end = { page: i + 1, x: x / w, y: y / h }; });
  return end;
}
export function marks(html, sections) {
  const at = {}, used = new Set(), all = [], titles = new Set(sections.flatMap((s) => [s.title, s.first, ...(s.or ?? [])]).filter(Boolean).map(flat));
  /** The lines of a title that takes several: "Treated, facilities with a / target" holds no heading "Target". */
  const within = (raws) => { const out = new Set(); for (let a = 0; a < raws.length; a++) for (let z = raws.length; z > a + 1; z--) { const t = raws.slice(a, z).join(" ").replace(NUMBER, ""); if (titles.has(flat(t)) || titles.has(flat(t.replace(DATED, "")))) { for (let n = a; n < z; n++) out.add(n); break; } } return out; };
  html.split("<page ").slice(1).forEach((pg, i) => { const [, w, h] = /width="([\d.]+)" height="([\d.]+)"/.exec(pg) ?? []; for (const [, x, y, inner] of pg.matchAll(/<block xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>([\s\S]*?)<\/block>/g)) {
    const lines = [...inner.matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>([\s\S]*?)<\/line>/g)].map(([, lx, ly, t]) => ({ x: +lx, y: +ly, raw: PLAINLY([...t.matchAll(/>([^<]+)<\/word>/g)].map((m) => m[1]).join(" ")) }));
    const put = (was, lx, ly) => { const raw = was.replace(NUMBER, ""), open = raw.endsWith("…"); all.push({ numbered: raw !== was, page: i + 1, x: lx / w, y: ly / h, t: flat(raw), dated: flat(raw.replace(DATED, "")), cut: open ? raw.split(", ").slice(0, -1).map((_, n) => flat(raw.split(", ").slice(0, n + 1).join(", "))) : [], start: open ? flat(raw) : "" }); }; put(lines.map((l) => l.raw).join(" "), +x, +y); if (lines.length > 1) { const inside = within(lines.map((l) => l.raw)); lines.forEach((l, n) => inside.has(n) || put(l.raw, l.x, l.y)); for (let n = 2; n < lines.length; n++) put(lines.slice(0, n).map((l) => l.raw).join(" "), +x, +y); }
  } });
  const end = all.findLastIndex((b) => b.t === "how the numbers were worked out"); if (end >= 0) all.splice(end); // behind it are lists of terms, not the parts
  const alone = (b) => !all.some((o) => o.page === b.page && Math.abs(o.y - b.y) < 0.005 && /^\d{1,3}$/.test(o.t)), begins = (b) => b.start.length > 20 && sections.filter((s) => flat(s.title ?? "").startsWith(b.start)).length === 1;
  const valued = (b) => all.some((o) => o.page === b.page && Math.abs(o.x - b.x) < 0.004 && o.y > b.y && o.y - b.y < 0.07 && /^\d[\d ]*$/.test(o.t)); // a key number stands under its name, at the same left edge; under a table's column it stands at the right
  const names = new Set(sections.map((s) => flat(s.title ?? ""))), look = (s, title) => { // `or`: the names this part has when the file shows it by smaller places
    const t = flat(title), is = (b) => b.t === t || b.dated === t || b.cut.includes(t) || (begins(b) && t.startsWith(b.start)), find = (ok) => all.findIndex((b, i) => ok(b) && is(b) && !used.has(i) && alone(b));
    let k = t && s.show === "kpi" ? find((b) => !b.numbered && valued(b)) : -1; if (t && k < 0) k = find((b) => b.numbered !== (s.show === "kpi")); if (t && k < 0 && sections.filter((x) => flat(x.title ?? "") === t).length === 1) k = find(() => true); // a figure's tile has no number in the file, a heading has: that tells two parts of the same name apart
    if (k < 0) return false; const b = all[k]; all.forEach((o, i) => { if (is(o) && o.page === b.page && Math.abs(o.x - b.x) < 0.002 && Math.abs(o.y - b.y) < 0.002) used.add(i); }); at[s.id] = { page: b.page, x: b.x, y: b.y }; return true;
  };
  for (const s of sections) if (!(s.first && look(s, s.first)) && !look(s, s.title ?? "")) (s.or ?? []).some((t) => !names.has(flat(t)) && look(s, t));
  return at;
}

/* Reads every figure a report shows, so written words can be checked against them. */
import { dLabel, day, extrasFor, fmt, forAudience, human, isCoverage, mLabel, periodWords, ratioOf, runSection } from "../lib";
import { parseIssues } from "../Blocks";
// @ts-ignore plain JavaScript, shared with the catalogue
import { percent as writtenShare } from "../../../../app/catalogue/figures.mjs";
import type { Data, Filter, Pack, Section, Spec } from "../types";
import type { Facts, Figure } from "../../../shared/claims/claims.ts";
import { placesOf } from "./places";

/* `spec` is the copy on the page, already limited to the role and the audience. */
export async function factsOf(pack: Pack, spec: Spec): Promise<Facts> {
  const partner = spec.audience === "partner", secs = (partner ? forAudience(spec).sections : spec.sections).filter((s) => s.query.kind && !s.hidden && s.show !== "text");
  const rows = spec.sections.filter((s) => s.block === "issues").flatMap((s) => parseIssues(s.text)), done = rows.filter((r) => /resolved|closed/i.test(r[1] ?? "")).length;
  const areas = [...spec.filters, ...secs.flatMap((s) => s.query.filters ?? [])].filter((f) => !/campaign|cycle|day/.test(f.dimension)).flatMap((f) => (Array.isArray(f.value) ? f.value : [f.value])).filter((v): v is string => typeof v === "string");
  const facts: Facts = { area: [...new Set(areas)], figures: [], trends: [], spreads: [], lines: [.7, pack.highLine], reasons: secs.some((s) => /reason/.test([s.query.dimension, s.query.by, ...(s.query.columns ?? [])].join())), issues: rows.length ? { open: rows.length - done, done } : undefined };
  const read = await Promise.all(secs.map(async (s) => { const got = await runSection(pack, s.query, spec.filters, true, s.query.kind === "points" ? [] : extrasFor(pack, s)); return { s, r: got.result, limits: got.query.filters ?? [] }; }));
  for (const { s, r, limits } of read) if (r?.ok) one(pack, s, r, limits, facts, partner); else if (r && (r.code === "DOWN" || r.code === "BUSY")) throw new Error("not read");
  return facts;
}
const CYCLE = /cycle|round|day$/;
function one(pack: Pack, s: Section, r: Data, limits: Filter[], facts: Facts, partner: boolean) {
  const cols = r.columns, rows = r.rows;
  const q = s.query, span = q.time ? periodWords(q.time) : undefined, cyc = (q.filters ?? []).filter((f) => CYCLE.test(f.dimension)), last = (v: unknown) => human(String(Array.isArray(v) ? v.at(-1) : v)), whole = s.replay === "cycle" && /whole campaign/i.test(s.title), limited = whole ? undefined : span ?? (cyc.length ? cyc.map((f) => (Array.isArray(f.value) ? "up to " : "") + last(f.value)).join(", ") : undefined);
  const di = cols.findIndex((c) => c.role === "dim" || c.role === "time"), byTime = q.kind === "series" || cols[di]?.role === "time", byCycle = !byTime && CYCLE.test(cols[di]?.key ?? "") && !q.by;
  const placeOf = (r: (string | number | null)[]) => { if (di >= 0) return r[di] === null || r[di] === "(none)" ? "" : String(r[di]); const t = r.find((x) => typeof x === "string" && !/^[\d-]{8,}|^[\d.]+$/.test(x)); return t ? String(t) : ""; };
  const rt = q.kind === "value" ? ratioOf(pack, q.measure) : null, main = cols.findIndex((c) => c.role === "measure" && !c.hidden), at: { kind?: string; within?: string } = byTime || byCycle ? {} : placesOf(s, limits, r, main, dLabel(pack, q.dimension));
  const make = (r: (string | number | null)[], i: number): Figure | null => {
    const c = cols[i], v = r[i], m = pack.measures.get(c.key); if (typeof v !== "number" || c.role === "geo") return null;
    if (c.hidden && !(rt && (c.key === rt.top || c.key === rt.bottom))) return null;
    const percent = m?.format === "percent" || c.role === "share" || c.role === "change" || /percent|_rate$|_share$/.test(c.key); if (partner && !percent && v > 0 && v < 10) return null; // shown as "under 10"
    const p = q.kind === "value" ? "" : placeOf(r), own = c.role === "measure" || c.role === "previous";
    return { part: s.id, partTitle: s.title || c.label, measure: s.replay && q.kind === "value" && c.role === "measure" ? `${c.key}|${s.replay}` : c.role === "count" ? "records" : m ? c.key : own ? q.measure ?? c.key : c.key, label: s.replay && q.kind === "value" && c.role === "measure" && s.title ? s.title : c.role === "count" ? "Records" : m ? mLabel(pack, c.key) : c.label, value: v, percent, shown: percent && !m ? writtenShare(v) : fmt(v, m, c.role),
      place: byTime || byCycle ? "" : p, ...(p && i === main ? at : p && at.within ? { within: at.within } : {}), period: byTime && p ? day(p) : byCycle && p ? human(p) : limited, ofTarget: !!m && percent && isCoverage(pack, c.key), headline: q.kind === "value" && c.role === "measure" && !c.hidden };
  };
  const got = rows.map((r) => cols.map((_, i) => make(r, i)));
  facts.figures.push(...got.flat().filter((f): f is Figure => !!f));
  const mi = cols.findIndex((c) => c.role === "measure" && !c.hidden), m = pack.measures.get(cols[mi]?.key ?? ""), pi = cols.findIndex((c) => c.role === "previous"); if (mi < 0 || !m) return;
  const lowIsGood = m.good ? /low|down|less/i.test(m.good) : undefined, base = { part: s.id, partTitle: s.title, measure: m.key, label: mLabel(pack, m.key), lowIsGood };
  if (q.kind === "value" && pi >= 0 && got[0]?.[pi] && got[0][mi]) facts.trends.push({ ...base, from: { ...got[0][pi]!, period: "the period before" }, to: { ...got[0][mi]!, period: got[0][mi]!.period ?? "this period" } });
  // Cycles compare like with like. Days don't for plain counts, so only shares are read as a trend there.
  if (!q.by && (byCycle || (byTime && m.format === "percent"))) { const l = got.map((r, i) => ({ f: r[mi], k: String(rows[i][di] ?? "") })).filter((x) => x.f?.period).sort((a, b) => a.k.localeCompare(b.k, "en", { numeric: true })); if (l.length > 1) facts.trends.push({ ...base, from: l[0].f!, to: l.at(-1)!.f! }); }
  // Areas with very few records are left out of "from lowest to highest": one visit can make them 0% or 100%.
  if (q.kind === "breakdown" && !q.by && !byCycle) { const n = cols.findIndex((c) => c.role === "count"), l = got.map((r, i) => ({ f: r[mi], n: n < 0 ? 99 : Number(rows[i][n]) })).filter((x) => x.f?.place && x.n >= 10).map((x) => x.f!).sort((a, b) => a.value - b.value); if (l.length > 1 && l[0].shown !== l.at(-1)!.shown) facts.spreads.push({ measure: m.key, lowIsGood, part: s.id, label: base.label, by: dLabel(pack, q.dimension), low: l[0], high: l.at(-1)!, adds: m.nature === "adds" }); }
}

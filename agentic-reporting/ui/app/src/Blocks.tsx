import { Fragment, createContext, lazy, Suspense, useContext, useMemo, useState, type ReactNode } from "react";
import { Supplied } from "./supersetParts";
import { useMarks } from "./claims/ClaimsUi";
// @ts-expect-error plain JavaScript, shared with the reading page
import { anomalySentence } from "../../../app/catalogue/anomalies.mjs";
import { band, BANDS, blankWord, cap, dLabel, day, entityOf, filterWords, fmt, friendly, human, isCoverage, isOutOf, isQuality, isRatio, low, mLabel, outOf, ratioOf, recordsIn, silentLine, limitsOf, periodDates, periodWords, refreshData, usePack, written, type Sectional } from "./lib";
import { campOf, periodsOf } from "./dates";
import { readerUrl } from "./access";
import { isHeading } from "./superset/plain";
import type { Col, Data, Pack, Query, Section, Spec } from "./types";

const MapFigure = lazy(() => import("./MapFigure"));
export type Focus = { measure?: string; group?: { dimension: string; value: string }; time?: string; value?: unknown };
export type BlockProps = { section: Section; spec: Spec; data: Sectional & { loading: boolean }; onFocus?: (f: Focus) => void; onPatch?: (p: Partial<Section>) => void; live: boolean; splits?: number[]; breaks?: { after: number; h: number }[] };

/* Width of the content column when the page is shown for a phone; 0 on real A4. */
export const Paper = createContext(0);
/** How high a map may be to still fit at the foot of its page; 0 = as high as it likes. */
export const MapRoom = createContext(0);
export const MAP_H = 380, MAP_MIN = 170;
export const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)"];
const RUNS_ON_PAPER = 20;

/* What the section covers, in one line. Printed under each title so a page read on its own still makes sense. */
export function scopeLine(pack: Pack, s: Section): string {
  const q = s.query; if (!q.kind || s.show === "text") return "";
  // Colours worked out over the whole campaign: a limit to one cycle only picks one pin for each place.
  if (/_campaign$/.test(q.color ?? "")) return "The whole campaign";
  // In a report with dates the parts differ in what they cover, so say that and not the bare filters.
  if (s.covers || (s.ownDates && !q.time)) { const more = limitsOf(q.filters).filter((f) => !(s.dated && f.dimension === "cycle")); return cap([s.covers ?? "The whole campaign", more?.length && "only where " + more.map((f) => filterWords(pack, f)).join(" and ")].filter(Boolean).join(", ")); }
  const day = s.replay && q.filters?.find((f) => f.dimension === "campaign_day"), cyc = s.replay && q.filters?.find((f) => f.dimension === "cycle"), rest = limitsOf(q.filters).filter((f) => !cyc || (f !== day && f !== cyc));
  const upTo = day && Array.isArray(day.value) ? day.value : null, span = cyc && (!day ? `all of ${cyc.value}` : `${cyc.value}, ${upTo && upTo.length > 1 ? `${upTo[0]} to ${upTo.at(-1)}` : upTo ? upTo[0] : day.value}`);
  return cap([span, q.time && (periodDates(q.time, pack.asOf) ?? periodWords(q.time)), rest?.length && "only where " + rest.map((f) => filterWords(pack, f)).join(" and ")].filter(Boolean).join(", "));
}

export function Refused({ data, onUse }: { data: Sectional; onUse?: (q: Query) => void }) {
  const pack = usePack(); const r = data.result; if (!r || r.ok) return null;
  const f = friendly(pack, r, data.query);
  const swap = (p: Partial<Query>) => onUse?.({ ...data.query, ...p });
  return (
    <div className="refused" role="status">
      <strong>{f.title}</strong> <span>{f.why}</span>
      {onUse && (f.measures.length > 0 || f.dimensions.length > 0) && <div className="refused-try">Try instead: {f.measures.map((k) => <button key={k} className="chip" onClick={() => swap({ measure: k, measures: undefined })}>{mLabel(pack, k)}</button>)}{f.dimensions.map((k) => <button key={k} className="chip" onClick={() => swap({ dimension: k })}>by {low(dLabel(pack, k))}</button>)}</div>}
      {f.retry && onUse && <div className="refused-try"><button className="chip" onClick={() => { refreshData(); onUse({ ...data.query }); }}>Try again</button></div>}
      {onUse && <details><summary>Details for analysts</summary><code>{r.code}: {r.error}</code></details>}
    </div>
  );
}
export function NoRows({ section, spec, none }: { section: Section; spec: Spec; none?: string }) {
  const pack = usePack(); const e = entityOf(pack, section.query); const t = section.query.time;
  if (none && spec.audience !== "partner") return <div className="empty">{none}</div>;
  if (section.emptyText) return <div className="empty">{section.emptyText}</div>;
  const where = limitsOf([...spec.filters, ...(section.query.filters ?? [])]).map((f) => filterWords(pack, f)).join(" and ");
  return <div className="empty"><strong>Nothing recorded for these choices.</strong> No {low(e?.label ?? "records")}{where ? ` where ${where}` : ""}{t ? ` in ${periodWords(t)}` : ""}.</div>;
}

/* ---------- numbers ---------- */
const noName = (k = "") => /^(area|locality|ward|community|lga|state|facility|city)$/.test(k) ? "No area recorded" : "Not recorded";
const small = (spec: Spec, pack: Pack, key: string, v: unknown) => spec.audience === "partner" && typeof v === "number" && v > 0 && v < 10 && Number.isInteger(v) && pack.measures.get(key)?.nature === "adds";
const show = (spec: Spec, pack: Pack, c: Col, v: unknown) => small(spec, pack, c.key, v) ? "under 10" : fmt(v, pack.measures.get(c.key), c.role);

export function Kpi({ section, spec, data, onFocus }: BlockProps) {
  const pack = usePack(); const d = data.result as Data; const row = d.rows[0] ?? [];
  if (section.query.kind === "series") {
    const i = d.columns.findIndex((c) => c.role === "measure"); const last = d.rows.at(-1);
    return <Fig v={last ? show(spec, pack, d.columns[i], last[i]) : "–"} sub={last ? `on ${day(String(last[0]))}` : ""} onClick={() => onFocus?.({ measure: section.query.measure })} />;
  }
  if (section.sentence && section.query.kind === "value") {
    const values = Object.fromEntries(d.columns.map((c, i) => [c.key, row[i]]));
    return <p className="fig-said"><button title="How is this counted?" onClick={(e) => { e.stopPropagation(); onFocus?.({ measure: section.query.measure, value: values[section.query.measure!] as number }); }}>{anomalySentence(section.sentence, { value: values[section.query.measure!], values })}<span className="visually-hidden"> How is this counted?</span></button></p>;
  }
  const n = d.columns.findIndex((c) => c.role === "count"), ch = d.columns.findIndex((c) => c.role === "change"), pv = d.columns.findIndex((c) => c.role === "previous");
  const ms = d.columns.map((c, i) => ({ c, i })).filter((x) => x.c.role === "measure" && !x.c.hidden);
  return (
    <div className="figs">{ms.map(({ c, i }, j) => {
      const m = pack.measures.get(c.key), records = n >= 0 ? row[n] : null;
      const sub: string[] = [];
      const rt = ratioOf(pack, c.key), at = (k: string) => row[d.columns.findIndex((x) => x.key === k)];
      if (rt && isRatio(row[i], at(rt.top), at(rt.bottom))) sub.push(`${show(spec, pack, { key: rt.top, role: "measure", label: "" }, at(rt.top))} of ${fmt(at(rt.bottom))} (${low(mLabel(pack, rt.bottom))})`);
      else if (m?.format === "percent" && isOutOf(row[i], records)) sub.push(`of ${fmt(records)} ${outOf(pack, c.key)}`);
      let delta = "";
      if (j === 0 && ch >= 0 && row[ch] !== null) delta = m?.format === "percent" && typeof row[pv] === "number" && typeof row[i] === "number"
        ? `${fmt(row[pv], m)} in the period before` : `${fmt(row[ch], m, "change")} on the period before (${fmt(row[pv], m)})`;
      // Only said when it is known: a place with records but no target shows a dash.
      const seen = ["records", rt?.top].map((k) => d.columns.findIndex((x) => x.key === k)).find((x) => x >= 0), none = row[i] === null && isCoverage(pack, c.key) && seen !== undefined && !row[seen];
      return <Fig key={c.key} label={ms.length > 1 ? mLabel(pack, c.key) : undefined} v={none ? "No records" : show(spec, pack, c, row[i])} sub={sub.join("")} delta={delta} onClick={() => onFocus?.({ measure: c.key, value: row[i] })} />;
    })}</div>
  );
}
const Fig = ({ v, sub, delta, label, onClick }: { v: string; sub?: string; delta?: string; label?: string; onClick: () => void }) => (
  <div className="fig">
    {label && <div className="fig-label">{label}</div>}
    <button className="fig-v" title="How is this counted?" onClick={(e) => { e.stopPropagation(); onClick(); }}>{v}<span className="visually-hidden">. How is this counted?</span></button>
    {sub && <div className="fig-sub">{sub}</div>}{delta && <div className="fig-sub">{delta}</div>}
  </div>
);

/* ---------- ranking ---------- */
export function Bars({ section, spec, data, onFocus }: BlockProps) {
  const pack = usePack(); const d = data.result as Data, q = section.query;
  const mi = d.columns.findIndex((c) => c.role === "measure");
  const m = pack.measures.get(q.measure ?? ""), pct = m?.format === "percent", bands = isCoverage(pack, q.measure ?? "");
  if (q.by) return <Stacked {...{ section, spec, data, onFocus } as BlockProps} />;
  const rows = d.rows.slice(0, RUNS_ON_PAPER), vals = rows.map((r) => Number(r[mi]) || 0);
  if (rows.length === 1 && d.rows.length === 1 && q.dimension) { const r = rows[0], b = bands ? band(r[mi] as number, recordsIn(d, r), pack.highLine) : null;
    return <p className="one-row">Only one {dLabel(pack, q.dimension).toLowerCase()} here: <button onClick={(e) => { e.stopPropagation(); onFocus?.({ measure: q.measure, group: { dimension: q.dimension!, value: String(r[0] ?? "(none)") }, value: r[mi] }); }}>{r[0] === null || r[0] === "(none)" ? noName(q.dimension) : human(String(r[0]).replace(/, (.+) only$/, ", but only $1"))}: <b>{small(spec, pack, q.measure!, r[mi]) ? "under 10" : fmt(r[mi], m)}</b></button>{b && <> <span className="status" data-status={b}>{cap(b.toLowerCase())}</span></>}</p>; }
  const max = pct ? Math.max(bands ? 1 : 0, ...vals) || 1 : Math.max(...vals, 1);
  return (
    <div className="bars" role="table" aria-label={section.title}>
      <div className="bars-head" role="row"><span role="columnheader">{dLabel(pack, q.dimension)}</span><button role="columnheader" onClick={(e) => { e.stopPropagation(); onFocus?.({ measure: q.measure }); }}>{mLabel(pack, q.measure)}<span className="visually-hidden">. How is this counted?</span></button><span role="columnheader" className="num"></span></div>
      {rows.map((r, i) => {
        const few = small(spec, pack, q.measure!, r[mi]);
        const b = bands ? band(r[mi] as number, recordsIn(d, r), pack.highLine) : null;
        return (
          <div className="bar-row" role="row" key={i} title="How is this counted?" onClick={(e) => { e.stopPropagation(); onFocus?.({ measure: q.measure, group: { dimension: q.dimension!, value: String(r[0] ?? "(none)") }, value: r[mi] }); }}>
            <span role="cell" className="bar-name">{r[0] === null || r[0] === "(none)" ? noName(q.dimension) : human(String(r[0]))}</span>
            <span role="cell" className="bar-track"><i style={{ width: `${Math.max(0, few ? 10 : vals[i]) / max * 100}%` }} /><b>{few ? "under 10" : b === "NOT REPORTED" && r[mi] === null ? "No records" : fmt(r[mi], m)}</b>{b && <span className="status-shape" data-status={b} title={human(b)} />}</span>
            <span role="cell" className="num bar-n"></span>
          </div>);
      })}
      {bands && <div className="legend bar-legend">{BANDS.filter((b) => rows.some((r) => band(r[mi] as number, recordsIn(d, r), pack.highLine) === b)).map((b) => <span key={b}><span className="status-shape" data-status={b} /> {cap(b.toLowerCase())}</span>)}</div>}
      {d.rows.length > RUNS_ON_PAPER && <p className="cut">Showing the first {RUNS_ON_PAPER}. There are more: a table lists them all.</p>}
      <Silent {...{ section, spec, data, onFocus } as BlockProps} shown={RUNS_ON_PAPER} />
    </div>
  );
}
function Stacked({ section, spec, data, onFocus }: BlockProps) {
  const pack = usePack(); const d = data.result as Data, q = section.query, m = pack.measures.get(q.measure!);
  const adds = m?.nature === "adds";
  const { groups, series } = useMemo(() => {
    const g = new Map<string, Map<string, number>>(), tot = new Map<string, number>();
    for (const r of d.rows) { const a = String(r[0] ?? "(none)"), b = String(r[1] ?? "(none)"), v = Number(r[2]) || 0; if (!g.has(a)) g.set(a, new Map()); if (adds || r[2] !== null) g.get(a)!.set(b, v); tot.set(b, (tot.get(b) ?? 0) + v); }
    const names = [...tot].sort((a, b) => /cycle|day/.test(q.by ?? "") ? a[0].localeCompare(b[0], "en", { numeric: true }) : b[1] - a[1]).map((x) => x[0]);
    return { groups: [...g].slice(0, RUNS_ON_PAPER), series: names };
  }, [d]);
  const shown = series.slice(0, series.length > 6 ? 5 : 6), rest = series.slice(shown.length);
  const max = Math.max(...groups.map(([, s]) => adds ? [...s.values()].reduce((a, b) => a + b, 0) : Math.max(...s.values())), adds ? 1 : 0.0001);
  const val = (s: Map<string, number>, k: string) => k === "\0" ? rest.reduce((a, r) => a + (s.get(r) ?? 0), 0) : s.get(k) ?? 0;
  const keys = [...shown, ...(rest.length && adds ? ["\0"] : [])], col = (k: string) => k === "\0" ? "var(--chart-other)" : COLORS[shown.indexOf(k)], nm = (k: string) => k === "\0" ? `${rest.length} others` : human(k);
  return (
    <div className="bars">
      <div className="legend">{keys.map((k) => <span key={k}><i style={{ background: col(k) }} />{nm(k)}</span>)}</div>
      {groups.map(([g, s]) => (
        <div className="bar-row by" key={g} title="How is this counted?" onClick={(e) => { e.stopPropagation(); onFocus?.({ measure: q.measure, group: { dimension: q.dimension!, value: g } }); }}>
          <span className="bar-name">{human(g)}</span>
          {adds ? <span className="bar-track">{keys.map((k) => val(s, k) > 0 && <i key={k} title={`${nm(k)}: ${fmt(val(s, k), m)}`} style={{ width: `${val(s, k) / max * 100}%`, background: col(k) }} />)}<b>{spec.audience === "partner" && [...s.values()].reduce((a, b) => a + b, 0) < 10 ? "under 10" : fmt([...s.values()].reduce((a, b) => a + b, 0), m)}</b></span>
            : <span className="bar-group">{keys.map((k) => <span className="bar-track thin" key={k}><i style={{ width: `${val(s, k) / max * 100}%`, background: col(k) }} /><b>{s.has(k) ? fmt(s.get(k), m) : "–"}</b></span>)}</span>}
        </div>))}
    </div>
  );
}

/* ---------- trend ---------- */
export function Line({ section, spec, data, onFocus, live }: BlockProps & { width?: number }) {
  const pack = usePack(); const d = data.result as Data, q = section.query, m = pack.measures.get(q.measure!);
  const [hover, setHover] = useState<number | null>(null);
  const W = useContext(Paper) || (spec.orientation === "landscape" ? 995 : 666), H = 218, L = 50, B = 26, T = 12;
  const ti = 0, bi = q.by ? 1 : -1, mi = d.columns.findIndex((c) => c.role === "measure");
  const extra = q.by ? [] : d.columns.map((c, i) => ({ c, i })).filter((x) => x.c.role === "measure" && x.i !== mi && pack.measures.get(x.c.key)?.format === m?.format);
  const { times, lines } = useMemo(() => {
    const times = [...new Set(d.rows.map((r) => String(r[ti])))].sort();
    if ((q.grain ?? "day") === "day" && times.length > 1) { const a = Date.parse(times[0]), z = Date.parse(times.at(-1)!); times.length = 0; for (let t = a; t <= z; t += 864e5) times.push(new Date(t).toISOString().slice(0, 10)); }
    const by = new Map<string, Map<string, number>>();
    for (const r of d.rows) {
      const put = (k: string, v: unknown) => { if (typeof v !== "number") return; if (!by.has(k)) by.set(k, new Map()); by.get(k)!.set(String(r[ti]).slice(0, 10), v); };
      put(bi >= 0 ? String(r[bi] ?? "(none)") : q.measure!, r[mi]); extra.forEach((x) => put(x.c.key, r[x.i]));
    }
    const sum = (s: Map<string, number>) => [...s.values()].reduce((a, b) => a + b, 0);
    return { times: times.map((t) => t.slice(0, 10)), lines: [...by].sort((a, b) => sum(b[1]) - sum(a[1])) };
  }, [d]);
  const top = lines.slice(0, 6), many = top.length > 1, R = many ? W < 480 ? 104 : 132 : 16;
  const max = nice(Math.max(...top.flatMap(([, s]) => [...s.values()]), 0) || 1, m?.format === "percent");
  const x = (i: number) => L + (times.length < 2 ? (W - L - R) / 2 : i / (times.length - 1) * (W - L - R)), y = (v: number) => T + (1 - v / max) * (H - T - B);
  if (!lines.length) return <p className="muted">No records in these dates.</p>;
  const step = Math.max(1, Math.ceil(times.length / (W < 480 ? 4 : 7)));
  const isTarget = (k: string) => !q.by && /^target/.test(k) && !isCoverage(pack, k), tone = (k: string, i: number) => isTarget(k) ? "var(--chart-target)" : COLORS[i];
  const name = (k: string) => q.by ? human(k) : mLabel(pack, k);
  // Labels at line ends, nudged apart so they never sit on each other.
  const ends = top.map(([k, s], i) => { const li = times.findLastIndex((t) => s.has(t)); return { k, i, y: y(s.get(times[li]) ?? 0) }; }).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 15);
  const over = ends.length ? ends.at(-1)!.y - (H - B) : 0; if (over > 0) ends.forEach((e) => e.y -= over);
  return (
    <figure className="line">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${section.title}. ${times.length} points from ${day(times[0])} to ${day(times.at(-1)!)}.`}
        onMouseMove={live ? (e) => { const b = e.currentTarget.getBoundingClientRect(); const px = (e.clientX - b.left) / b.width * W; setHover(Math.max(0, Math.min(times.length - 1, Math.round((px - L) / (W - L - R) * (times.length - 1))))); } : undefined}
        onMouseLeave={() => setHover(null)} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(), px = (e.clientX - b.left) / b.width * W, py = (e.clientY - b.top) / b.height * H; // on a point: how it was counted. Anywhere else the click goes on to the part, which opens Change.
          if (hover !== null && top.some(([, s]) => s.has(times[hover]) && Math.hypot(x(hover) - px, y(s.get(times[hover])!) - py) <= 24)) { e.stopPropagation(); onFocus?.({ measure: q.measure, time: times[hover] }); } }}>
        {[0, .25, .5, .75, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} stroke={f ? "var(--chart-grid)" : "var(--chart-axis)"} /><text x={L - 7} y={y(max * f) + 4} textAnchor="end">{axis(max * f, m?.format === "percent")}</text></g>)}
        {times.map((t, i) => (i % step === 0) && <text key={t} x={x(i)} y={H - 7} textAnchor={i === 0 ? "start" : x(i) > W - 24 ? "end" : "middle"}>{day(t)}</text>)}
        {top.map(([k, s], i) => {
          let p = "", pen = false; times.forEach((t, j) => { if (s.has(t)) { p += `${pen ? "L" : "M"}${x(j).toFixed(1)} ${y(s.get(t)!).toFixed(1)}`; pen = true; } else pen = false; });
          // A day between two empty days has no line to either side, so it gets a dot.
          const alone = times.map((t, j) => j).filter((j) => s.has(times[j]) && !s.has(times[j - 1]) && !s.has(times[j + 1]));
          return <g key={k}>{alone.map((j) => <circle key={j} cx={x(j)} cy={y(s.get(times[j])!)} r="3" fill={tone(k, i)} />)}<path d={p} fill="none" stroke={tone(k, i)} strokeDasharray={isTarget(k) ? "6 4" : undefined} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></g>;
        })}
        {many && ends.map((e) => <g key={e.k}><rect x={W - R + 6} y={e.y - 4} width="8" height="8" rx="1" fill={tone(e.k, e.i)} /><text x={W - R + 19} y={e.y + 4} className="end">{clip(name(e.k), 17)}</text></g>)}
        {hover !== null && <g><line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--chart-axis)" strokeDasharray="2 3" />{top.map(([k, s], i) => s.has(times[hover]) && <circle key={k} cx={x(hover)} cy={y(s.get(times[hover])!)} r="4" fill={tone(k, i)} stroke="var(--surface)" strokeWidth="2" />)}</g>}
      </svg>
      {hover !== null && <div className="tip" style={{ left: Math.min(x(hover) + 12, W - 190), top: 4 }}><strong>{day(times[hover], true)}</strong>{top.map(([k, s], i) => <div key={k}><i style={{ background: tone(k, i) }} />{name(k)}: <b>{s.has(times[hover]) ? fmt(s.get(times[hover]), m) : "nothing recorded"}</b></div>)}</div>}
      {lines.length > 6 && <p className="cut">Showing the 6 largest of {lines.length} lines.</p>}
    </figure>
  );
}
const axis = (v: number, pct: boolean) => pct ? `${+(v * 100).toFixed(1)}%` : new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(v);
const clip = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + "…" : s;
function nice(v: number, pct: boolean) { const u = pct ? v * 100 : v, p = 10 ** Math.floor(Math.log10(u)); const n = [1, 1.2, 1.6, 2, 2.4, 3.2, 4, 5, 6, 8, 10].find((k) => k * p >= u)! * p; const r = pct ? n / 100 : p < 1 ? Math.max(4, n) : n; return pct && v <= 1 ? Math.min(1, r) : r; }

/* Places without records are never the lowest, so a short list ends before them. They must not vanish: name them under it. */
function Silent({ section, spec, data, shown }: BlockProps & { shown: number }) {
  const pack = usePack(), d = data.result as Data, q = section.query, all = [...(data.query.filters ?? []), ...(q.filters ?? [])];
  if (spec.audience === "partner" || q.kind !== "breakdown" || (q.sort !== "asc" && !d.silent && !d.low) || q.sortBy === "group" || q.by || all.some((f) => /_status$/.test(f.dimension))) return null;
  const mi = d.columns.findIndex((c) => c.role === "measure"), names = [...d.rows.slice(shown).filter((r) => r[mi] === null && isCoverage(pack, q.measure ?? "") && !recordsIn(d, r)).map((r) => String(r[0])), ...(d.silent ?? [])].map(human);
  const few = (d.low ?? []).map(human); if (!names.length && !few.length) return null;
  // The end-of-campaign page lists who sent nothing in the last cycle, so the link is only there when this part is about that cycle.
  const camp = campOf(spec), last = periodsOf(pack, camp).at(-1), t = data.query.time, about = last && (all.some((f) => f.dimension === "cycle" && [f.value].flat().join() === last.cycle) || (t && "from" in t && t.from.slice(0, 10) >= last.from));
  return <p className="cut">{silentLine(names, /^(achievement_change|dropoff_|children_lost_)/.test(q.measure ?? ""), few)}{about && <>. <a className="cut-link" href={readerUrl(camp.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))} target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()}>See who sent nothing in {low(last.cycle)}<span className="visually-hidden"> (opens in a new tab)</span></a></>}</p>;
}

/* ---------- table ---------- */
/* Two layouts people know from the Excel files: a column for each day (Y or N per distributor), and a column for each value of a second split. */
function pivot(q: Query, d: Data): Data {
  const di = d.columns.findIndex((c) => c.key === "campaign_day"), yi = d.columns.findIndex((c) => c.key === "synced");
  const [xi, vi] = q.kind === "rows" && di >= 0 && yi >= 0 ? [di, yi] : q.kind === "breakdown" && q.by && !q.measures?.length ? [1, 2] : [-1, -1];
  if (xi < 0) return d;
  const xs = [...new Set(d.rows.map((r) => String(r[xi] ?? "(none)")))].sort(); if (xs.length > 14) return d;
  const keep = d.columns.map((_, i) => i).filter((i) => i !== xi && i !== vi && d.columns[i].role !== "count"), m = new Map<string, (string | number | null)[]>();
  for (const r of d.rows) { const k = JSON.stringify(keep.map((i) => r[i])); if (!m.has(k)) m.set(k, [...keep.map((i) => r[i]), ...xs.map(() => null)]); m.get(k)![keep.length + xs.indexOf(String(r[xi] ?? "(none)"))] = r[vi]; }
  return { ...d, columns: [...keep.map((i) => d.columns[i]), ...xs.map((x) => ({ ...d.columns[vi], pivoted: true, label: human(x).replace(/^Day 0?/, "") } as Col))], rows: [...m.values()] };
}
export type TCol = { kind: "data"; i: number; c: Col } | { kind: "status" };
export function tableCols(pack: Pack, s: Section, d: Data): TCol[] {
  const cols: TCol[] = d.columns.map((c, i) => ({ kind: "data" as const, i, c }));
  const cov = d.columns.find((c) => c.role === "measure" && isCoverage(pack, c.key));
  const nat = s.query.kind === "breakdown";
  // The file's last column counts table rows, not visits or people, so it is never printed.
  const list = cols.filter((x) => x.kind === "status" || (!x.c.hidden && x.c.role !== "count"));
  // Split a second way, each figure has its own band and the number of records behind it is gone: no single status can stand beside them.
  if (cov && nat && s.status !== false && !(cov as any).pivoted) list.splice(list.findIndex((x) => x.kind === "data" && x.c === cov) + 1, 0, { kind: "status" });
  return list;
}
export function Table({ section, spec, data, onFocus, splits, breaks }: BlockProps) {
  const pack = usePack(); const q = section.query, raw = data.result as Data, full = useMemo(() => { const m = raw.columns.findIndex((c) => c.key === q.measure); return pivot(q, section.dropZeros && m >= 0 ? { ...raw, rows: raw.rows.filter((r) => r[m] !== 0) } : raw); }, [raw, section.dropZeros]), [every, setEvery] = useState(false), LONG = 40, d = useMemo(() => every || full.rows.length <= LONG + 10 ? full : { ...full, rows: full.rows.slice(0, LONG) }, [full, every]);
  const cols = tableCols(pack, section, d), cov = d.columns.findIndex((c) => c.role === "measure" && isCoverage(pack, c.key));
  const isNum = (c: Col) => !["dim", "time", "other"].includes(c.role);
  const label = (c: Col) => section.columnLabels?.[c.key] ? cap(section.columnLabels[c.key]) : (c as any).pivoted ? c.label : c.role === "count" ? "Out of" : c.role === "time" ? cap(q.grain ?? "day") : c.role === "dim" ? dLabel(pack, c.key) : c.role === "measure" ? mLabel(pack, c.key) : c.label;
  // A heading keeps its words whole. Browsers split long words at a syllable, but never one with a capital, so those need their full length.
  const word = (c: Col) => Math.max(...label(c).split(/[\s-]+/).map((w) => /^\p{Lu}/u.test(w) ? w.length : Math.min(8, w.length)));
  const weight = (x: TCol) => x.kind === "status" ? 1.25 : (x.c as any).pivoted ? (isNum(x.c) ? 1 : .55) : isNum(x.c) ? cols.length > 8 ? Math.max(.85, Math.min(12, word(x.c) + 1.5) / 7.5) : 1 : q.kind === "rows" ? Math.min(3, Math.max(1, avgLen(d, x.i) / 11)) : cols.length > 9 ? 2.4 : 2.1;
  if (section.dropZeros && !full.rows.length) return <NoRows section={section} spec={spec} />;
  const tot = cols.reduce((a, c) => a + weight(c), 0);
  const cls = cols.length > 12 ? "tight xx" : cols.length > 8 ? "tight" : "";
  const [wide, setWide] = useState(false), firstNum = cols.findIndex((x) => x.kind !== "status" && isNum(x.c)), rest = (i: number) => i !== 0 && cols[i].kind !== "status" && (q.kind === "rows" ? i !== cols.length - 1 : i !== firstNum), extra = cols.filter((_, i) => rest(i)).length;
  const chunks: [number, number][] = []; let at = 0; for (const n of splits?.length ? splits : [d.rows.length]) { chunks.push([at, at + n]); at += n; } if (at < d.rows.length) chunks.push([at, d.rows.length]);
  return <>{chunks.map(([a, b], k) => (
    <div key={k} className={"t-chunk" + (wide || !extra ? " all-cols" : "")}>
      <table className={cls} data-chunk={k}>
        <colgroup>{cols.map((c, i) => <col key={i} className={rest(i) ? "x" : undefined} style={{ width: `${weight(c) / tot * 100}%` }} />)}</colgroup>
        <thead><tr>{cols.map((x, i) => x.kind === "status" ? <th key={i} scope="col">Status</th> : (
          <th key={i} scope="col" className={(isNum(x.c) ? "num " : "") + (isQuality(x.c.key) ? "q " : "") + (rest(i) ? "x" : "")}>
            {x.c.role === "measure" ? <button onClick={(e) => { e.stopPropagation(); onFocus?.({ measure: x.c.key }); }}>{label(x.c)}<span className="visually-hidden">. How is this counted?</span></button> : label(x.c)}
          </th>))}</tr></thead>
        <tbody>{d.rows.slice(a, b).map((r, ri) => (
          <tr key={ri}>{cols.map((x, i) => {
            if (x.kind === "status") { const s = band(r[cov] as number, recordsIn(d, r), pack.highLine); return <td key={i}><span className="status" data-status={s}>{cap(s.toLowerCase())}</span></td>; }
            const v = r[x.i], m = x.c.role === "measure";
            const txt = !isNum(x.c) && (v === null || v === "(none)") ? (x.c as any).pivoted ? "–" : noName(x.c.key) : v === null && m && q.kind === "breakdown" && blankWord(raw, r[0], x.c.key) || show(spec, pack, x.c, v);
            if (typeof v === "string" && /status$/.test(x.c.key) && BANDS.includes(v.toUpperCase() as never)) return <td key={i} className={rest(i) ? "x" : undefined}><span className="status" data-status={v.toUpperCase()}>{v}</span></td>;
            return <td key={i} className={(isNum(x.c) ? "num " : "") + (m && onFocus ? "ask " : "") + (isQuality(x.c.key) ? "q " : "") + (rest(i) ? "x" : "")} title={m && onFocus ? "How is this counted?" : undefined}
              onClick={m && q.kind === "breakdown" ? (e) => { e.stopPropagation(); onFocus?.({ measure: x.c.key, value: v, group: { dimension: q.dimension!, value: String(r[0] ?? "(none)") } }); } : undefined}>{txt}</td>;
          })}</tr>))}</tbody>
      </table>
      {breaks?.[k] && k < chunks.length - 1 && <div className="pg-break" style={{ height: breaks[k].h }} />}
    </div>))}
    {extra > 0 && <button className="more-cols link" onClick={(e) => { e.stopPropagation(); setWide(!wide); }}>{wide ? "Show fewer columns" : `Show ${extra} more ${extra === 1 ? "column" : "columns"}`}</button>}
    {full.rows.length > LONG + 10 && <p className="cut">{every ? `All ${full.rows.length} rows.` : `The first ${LONG} of ${full.rows.length} rows. Excel and CSV files have them all.`} <button className="link" onClick={(e) => { e.stopPropagation(); setEvery(!every); }}>{every ? "Show fewer" : "Show all"}</button></p>}
    {full === d && (q.kind === "breakdown" || q.kind === "rows") && d.rows.length > 0 && raw.rows.length >= (q.limit ?? (q.kind === "rows" ? 50 : 12)) && /* a short list of the worst says so in its note; the rest may be 0 */ !section.dropZeros && <p className="cut">Showing the first {d.rows.length}. There may be more.</p>}
    <Silent {...{ section, spec, data } as BlockProps} shown={d.rows.length} />
  </>;
}
const avgLen = (d: Data, i: number) => { const r = d.rows.slice(0, 30); return r.reduce((a, x) => a + String(x[i] ?? "").length, 0) / Math.max(1, r.length); };

/* ---------- words ---------- */
export const ISSUE_COLS = ["Issue", "Status", "Priority", "Notes", "Data"];
export const parseIssues = (t = ""): string[][] => t.split("\n").filter((l) => l.startsWith("|")).slice(2).map((l) => l.slice(1, l.lastIndexOf("|")).split("|").map((c) => c.trim()));
export const writeIssues = (rows: string[][]) => [`| ${ISSUE_COLS.join(" | ")} |`, `|${ISSUE_COLS.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${ISSUE_COLS.map((_, i) => (r[i] ?? "").replace(/[|\n]/g, " ")).join(" | ")} |`)].join("\n");
export function Words({ section }: { section: Section }) {
  const mk = useMarks(section.id, written(section.text));
  if (isHeading(section)) return null;
  if (section.needs && !section.text) return <div className="empty"><strong>Needs data.</strong> {section.needs}</div>;
  if (section.block === "issues" || /^\|/.test(section.text ?? "")) {
    const rows = parseIssues(section.text);
    return <table className="issues"><colgroup><col style={{ width: "30%" }} /><col style={{ width: "13%" }} /><col style={{ width: "12%" }} /><col /><col style={{ width: "17%" }} /></colgroup><thead><tr>{ISSUE_COLS.map((c) => <th key={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map((r, i) => <tr key={i}>{ISSUE_COLS.map((_, j) => <td key={j}>{r[j]}</td>)}</tr>) : <tr><td colSpan={5} className="muted">No issues written down yet. Click to add one.</td></tr>}</tbody></table>;
  }
  return <div className="words">{written(section.text).trim() ? md(mk.text, mk.paint) : <p className="muted">Click to write here.</p>}</div>;
}
export function md(t: string, paint: (s: string) => ReactNode = (s) => s): ReactNode[] {
  const inl = (s: string) => s.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/).map((x, i) => x.startsWith("**") ? <strong key={i}>{paint(x.slice(2, -2))}</strong> : /^\*[^*]+\*$/.test(x) ? <em key={i}>{paint(x.slice(1, -1))}</em> : <Fragment key={i}>{paint(x)}</Fragment>);
  return t.trim().split(/\n{2,}/).map((b, i) => {
    const ls = b.split("\n");
    if (ls.every((l) => /^\s*[-*] /.test(l))) return <ul key={i}>{ls.map((l, j) => <li key={j}>{inl(l.replace(/^\s*[-*] /, ""))}</li>)}</ul>;
    if (ls.every((l) => /^\s*\d+[.)] /.test(l))) return <ol key={i}>{ls.map((l, j) => <li key={j}>{inl(l.replace(/^\s*\d+[.)] /, ""))}</li>)}</ol>;
    if (/^#+ /.test(b)) return <p key={i}><strong>{b.replace(/^#+ /, "")}</strong></p>;
    return <p key={i}>{ls.flatMap((l, j) => j ? [<br key={j} />, ...inl(l)] : inl(l))}</p>;
  });
}

export function Body(p: BlockProps & { onQuery?: (q: Query) => void }) {
  const { section: s, data } = p;
  if (s.data) return <Supplied {...p} section={s} />;
  if (s.show === "text" || !s.query.kind) return <Words section={s} />;
  const r = data.result;
  // Right after "Table" or Undo the figures are still those of the other shape, and a line can't be drawn from a table's rows.
  if (!r || (data.query?.kind && data.query.kind !== s.query.kind)) return <div className={"skeleton " + s.show} aria-label="Reading the data" />;
  if (!r.ok) return <Refused data={data} onUse={p.onQuery} />;
  if (!r.rows.length) return <NoRows section={s} spec={p.spec} none={r.none} />;
  switch (s.show) {
    case "kpi": return <Kpi {...p} />;
    case "bar": return s.query.kind === "breakdown" ? <Bars {...p} /> : <Table {...p} />;
    case "line": return s.query.kind === "series" ? <Line {...p} /> : <Table {...p} />;
    case "map": return s.query.kind === "points" ? <Suspense fallback={<div className="skeleton map" />}><MapFigure {...p} /></Suspense> : <Table {...p} />;
    default: return <Table {...p} />;
  }
}

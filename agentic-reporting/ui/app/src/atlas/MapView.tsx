import { useEffect, useMemo, useRef, useState } from "react";
import type { Model } from "./model";
import { layout, road, type Geo } from "./layout";
import { Icon } from "./Icon";
import { nf } from "./util";
import { baseMeasure, dimsOf, splitsOf, type Query } from "./model";
import "./data.css";

export type Counts = Record<string, { n: number | null; capped?: boolean; hidden?: boolean }> | undefined;
export const countText = (c: Counts, k: string) => { const x = c?.[k]; return x?.n == null ? null : nf.format(x.n) + (x.capped ? "+" : ""); };
export type Lit = { focus?: string; second?: string; route?: string[]; bright?: Set<string>; words?: boolean };
/** Colour slot for a group. The palette has six, so more groups reuse them, but as on any political map never beside each other. */
const painted = new WeakMap<Model, Record<string, number>>();
export const tint = (m: Model, g: string) => painted.get(m)?.[g] ?? (Math.max(0, m.groups.indexOf(g)) % 6) + 1;
function paint(m: Model, near: [string, string][]) {
  const slots: Record<string, number> = {}, used = [0, 0, 0, 0, 0, 0];
  for (const g of m.groups) {
    const taken = new Set(near.flatMap(([a, b]) => (a === g ? [slots[b]] : b === g ? [slots[a]] : [])));
    const free = [1, 2, 3, 4, 5, 6].filter((i) => !taken.has(i)).sort((a, b) => used[a - 1] - used[b - 1] || a - b); slots[g] = free[0] ?? 1; used[slots[g] - 1]++;
  }
  painted.set(m, slots);
}
/** How many of each thing were recorded. `ask` runs one question for the campaign and area in view; leave it out to wait. */
export function useCounts(m: Model, ask: Ask | undefined, partner = false): Counts {
  const [got, set] = useState<{ of: unknown; c: NonNullable<Counts> }>({ of: null, c: {} });
  useEffect(() => {
    if (!ask) return; let live = true; set({ of: ask, c: {} });
    for (const e of m.entities.filter((x) => x.now)) {
      const b = baseMeasure(m, e.key), d = dimsOf(m, e.key)[0], q: Query | null = b ? { kind: "value", measure: b.key } : d ? { kind: "rows", entity: e.key, columns: [d.key], limit: 1000 } : null;
      const put = (n: number | null) => live && set((o) => ({ of: ask, c: { ...(o.of === ask ? o.c : {}), [e.key]: { n, hidden: n == null && partner } } }));
      if (!q) put(null); else ask(q).then((r) => put(b ? Number(r.rows[0].at(-1)) : r.rows.length), () => put(null));
    }
    return () => { live = false; };
  }, [m, ask]);
  return ask && got.of === ask ? got.c : undefined;
}
/** Answers one question as rows of text: the split, the number, then how many records it came from. */
export type Ask = (q: Query) => Promise<{ rows: string[][] }>;

export function MapView({ m, counts, lit, onPick, pickLabel, partner, say }: { partner?: boolean; say: ListWords; m: Model; counts: Counts; lit: Lit; onPick: (k: string) => void; pickLabel: string }) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState<{ w: number; h: number } | null>(null), [over, setOver] = useState<string>();
  useEffect(() => {
    const el = box.current!; let t: any;
    const read = () => { const w = Math.round(el.clientWidth), h = Math.round(el.clientHeight); if (w) setSize((s) => (s && Math.abs(s.w - w) < 3 && Math.abs(s.h - h) < 60 ? s : { w, h })); };
    read(); const o = new ResizeObserver(() => { clearTimeout(t); t = setTimeout(read, 120); }); o.observe(el); return () => { o.disconnect(); clearTimeout(t); };
  }, []);
  const phone = (size?.w ?? 999) < 560;
  const here = useMemo(() => m.entities.filter((e) => e.now), [m]), later = useMemo(() => partner ? [] : m.entities.filter((e) => !e.now), [m, partner]);
  const g = useMemo(() => { if (!size) return null; const x = layout(here, m.links, [...new Set(here.map((e) => e.group))], size.w, phone ? 0 : size.h - (later.length ? 60 : 0)); paint(m, x.neighbours); return x; }, [m, size?.w, phone ? 0 : size?.h]);
  const near = lit.focus ?? over, route = lit.route ?? [];
  const roads = useMemo(() => m.links.filter((l) => m.byKey[l.from].now && m.byKey[l.to].now).map((l) => {
    const by = splitsOf(m, l.from), ds = dimsOf(m, l.to); return { ...l, open: !by.length || !ds.length || ds.some((d) => by.includes(d.key)) }; // a real link the data service can't follow yet is drawn as a track
  }), [m]);
  useEffect(() => { if (lit.focus && !phone) document.getElementById(`town-${lit.focus}`)?.scrollIntoView({ block: "nearest" }); }, [lit.focus, g, phone]);
  const town = (geo: Geo, e: Model["entities"][0], small = false) => {
    const t = geo.towns[e.key], dim = lit.bright && !lit.bright.has(e.key) && e.key !== lit.focus && e.key !== lit.second && !route.includes(e.key), sel = e.key === lit.focus || e.key === lit.second || route.includes(e.key);
    return <button key={e.key} id={`town-${e.key}`} type="button" className={`town ${t.mute ? "mute" : ""} ${sel ? "sel" : ""} ${dim ? "faint" : ""} ${small ? "later" : ""}`} style={{ left: t.x, top: t.y, maxWidth: t.w, ["--c" as any]: small ? "var(--border-control)" : `var(--chart-${tint(m, e.group)})` }}
      aria-pressed={sel} onClick={() => onPick(e.key)} onMouseEnter={() => setOver(e.key)} onMouseLeave={() => setOver(undefined)} onFocus={() => setOver(e.key)} onBlur={() => setOver(undefined)} title={e.plain}>
      <span className="pin"><Icon name={e.icon} size={small ? 15 : 18} /></span><span className="name">{e.label}</span>{!small && (countText(counts, e.key) != null ? <span className="count">{countText(counts, e.key)}</span> : counts?.[e.key] && <span className="count none">{counts[e.key].hidden ? "Hidden for your role" : "No count for one area"}</span>)}
      <span className="visually-hidden">{small ? "Not available yet." : ""} {dim ? "Can’t be combined; choose to see why." : pickLabel}</span></button>;
  };
  // Link sentences go where they cover no town and no other sentence.
  const signs = useMemo(() => {
    if (!g || phone || !lit.words || !lit.focus) return [];
    const W = 132, H = 40, taken = here.map((e) => ({ x: g.towns[e.key].x, y: g.towns[e.key].y + 22, w: Math.min(g.towns[e.key].w, e.label.length * 8.5 + 10), h: 92 })).concat(g.countries.map((c) => ({ x: c.x, y: c.y, w: c.group.length * 19, h: 26 }))), out: { x: number; y: number; t: string }[] = [];
    for (const l of roads.filter((l) => l.from === lit.focus || l.to === lit.focus)) {
      const a = g.towns[l.from], b = g.towns[l.to], c = road(a, b);
      const cx = 2 * c.x - (a.x + b.x) / 2, cy = 2 * c.y - (a.y + b.y) / 2;
      const spots = [.5, .42, .58, .34, .66, .27, .73].flatMap((t) => [0, -26, 26, -46, 46].map((o) => ({ x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * cx + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * cy + t * t * b.y + o })));
      const p = spots.find((s) => s.x > W / 2 && s.x < g.w - W / 2 && s.y > H / 2 && !taken.some((k) => Math.abs(k.x - s.x) < (k.w + W) / 2 && Math.abs(k.y - s.y) < (k.h + H) / 2));
      if (p) { taken.push({ ...p, w: W, h: H }); out.push({ ...p, t: l.plain }); }
    }
    return out;
  }, [g, lit.focus, lit.words, roads, phone]);
  const art = (geo: Geo, wild = false) => <>
    <g fill="none" strokeLinejoin="round" strokeLinecap="round"><path d={geo.coast} className="shoal s3" /><path d={geo.coast} className="shoal s2" /><path d={geo.coast} className="shoal s1" /></g>
    {geo.countries.map((c) => <path key={c.group} d={c.fill} className={wild ? "wild" : "land"} style={{ ["--c" as any]: `var(--chart-${tint(m, c.group)})` }} />)}
    <g fill="none" strokeLinejoin="round" strokeLinecap="round">{geo.countries.map((c) => <path key={c.group} d={c.border} className="frontier" />)}<path d={geo.coast} className={`coast ${wild ? "dashed" : ""}`} /></g></>;
  return (
    <div className="map" ref={box}>
      {g && <div className="map-sheet" style={{ width: g.w, height: g.h }}>
        <svg width={g.w} height={g.h} aria-hidden="true">{art(g)}
          <g fill="none" strokeLinecap="round">{roads.map((l) => {
            // Whole roads only for the thing in view; every other link is just a short mark leaving each end.
            const a = g.towns[l.from], b = g.towns[l.to], r = road(a, b), on = route.length > 1 && route.includes(l.from) && route.includes(l.to), hot = !route.length && (near === l.from || near === l.to), L = Math.hypot(a.x - b.x, a.y - b.y), end = Math.min(34 / L, .3) * 100;
            return on || hot ? <g key={l.from + l.to} className={`road ${on ? "on" : "hot"} ${l.open ? "" : "track"}`}><path d={r.d} className="casing" /><path d={r.d} className="tar" /></g>
              : <path key={l.from + l.to} d={r.d} pathLength={100} strokeDasharray={`${end} ${100 - 2 * end} ${end} 1`} className="stub" />; })}</g></svg>
        {g.countries.map((c) => <div key={c.group} className="country" style={{ left: c.x, top: c.y }} aria-hidden="true">{c.group}</div>)}
        {here.map((e) => town(g, e))}
        {!near && !route.length && roads.length > 0 && <p className="map-note">Short marks are links. Choose a thing to see what it links to.</p>}
        {signs.map((s) => <div key={s.t} className="signpost" style={{ left: s.x, top: s.y }} aria-hidden="true">{s.t}</div>)}
      </div>}
      <Later l={later} say={say} />
    </div>);
}

export type ListWords = { totals: string; unit: string[]; cols: string[]; open: string; hidden: string; noCount: string; later: string; laterShow: string; groups: Record<string, string> };
/** The catalogue's eleven groups, under the five questions people come with. A new group lands under "Other" until it is given a place here. */
const UNDER: Record<string, string> = { Results: "reach", Targets: "reach", Plan: "reach", Delivery: "visits", People: "visits", Places: "visits", Supplies: "supplies", Safety: "safety", Checks: "trust", "Data quality": "trust" }, ORDER = ["reach", "visits", "supplies", "safety", "trust", "other"];
/** What campaigns record and this data does not hold: one line, open for the whole list. */
function Later({ l, say }: { l: Model["entities"]; say: ListWords }) {
  const low = (t: string) => t.charAt(0).toLowerCase() + t.slice(1); if (!l.length) return null;
  return <details className="gz-later"><summary><span>{say.later.replace("{n}", String(l.length)).replace("{list}", l.slice(-3).map((e) => low(e.label)).join(", "))} <u>{say.laterShow}</u></span></summary><ul>{l.map((e) => <li key={e.key}><strong>{e.label}</strong> <small>{e.plain}</small></li>)}</ul></details>;
}
/** Known to hold nothing here. "Held back" is not nothing, and is never said to be. */
const empty = (c: Counts, k: string) => c?.[k]?.n === 0;
export function ListView({ m, counts, lit, onPick, detail, partner, say, answers, onMeasure }: { /** What a partner may not see is left out without a word: "not here yet" would be untrue. */ partner?: boolean; m: Model; counts: Counts; lit: Lit; onPick: (k: string) => void; detail: boolean; say: ListWords; answers: (k: string) => { key: string; label: string }[]; onMeasure: (k: string) => void }) {
  const later = partner ? [] : m.entities.filter((e) => !e.now || empty(counts, e.key)), shown = (e: Model["entities"][number]) => e.now && (partner || !empty(counts, e.key));
  const entry = (e: Model["entities"][0]) => { const ls = m.links.filter((l) => l.from === e.key && m.byKey[l.to].now === e.now), can = answers(e.key), n = countText(counts, e.key);
    return <li key={e.key} className={`entry ${lit.focus === e.key ? "sel" : ""}`}>
      <button type="button" id={`entry-${e.key}`} className="entry-main" aria-pressed={lit.focus === e.key} onClick={() => onPick(e.key)}><Icon name={e.icon} size={20} /><span><strong>{e.label}</strong><small>{e.plain}</small>
        {detail && ls.length > 0 && <small>{ls.map((l) => l.plain).join("; ")}</small>}{detail && <small className="tech">{e.key}, {e.grain}{e.source?.postgres ? `, table ${e.source.postgres}` : ""}</small>}</span></button>
      <span className="entry-can">{can.length ? can.map((x) => <button key={x.key} type="button" onClick={() => onMeasure(x.key)}>{x.label}</button>) : <button type="button" onClick={() => onPick(e.key)}>{say.open}</button>}</span>
      <span className="entry-count num">{n ? <>{n}<small className="unit"> {say.unit[n === "1" ? 0 : 1]}</small></> : (counts?.[e.key] ? <small>{counts[e.key].hidden ? say.hidden : say.noCount}</small> : "")}</span></li>; };
  return <div className="gazetteer">
    <p className="gz-cols" aria-hidden="true">{say.cols.map((x) => <span key={x}>{x}</span>)}</p>
    {ORDER.map((o) => { const es = m.entities.filter((e) => shown(e) && (UNDER[e.group] ?? (partner ? "reach" : "other")) === o); return es.length > 0 && <section key={o} className="gz"><h2>{say.groups[o]}</h2><ul>{es.map(entry)}</ul></section>; })}
    {partner && <p className="gz-only">{say.totals}</p>}
    <Later l={later} say={say} />
  </div>;
}

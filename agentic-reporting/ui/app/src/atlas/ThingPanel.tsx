import { useState } from "react";
import { Icon } from "./Icon";
import { countText, tint, type Ask, type Counts } from "./MapView";
import { TIME, baseMeasure, dimLabel, dimsOf, fitsWith, lc, measuresOf, splitsOf, uses, valueLabel, type Entity, type Model } from "./model";
import { bestDims, dot, fmt, nf, useAsync } from "./util";

/** Everything the page for one thing needs. Buttons whose callback is left out are not shown. */
export type ThingProps = {
  /** The number somebody looked for: it stands first, with its figure. */ first?: string;
  m: Model; k: string; counts: Counts; campaign: string; detail: boolean;
  ask?: Ask; // one question, for the campaign and area in view; left out until those are known
  onPick: (thing: string) => void; onMeasure: (measure: string, split?: string) => void;
  onReport?: (key: string) => void; onCombine?: (thing: string) => void; onMap?: (thing: string) => void; onStartReport?: (thing: string) => void; onHome?: () => void;
};
const NONE = { rows: [] as string[][] };
function Samples({ P: { m, ask }, e, dim }: { P: ThingProps; e: Entity; dim: string }) {
  const by = [baseMeasure(m, e.key), ...m.entities.map((x) => baseMeasure(m, x.key))].find((x) => x && x.nature === "adds" && x.groupBy.includes(dim));
  const s = useAsync(async () => (by && ask ? ask({ kind: "breakdown", dimension: dim, measure: by.key, limit: 200 }) : NONE), [by?.key, dim, ask]), rows = s.data?.rows ?? [];
  if (!rows.length) return null;
  const sum = rows.reduce((t, r) => t + (Number(r[1]) || 0), 0);
  return <span className="samples">{rows.slice(0, 4).map((r) => <span key={r[0]}>{valueLabel(r[0])} <b>{sum ? fmt(Number(r[1]) / sum, "percent") : ""}</b></span>)}{rows.length > 4 && <span className="hint">and {nf.format(rows.length - 4)}{rows.length >= 200 ? " or more" : ""} {rows.length === 5 ? "other" : "others"}</span>}<span className="visually-hidden">, share of {m.dims[dim].label}</span></span>;
}
function MeasureRow({ P, k }: { P: ThingProps; k: string }) {
  const { m, ask, onMeasure } = P, M = m.measures[k], v = useAsync(async () => (ask ? ask({ kind: "value", measure: k }) : NONE), [k, ask]), r = v.data?.rows[0];
  return <li><button type="button" className="measure" onClick={() => onMeasure(k)}><span><strong>{M.label}</strong>{M.plain && <small>{M.plain}</small>}{P.detail && <small className="tech">{M.formula ? `Counted as ${M.formula}. ` : ""}{k}</small>}</span><span className="num">{r ? fmt(r[0] === "" ? null : Number(r[0]), M.format) : ""}</span></button></li>;
}

export function ThingPanel(P: ThingProps) {
  const { m, k, counts, detail, campaign } = P, e = m.byKey[k], [more, setMore] = useState(false), [allD, setAllD] = useState(false), [allS, setAllS] = useState(false);
  if (!e) return <div className="panel-body"><h1>That isn’t on the map</h1><p>It may be hidden for your role.</p>{P.onHome && <button type="button" onClick={P.onHome}>Back to the map</button>}</div>;
  const base = baseMeasure(m, k), lead = P.first && m.measures[P.first]?.entity === k ? P.first : undefined, ms = measuresOf(m, k).filter((x) => x.key !== lead).sort((x, y) => +(y === base) - +(x === base)), soon = Object.values(m.measures).filter((x) => x.entity === k && !x.now), ds = dimsOf(m, k), n = countText(counts, k), links = m.links.filter((l) => l.from === k || l.to === k);
  const split = bestDims(m, splitsOf(m, k), campaign), with_ = fitsWith(m, k);
  const reps = m.reports.filter((r) => uses(r, m, k)), waits = e.fields.filter((f) => !f.now), needs = reps.flatMap((r) => r.sections.filter((s) => s.needs && s.availability !== "now").map((s) => ({ t: s.title, n: s.needs })));
  return <div className="panel-body thing" style={{ ["--c" as any]: `var(--chart-${tint(m, e.group)})` }}>
    {lead && <ul className="measures looked-for"><MeasureRow P={P} k={lead} /></ul>}
    <header className="thing-head"><span className="pin big"><Icon name={e.icon} size={26} /></span><div><h1>{e.label}</h1><p>{dot(e.plain)}</p></div></header>
    {e.now ? <p className="thing-count">{n ? <><b>{n}</b> recorded so far{e.hasTime ? "" : ". These have no dates"}.</> : counts?.[k]?.hidden ? "The number is hidden for your role." : ""}</p> : <p className="msg"><strong>Not connected yet.</strong> Campaigns record this, but this data does not include it.</p>}
    {detail && <dl className="techlist"><dt>Key</dt><dd>{e.key}</dd><dt>One row is</dt><dd>{e.grain}</dd><dt>Source</dt><dd>{Object.entries(e.source).filter(([, v]) => v).map(([a, v]) => `${a}: ${v}`).join("; ") || "not given"}</dd><dt>Has</dt><dd>{[e.hasTime && "dates", e.hasLocation && "map positions"].filter(Boolean).join(", ") || "neither dates nor map positions"}</dd><dt>Joins</dt><dd>{links.map((l) => `${l.from} ${l.type.replace(/_/g, " ")} ${l.to}`).join("; ") || "none in the catalogue"}</dd></dl>}
    {e.now && <div className="act">
      {with_.length > 0 && P.onCombine && <button type="button" className="primary" onClick={() => P.onCombine!(k)}>Combine with something else</button>}
      {base && P.onStartReport ? <button type="button" onClick={() => P.onStartReport!(k)}>Make a report from this</button> : null}
      {e.hasLocation && P.onMap && <button type="button" onClick={() => P.onMap!(k)}>See them on a map</button>}
    </div>}
    {!e.now && e.fields.length > 0 && <section><h2>What it would record</h2><dl className="fields">{e.fields.map((f) => <div key={f.key}><dt>{f.label}{detail && <span className="tech"> {f.key}, {f.type}</span>}</dt><dd>{f.sensitive ? <em>Would not be shown: may contain personal details.</em> : f.plain && dot(f.plain)}</dd></div>)}</dl></section>}
    {!e.now && soon.length > 0 && <section><h2>What it could tell you</h2><ul className="waits">{soon.map((x) => <li key={x.key}><strong>{x.label}</strong> {x.plain && dot(x.plain)}</li>)}</ul></section>}
    {ms.length > 0 && <section><h2>What it can tell you</h2><ul className="measures">{(more ? ms : ms.slice(0, 5)).map((x) => <MeasureRow key={x.key} P={P} k={x.key} />)}</ul>{ms.length > 5 && <button type="button" className="quiet" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show all ${ms.length}`}</button>}</section>}
    {!ms.length && e.now && <p>Nothing is counted here directly. Use it to split other things, such as {with_.slice(0, 2).map((x) => lc(m.byKey[x].label)).join(" or ")}.</p>}
    {ds.length > 0 && <section><h2>What is recorded about each one</h2><dl className="fields">{(allD ? ds : ds.slice(0, 6)).map((d) => <div key={d.key}><dt>{d.label}{detail && <span className="tech"> {d.key}, {d.type}</span>}</dt><dd>{d.plain && <span>{dot(d.plain)} </span>}{d.sensitive ? <em>Not shown: may contain personal details.</em> : <Samples P={P} e={e} dim={d.key} />}</dd></div>)}</dl>{ds.length > 6 && <button type="button" className="quiet" onClick={() => setAllD(!allD)}>{allD ? "Show fewer" : `Show all ${ds.length}`}</button>}</section>}
    {split.length > 0 && base && <section><h2>What you can split it by</h2><ul className="chips">{e.hasTime && <li><button type="button" onClick={() => P.onMeasure(base.key, TIME)}>Time</button></li>}{(allS ? split : split.slice(0, 9)).map((d) => <li key={d}><button type="button" onClick={() => P.onMeasure(base.key, d)}>{dimLabel(m, d)}</button></li>)}{split.length > 9 && <li><button type="button" className="quiet plainlink" onClick={() => setAllS(!allS)}>{allS ? "Show fewer" : `${split.length - 9} more`}</button></li>}</ul></section>}
    {links.length > 0 && <section><h2>What it connects to</h2><ul className="links">{links.map((l) => { const o = l.from === k ? l.to : l.from; return <li key={l.from + l.to}><button type="button" onClick={() => P.onPick(o)}>{m.byKey[o].label}</button><span>{l.plain}</span></li>; })}</ul></section>}
    <section><h2>{e.now ? "Reports that use it" : "Reports waiting for it"}</h2>{reps.length ? <ul className="reports">{reps.map((r) => <li key={r.key}><button type="button" onClick={() => P.onReport?.(r.key)}><strong>{r.title}</strong><span>{r.answers}</span></button></li>)}</ul> : <p>{e.now ? "No ready report uses this yet." : "No report in the catalogue names it."}</p>}</section>
    {e.now && (waits.length > 0 || soon.length > 0 || needs.length > 0) && <section><h2>Not available yet</h2><ul className="waits">{waits.map((f) => <li key={f.key}><strong>{f.label}</strong> {f.sensitive ? "May contain personal details, so it is not offered." : "Recorded, but not set up for reports."}{detail && <span className="tech"> {f.key}, {f.type}</span>}</li>)}{soon.map((x) => <li key={x.key}><strong>{x.label}</strong> Not connected yet.</li>)}{needs.map((x, i) => <li key={i}><strong>{x.t}</strong> {x.n}</li>)}</ul></section>}
  </div>;
}

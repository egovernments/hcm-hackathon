/* A ready-made report as a card: what it found, in one sentence, and one picture of it. Every figure is asked the way the report itself asks for it, inside the same limits. */
import { named } from "./names.mjs";
import { lowEnd, partsFor, PLACES } from "./cardParts.ts";
import { reasonName } from "./frame/words.mjs";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cap, dLabel, extrasFor, fmt, human, isCoverage, low, mLabel, usePack, useSection } from "./lib";
import { useApp, useScoped } from "./store";
import { words } from "./reports.words";
import { lang } from "./guide/store.ts";
import * as g from "./guide/store.ts";
import { dLabel as gDim, mLabel as gMeas } from "./guide/ask.ts";
import type { Data, Measure, Report, Section, Spec } from "./types";

const ROWS = 3, NONE = { kind: undefined } as const;
const MEANS: Record<string, [string, string]> = { no_stock: ["People missed because stock ran out", "Personnes manquées faute de stock"] };
/** In French the names come from Home's list, and numbers are written the French way: 89,6 %, 1 457. */
const frm = () => lang.value === "fr", num = (x: string) => frm() ? x.replace(/,(?=\d{3})/g, "\u202f").replace(/(\d)\.(\d)/g, "$1,$2").replace(/(\d)%/g, "$1\u00a0%") : x;
const FR: Record<string, string> = { not_treated: "Personnes non traitées", facilities_out_of_stock: "Centres en rupture de stock", dropoff_1_to_2: "Perte entre les cycles 1 et 2", dropoff_1_to_3: "Perte entre les cycles 1 et 3" };
const nameOf = (pack: any, k: string) => { const c = g.ctx.value; return frm() && FR[k] ? FR[k] : frm() && c ? gMeas(c, { key: k, label: mLabel(pack, k) }) : mLabel(pack, k); }, placeOf = (pack: any, k: string) => { const c = g.ctx.value; return frm() && c ? gDim(c, { key: k, label: dLabel(pack, k) }).replace(/ \(.*/, "") : low(dLabel(pack, k)); };
type Found = { said: string[]; rows: { name: string; v: number; shown: string }[]; caption: string; target: boolean; max: number };
/** Whole percentages, as on Home; the report itself has the decimals. Under 1% the decimal stays, or it would read as nothing. */
const brief = (v: unknown, m?: Measure) => num(m?.format === "percent" && typeof v === "number" && (v === 0 || Math.abs(v) >= .01) ? `${Math.round(v * 100)}%` : fmt(v, m));
/** The stock levels are numbered to keep their order; on a card the name is enough. */
const nameIn = (dim: string, x: string) => reasonName(x, lang.value) ?? human(dim === "stock_level" ? x.replace(/^\d+\s+/, "") : x);
function useFound(spec: Spec, on: boolean, large = false): { found: Found | null; busy: boolean } {
  const pack = usePack(), app = useApp(), t = words();
  const mini = useMemo(() => ({ ...spec, sections: partsFor(spec, app.role, (k) => isCoverage(pack, k), large) }), [spec, app.role, pack, large]), [idle] = useState(() => ({ ...spec, sections: [] as Section[] }));
  const scoped = useScoped(app, on ? mini : idle), part = (id: string) => { const s = scoped && !scoped.pending ? scoped.spec.sections.find((x) => x.id === id) : undefined; return s && !s.hidden ? s : undefined; }, k = part("k"), c = part("c");
  const kd = useSection(k?.query ?? NONE, [], !!k, false, k ? extrasFor(pack, k) : []), cd = useSection(c?.query ?? NONE, [], !!c, false, []);
  const busy = on && mini.sections.length > 0 && (!scoped || scoped.pending || (!!k && kd.loading) || (!!c && cd.loading));
  if (busy || !on) return { found: null, busy: busy || !on };
  const partner = app.role === "partner", out: Found = { said: [], rows: [], caption: "", target: false, max: 1 };
  if (k && kd.result?.ok) {
    const d = kd.result as Data, row = d.rows[0] ?? [], at = (x: string) => row[d.columns.findIndex((y) => y.key === x)], v = at(k.query.measure!), cov = isCoverage(pack, k.query.measure!);
    if (typeof v === "number") { const shown = brief(v, pack.measures.get(k.query.measure!)), area = large ? app.me?.area?.label : ""; out.said.push(cov && /^(target_achievement|net_coverage)$/.test(k.query.measure!) ? area && !/^all areas$/i.test(area) ? t.reachedBy(area, shown) : t.reached(shown) : t.one(frm() ? nameOf(pack, k.query.measure!) : named(k.title), shown)); }
  }
  if (c && cd.result?.ok) {
    const d = cd.result as Data, m = pack.measures.get(c.query.measure!), i = d.columns.findIndex((x) => x.key === c.query.measure), cov = isCoverage(pack, c.query.measure!), dim = c.query.dimension!, all = d.rows.map((r) => ({ name: r[0] == null || r[0] === "(none)" ? "" : nameIn(dim, String(r[0])), v: r[i] }));
    // One value that isn't there, for partners, and there is no picture at all: a gap would point at the place.
    const down = lowEnd(c.query, m?.good), gap = all.some((r) => typeof r.v !== "number"), ok = all.filter((r): r is { name: string; v: number } => typeof r.v === "number" && !!r.name && (cov || down || r.v > 0));
    if (i >= 0 && all.length > 1 && ok.length > 0 && !(partner && gap)) {
      const name = MEANS[c.query.measure!]?.[+(lang.value === "fr")] ?? nameOf(pack, c.query.measure!), cycles = dim === "cycle", sorted = cycles ? ok : [...ok].sort((a, b) => (down ? a.v - b.v : b.v - a.v)), few = sorted.slice(0, ROWS), what = placeOf(pack, dim), end = cycles ? [...ok].sort((a, b) => (down ? a.v - b.v : b.v - a.v))[0] : sorted[0];
      out.rows = few.map((r) => ({ ...r, shown: brief(r.v, m) })); out.target = cov; /* The lowest are drawn against the whole, or three short bars would look full. */ out.max = Math.max(cov || (down && m?.format === "percent") ? 1 : 0, ...(down ? ok : few).map((r) => r.v)) || 1;
      out.caption = sorted.length > few.length ? (down ? t.lowOf : t.topOf)(name, few.length, sorted.length, what) : t.by(name, what);
      if ((m?.format === "percent" ? cov || down : down || end.v > 0) && ok.filter((r) => r.v === end.v).length === 1 && /* the same rounded figure twice says nothing */ (cycles || !out.said[0]?.includes(` ${brief(end.v, m)}`)) && (!k || k.query.measure === c.query.measure || dim === "outcome")) out.said.push((m?.format === "percent" ? down ? t.lowest : t.highest : down ? t.fewest : cycles || PLACES.includes(dim) ? t.most : t.often)(end.name, brief(end.v, m)));
      // Fewer than the fewest: places with nothing at all are not in the list.
      const none = down && !partner && PLACES.includes(dim) ? (d.silent?.length ?? 0) + all.filter((r) => typeof r.v !== "number").length : 0; if (none) out.said.push(t.silent(none));
    }
  }
  return { found: out.said.length || out.rows.length ? out : null, busy: false };
}
export function Bars({ f }: { f: Found }) {
  const t = words();
  return <figure className="rc-pic"><figcaption>{f.caption}{f.target && <span className="rc-key"><i />{t.target}</span>}</figcaption><ul data-target={f.target || undefined}>{f.rows.map((r) => <li key={r.name}><span className="rc-name">{r.name}</span><span className="rc-track" style={{ "--goal": `${100 / f.max}%` } as any}><i style={{ width: `${Math.max(0, r.v) / f.max * 100}%` }} /></span><b>{r.shown}</b></li>)}</ul></figure>;
}
const Read = ({ to, className, children }: { to: string | (() => void); className: string; children: ReactNode }) => typeof to === "string" ? <a className={className} href={to}>{children}</a> : <button className={className} onClick={to}>{children}</button>;
/** `large` is the one people need most: one row with its finding, first on the page, with the page's main button. */
export function ReportCard({ r, spec, large, foot, note, onOpen, read, last3, reads }: { /** It opens on the last three days. */ last3?: boolean; /** For people who mostly read: every card leads to the page first. */ reads?: boolean; r: Report; spec: Spec; large?: boolean; foot?: ReactNode; note?: string; onOpen: () => void; /** The reading page: its address, or what opens it. */ read?: string | (() => void) }) {
  const el = useRef<HTMLLIElement>(null), [near, setNear] = useState(!!large), { found: f, busy } = useFound(spec, near, large), t = words();
  useEffect(() => { if (near || !el.current) return; const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setNear(true); o.disconnect(); } }, { rootMargin: "200px" }); o.observe(el.current); return () => o.disconnect(); }, [near]);
  const pic = busy ? <div className="rc-wait" aria-hidden="true"><i /><i /><i /><i /></div> : f && f.rows.length > 0 ? <Bars f={f} /> : null, said = !!f?.said.length, change = <button className="rc-change rl-open" onClick={onOpen}>{t.change}<span className="visually-hidden">: {r.title}</span></button>, head = read && (large || reads) ? <Read to={read} className="rc-name1">{r.title}</Read> : <button className="rl-open" onClick={onOpen}>{r.title}</button>;
  if (large) return <li className="rc rc-large" ref={el}><div className="rc-say"><h2>{head}</h2>{busy ? <div className="rc-wait" aria-hidden="true"><i /></div> : <p className="rc-found">{said ? f!.said.join(" ") : r.answers}</p>}</div>
      <p className="rc-acts">{read ? <>{change}<Read to={read} className="btn primary">{t.read}</Read></> : <button className="btn primary" onClick={onOpen}>{t.open}</button>}</p></li>;
  return <li className="rc" ref={el}><h3>{head}</h3><p className={said ? "rc-found" : "rc-ask"}>{said ? (last3 ? t.last3 : "") + cap(f!.said.join(" ")) : r.answers}</p>{said && !pic && <p className="rc-ask">{r.answers}</p>}{pic}{reads && read && <p className="rc-acts"><Read to={read} className="btn">{t.read}</Read>{change}</p>}{(note || foot) && <div className="rc-foot">{note && <small>{note}</small>}{foot}</div>}</li>;
}

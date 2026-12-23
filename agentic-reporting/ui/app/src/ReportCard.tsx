/* A ready-made report as a card: what it found, in one sentence, and one picture of it. Every figure is asked the way the report itself asks for it, inside the same limits. */
import { named } from "./names.mjs";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cap, dLabel, extrasFor, fmt, human, isCoverage, isRatio, low, mLabel, ratioOf, usePack, useSection } from "./lib";
import { useApp, useScoped } from "./store";
import { words } from "./reports.words";
import { band, recordsIn } from "./lib";
import "./frame/map.css";
import { areasSvg } from "./frame/map.mjs";
import { lang } from "./guide/store.ts";
import * as g from "./guide/store.ts";
import { dLabel as gDim, mLabel as gMeas } from "./guide/ask.ts";
import type { Data, Report, Section, Spec } from "./types";

const PLACES = ["state", "lga", "ward", "facility", "community"], SPLITS = [...PLACES, "cycle", "outcome", "symptom", "stock_level", "issue_theme", "quality_issue", "referral_reason"], ROWS = 3, NONE = { kind: undefined } as const;
/** Changes and middle values don't read as bars from zero, and nothing here is about single people. */
const odd = (k = "") => /change|median|diff|distributor/.test(k);
export const pair = (q: Section["query"]) => q.measure + "|" + q.dimension;
/** `taken`: the picture the large card already shows. */
/** The two parts a card shows: the report's first figure and its first split. The split goes one step inside the reader's own area, where their own area would be a single bar. */
export function partsFor(spec: Spec, role: string, coverage: (k: string) => boolean, taken = "", large = false): Section[] {
  const partner = role === "partner", ok = (s: Section) => !(partner && s.internalOnly) && !s.hidden && !s.data && !!s.query.measure && !odd(s.query.measure) && (!partner || coverage(s.query.measure));
  const kpi = spec.sections.find((s) => s.show === "kpi" && s.query.kind === "value" && !s.sentence && ok(s)), splits = spec.sections.filter((s) => s.query.kind === "breakdown" && !s.query.by && SPLITS.includes(s.query.dimension ?? "") && ok(s));
  const same = splits.filter((s) => kpi && s.query.measure === kpi.query.measure);
  const cut = same.find((s) => pair(s.query) !== taken) ?? splits.find((s) => s.show === "bar" && pair(s.query) !== taken) ?? splits[0], step: Record<string, string> = role === "national" ? (large ? {} : { lga: "state" }) : role === "district" ? { lga: "ward" } : role === "supervisor" ? { lga: "facility", ward: "facility" } : {};
  const dim = cut && step[cut.query.dimension!];
  return [kpi && { ...kpi, id: "k" }, cut && { ...cut, id: "c", query: { ...cut.query, ...(dim ? { dimension: dim } : {}), measures: undefined, limit: 200 } }].filter(Boolean) as Section[];
}
const MEANS: Record<string, [string, string]> = { no_stock: ["People missed because stock ran out", "Personnes manquées faute de stock"] };
/** In French the names come from Home's list, and numbers are written the French way: 89,6 %, 1 457. */
const frm = () => lang.value === "fr", num = (x: string) => frm() ? x.replace(/,(?=\d{3})/g, "\u202f").replace(/(\d)\.(\d)/g, "$1,$2").replace(/(\d)%/g, "$1\u00a0%") : x;
const FR: Record<string, string> = { not_treated: "Personnes non traitées", facilities_out_of_stock: "Centres en rupture de stock", dropoff_1_to_2: "Perte entre les cycles 1 et 2", dropoff_1_to_3: "Perte entre les cycles 1 et 3" };
const nameOf = (pack: any, k: string) => { const c = g.ctx.value; return frm() && FR[k] ? FR[k] : frm() && c ? gMeas(c, { key: k, label: mLabel(pack, k) }) : mLabel(pack, k); }, placeOf = (pack: any, k: string) => { const c = g.ctx.value; return frm() && c ? gDim(c, { key: k, label: dLabel(pack, k) }).replace(/ \(.*/, "") : low(dLabel(pack, k)); };
type Found = { big?: string; of?: string; said: string[]; rows: { name: string; v: number; shown: string }[]; places?: { dim: string; list: { name: string; key: string; shown: string; status?: string }[] }; caption: string; target: boolean; max: number };
function useFound(spec: Spec, on: boolean, taken?: string, rows = ROWS): { found: Found | null; busy: boolean } {
  const pack = usePack(), app = useApp(), t = words();
  const mini = useMemo(() => ({ ...spec, sections: partsFor(spec, app.role, (k) => isCoverage(pack, k), taken, rows > ROWS) }), [spec, app.role, pack, taken]), [idle] = useState(() => ({ ...spec, sections: [] as Section[] }));
  const scoped = useScoped(app, on ? mini : idle), part = (id: string) => { const s = scoped && !scoped.pending ? scoped.spec.sections.find((x) => x.id === id) : undefined; return s && !s.hidden ? s : undefined; }, k = part("k"), c = part("c");
  const kd = useSection(k?.query ?? NONE, [], !!k, false, k ? extrasFor(pack, k) : []), cd = useSection(c?.query ?? NONE, [], !!c, false, c && rows > ROWS ? extrasFor(pack, c) : []);
  const busy = on && mini.sections.length > 0 && (!scoped || scoped.pending || (!!k && kd.loading) || (!!c && cd.loading));
  if (busy || !on) return { found: null, busy: busy || !on };
  const partner = app.role === "partner", out: Found = { said: [], rows: [], caption: "", target: false, max: 1 };
  if (k && kd.result?.ok) {
    const d = kd.result as Data, row = d.rows[0] ?? [], at = (x: string) => row[d.columns.findIndex((y) => y.key === x)], v = at(k.query.measure!), r = ratioOf(pack, k.query.measure), cov = isCoverage(pack, k.query.measure!);
    if (typeof v === "number") { const shown = num(fmt(v, pack.measures.get(k.query.measure!))); out.big = shown; out.said.push(cov && /^(target_achievement|net_coverage)$/.test(k.query.measure!) ? t.reached(shown) : t.one(frm() ? nameOf(pack, k.query.measure!) : named(k.title), shown)); if (!partner && r && isRatio(v, at(r.top), at(r.bottom))) out.of = t.of(num(fmt(at(r.top))), num(fmt(at(r.bottom)))); }
  }
  if (c && cd.result?.ok) {
    const d = cd.result as Data, m = pack.measures.get(c.query.measure!), i = d.columns.findIndex((x) => x.key === c.query.measure), cov = isCoverage(pack, c.query.measure!), dim = c.query.dimension!, all = d.rows.map((r) => ({ name: r[0] == null || r[0] === "(none)" ? "" : human(String(r[0])), v: r[i] }));
    // One value that isn't there, for partners, and there is no picture at all: a gap would point at the place.
    const gap = all.some((r) => typeof r.v !== "number"), ok = all.filter((r): r is { name: string; v: number } => typeof r.v === "number" && !!r.name && (cov || r.v > 0));
    if (i >= 0 && all.length > 1 && ok.length > 0 && !(partner && gap)) {
      const name = MEANS[c.query.measure!]?.[+(lang.value === "fr")] ?? nameOf(pack, c.query.measure!), cycles = dim === "cycle", sorted = cycles ? ok : [...ok].sort((a, b) => (cov ? a.v - b.v : b.v - a.v)), few = sorted.slice(0, rows), what = placeOf(pack, dim), end = cycles ? [...ok].sort((a, b) => (cov ? a.v - b.v : b.v - a.v))[0] : sorted[0];
      if (rows > ROWS && cov && !partner && PLACES.includes(dim)) out.places = { dim, list: d.rows.filter((r) => r[0] != null && r[0] !== "(none)").map((r) => ({ key: String(r[0]), name: human(String(r[0])), shown: typeof r[i] === "number" ? num(fmt(r[i], m)) : "", status: band(r[i] as number | null, recordsIn(d, r), pack.highLine) })) };
      out.rows = few.map((r) => ({ ...r, shown: num(fmt(r.v, m)) })); out.target = cov; out.max = Math.max(cov ? 1 : 0, ...few.map((r) => r.v)) || 1;
      out.caption = sorted.length > few.length ? (cov ? t.lowOf : t.topOf)(name, few.length, sorted.length, what) : t.by(name, what);
      if ((m?.format === "percent" ? cov : end.v > 0) && ok.filter((r) => r.v === end.v).length === 1 && (!k || k.query.measure === c.query.measure || dim === "outcome")) out.said.push((cov ? t.lowest : cycles || PLACES.includes(dim) ? t.most : t.often)(end.name, num(fmt(end.v, m))));
    }
  }
  return { found: out.said.length || out.rows.length ? out : null, busy: false };
}
export function Bars({ f }: { f: Found }) {
  const t = words();
  return <figure className="rc-pic"><figcaption>{f.caption}{f.target && <span className="rc-key"><i />{t.target}</span>}</figcaption><ul data-target={f.target || undefined}>{f.rows.map((r) => <li key={r.name}><span className="rc-name">{r.name}</span><span className="rc-track" style={{ "--goal": `${100 / f.max}%` } as any}><i style={{ width: `${Math.max(0, r.v) / f.max * 100}%` }} /></span><b>{r.shown}</b></li>)}</ul></figure>;
}
/** The same map as on Home and the reading pages, for people who may see where places are. No positions: the bars stay. */
function AreaMap({ f, read }: { f: Found; read?: string }) {
  const box = useRef<HTMLElement>(null), [W, setW] = useState(0), t = words(), c = g.ctx.value, at = (k: string) => c?.m.places[f.places!.dim]?.[k], list = f.places!.list.filter((p) => at(p.key)?.at), up = PLACES[PLACES.indexOf(f.places!.dim) - 1];
  useEffect(() => { const e = box.current; if (!e) return; const o = new ResizeObserver(() => setW(Math.round(e.clientWidth))); o.observe(e); return () => o.disconnect(); }, []);
  if (list.length < 2 || list.length > 12) return <Bars f={f} />;
  const [base, q = ""] = (read ?? "").split("?"), href = (k: string) => { const own = at(k)?.in ?? {}, path = [...PLACES.slice(0, PLACES.indexOf(f.places!.dim)).map((d) => own[d]).filter(Boolean), k].map(encodeURIComponent).join("/"); return read ? `${base}?${q ? q + "&" : ""}place=${path}` : "#/reports"; };
  return <figure className="rc-map" ref={box as any}><figcaption>{f.caption.split(":")[0]}</figcaption><div dangerouslySetInnerHTML={{ __html: W ? areasSvg({ width: W, title: f.caption, places: list.map((p) => ({ name: p.name, group: at(p.key)?.in?.[up], at: at(p.key)!.at as [number, number], status: p.status, value: p.shown || t.none_, href: href(p.key) })) }) : "" }} /><small>{t.map}</small></figure>;
}
const Read = ({ to, className, children }: { to: string | (() => void); className: string; children: ReactNode }) => typeof to === "string" ? <a className={className} href={to}>{children}</a> : <button className={className} onClick={to}>{children}</button>;
/** `large` is the one people need most: its figure stands on its own and it has the page's main button. */
export function ReportCard({ r, spec, large, foot, note, taken, onOpen, read, page, last3, reads }: { /** It opens on the last three days. */ last3?: boolean; /** For people who mostly read: every card leads to the page first. */ reads?: boolean;  taken?: string; /** The reading page the map's places lead to. */ page?: string; r: Report; spec: Spec; large?: boolean; foot?: ReactNode; note?: string; onOpen: () => void; /** The reading page: its address, or what opens it. */ read?: string | (() => void) }) {
  const el = useRef<HTMLLIElement>(null), [near, setNear] = useState(!!large), { found: f, busy } = useFound(spec, near, taken, large ? 6 : ROWS), t = words();
  useEffect(() => { if (near || !el.current) return; const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setNear(true); o.disconnect(); } }, { rootMargin: "200px" }); o.observe(el.current); return () => o.disconnect(); }, [near]);
  const pic = busy ? <div className="rc-wait" aria-hidden="true"><i /><i /><i /><i /></div> : f && f.rows.length > 0 ? large && f.places ? <AreaMap f={f} read={page} /> : <Bars f={f} /> : null, change = <button className="rc-change rl-open" onClick={onOpen}>{t.change}<span className="visually-hidden">: {r.title}</span></button>, head = read && (large || reads) ? <Read to={read} className="rc-name1">{r.title}</Read> : <button className="rl-open" onClick={onOpen}>{r.title}</button>;
  if (large) return <li className="rc rc-large" ref={el}><div className="rc-say"><h2>{head}</h2><p className="rc-ask">{r.answers}</p>
      {busy ? <div className="rc-wait" aria-hidden="true"><i /><i /></div> : f?.said.length && <><p className="rc-big">{f.big && <b>{f.big}</b>}<span>{f.big ? f.said[0].replace(f.big, "").replace(/^:?\s*/, "").replace(/^./, (x) => x.toLowerCase()) : f.said[0]}{f.of && <small>{f.of}</small>}</span></p>{f.said[1] && <p className="rc-found">{f.said[1]}</p>}</>}
      <p className="rc-acts">{read ? <><Read to={read} className="btn primary">{t.read}</Read>{change}</> : <button className="btn primary" onClick={onOpen}>{t.open}</button>}</p></div>{pic}</li>;
  return <li className="rc" ref={el}><h3>{head}</h3><p className={f?.said.length ? "rc-found" : "rc-ask"}>{f?.said.length ? (last3 ? t.last3 : "") + cap(f.said.join(" ")) : r.answers}</p>{f?.said.length && !pic && <p className="rc-ask">{r.answers}</p>}{pic}{reads && read && <p className="rc-acts"><Read to={read} className="btn">{t.read}</Read>{change}</p>}{(note || foot) && <div className="rc-foot">{note && <small>{note}</small>}{foot}</div>}</li>;
}

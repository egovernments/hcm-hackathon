import { named } from "./names.mjs";
import { saying } from "./dates";
import { Component, memo, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Body, MAP_H, MAP_MIN, MapRoom, Paper, scopeLine, type Focus } from "./Blocks";
import { areaOf, closedWords, day, extrasFor, filterWords, forAudience, limitsOf, low, periodWords, unwritten, usePack, useSection } from "./lib";
import { useCounted } from "./counted";
import { type Covers, useApp } from "./store";
import { Grip } from "./icons";
import { Tools, type Hand } from "./edit/Tools";
import { TypeHere } from "./edit/TypeHere";
import { whoReads } from "./edit/typed";
import { DRAFTED, isDrafted } from "./superset/plain";
import type { Query, Section, Spec } from "./types";

export const GEO = { portrait: { w: 794, h: 1123 }, landscape: { w: 1123, h: 794 } };
const TOP = 58, BOTTOM = 62;
type Plan = { gap: Record<string, number>; splits: Record<string, number[]>; breaks: Record<string, { after: number; h: number }[]>; pages: number; /** Maps drawn lower, to fit the page they start on. */ map: Record<string, number>; };
const EMPTY: Plan = { gap: {}, splits: {}, breaks: {}, pages: 1, map: {} };

export type PageProps = {
  spec: Spec; scoped?: Spec | null; covers?: Covers | null; mode: "edit" | "view" | "thumb"; scale?: number; selected?: string | null; sheetGap?: number; dropping?: boolean; /** As it goes out: parts nobody has written yet are left out. */ final?: boolean; phone?: number; /** The role's limits for the newest change are still being worked in, so what shows is the last answer. */ waiting?: boolean;
  onSelect?: (id: string | null, f?: Focus) => void; onPatch?: (id: string, p: Partial<Section>) => void; onQuery?: (id: string, q: Query) => void; /** Puts back the limits a map took off. */ onPutBack?: (id: string) => void;
  /** The text being typed on the page: "title", "subtitle", "PART.title", "PART.note" or "PART.text". */ typing?: string | null; onType?: (place: string | null) => void; onText?: (place: string, text: string) => string | null; say?: (m: string) => void; hand?: Hand;
  /** `now`: by its handle, so it moves at once. */ onGrab?: (id: string, e: React.PointerEvent, now?: boolean) => void; /** What an empty page offers. */ blank?: ReactNode; onKeyMove?: (id: string, d: -1 | 1) => void; onPages?: (n: number) => void;
};

/* The report exactly as A4 pages. Blocks are laid out in one column; this works out where each page ends,
   pushes blocks that would be cut, and breaks tables between rows with the header repeated. */
/** No area for the whole report, but some of its parts are about fewer places, as a dashboard filter on a few charts makes them. */
const PLACE = ["country", "state", "lga", "ward", "facility", "community"], limited = (spec: Spec) => spec.sections.some((s) => s.query?.filters?.some((f) => PLACE.includes(f.dimension) && f.dimension !== "country")) || !!(spec.draft as any)?.area?.parts?.length;
export function Page({ spec, scoped, covers, mode, scale = 1, selected, sheetGap = 30, dropping, final, phone = 0, waiting, ...on }: PageProps) {
  const app = useApp(), area = app.me?.area && app.me.area.code !== "*" ? app.me.area.label : "", picked = areaOf(spec.filters).at(-1);
  const pack = usePack(), geo = phone ? { w: phone, h: 1e6 } : GEO[spec.orientation ?? "portrait"];
  const run = scoped ?? spec;
  const aud = useMemo(() => forAudience({ ...run, sections: spec.audience === "partner" && !dropping ? run.sections.filter((s) => !s.hidden || s.hidden === "wait") : run.sections, audience: dropping ? "internal" : spec.audience }), [run, spec.audience, dropping]);
  const drawn = useCounted(aud.sections, run.filters, pack, spec.audience === "partner" || app.me?.role === "partner");
  const going = useMemo(() => new Set(dropping ? forAudience({ ...run, audience: "partner" }).droppedSections.map((s) => s.id) : []), [run, dropping]);
  const plain = useMemo(() => new Map(spec.sections.map((s) => [s.id, s])), [spec]);
  const flow = useRef<HTMLDivElement>(null), [plan, setPlan] = useState<Plan>(EMPTY);
  const [inView, setInView] = useState(mode !== "thumb"), root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (inView || !root.current) return;
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setInView(true); o.disconnect(); } }, { rootMargin: "300px" });
    o.observe(root.current); return () => o.disconnect();
  }, [inView]);

  const G = sheetGap, H = geo.h, tries = useRef({ t: 0, n: 0 });
  const compute = () => {
    const el = flow.current; if (!el) return;
    const next: Plan = { gap: {}, splits: {}, breaks: {}, pages: 1, map: {} };
    const start = (p: number) => p * (H + G) + TOP, end = (p: number) => p * (H + G) + H - BOTTOM;
    const laid: { id: string; p: number; y: number; h: number; map: number }[] = [];
    let p = 0, y = TOP + (el.querySelector<HTMLElement>(".doc-head")?.offsetHeight ?? 0);
    for (const row of el.querySelectorAll<HTMLElement>(":scope > .row")) {
      const id = row.dataset.row!, table = row.querySelector<HTMLTableElement>("table[data-chunk]");
      const spacer = row.querySelector<HTMLElement>(":scope > .pg-gap"), inner = row.querySelector<HTMLElement>(":scope > .row-in")!;
      void spacer;
      if (!table) {
        const svg = phone ? null : inner.querySelector<SVGElement>("figure.map > svg"), rest = svg ? inner.offsetHeight - Number(svg.getAttribute("height")) : 0; let h = svg ? rest + MAP_H : inner.offsetHeight;
        // A map that would jump to the next page and leave this one half empty is drawn lower instead, as long as it stays readable.
        if (svg && y + h - 18 > end(p)) { const room = Math.floor((end(p) - y + 18 - rest) / 10) * 10; if (room >= MAP_MIN) { next.map[id] = room; h = rest + room; } }
        if (y + h - 18 > end(p) && y > start(p) + 4) { p++; next.gap[id] = start(p) - y; y = start(p); }
        laid.push({ id, p, y, h, map: svg ? h - rest : 0 });
        y += h; while (y - 18 > end(p) && h > end(0) - start(0)) p++; continue;
      }
      const tables = [...row.querySelectorAll<HTMLTableElement>("table[data-chunk]")], head = table.tHead!.offsetHeight;
      const rows = tables.flatMap((t) => [...t.tBodies[0].rows].map((r) => r.offsetHeight));
      const brk = [...row.querySelectorAll<HTMLElement>(".pg-break")].reduce((a, b) => a + b.offsetHeight, 0);
      const all = inner.offsetHeight - brk, body = rows.reduce((a, b) => a + b, 0) + head * tables.length;
      const sec = table.closest(".sec")!; const pre = table.getBoundingClientRect().top - sec.getBoundingClientRect().top;
      const before = Math.round(pre / scale), after = all - body - before;
      // A short table stays in one piece with its note. In a long one the last row keeps the note company, so no note runs into the foot of the page.
      // But never at the price of a page a third empty.
      const tail = after - 18, whole = rows.length <= 6 && end(p) - y < (end(0) - start(0)) / 3, need = before + head + (whole ? rows : rows.slice(0, 3)).reduce((a, b) => a + b, 0) + (whole || rows.length <= 3 ? tail : 0);
      if (y + need > end(p) && y > start(p) + 4) { p++; next.gap[id] = start(p) - y; y = start(p); }
      y += before + head; const splits: number[] = [], breaks: Plan["breaks"][string] = []; let c = 0;
      rows.forEach((r, i) => {
        if (y + r + (i === rows.length - 1 ? tail : 0) > end(p) && c > 0) { splits.push(c); const s = start(p + 1); breaks.push({ after: i, h: s - y }); p++; y = s + head; c = 0; }
        y += r; c++;
      });
      splits.push(c); y += after;
      laid.push({ id, p, y: -1, h: 0, map: 0 });
      if (splits.length > 1) { next.splits[id] = splits; next.breaks[id] = breaks; }
    }
    // A last page with only a few lines on it: draw the map on the page before a little lower, so they fit under it.
    const last = laid.filter((x) => x.p === p), map = laid.findLast((x) => x.p === p - 1 && x.map), foot = laid.findLast((x) => x.p === p - 1), tailH = last.reduce((a, x) => a + x.h, 0);
    if (map && foot && foot.y >= 0 && last.length && next.gap[last[0].id] && last.every((x) => x.y >= 0 && !x.map) && tailH < (end(0) - start(0)) / 4) {
      const less = Math.ceil(Math.max(0, foot.y + foot.h + tailH - 18 - end(p - 1)) / 10) * 10;
      if (map.map - less >= MAP_MIN) { next.map[map.id] = map.map - less; delete next.gap[last[0].id]; p--; }
    }
    next.pages = p + 1;
    // Settles in a pass or two. The limit only guards against a layout that never would.
    const now = performance.now(); if (now - tries.current.t > 400) tries.current = { t: now, n: 0 };
    if (JSON.stringify(plan) !== JSON.stringify(next) && tries.current.n++ < 20) setPlan(next);
  };
  useLayoutEffect(compute);
  useEffect(() => {
    if (!flow.current) return; const o = new ResizeObserver(() => compute()); flow.current.querySelectorAll(".row-in,.doc-head").forEach((e) => o.observe(e));
    document.fonts?.ready.then(compute); return () => o.disconnect();
  });
  useEffect(() => { on.onPages?.(phone ? 0 : plan.pages); }, [plan.pages]);

  // Key numbers that follow each other share a row, as they do in real reports.
  const rows: { id: string; kpi: boolean; items: Section[] }[] = [];
  for (const s of mode === "edit" && !final ? drawn : drawn.filter((x) => !unwritten(x))) {
    const last = rows.at(-1), k = s.show === "kpi" && !(s.query.measures?.length);
    if (k && last?.kpi) last.items.push(s); else rows.push({ id: s.id, kpi: k, items: [s] });
  }
  // Long runs wrap onto lines with the same columns: 6 become 3 and 3, not 4 and 2.
  const across = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) { const r = rows[i], n = r.items.length; if (!r.kpi || across.has(r.id)) continue; const per = n <= 4 ? n : n % 3 === 0 || n % 4 === 1 ? 3 : 4; across.set(r.id, per); for (let at = i, left = r.items.splice(per); left.length; left = left.slice(per)) { rows.splice(++at, 0, { id: left[0].id, kpi: true, items: left.slice(0, per) }); across.set(left[0].id, per); } }
  const pages = mode === "thumb" || phone ? 1 : plan.pages, total: number | string = phone ? "auto" : pages * H + (pages - 1) * G;
  const words = mode === "edit" && !final && on.onType ? (place: string) => (e: React.MouseEvent) => { e.stopPropagation(); on.onType!(place); } : null;
  const here = (place: string, value: string, label: string) => words && on.typing === place ? <TypeHere value={value} label={label} about={place === "title" && spec.audience === "partner" ? null : whoReads(spec, spec as { internalOnly?: boolean })} keep={(t) => on.onText!(place, t)} say={on.say!} done={() => on.onType!(null)} /> : null;
  const where = spec.filters.map((f) => filterWords(pack, f)).join(", ");
  return (<Paper.Provider value={phone ? phone - 32 : 0}>
    <div ref={root} className={`paper ${mode}${spec.orientation === "landscape" ? " land" : ""}${dropping ? " dropping" : ""}${phone ? " phone" : ""}`} style={{ "--k": 1 / scale, width: geo.w * scale, height: typeof total === "number" ? total * scale : undefined } as React.CSSProperties} data-audience={spec.audience} onClick={() => on.onSelect?.(null)}>
      <div className="paper-in" style={{ width: geo.w, height: total, transform: scale === 1 ? undefined : `scale(${scale})` }}>
        {Array.from({ length: pages }, (_, i) => (
          <div key={i} className="sheet" style={phone ? { top: 0, bottom: 0 } : { top: i * (H + G), height: H }}>
            {i > 0 && <div className="run-head"><span>{spec.title}</span><span>{spec.audience === "partner" ? "Partner version" : "Internal version"}</span></div>}
            <div className="run-foot"><span>{pack.dataLabel}. {pack.asOf.lastDay ? `Data up to ${day(pack.asOf.lastDay, true)}.` : "The last day of this data isn't known."}</span><span>{phone ? "" : `${i + 1} of ${plan.pages}`}</span></div>
          </div>))}
        <div className="flow" ref={flow} style={{ paddingTop: phone ? 26 : TOP }}>
          <header className="doc-head">
            <h1>{here("title", spec.title, "Report title") ?? (words ? <button className="here" title="Change the title" onClick={words("title")}>{spec.title || "Untitled report"}</button> : spec.title || "Untitled report")}</h1>
            {on.typing === "subtitle" ? <p className="doc-sub">{here("subtitle", spec.subtitle, "Line under the title")}</p> : spec.subtitle && <p className="doc-sub">{words ? <button className="here" title="Change this line" onClick={words("subtitle")}>{spec.subtitle}</button> : spec.subtitle}</p>}
            <dl><div><dt>Campaign</dt><dd>{spec.campaign || where || "All in the data"}</dd></div>
              <div><dt>Area</dt><dd>{picked ?? (area || (limited(spec) ? "Some figures are limited: see each one" : "All areas"))}</dd></div>
              {pack.periods.length > 0 && (() => { const d = saying(pack, { ...spec, range: scoped && !waiting ? scoped.range : spec.range }, spec.audience === "partner" ? covers : null); return <div><dt>Dates</dt><dd>{d.main}{d.hint && <small className="doc-hint">{d.hint}</small>}</dd></div>; })()}
              <div><dt>Data up to</dt><dd>{pack.asOf.lastDay ? day(pack.asOf.lastDay, true) : "not known"}</dd></div>
              <div><dt>Version</dt><dd>{spec.audience === "partner" ? "Partner" : "Internal"}</dd></div></dl>
          </header>
          {inView && rows.map((r) => (
            <div className="row" key={r.id} data-row={r.id}>
              {plan.gap[r.id] ? <div className="pg-gap" style={{ height: plan.gap[r.id] }} /> : null}
              <div className={"row-in" + (r.kpi ? " kpis n" + across.get(r.id) : "")}>
                <MapRoom.Provider value={plan.map[r.id] ?? 0}>{r.items.map((s) => <Sec key={s.id} {...{ mode, spec: { ...run, audience: dropping ? "internal" : spec.audience, orientation: spec.orientation, highLine: spec.highLine } as Spec, on }} section={s} shown={plain.get(s.id) ?? s}
                  waiting={!!waiting} selected={selected === s.id} going={going.has(s.id)} splits={plan.splits[r.id]} breaks={plan.breaks[r.id]} />)}</MapRoom.Provider>
              </div>
            </div>))}
          {inView && !rows.length && (on.blank ?? <div className="blank">This report has no sections yet.</div>)}
        </div>
      </div>
    </div></Paper.Provider>
  );
}

/* One part going wrong must not take the page with it. */
class Guard extends Component<{ children: ReactNode; k: string; of?: unknown }, { bad: string | null }> {
  state = { bad: null as string | null };
  static getDerivedStateFromError() { return { bad: "yes" }; }
  componentDidUpdate(p: { k: string; of?: unknown }) { if ((p.k !== this.props.k || p.of !== this.props.of) && this.state.bad) this.setState({ bad: null }); }
  render() { return this.state.bad ? <div className="refused"><strong>This part can't be drawn.</strong> The rest of the report is not affected. Try another way of showing it.</div> : this.props.children; }
}
type SecProps = { waiting: boolean; section: Section; shown: Section; spec: Spec; mode: PageProps["mode"]; selected: boolean; going: boolean; splits?: number[]; breaks?: { after: number; h: number }[]; on: Omit<PageProps, "spec" | "mode">; };
function Sec({ waiting, section: s, shown, spec, mode, selected, going, splits, breaks, on }: SecProps) {
  const pack = usePack(), data = useSection(s.hidden ? {} : s.query, spec.filters, !s.hidden, mode !== "thumb", s.hidden ? [] : extrasFor(pack, s)), edit = mode === "edit";
  const line = scopeLine(pack, shown), old = !!data.result && !(s.hidden && s.hidden !== "wait") && (data.loading || (waiting && !!s.query.kind));
  const small = s.show === "kpi" && !(s.query.measures?.length);
  const T = small ? "h3" : "h2", root = useRef<HTMLElement>(null), type = (f: string) => { on.onSelect?.(s.id); on.onType?.(`${s.id}.${f}`); };
  const here = (f: "title" | "note" | "text", value: string, label: string, hint?: string) => edit && on.typing === `${s.id}.${f}` ? <TypeHere value={value} label={label} hint={hint} about={f === "title" && spec.audience === "partner" ? null : whoReads(spec, s)} many={f !== "title"} next={f === "title" && s.show !== "text"} keep={(t) => on.onText!(`${s.id}.${f}`, t)} say={on.say!}
    done={(next) => { on.onType!(next ? `${s.id}.${next}` : null); if (!next) requestAnimationFrame(() => { if (document.activeElement === document.body) root.current?.querySelector<HTMLElement>(".sec-title")?.focus({ preventScroll: true }); }); }} /> : null;
  const title = here("title", named(shown.title), "Title of this part"), note = here("note", shown.note ?? "", "Note under this part", "Anything the reader should know");
  return (
    <section ref={root} onPointerDown={edit ? (e) => on.onGrab?.(s.id, e) : undefined} className={`sec ${s.show}${selected ? " on" : ""}${going ? " going" : ""}${old ? " stale" : ""}${unwritten(s) ? " unwritten" : ""}`} data-sec={s.id} aria-label={s.title || undefined}
      onClick={edit ? (e) => { e.stopPropagation(); on.onSelect?.(s.id); } : (e) => mode === "view" && e.stopPropagation()}>
      {edit && <button className="grip" aria-label={`Move ${s.title || "this part"}. Use the up and down arrow keys, or drag.`} title="Drag to move, or use the arrow keys"
        onPointerDown={(e) => { e.stopPropagation(); on.onGrab?.(s.id, e, true); }} onClick={(e) => { e.stopPropagation(); on.onSelect?.(s.id); }}
        onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); on.onKeyMove?.(s.id, e.key === "ArrowUp" ? -1 : 1); } }}><Grip /></button>}
      <div className="sec-head">
        {title ? <T className="sec-title">{title}</T> : s.title && (edit ? <T><button className="sec-title" title={selected ? "Click again to change the title" : undefined} aria-pressed={selected} onClick={(e) => { e.stopPropagation(); selected && on.onType ? type("title") : on.onSelect?.(s.id); }}>{named(s.title)}</button></T> : <T>{named(s.title)}</T>)}
        {line && <p className="sec-scope">{line}</p>}
        {old && <span className="updating">Updating</span>}
      </div>
      {edit && selected && on.hand && !on.typing?.startsWith(s.id + ".") && <Tools s={shown} hand={on.hand} edit={on.onType && type} />}
      <Guard k={JSON.stringify([s.show, s.query])} of={data.result}>{here("text", shown.text ?? "", "The words of this part", "Write here") ?? (s.hidden && s.hidden !== "wait" ? <div className="empty"><strong>{closedWords(s)[0]}</strong> {closedWords(s)[1]}</div> : <Body section={s} spec={spec} data={data} live={mode !== "thumb"} splits={splits} breaks={breaks}
        onFocus={mode === "thumb" || !on.onSelect ? undefined : (f) => on.onSelect?.(s.id, f)} onQuery={edit ? (q) => on.onQuery?.(shown.id, { ...shown.query, measure: q.measure, measures: q.measures, dimension: q.dimension }) : undefined} />)}</Guard>
      {note ? <p className="sec-note">{note}</p> : s.note ? <p className="sec-note" onClick={selected && edit && on.onType ? (e) => { e.stopPropagation(); type("note"); } : undefined}>{s.note}</p> : edit && isDrafted(s) && <p className="sec-note">{DRAFTED}</p>}
      {edit && s.off && <p className="sec-note warn">Taken off for the map: {[...s.off.filters.map((f) => filterWords(pack, f)), ...(s.off.time ? [low(periodWords(s.off.time))] : [])].join(", ")}. The figures are now about more records. <button type="button" className="link" onClick={(e) => { e.stopPropagation(); on.onPutBack?.(s.id); }}>Undo</button></p>}
      {limitsOf(data.notNarrowed).length > 0 && <p className="sec-note warn">Not limited to {limitsOf(data.notNarrowed).map((f) => filterWords(pack, f)).join(", ")}: these records don't carry that detail.</p>}
    </section>
  );
}
export const Thumb = memo(function Thumb({ spec, width, scoped }: { spec: Spec; width: number; scoped?: Spec | null }) {
  const g = GEO[spec.orientation ?? "portrait"], k = width / GEO.portrait.w;
  return <div className="thumb" inert aria-hidden="true" style={{ width, height: width < 200 ? GEO.portrait.h * k : 256 }}><Page spec={spec} scoped={scoped} mode="thumb" scale={width / g.w} /></div>;
});

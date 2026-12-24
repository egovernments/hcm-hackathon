/** @jsxImportSource preact */
/* Where one figure comes from: said by the catalogue and the data pack, through the server. Nothing is written here for one report. */
import { useEffect, useRef, useState } from "preact/hooks";
// @ts-ignore: the shared part is plain JavaScript
import "../../../shared/drill.js";
import { post, type Dates, type Spec } from "./net.ts";

export type Part = { id: string; title: string; kind: string; plain: string; formula: string | null; calculation: { of: string | null; words: string; numbers: string } | null; steps: string[]; sources: { label: string; tables: string[]; how: string | null; here: string | null }[]; fields: string[]; filters: string[]; watch: string[]; also: { label: string; formula: string }[]; asked?: { label: string; value: string }[]; rows?: boolean };
type Drill = HTMLElement & { ask: (step: unknown) => Promise<unknown>; open: (at: string[], view?: string) => Promise<void> };
/** How long somebody waits for the calculation before the page offers to try again. */
const LONG = 30_000;
/** Asked when the tab is first opened, and again when the report or its dates change. */
export function useParts(spec: Spec, dates: Dates | null, on: boolean) {
  const [v, set] = useState<{ parts?: Part[]; at?: string[] | null; e?: string }>({}), [n, again] = useState(0), key = JSON.stringify([spec.sections, spec.filters, dates]);
  useEffect(() => { if (!on || !spec.sections.length) return; const c = new AbortController(); set((x) => ({ parts: x.parts, at: x.at })); let over = false, late: ReturnType<typeof setTimeout> | undefined; const end = (x: typeof v) => { if (over) return; over = true; clearTimeout(late); set(x); };
    const ask = (more: boolean) => void post<{ parts: Part[]; at: string[] | null }>("explain", { spec, dates }, c.signal).then(end, (e) => { if (over || e.name === "AbortError") return; if (more && e.status === 401) t = setTimeout(() => ask(false), 2000); else end({ e: e.message }); });
    let t = setTimeout(() => { late = setTimeout(() => { end({ e: "This is taking longer than usual." }); c.abort(); }, LONG); ask(true); }, 250);
    return () => { over = true; clearTimeout(t); clearTimeout(late); c.abort(); }; }, [key, on, n]);
  return { ...v, again: () => again(n + 1) };
}
/** From the figure down to places, days and health facilities day by day. The server answers each step as this person, and refuses every other. */
function Behind({ spec, dates, part, at, close }: { spec: Spec; dates: Dates | null; part: string; at: string[]; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = document.createElement("drill-down") as Drill; el.setAttribute("inline", ""); const why = () => box.current?.closest(".why"), show = (to: () => Element | null) => requestAnimationFrame(() => { const t = to(), w = why(); if (t && w) w.scrollTop += t.getBoundingClientRect().top - w.getBoundingClientRect().top - 8; });
    let was = JSON.stringify(at); el.ask = async (step) => { const d = await post<{ at: string[] }>("rows", { spec, dates, part, step }), now = JSON.stringify(d.at); if (now !== was) { was = now; show(() => el); } return d; }; // another place: its name comes into view
    el.addEventListener("drill-close", close); box.current!.append(el); void el.open(at, "rows").then(() => show(() => el.querySelector(".dr-tabs"))); // the figure itself already stands above
    return () => { el.removeEventListener("drill-close", close); el.remove(); }; }, []);
  return <div class="behind" ref={box} />;
}
export function Why({ parts, at, spec, dates, e, again, sel, order, upTo, close }: { parts?: Part[]; at?: string[] | null; spec: Spec; dates: Dates | null; e?: string; again: () => void; sel: string | null; order: string[]; upTo: string | null; close: () => void }) {
  const [open, setOpen] = useState(false), key = JSON.stringify([sel, dates, spec.sections, spec.filters]), first = useRef<HTMLButtonElement>(null); useEffect(() => setOpen(false), [key]); // another part, other dates: the rows of before may not stay
  const p = parts?.find((x) => x.id === sel), n = sel ? order.indexOf(sel) + 1 : 0;
  return <section class="dg-card why" aria-label="Where it comes from" aria-live="polite" data-open={!!sel || undefined}>
    <div class="dg-row"><h2 class="dg-h3">Where it comes from</h2>{sel && <button class="icon dg-push narrow" aria-label="Close" onClick={close}><span class="dg-i" data-i="close" /></button>}</div>
    {e ? <div class="dg-alert" data-kind="error" role="alert"><strong>{e}</strong><button class="dg-btn dg-btn-small l" onClick={again}>Try Again</button></div>
      : !sel ? <p class="q">Pick a number in the preview to see how that part is worked out, where its data is kept and, for figures against a target, the rows behind it.</p>
      : !p ? <p class="q" role="status">{parts ? "This part has changed. Pick its number again." : "Looking it up"}</p> : <>
        <div class="whead"><span class="mk on" aria-hidden="true">{n}</span><h3>{p.title}</h3><span class="dg-tag" data-kind="info">{p.kind}</span></div>
        {p.plain && <p>{p.plain}</p>}
        {(p.calculation || p.formula) && <div class="calc"><b>Calculation</b>{p.calculation ? <><p>{p.calculation.of && <>{p.calculation.of}: </>}<code>{p.calculation.numbers}</code></p><small>{p.calculation.words}{p.calculation.of && ". The other rows are worked out the same way"}</small></> : <p>{p.formula}</p>}</div>}
        {p.rows && at && (open ? <Behind key={key} spec={spec} dates={dates} part={p.id} at={at} close={() => { setOpen(false); requestAnimationFrame(() => first.current?.focus()); }} /> : <button ref={first} class="dg-btn dg-btn-small l" onClick={() => setOpen(true)}>Show the Rows Behind This</button>)}
        {p.steps.length > 0 && <><h4>How it is worked out</h4><ol class="how">{p.steps.map((s) => <li>{s}</li>)}</ol></>}
        {p.sources.length > 0 && <dl class="su-facts"><dt>Source</dt><dd>{p.sources.map((s) => <div>{s.tables.length ? <>{s.tables.map((t) => <code class="tb">{t}</code>)}<small>{s.label}: DIGIT tables{s.how?.includes("our view") ? ", put together in a view of ours" : s.how && !s.tables.includes(s.how) ? `. ${s.how[0]!.toUpperCase()}${s.how.slice(1)}` : ""}</small></> : <small>{s.label}: {s.how}</small>}{s.here && <small>In this demo: <code>{s.here}</code></small>}</div>)}</dd>
          <dt>Fields</dt><dd>{p.fields.join(", ")}</dd><dt>Filters</dt><dd>{p.filters.length ? p.filters.join("; ") : "None"}</dd>{upTo && <><dt>Data up to</dt><dd>{upTo}</dd></>}</dl>}
        {p.asked && <details class="asked"><summary>The question sent to the data service</summary><p>In plain words, with your area limit. This isn't SQL: the data service writes that itself.</p><dl class="su-facts">{p.asked.map((a) => <><dt>{a.label}</dt><dd>{a.value}</dd></>)}</dl></details>}
        {p.watch.length > 0 && <div class="watch"><span class="dg-i" data-i="warning" aria-hidden="true" /><div>{p.watch.map((w) => <p>{w}</p>)}</div></div>}
        {p.also.length > 0 && <details><summary>The other {p.also.length} {p.also.length === 1 ? "column" : "columns"} in this part</summary><dl class="also">{p.also.map((a) => <><dt>{a.label}</dt><dd>{a.formula}</dd></>)}</dl></details>}</>}
  </section>;
}

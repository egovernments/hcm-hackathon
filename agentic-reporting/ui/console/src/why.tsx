/* Where one figure comes from: said by the catalogue and the data pack, through the server. Nothing is written here for one report. */
import { useEffect, useState } from "preact/hooks";
import { post, type Dates, type Spec } from "./net.ts";

export type Part = { id: string; title: string; kind: string; plain: string; formula: string | null; calculation: { of: string | null; words: string; numbers: string } | null; steps: string[]; sources: { label: string; tables: string[]; how: string | null; here: string | null }[]; fields: string[]; filters: string[]; watch: string[]; also: { label: string; formula: string }[] };
/** Asked when the tab is first opened, and again when the report or its dates change. */
export function useParts(spec: Spec, dates: Dates | null, on: boolean) {
  const [v, set] = useState<{ parts?: Part[]; e?: string }>({}), [n, again] = useState(0), key = JSON.stringify([spec.sections, spec.filters, dates]);
  useEffect(() => { if (!on || !spec.sections.length) return; const c = new AbortController(); set((x) => ({ parts: x.parts })); const t = setTimeout(() => post<{ parts: Part[] }>("explain", { spec, dates }, c.signal).then(set, (e) => e.name !== "AbortError" && set({ e: e.message })), 250); return () => { clearTimeout(t); c.abort(); }; }, [key, on, n]);
  return { ...v, again: () => again(n + 1) };
}
export function Why({ parts, e, again, sel, order, upTo, close }: { parts?: Part[]; e?: string; again: () => void; sel: string | null; order: string[]; upTo: string | null; close: () => void }) {
  const p = parts?.find((x) => x.id === sel), n = sel ? order.indexOf(sel) + 1 : 0;
  return <section class="dg-card why" aria-label="Where it comes from" aria-live="polite" data-open={!!sel || undefined}>
    <div class="dg-row"><h2 class="dg-h3">Where it comes from</h2>{sel && <button class="icon dg-push narrow" aria-label="Close" onClick={close}><span class="dg-i" data-i="close" /></button>}</div>
    {e ? <div class="dg-alert" data-kind="error" role="alert"><strong>{e}</strong><button class="dg-btn dg-btn-small l" onClick={again}>Try Again</button></div>
      : !sel ? <p class="q">Pick a number in the preview to see how that part is worked out and where its data is kept.</p>
      : !p ? <p class="q" role="status">{parts ? "This part has changed. Pick its number again." : "Looking it up"}</p> : <>
        <div class="whead"><span class="mk on" aria-hidden="true">{n}</span><h3>{p.title}</h3><span class="dg-tag" data-kind="info">{p.kind}</span></div>
        {p.plain && <p>{p.plain}</p>}
        {(p.calculation || p.formula) && <div class="calc"><b>Calculation</b>{p.calculation ? <><p>{p.calculation.of && <>{p.calculation.of}: </>}<code>{p.calculation.numbers}</code></p><small>{p.calculation.words}{p.calculation.of && ". The other rows are worked out the same way"}</small></> : <p>{p.formula}</p>}</div>}
        {p.steps.length > 0 && <><h4>How it is worked out</h4><ol class="how">{p.steps.map((s) => <li>{s}</li>)}</ol></>}
        {p.sources.length > 0 && <dl class="facts"><dt>Source</dt><dd>{p.sources.map((s) => <div>{s.tables.length ? <>{s.tables.map((t) => <code class="tb">{t}</code>)}<small>{s.label}: DIGIT tables{s.how?.includes("our view") ? ", put together in a view of ours" : s.how && !s.tables.includes(s.how) ? `. ${s.how[0]!.toUpperCase()}${s.how.slice(1)}` : ""}</small></> : <small>{s.label}: {s.how}</small>}{s.here && <small>In this demo: <code>{s.here}</code></small>}</div>)}</dd>
          <dt>Fields</dt><dd>{p.fields.join(", ")}</dd><dt>Filters</dt><dd>{p.filters.length ? p.filters.join("; ") : "None"}</dd>{upTo && <><dt>Data up to</dt><dd>{upTo}</dd></>}</dl>}
        {p.watch.length > 0 && <div class="watch"><span class="dg-i" data-i="warning" aria-hidden="true" /><div>{p.watch.map((w) => <p>{w}</p>)}</div></div>}
        {p.also.length > 0 && <details><summary>The other {p.also.length} {p.also.length === 1 ? "column" : "columns"} in this part</summary><dl class="also">{p.also.map((a) => <><dt>{a.label}</dt><dd>{a.formula}</dd></>)}</dl></details>}</>}
  </section>;
}

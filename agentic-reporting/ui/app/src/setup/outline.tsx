/** @jsxImportSource preact */
/* What the report will look like, for somebody who may set it up but not see its figures. The X stand there from the server; no figure is ever sent here. */
import { useEffect, useRef, useState } from "preact/hooks";
import { post, type Spec } from "./net.ts";
type Shape = { id: string; title: string; kind: string; value?: string; head?: string[]; cells?: string[]; about?: string };
export function Outline({ spec, part, check }: { spec: Spec; part: string | null; check: { on: boolean; show: boolean; set: (v: boolean) => void; sel: string | null; pick: (id: string) => void } }) {
  const [l, setL] = useState<Shape[] | null>(null), [e, setE] = useState(""), box = useRef<HTMLDivElement>(null), key = JSON.stringify((spec as Spec & { quiet?: unknown }).quiet);
  useEffect(() => { const c = new AbortController(); setE(""); post<{ parts: Shape[] }>("outline", { spec }, c.signal).then((r) => setL(r.parts), (x) => x.name !== "AbortError" && setE(x.message)); return () => c.abort(); }, [key]);
  useEffect(() => { const el = part && box.current?.querySelector<HTMLElement>(`[data-part="${part}"]`); if (el) box.current!.scrollTo({ top: el.offsetTop - 40, behavior: "smooth" }); }, [part, l]);
  const Head = ({ s, i }: { s: Shape; i: number }) => <h3>{check.on && check.show && <button class={`mk${check.sel === s.id ? " on" : ""}`} aria-pressed={check.sel === s.id} aria-label={`${i + 1}: ${s.title}. See where it comes from`} onClick={() => check.pick(s.id)}>{i + 1}</button>}{s.title}</h3>;
  return <><div class="phead"><div><h2 class="dg-h3">Preview</h2><p class="asof">Without figures</p><p class="q">“X” stands where each reader sees their own number.</p></div>{check.on && <label class="ck"><input type="checkbox" checked={check.show} onChange={() => check.set(!check.show)} /><span>Show markers</span></label>}</div>
    {e ? <div class="dg-alert" data-kind="error" role="alert"><strong>{e}</strong></div> : <div class="pages" ref={box} tabIndex={0} role="region" aria-label="The report without figures"><article class="sheet paper">
      <header><small>{spec.campaign}</small><h2>{spec.title}</h2><p>{spec.subtitle}</p></header>
      {(l ?? []).map((s, i) => <section data-part={s.id} data-kind={s.kind} key={s.id}><Head s={s} i={i} />
        {s.kind === "figure" ? <b class="big">{s.value}</b> : s.kind === "table" ? <div class="wide-ok"><table><thead><tr>{s.head!.map((h) => <th>{h}</th>)}</tr></thead><tbody>{[0, 1, 2].map(() => <tr>{s.cells!.map((c) => <td>{c}</td>)}</tr>)}</tbody></table></div>
          : <div class="shape" data-kind={s.kind}><p>{s.about}</p>{s.kind !== "text" && s.kind !== "map" && <span>{s.value}</span>}</div>}</section>)}
    </article></div>}</>;
}

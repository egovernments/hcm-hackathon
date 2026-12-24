/** @jsxImportSource preact */
/* The sections of a report, as a list to order and take from, and the choice of another one. */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Dialog, Loading, Problem, useRead } from "./bits.tsx";
import type { Section, Setup, Type } from "./net.ts";
import type { Op } from "../ops.ts";

export function Parts({ parts, sel, may, pick, run }: { parts: Section[]; sel: string | null; may: boolean; pick: (id: string | null) => void; run: (o: Op) => void }) {
  const [drag, setDrag] = useState<number | null>(null), [over, setOver] = useState<number | null>(null), box = useRef<HTMLOListElement>(null);
  const move = (i: number, j: number) => { if (j < 0 || j >= parts.length || i === j) return; run({ op: "move", id: parts[i]!.id, before: parts[j > i ? j + 1 : j]?.id ?? null }); };
  useEffect(() => { box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }, [sel, parts]);
  if (!parts.length) return <p class="q">Nothing yet. Add a section.</p>;
  return <ol class="parts" ref={box}>{parts.map((p, i) => <li key={p.id} class={`${p.id === sel ? "on" : ""}${over === i && drag !== null ? (drag < i ? " below" : " above") : ""}`} draggable={may}
    onDragStart={(e) => { setDrag(i); e.dataTransfer!.effectAllowed = "move"; }} onDragOver={(e) => { if (drag === null) return; e.preventDefault(); setOver(i); }} onDragEnd={() => { setDrag(null); setOver(null); }} onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, i); setDrag(null); setOver(null); }}>
    <button class="name" aria-expanded={may ? p.id === sel : undefined} onClick={() => pick(p.id === sel ? null : p.id)}>{p.title || "Untitled part"}</button>
    {may && p.id === sel && <div class="do"><button aria-label={`Move ${p.title} up`} disabled={!i} onClick={() => move(i, i - 1)}>Up</button><button aria-label={`Move ${p.title} down`} disabled={i === parts.length - 1} onClick={() => move(i, i + 1)}>Down</button><button aria-label={`Remove ${p.title}`} onClick={() => { pick(null); run({ op: "remove", id: p.id }); }}>Remove</button></div>}
  </li>)}</ol>;
}

/** One more section, from any template the person can use. */
export function AddPart({ d, have, add, onClose }: { d: Setup; have: Section[]; add: (s: Section) => void; onClose: () => void }) {
  const { d: t } = useRead<{ types: Type[] }>("types"), [from, setFrom] = useState(d.type.own || !d.type.id ? "t_daily-progress" : d.type.id), { d: l, e, again } = useRead<{ parts: Section[] }>(`parts?from=${encodeURIComponent(from)}&campaign=${encodeURIComponent(d.campaign)}`);
  const inIt = useMemo(() => new Set(have.map((p) => JSON.stringify([p.title, p.query]))), [have]);
  return <Dialog title="Add a section" onClose={onClose}>
    <p class="q">Sections come from the templates you can use. A new one goes after the one you picked, or at the end.</p>
    <label class="dg-field"><span class="dg-label">Take it from</span><select class="dg-input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>{(t?.types ?? [{ id: d.type.id, title: d.type.title }]).slice().sort((a, b) => a.title.localeCompare(b.title)).map((x) => <option value={x.id}>{x.title}</option>)}</select></label>
    {e ? <Problem e={e} again={again} /> : !l ? <Loading what="Getting its parts" /> : <ul class="pickparts">{l.parts.map((p) => { const has = inIt.has(JSON.stringify([p.title, p.query])); return <li><span>{p.title}<small>{{ kpi: "One figure", bar: "Bar chart", line: "Line chart", table: "Table", map: "Map", text: "Words" }[p.show]}</small></span>{has ? <span class="q">Already in it</span> : <button class="dg-btn dg-btn-small" aria-label={`Add ${p.title}`} onClick={() => add(p)}>Add</button>}</li>; })}</ul>}
  </Dialog>;
}

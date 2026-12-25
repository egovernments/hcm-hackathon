/** @jsxImportSource preact */
/* Edit Text: the texts of the report, changed where they stand on the preview. What a text may hold is the sharing service's rule (said.mjs). */
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
// @ts-ignore: plain JavaScript, shared with the sharing service
import { EVERYONE_READS, LIMITS, changeText, holdsFigure, onDates } from "../../../../services/share/said.mjs";
import { longDay, type Spec } from "./net.ts";

export type Place = { page: number; x: number; y: number; w: number; h: number; line: number };
/** From the sharing service, for people who may change the report: who changed which text, when, and what it was at first. */
export type Mark = { at: string; by: { id?: string; label?: string } | null; when: string; was?: string };
type Change = { at: string; what: string; now: string; was: string | null; who: string; typed: boolean };
export type Editing = {
  open: string | null; pick: (at: string | null) => void; put: (spec: Spec) => void; spec: Spec; changes: Change[]; first: (at: string) => string | null;
  /** A text that can't be kept yet holds the page: another click doesn't lose it. */ held: { current: boolean };
};
const FIELD: Record<string, string> = { title: "Heading", note: "Note", text: "Paragraph" };
const split = (at: string) => { const i = at.lastIndexOf("."); return i < 0 ? { id: null, f: at } : { id: at.slice(0, i), f: at.slice(i + 1) }; };
const textAt = (spec: Spec, at: string): string => { const { id, f } = split(at), o: any = id ? spec.sections.find((s) => s.id === id) : spec; return o?.[f] ?? ""; };
const nameAt = (spec: Spec, at: string) => { const { id, f } = split(at); return !id ? (f === "title" ? "Report title" : "Line under the title") : `${FIELD[f]}${f === "title" ? "" : ` in “${textAt(spec, `${id}.title`) || "Untitled part"}”`}`; };
/** Every text that is there now, in the order of the report. */
const all = (spec: Spec) => ["title", "subtitle", ...spec.sections.flatMap((s) => [`${s.id}.title`, `${s.id}.note`, ...(s.show === "text" ? [`${s.id}.text`] : [])])].filter((at) => textAt(spec, at));
const clock = (iso: string) => `${longDay(iso)}, ${new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;

export function useEditing(spec: Spec, marks: Mark[], me: { id: string }, put: (spec: Spec) => void) {
  const [open, setOpen] = useState<string | null>(null), held = useRef(false), seen = useRef(new Map<string, string>()), saved = useRef(new Map(all(spec).map((at) => [at, textAt(spec, at)])));
  const known = new Set(spec.sections.flatMap((s) => ["title", "note", "text"].map((f) => `${s.id}.${f}`)).concat("title", "subtitle"));
  for (const at of known) if (!seen.current.has(at)) seen.current.set(at, textAt(spec, at)); // as it was when the report, or a part added to it, came onto the page
  const mark = new Map(marks.map((m) => [m.at, m])), first = (at: string) => { const m = mark.get(at); return m ? m.was ?? null : seen.current.get(at) ?? null; };
  const changes = [...known].flatMap((at) => {
    const now = textAt(spec, at), was = first(at), m = mark.get(at), stands = (saved.current.get(at) ?? "") === now;
    if (m ? m.was !== undefined && onDates(m.was) === onDates(now) : was === null || onDates(was) === onDates(now)) return [];
    return [{ at, what: nameAt(spec, at), now, was, typed: holdsFigure(now), who: m && stands ? `${m.by?.id === me.id ? "You" : m.by?.label ?? "Somebody"}, ${clock(m.when)}` : "You, just now" }];
  });
  const editing: Editing = { open, spec, put, changes, first, held, pick: (at) => { if (!held.current) setOpen(at); } };
  return editing;
}

/** The frames on one page, and the text being changed. */
type Tone = { bg: string; ink: string };
export function Frames({ page, texts, e, tone }: { page: number; texts: Record<string, Place[]>; e: Editing; /** The colours of the page there. */ tone?: (at: string) => Tone }) {
  const order = all(e.spec), here = Object.entries(texts).flatMap(([at, l]) => l.filter((p) => p.page === page).map((p) => ({ at, p, first: l[0] === p }))).filter(({ at }) => order.includes(at) || at === e.open), changed = new Map(e.changes.map((c) => [c.at, c]));
  const notes = e.spec.sections.flatMap((s) => { const p = texts[`${s.id}.title`]?.[0]; return p?.page === page && s.show !== "text" && !s.note ? [{ at: `${s.id}.note`, p, title: s.title }] : []; });
  here.sort((a, b) => order.indexOf(a.at) - order.indexOf(b.at));
  return <>
    {here.map(({ at, p, first }) => e.open === at ? first && <Typing key={at} at={at} p={p} e={e} tone={tone?.(at)} /> : <button key={`${at}/${p.y}`} class={`tx${changed.has(at) ? " ch" : ""}`} data-at={at} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${p.h * 100}%` }}
      aria-label={`${nameAt(e.spec, at)}: ${textAt(e.spec, at).slice(0, 120)}. Change it`} onClick={() => e.pick(at)}>{changed.get(at)?.typed && <span class="hand">Typed by hand, not checked</span>}</button>)}
    {notes.map(({ at, p, title }) => e.open === at ? !here.some((h) => h.at === at) && <Typing key={at} at={at} p={{ ...p, y: p.y + p.h + p.line * 0.3, line: p.line * 0.7 }} e={e} tone={tone?.(at)} /> : <button key={at} class="addnote" data-at={at} style={{ left: `${(p.x + p.w) * 100}%`, top: `${p.y * 100}%` }} aria-label={`Add a note to “${title}”`} onClick={() => e.pick(at)}>+ Note</button>)}
  </>;
}
/** The text itself, in its own place and size, with what can be done below it. Clicking elsewhere keeps the change, Escape puts the old text back. */
function Typing({ at, p, e, tone }: { at: string; p?: Place; e: Editing; tone?: Tone }) {
  const was = textAt(e.spec, at), [t, setT] = useState(was), [why, setWhy] = useState(""), [size, setSize] = useState<number | null>(null), box = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null), over = useRef(false), { f } = split(at), long = f === "text", first = e.first(at), most = LIMITS[f];
  const back = () => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-at="${CSS.escape(at)}"]`)?.focus({ preventScroll: true }));
  const close = (focus: boolean) => { over.current = true; e.held.current = false; e.pick(null); if (focus) back(); };
  const done = (focus: boolean) => { if (over.current) return; if (t === was) return close(focus); const r = changeText(e.spec, at, t) as { spec?: Spec; why?: string }; if (!r.spec) { e.held.current = true; setWhy(r.why!); area.current?.focus(); return; } if (textAt(r.spec, at) !== was) e.put(r.spec); close(focus); };
  useLayoutEffect(() => { const sheet = box.current!.closest<HTMLElement>(".cut, .sheet"); if (p && sheet) setSize(Math.max(matchMedia("(max-width: 760px)").matches ? 16 : 13, Math.min(40, (p.line * sheet.clientHeight) / 1.2))); area.current!.focus({ preventScroll: true }); const n = area.current!.value.length; area.current!.setSelectionRange(n, n); return () => { e.held.current = false; }; }, []);
  useLayoutEffect(() => { const a = area.current!; a.style.height = "0"; a.style.height = `${a.scrollHeight + 2}px`; }, [t, size]);
  const warns = !!why || (t !== was && holdsFigure(t)); useEffect(() => { const r = requestAnimationFrame(() => box.current?.scrollIntoView({ block: "nearest" })); return () => cancelAnimationFrame(r); }, [t, warns, size]); // all of it above the bar at the bottom
  const key = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); close(true); } else if (k.key === "Enter" && !k.isComposing && k.target === area.current && (!long || k.ctrlKey || k.metaKey)) { k.preventDefault(); done(true); } };
  const left = most - t.length, id = `ty-${at.replace(/\W/g, "-")}`;
  return <div class={`typing${p ? "" : " flat"}`} ref={box} role="group" aria-label={nameAt(e.spec, at)} style={p ? { "--x": `${p.x * 100}%`, top: `${p.y * 100}%`, "--w": `${Math.max(p.w, f === "title" ? 0 : 0.6) * 100}%` } as any : undefined} onKeyDown={key}
    onFocusOut={(x) => { if (!document.hasFocus() || box.current?.contains(x.relatedTarget as Node)) return; done(false); }}>
    <textarea ref={area} rows={1} class={f === "title" ? "b" : ""} style={size ? { fontSize: `${size}px`, ...(tone && { background: tone.bg, color: tone.ink, caretColor: tone.ink }) } : undefined} aria-label={nameAt(e.spec, at)} aria-describedby={id} aria-invalid={!!why || undefined} placeholder={f === "note" ? "Write a note for this part" : undefined} value={t} onInput={(x) => { setT(x.currentTarget.value); setWhy(""); e.held.current = false; }} />
    <div class="su-under" id={id}>
      {why && <p class="bad" role="alert">{why}</p>}
      {t !== was && holdsFigure(t) && <p class="su-hint"><b>Typed by hand, not checked.</b> This number stays as you typed it, also when the data changes and for readers of other areas.</p>}
      {at === "title" && <p class="q">The system adds the dates behind it by itself.</p>}
      {left < 60 && <p class="q">{left < 0 ? `${-left} characters too many` : `${left} characters left`}</p>}
      <div class="dg-row"><button type="button" class="dg-btn dg-btn-small dg-btn-primary" onClick={() => done(true)}>Done</button><button type="button" class="dg-btn dg-btn-small" onClick={() => close(true)}>Cancel</button>
        {first !== null && first !== t && (first || f === "note" || f === "subtitle") && <button type="button" class="dg-btn dg-btn-text dg-btn-small" onClick={() => { setT(first); setWhy(""); e.held.current = false; area.current?.focus(); }}>{first ? "Back to the Original Wording" : "Remove the Text"}</button>}</div>
    </div></div>;
}
/** Said where people meet it: what this does, and what it doesn't. Then the texts that have no place on the page. */
export function EditHelp({ e, texts, fixed, own }: { e: Editing; texts: Record<string, Place[]> | null; /** Parts whose title the file sets itself: nothing to type there. */ fixed?: Record<string, string>; own: boolean }) {
  const rest = texts ? all(e.spec).filter((at) => !texts[at] && !(at.endsWith(".title") && fixed?.[at.slice(0, -6)])) : [];
  return <div class="edithelp"><p class="edithow"><strong>Click a block to move or remove it. Click a title or note to type.</strong></p><details class="askhelp"><summary>How it works</summary><p>Drag a part to put it somewhere else. Figures, and the sentences written from them, stay as they are: they are worked out for each reader. The note of a single figure can't be changed yet.</p>
    <p class="q">{own ? "Your changes go into this report, and into your template when you save it." : "Your changes go into your own report. The template stays as it is for everyone else."} {EVERYONE_READS} Partners get your notes and paragraphs only in parts that are made for partners.</p></details>
    {rest.length > 0 && <details open={rest.includes(e.open ?? "") || undefined}><summary>{rest.length === 1 ? "1 text is" : `${rest.length} texts are`} shortened or not shown on these pages</summary><ul>{rest.map((at) => <li key={at}>{e.open === at ? <Typing at={at} e={e} /> : <button class="dg-link" data-at={at} onClick={() => e.pick(at)}>{nameAt(e.spec, at)}: {textAt(e.spec, at).slice(0, 90)}</button>}</li>)}</ul></details>}</div>;
}
/** For Validate: every text that isn't the original any more. */
export function Changed({ e, show }: { e: Editing; show: (at: string) => void }) {
  if (!e.changes.length) return null;
  return <section class="dg-card changed" aria-label="Changed texts"><h2 class="dg-h3">Changed texts ({e.changes.length})</h2><ul>{e.changes.map((c) => <li key={c.at}><div><b>{c.what}</b>{c.typed && <span class="dg-tag" data-kind="warning">Typed by hand, not checked</span>}</div><p>{c.now || "Taken out"}</p>
    <p class="q">{c.was === null ? "The original isn't shown: it is about another area." : c.was ? `Was: ${c.was}` : "Added. There was no text here."}</p><p class="q">{c.who} <button class="dg-link" onClick={() => show(c.at)}>Change it</button></p></li>)}</ul></section>;
}

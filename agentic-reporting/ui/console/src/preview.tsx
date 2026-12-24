/* The file itself, made by the export service as this person, shown page by page. */
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Problem } from "./bits.tsx";
import "../../shared/pickers.js";
import { EditHelp, Frames, type Editing, type Place } from "./words.tsx";
import { api, datesText, post, upTo, type Dates, type Spec } from "./net.ts";

type Made = { id: string; pages: number; ratio: number; where: Record<string, number>; marks: Record<string, { page: number; x: number; y: number }>; texts?: Record<string, Place[]>; upTo: string | null; at: string };
const NEEDS_A_MOMENT = 1200; // after the last change, so quick changes make one file
const STILL = 15, LONG = 60; // seconds
type Round = Dates & { name: string };
const daysIn = (r: Round) => Array.from({ length: Math.round((+new Date(r.to) - +new Date(r.from)) / 864e5) + 1 }, (_, i) => ({ date: new Date(+new Date(r.from) + i * 864e5).toISOString().slice(0, 10), group: r.name }));
/** The shared date control. It offers only the campaign's own days. */
function PickDates({ rounds, value, onPick }: { rounds: Round[]; value: Dates | null; onPick: (d: Dates | null) => void }) {
  const r = useRef<any>(null);
  useEffect(() => { const x = r.current; x.label = "Dates in this preview"; x.choices = rounds.map((c) => ({ label: c.name, from: c.from, to: c.to })); x.days = rounds.flatMap(daysIn); const f = (e: any) => onPick(e.detail.all ? null : { from: e.detail.from, to: e.detail.to }); x.addEventListener("rangechange", f); return () => x.removeEventListener("rangechange", f); }, []);
  useEffect(() => { r.current.value = value; }, [value?.from, value?.to]);
  const El = "date-range" as any; return <El ref={r} />;
}
/** One page, fetched when it comes near. */
function Page({ n, ratio, get, children }: { n: number; ratio: number; get: () => Promise<string>; children?: ComponentChildren }) {
  const [src, setSrc] = useState(""), [bad, setBad] = useState(false), r = useRef<HTMLDivElement>(null), [near, setNear] = useState(n === 1);
  useEffect(() => { if (near || !r.current) return; const o = new IntersectionObserver((l) => l.some((x) => x.isIntersecting) && setNear(true), { root: r.current.closest(".pages"), rootMargin: "800px" }); o.observe(r.current); return () => o.disconnect(); }, [near]);
  useEffect(() => { if (!near) return; let on = true; setBad(false); get().then((u) => on && setSrc(u), () => on && setBad(true)); return () => { on = false; }; }, [near, get]);
  return <div class="sheet" ref={r} data-page={n} style={{ aspectRatio: String(ratio) }}>{src ? <img src={src} alt={`Page ${n} of the report. Open the file to read it as text`} /> : <p class="q wait">{bad ? <>This page can't be shown. <button class="dg-link" onClick={() => { setNear(false); setTimeout(() => setNear(true)); }}>Try Again</button></> : `Page ${n}`}</p>}{children}</div>;
}
type Mark = { on: boolean; show: boolean; set: (v: boolean) => void; sel: string | null; pick: (id: string) => void };
export function Preview({ spec, usual, rounds, part, asOf, place, as, format, check, words, onDates, onUpTo }: { spec: Spec; usual: Dates | null; rounds: Round[]; part: string | null; asOf: string; /** "" is all areas; null isn't said. */ place: string | null; as: string; format: string; check: Mark; words: { e: Editing; set: (v: boolean) => void; own: boolean; undo: (() => void) | null } | null; onDates: (d: Dates | null) => void; onUpTo: (t: string | null) => void }) {
  const [made, setMade] = useState<Made | null>(null), [n, setN] = useState(1), [busy, setBusy] = useState(true), [err, setErr] = useState<Error | null>(null), [go, setGo] = useState(0);
  const box = useRef<HTMLDivElement>(null), cache = useRef(new Map<string, Promise<string>>()), first = useRef(true), [picked, setPicked] = useState<{ d: Dates | null } | null>(null), [choose, setChoose] = useState(false), [secs, setSecs] = useState(0), dates = picked ? picked.d : usual, none = !spec.sections.length, key = JSON.stringify([spec.title, spec.subtitle, spec.sections, dates]);
  const all = rounds.length ? { from: rounds[0]!.from, to: rounds.at(-1)!.to } : null;
  useEffect(() => { setPicked(null); }, [usual?.from, usual?.to]); // another choice of dates for the reports is shown at once
  useEffect(() => {
    if (none) { setMade(null); setBusy(false); setErr(null); return; }
    const c = new AbortController(); setBusy(true); setErr(null);
    const t = setTimeout(() => post<Made>("preview", { spec, dates }, c.signal).then((m) => { setMade(m); setBusy(false); }, (e) => { if (e.name !== "AbortError") { setErr(e); setBusy(false); } }), first.current ? 0 : NEEDS_A_MOMENT);
    first.current = false; return () => { clearTimeout(t); c.abort(); };
  }, [key, go]);
  useEffect(() => { setSecs(0); if (!busy) return; const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, [busy, key, go]);
  const page = (m: Made, i: number) => { const k = `${m.id}/${i}`; let p = cache.current.get(k); if (!p) { p = api(`preview/${k}`).then((r) => r.blob()).then(URL.createObjectURL); p.catch(() => cache.current.delete(k)); cache.current.set(k, p); } return p; };
  const gets = useMemo(() => (made ? Array.from({ length: made.pages }, (_, i) => () => page(made, i + 1)) : []), [made]);
  useEffect(() => { onUpTo(made?.upTo ?? null); }, [made]); useEffect(() => { onDates(dates); }, [dates?.from, dates?.to]);
  /** Scrolls only the box with the pages, never the whole page. */
  const go2 = (page: number, y = 0) => { const el = box.current?.querySelector<HTMLElement>(`[data-page="${page}"]`); if (el) box.current!.scrollTo({ top: el.offsetTop + y * el.offsetHeight - 60, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); };
  useEffect(() => { const m = part && made?.marks[part], at = part && made?.where[part]; if (m) go2(m.page, m.y); else if (at) go2(at); if (part && check.on && matchMedia("(max-width: 1150px)").matches) box.current?.scrollIntoView({ block: "start" }); /* the explanation covers the lower part of a small screen */ }, [part, made]);
  const seen = () => { const b = box.current; if (!b) return; const mid = b.scrollTop + b.clientHeight / 3; let k = 1; for (const x of b.querySelectorAll<HTMLElement>("[data-page]")) if (x.offsetTop <= mid) k = Number(x.dataset.page); setN(k); };
  useEffect(() => () => { for (const p of cache.current.values()) p.then(URL.revokeObjectURL, () => {}); }, []);
  const open = async () => { const w = window.open("", "_blank"), b = await (await api(`preview/${made!.id}/file.pdf`)).blob(); if (w) w.location.href = URL.createObjectURL(b); };
  return <>
    <div class="phead"><div><h2 class="dg-h3">Preview</h2><p class="asof">Data up to {made?.upTo ?? upTo(asOf)}</p>
      <p class="q">About {dates ? datesText(dates) : all ? `the whole campaign, ${datesText(all)}` : "the whole campaign"}. {place !== null && `Area: ${place || "all areas"}. `}{rounds.length > 0 && <button class="dg-link" aria-expanded={choose} onClick={() => setChoose(!choose)}>{choose ? "Hide Dates" : "Change Dates"}</button>}</p></div>
      <div class="turn">{check.on && <label class="ck"><input type="checkbox" checked={check.show} onChange={() => check.set(!check.show)} /><span>Show markers</span></label>}{words && !none && <button class="dg-btn dg-btn-small" aria-pressed={words.e.on} onClick={() => words.set(!words.e.on)}>Edit Text</button>}<span aria-live="polite">{made ? `Page ${n} of ${made.pages}` : ""}</span></div></div>
    {choose && <div class="pickdates"><PickDates rounds={rounds} value={dates} onPick={(d) => setPicked({ d })} /><p class="q">This changes only the preview.{picked && <> <button class="dg-link" onClick={() => setPicked(null)}>Show the usual dates again</button></>}</p></div>}
    {words?.e.on && !none && <EditHelp e={words.e} texts={made?.texts ?? null} own={words.own} undo={words.undo} />}
    {err && <Problem e={err} again={() => setGo(go + 1)} />}
    {none ? <div class="dg-empty"><p>Add a section to see the report here.</p></div> : <div class="pbox"><div class="pages" ref={box} data-busy={busy || undefined} tabIndex={0} role="region" aria-label="Pages of the report" onScroll={seen}>
      {made && gets.map((g, i) => <Page key={`${made.id}/${i}`} n={i + 1} ratio={made.ratio} get={g}>{words?.e.on && made.texts && <Frames page={i + 1} texts={made.texts} e={words.e} />}{check.on && check.show && !words?.e.on && !busy && spec.sections.map((s, k) => { const m = made.marks[s.id]; return m?.page === i + 1 && <button class={`mk${check.sel === s.id ? " on" : ""}`} style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%` }} aria-pressed={check.sel === s.id} aria-label={`${k + 1}: ${s.title}. See where it comes from`} onClick={() => check.pick(s.id)}>{k + 1}</button>; })}</Page>)}
      {!made && <div class="sheet" style={{ aspectRatio: "0.707" }} />}</div>
      {busy && <div class="making" role="status">{secs >= LONG ? <>This is taking much longer than usual. <button class="dg-btn dg-btn-small" onClick={() => setGo(go + 1)}>Try Again</button></> : secs >= STILL ? "Still making the preview" : made ? "Updating the preview" : "Making the preview. This takes a few seconds"}</div>}</div>}
    {!none && <p class="q">{format === "pdf" ? "This is the real file" : "This is the PDF. The other formats have the same parts, laid out differently. It is shown"}{format === "pdf" ? "," : ""} as {as} gets it. Each reader sees their own area. {made && <button class="dg-link" onClick={open}>Open the file</button>}</p>}
  </>;
}

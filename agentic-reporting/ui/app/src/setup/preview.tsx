/** @jsxImportSource preact */
/* The file itself, made by the export service as this person, shown page by page. */
import type { ComponentChildren } from "preact";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Problem } from "./bits.tsx";
import "../../../shared/pickers.js";
import { EditHelp, Frames, type Editing, type Place } from "./words.tsx";
import { PdfDesk, cardsOf, printEnd, type Shown } from "../edit/PdfDesk.tsx";
import type { Op } from "../ops.ts";
import type { Spec as AppSpec } from "../types.ts";
import { api, datesText, post, upTo, type Dates, type Spec } from "./net.ts";

type Made = { id: string; pages: number; ratio: number; where: Record<string, number>; marks: Record<string, { page: number; x: number; y: number }>; end?: { page: number; x: number; y: number } | null; texts?: Record<string, Place[]>; fixed?: Record<string, string>; upTo: string | null; at: string };
const NEEDS_A_MOMENT = 400; // after the last change, so quick changes make one file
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
  const [src, setSrc] = useState(""), [bad, setBad] = useState(false), r = useRef<HTMLDivElement>(null), [near, setNear] = useState(n === 1), [own, setOwn] = useState(ratio); // a page with a wide table lies on its side
  useEffect(() => { if (near || !r.current) return; const o = new IntersectionObserver((l) => l.some((x) => x.isIntersecting) && setNear(true), { root: r.current.closest(".pages"), rootMargin: "800px" }); o.observe(r.current); return () => o.disconnect(); }, [near]);
  useEffect(() => { if (!near) return; let on = true; setBad(false); get().then((u) => on && setSrc(u), () => on && setBad(true)); return () => { on = false; }; }, [near, get]);
  return <div class="sheet" ref={r} data-page={n} style={{ aspectRatio: String(own) }}>{src ? <img src={src} onLoad={(e) => { const i = e.currentTarget; if (i.naturalHeight) setOwn(i.naturalWidth / i.naturalHeight); }} alt={`Page ${n} of the report. Open the file to read it as text`} /> : <p class="q wait">{bad ? <>This page can't be shown. <button class="dg-link" onClick={() => { setNear(false); setTimeout(() => setNear(true)); }}>Try Again</button></> : `Page ${n}`}</p>}{children}</div>;
}
/** The page people open from their inbox, in a frame that runs no script, sends no form and opens nothing. The server has already taken out whatever sends, changes, asks or leads away. */
function AsPage({ spec, dates, id }: { spec: Spec; dates: Dates | null; id: string }) {
  const [html, setHtml] = useState(""), [busy, setBusy] = useState(true), [err, setErr] = useState<Error | null>(null), [go, setGo] = useState(0), first = useRef(true);
  useEffect(() => {
    const c = new AbortController(); setBusy(true); setErr(null);
    const t = setTimeout(() => post<{ html: string }>("pageview", { spec, dates }, c.signal).then((m) => { setHtml(m.html); setBusy(false); }, (e) => { if (e.name !== "AbortError") { setErr(e); setBusy(false); } }), first.current ? 0 : NEEDS_A_MOMENT);
    first.current = false; return () => { clearTimeout(t); c.abort(); };
  }, [id, go]);
  return <>{err && <Problem e={err} again={() => setGo(go + 1)} />}<div class="pbox aspage" data-busy={busy || undefined}>{html && !err && <iframe title="The report as a page" sandbox="allow-same-origin" srcdoc={html} />}{busy && <div class="making" role="status">{html ? "Updating the page" : "Making the page"}</div>}</div></>;
}
type Mark = { on: boolean; show: boolean; set: (v: boolean) => void; sel: string | null; pick: (id: string) => void };
export function Preview({ spec, usual, rounds, part, asOf, place, as, format, check, words, onDates, onUpTo, onFail }: { spec: Spec; usual: Dates | null; rounds: Round[]; part: string | null; asOf: string; /** "" is all areas; null isn't said. */ place: string | null; as: string; format: string; check: Mark; words: { e: Editing; own: boolean; run: (o: Op) => void; pick: (id: string | null) => void; /** Marks the first part, so that its buttons are seen at once. */ begin: (id: string) => void; /** Back to where the pages are changed. */ edit: () => void; add: (after: string) => void; more?: (id: string) => void; undo: (() => void) | null; redo: (() => void) | null } | null; onDates: (d: Dates | null) => void; onUpTo: (t: string | null) => void; /** Whether the file can't be made now. */ onFail: (no: boolean) => void }) {
  const [made, setMade] = useState<Made | null>(null), [n, setN] = useState(1), [busy, setBusy] = useState(true), [err, setErr] = useState<Error | null>(null), [go, setGo] = useState(0);
  const box = useRef<HTMLDivElement>(null), cache = useRef(new Map<string, Promise<string>>()), first = useRef(true), [picked, setPicked] = useState<{ d: Dates | null } | null>(null), [choose, setChoose] = useState(false), [secs, setSecs] = useState(0), dates = picked ? picked.d : usual, none = !spec.sections.length, key = JSON.stringify([spec.title, spec.subtitle, spec.sections, dates]);
  const [view, setView] = useState<"pdf" | "page">("pdf"), can = !none && spec.audience !== "partner" && !check.on, page1 = can && view === "page"; // checking and changing happen on the PDF
  const [desk, setDesk] = useState<Shown | null>(null), edits = !!words && !check.on && !page1; // the pages somebody works on: they change only when all of the new ones are loaded
  const all = rounds.length ? { from: rounds[0]!.from, to: rounds.at(-1)!.to } : null;
  useEffect(() => { setPicked(null); }, [usual?.from, usual?.to]); // another choice of dates for the reports is shown at once
  useEffect(() => {
    if (none) { setMade(null); setBusy(false); setErr(null); return; }
    const c = new AbortController(); setBusy(true); setErr(null);
    const t = setTimeout(() => post<Made>("preview", { spec, dates }, c.signal).then(async (m) => { if (words && !desk && !c.signal.aborted) setMade(m); /* nothing there yet: each page shows as soon as it is there, the first one first */ if (words) await load(m, c.signal); if (c.signal.aborted) return; setMade(m); setBusy(false); }).catch((e) => { if (!c.signal.aborted && e.name !== "AbortError") { setErr(e); setBusy(false); } }), first.current ? 0 : NEEDS_A_MOMENT);
    first.current = false; return () => { clearTimeout(t); c.abort(); };
  }, [key, go]);
  useEffect(() => { setSecs(0); if (!busy) return; const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, [busy, key, go]);
  const page = (m: Made, i: number) => { const k = `${m.id}/${i}`; let p = cache.current.get(k); if (!p) { p = api(`preview/${k}`).then((r) => r.blob()).then(URL.createObjectURL); p.catch(() => cache.current.delete(k)); cache.current.set(k, p); } return p; };
  /** Every page as a loaded picture, so that all of them can change in one go. */
  async function load(m: Made, stop: AbortSignal) {
    const pages = await Promise.all(Array.from({ length: m.pages }, async (_, i) => { const x = new Image(); x.src = await page(m, i + 1); await x.decode(); return x; })); if (!stop.aborted) setDesk({ made: { ...m, ends: pages.map(printEnd), cards: cardsOf(spec as AppSpec, m, pages) }, spec: spec as AppSpec, key, pages });
  }
  const gets = useMemo(() => (made ? Array.from({ length: made.pages }, (_, i) => () => page(made, i + 1)) : []), [made]);
  useEffect(() => { onUpTo(made?.upTo ?? null); }, [made]); useEffect(() => { onFail(!!err); }, [err]); useEffect(() => { onDates(dates); }, [dates?.from, dates?.to]);
  /** Scrolls only the box with the pages, never the whole page. */
  const go2 = (page: number, y = 0) => { const el = box.current?.querySelector<HTMLElement>(`[data-page="${page}"]`); if (el) box.current!.scrollTo({ top: el.offsetTop + y * el.offsetHeight - 60, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); };
  useEffect(() => { if (edits) return; const m = part && made?.marks[part], at = part && made?.where[part]; if (m) go2(m.page, m.y); else if (at) go2(at); if (part && check.on && matchMedia("(max-width: 1150px)").matches) box.current?.scrollIntoView({ block: "start" }); /* the explanation covers the lower part of a small screen */ }, [part, made]);
  const seen = () => { const b = box.current; if (!b) return; const mid = b.scrollTop + b.clientHeight / 3; let k = 1; for (const x of b.querySelectorAll<HTMLElement>("[data-page]")) if (x.offsetTop <= mid) k = Number(x.dataset.page); setN(k); };
  useEffect(() => () => { for (const p of cache.current.values()) p.then(URL.revokeObjectURL, () => {}); }, []);
  const open = async () => { const w = window.open("", "_blank"), b = await (await api(`preview/${made!.id}/file.pdf`)).blob(); if (w) w.location.href = URL.createObjectURL(b); };
  const making = busy && <div class="making" role="status">{secs >= LONG ? <>This is taking much longer than usual. <button class="dg-btn dg-btn-small" onClick={() => setGo(go + 1)}>Try Again</button></> : secs >= STILL ? "Still making the preview" : made && edits && !desk ? "You can read already. Editing starts when all pages are here" : made ? "Updating the preview" : "Making the preview. This takes a few seconds"}</div>;
  return <>
    <div class="phead"><div><h2 class="dg-h3">Preview</h2><p class="asof">Data up to {made?.upTo ?? upTo(asOf)}</p>
      <p class="q">About {dates ? datesText(dates) : all ? `the whole campaign, ${datesText(all)}` : "the whole campaign"}. {place !== null && `Area: ${place || "all areas"}. `}{rounds.length > 0 && <button class="dg-link" aria-expanded={choose} onClick={() => setChoose(!choose)}>{choose ? "Hide Dates" : "Change Dates"}</button>}</p></div>
      <div class="su-turn">{can && <div class="su-seg" role="group" aria-label="Show the report">{([["page", "As a Page"], ["pdf", "As a PDF"]] as const).map(([k, t]) => <button aria-pressed={(k === "page") === page1} onClick={() => setView(k)}>{t}</button>)}</div>}{edits && <><button class="dg-btn dg-btn-small" disabled={!words.undo} title="Undo (Ctrl+Z)" onClick={() => words.undo?.()}>Undo</button><button class="dg-btn dg-btn-small" disabled={!words.redo} title="Redo (Ctrl+Shift+Z)" onClick={() => words.redo?.()}>Redo</button></>}{check.on && <label class="ck"><input type="checkbox" checked={check.show} onChange={() => check.set(!check.show)} /><span>Show markers</span></label>}<span aria-live="polite">{made && !page1 ? edits ? `${made.pages} ${made.pages === 1 ? "page" : "pages"}` : `Page ${n} of ${made.pages}` : ""}</span></div></div>
    {choose && <div class="pickdates"><PickDates rounds={rounds} value={dates} onPick={(d) => setPicked({ d })} /><p class="q">This changes only the preview.{picked && <> <button class="dg-link" onClick={() => setPicked(null)}>Show the usual dates again</button></>}</p></div>}
    {edits && !none && <EditHelp e={words.e} texts={made?.texts ?? null} fixed={made?.fixed} own={words.own} />}
    {words && !none && !edits && <p class="edithow">Editing is under “As a PDF”. <button class="dg-btn dg-btn-small" onClick={() => { setView("pdf"); words.edit(); }}>Edit this report</button></p>}
    {err && !page1 && <Problem e={err} again={() => setGo(go + 1)} />}
    {none ? <div class="dg-empty"><p>Add a section to see the report here.</p></div> : page1 ? <AsPage spec={spec} dates={dates} id={key} /> : edits && desk ? <div class="pbox"><PdfDesk spec={spec as AppSpec} shown={desk} stale={desk.key !== key} sel={part} open={words.e.open} pick={words.pick} begin={words.begin} run={words.run} add={words.add} more={words.more} type={words.e.pick} typing={(t, tone) => <Frames page={1} texts={t} e={words.e} tone={tone} /> as unknown as ReactNode} />{making}</div> : <div class="pbox"><div class="pages" ref={box} data-busy={busy || undefined} tabIndex={0} role="region" aria-label="Pages of the report" onScroll={seen}>
      {made && gets.map((g, i) => <Page key={`${made.id}/${i}`} n={i + 1} ratio={made.ratio} get={g}>{check.on && check.show && !busy && spec.sections.map((s, k) => { const m = made.marks[s.id]; return m?.page === i + 1 && <button class={`mk${check.sel === s.id ? " on" : ""}`} style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%` }} aria-pressed={check.sel === s.id} aria-label={`${k + 1}: ${s.title}. See where it comes from`} onClick={() => check.pick(s.id)}>{k + 1}</button>; })}</Page>)}
      {!made && <div class="sheet" style={{ aspectRatio: "0.707" }} />}</div>
      {making}</div>}
    {page1 ? <p class="q">This is the page people open from their inbox, as {as} sees it. Each reader sees their own area. Its links and buttons are off here.</p> : !none && <p class="q">{format === "pdf" ? "This is the real file" : "This is the PDF. The other formats have the same parts, laid out differently. It is shown"}{format === "pdf" ? "," : ""} as {as} gets it. Each reader sees their own area. {made && <button class="dg-link" onClick={open}>Open the file</button>}</p>}
  </>;
}

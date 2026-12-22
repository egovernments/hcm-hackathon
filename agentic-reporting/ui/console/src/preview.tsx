/* The file itself, made by the export service as this person, shown page by page. */
import { useEffect, useRef, useState } from "preact/hooks";
import { Problem } from "./bits.tsx";
import "../../shared/pickers.js";
import { api, datesText, post, upTo, type Dates, type Spec } from "./net.ts";

type Made = { id: string; pages: number; ratio: number; where: Record<string, number>; upTo: string | null; at: string };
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
export function Preview({ spec, usual, rounds, part, asOf, as, format }: { spec: Spec; usual: Dates | null; rounds: Round[]; part: string | null; asOf: string; as: string; format: string }) {
  const [made, setMade] = useState<Made | null>(null), [n, setN] = useState(1), [img, setImg] = useState(""), [busy, setBusy] = useState(true), [err, setErr] = useState<Error | null>(null), [go, setGo] = useState(0);
  const cache = useRef(new Map<string, Promise<string>>()), first = useRef(true), [picked, setPicked] = useState<{ d: Dates | null } | null>(null), [choose, setChoose] = useState(false), [secs, setSecs] = useState(0), dates = picked ? picked.d : usual, none = !spec.sections.length, key = JSON.stringify([spec.title, spec.sections, dates]);
  const all = rounds.length ? { from: rounds[0]!.from, to: rounds.at(-1)!.to } : null;
  useEffect(() => { setPicked(null); }, [usual?.from, usual?.to]); // another choice of dates for the reports is shown at once
  useEffect(() => {
    if (none) { setMade(null); setImg(""); setBusy(false); setErr(null); return; }
    const c = new AbortController(); setBusy(true); setErr(null);
    const t = setTimeout(() => post<Made>("preview", { spec, dates }, c.signal).then((m) => { setMade(m); setN((x) => Math.min(x, m.pages)); setBusy(false); }, (e) => { if (e.name !== "AbortError") { setErr(e); setBusy(false); } }), first.current ? 0 : NEEDS_A_MOMENT);
    first.current = false; return () => { clearTimeout(t); c.abort(); };
  }, [key, go]);
  useEffect(() => { setSecs(0); if (!busy) return; const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, [busy, key, go]);
  const page = (m: Made, i: number) => { const k = `${m.id}/${i}`; let p = cache.current.get(k); if (!p) { p = api(`preview/${k}`).then((r) => r.blob()).then(URL.createObjectURL); p.catch(() => cache.current.delete(k)); cache.current.set(k, p); } return p; };
  useEffect(() => { if (!made) return; let on = true; page(made, n).then((u) => { if (!on) return; setImg(u); if (n < made.pages) page(made, n + 1).catch(() => {}); }, (e) => on && setErr(e)); return () => { on = false; }; }, [made, n]);
  useEffect(() => { const at = part && made?.where[part]; if (at) setN(at); }, [part, made]);
  useEffect(() => () => { for (const p of cache.current.values()) p.then(URL.revokeObjectURL, () => {}); }, []);
  const open = async () => { const w = window.open("", "_blank"), b = await (await api(`preview/${made!.id}/file.pdf`)).blob(); if (w) w.location.href = URL.createObjectURL(b); };
  return <>
    <div class="phead"><div><h2 class="dg-h3">Preview</h2><p class="asof">Data up to {made?.upTo ?? upTo(asOf)}</p>
      <p class="q">About {dates ? datesText(dates) : all ? `the whole campaign, ${datesText(all)}` : "the whole campaign"}. {rounds.length > 0 && <button class="dg-link" aria-expanded={choose} onClick={() => setChoose(!choose)}>{choose ? "Hide Dates" : "Change Dates"}</button>}</p></div>
      <div class="turn"><button class="dg-btn dg-btn-small" aria-label="Previous page" disabled={!made || n <= 1} onClick={() => setN(n - 1)}>Back</button><span aria-live="polite">{made ? `Page ${n} of ${made.pages}` : "Page"}</span><button class="dg-btn dg-btn-small" aria-label="Next page" disabled={!made || n >= made.pages} onClick={() => setN(n + 1)}>Next</button></div></div>
    {choose && <div class="pickdates"><PickDates rounds={rounds} value={dates} onPick={(d) => setPicked({ d })} /><p class="q">This changes only the preview.{picked && <> <button class="dg-link" onClick={() => setPicked(null)}>Show the usual dates again</button></>}</p></div>}
    {err && <Problem e={err} again={() => setGo(go + 1)} />}
    {none ? <div class="dg-empty"><p>Add a part to see the report here.</p></div> : <div class="sheet" data-busy={busy || undefined} style={{ aspectRatio: String(made?.ratio ?? 0.707) }}>
      {img && <img src={img} alt={`Page ${n} of the report. Open the file to read it as text`} />}
      {busy && <div class="making" role="status">{secs >= LONG ? <>This is taking much longer than usual. <button class="dg-btn dg-btn-small" onClick={() => setGo(go + 1)}>Try Again</button></> : secs >= STILL ? "Still making the preview" : made ? "Updating the preview" : "Making the preview. This takes a few seconds"}</div>}</div>}
    {!none && <p class="q">{format === "pdf" ? "This is the real file" : "This is the PDF. The other formats have the same parts, laid out differently. It is shown"}{format === "pdf" ? "," : ""} as {as} gets it. Each reader sees their own area. {made && <button class="dg-link" onClick={open}>Open the file</button>}</p>}
  </>;
}

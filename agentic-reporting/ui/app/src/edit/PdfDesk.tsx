/* Editing on the PDF itself. The pages are cut where one part ends and the next begins, so a part can be picked, moved and taken out where it stands.
   Put together again they are the pages, unchanged. While a change is being made into a new file, the same cut-outs lie in the new order.
   It knows no rules: every change leaves as a named operation (ops.ts), and typing is whatever `typing` draws. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "../icons";
import { after, type Op } from "../ops";
import type { Section, Spec } from "../types";
import { useDrag } from "./drag";
import { FOOT, SIDE, TOP, cardIn, inPiece, layOut, onPage, rowsNow, type Made, type Piece, type Place } from "./pdfRows";
import "./pdf.css";

/** One finished file with its pages, already loaded: they change all at once, so nothing flickers. */
export type Shown = { made: Made; spec: Spec; /** What was asked for when it was made. */ key: string; pages: HTMLImageElement[] };
/** Where the print ends on a page, as a share of its height: below it there is only white, which is no part's. */
export function printEnd(img: HTMLImageElement): number {
  try { const w = 80, h = 1000, c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(img, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data; for (let y = Math.floor(FOOT * h) - 1; y > TOP * h; y--) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i]! + d[i + 1]! + d[i + 2]! < 752) return (y + 1) / h; } return TOP; } catch { return FOOT; }
}
/** The boxes of the key numbers on these pages. */
export function cardsOf(spec: Spec, m: Made, pages: HTMLImageElement[]): Made["cards"] {
  const out: NonNullable<Made["cards"]> = {}, read = new Map<number, ImageData>();
  for (const s of spec.sections) {
    const k = m.marks[s.id], img = k && pages[k.page - 1]; if (s.show !== "kpi" || !k || !img) continue;
    if (!read.has(k.page)) try { const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(img, 0, 0); read.set(k.page, g.getImageData(0, 0, c.width, c.height)); } catch { return undefined; }
    const d = read.get(k.page), box = d && cardIn((x, y) => { const i = (y * d.width + x) * 4; return d.data[i]! + d.data[i + 1]! + d.data[i + 2]! < 759; }, d.width, d.height, k); if (box) out[s.id] = box;
  }
  return out;
}
export type Tone = { bg: string; ink: string };
const LOCKED = "Figures, charts and the sentences about them are worked out for each reader, so nobody can type over them. You can change the title and the note, move the part or remove it.";
const called = (name: string) => `Beside a target its name stays “${name}”, so that nobody takes it for the count of everyone.`;
const textAt = (s: Spec, k: string): string => { const i = k.lastIndexOf("."), o = (i < 0 ? s : s.sections.find((x) => x.id === k.slice(0, i))) as Record<string, unknown> | undefined; return (o?.[k.slice(i + 1)] as string) ?? ""; };
/** The page's own colour beside a text, so that new words stand on the same ground. */
const toneOf = (img: HTMLImageElement | undefined, p: Place): Tone => {
  try { const c = document.createElement("canvas"); c.width = c.height = 1; const g = c.getContext("2d")!; g.drawImage(img!, Math.max(0, (p.x - 0.006) * img!.naturalWidth), (p.y + p.h / 2) * img!.naturalHeight, 1, 1, 0, 0, 1, 1); const [r, b, l] = g.getImageData(0, 0, 1, 1).data; return { bg: `rgb(${r} ${b} ${l})`, ink: r! * 0.3 + b! * 0.59 + l! * 0.11 < 140 ? "#fff" : "#0b0c0c" }; } catch { return { bg: "#fff", ink: "#0b0c0c" }; }
};

export function PdfDesk({ spec, shown, stale, sel, open, pick, begin, run, add, more, type, typing }: { /** The first part on the pages, once, when nothing is picked yet. */ begin?: (id: string) => void; spec: Spec; shown: Shown; /** A newer file is being made. */ stale: boolean; sel: string | null; /** The text being typed. */ open: string | null; pick: (id: string | null) => void; run: (o: Op) => void; add: (after: string) => void; /** Opens the settings of a part: figure, chart, columns, filters. */ more?: (id: string) => void; type: (place: string) => void;
  /** Frames and the typing box for the texts in one cut-out, in shares of it. */ typing: (texts: Record<string, Place[]>, tone: (place: string) => Tone) => ReactNode }) {
  const desk = useRef<HTMLDivElement>(null), { start, mark } = useDrag(desk), [locked, setLocked] = useState<string | null>(null), { made, pages } = shown;
  const lay = useMemo(() => layOut(shown.spec, made), [shown]), rows = stale ? rowsNow(spec, lay, shown.spec) : lay.rows.map((r) => r.ids), texts = made.texts ?? {}, order = spec.sections;
  useEffect(() => { setLocked(null); }, [sel, shown]);

  /* The page stays where the eye is: whatever stood there before a change stands there after it. */
  const eye = useRef<{ id: string; top: number } | null>(null), moved = useRef(false);
  const part = (id: string) => desk.current?.querySelector<HTMLElement>(`[data-sec="${CSS.escape(id)}"]`) ?? null, topOf = (e: HTMLElement) => e.getBoundingClientRect().top - desk.current!.getBoundingClientRect().top;
  const look = () => { const d = desk.current; if (!d) return; const l = [...d.querySelectorAll<HTMLElement>("[data-sec]")], on = l.find((e) => e.dataset.sec === sel), seen = (e?: HTMLElement) => !!e && topOf(e) < d.clientHeight && topOf(e) + e.offsetHeight > 0, e = seen(on) ? on : l.find((x) => topOf(x) + x.offsetHeight > 20); eye.current = e ? { id: e.dataset.sec!, top: topOf(e) } : null; };
  const near = (id: string) => { const e = part(id), d = desk.current; if (!e || !d) return; const under = document.querySelector(".dg-actionbar")?.getBoundingClientRect().top ?? innerHeight, free = under - d.getBoundingClientRect().top, room = free > 160 ? Math.min(free, d.clientHeight) : d.clientHeight; // the bar at the bottom covers the end of the pages
    const t = topOf(e), h = Math.min(e.offsetHeight, room * 0.6); const head = 12 + (e.querySelector<HTMLElement>(".pdf-bar > div")?.offsetHeight ?? 44); // its buttons stand above it
    if (t < head) d.scrollTop += t - head; else if (t + h > room - 12) d.scrollTop += Math.min(t - head, t + h - room + 12); };
  useLayoutEffect(() => { const k = eye.current, e = k && part(k.id); if (moved.current) { moved.current = false; if (sel) near(sel); } else if (e) desk.current!.scrollTop += topOf(e) - k!.top; look(); }, [shown, spec.sections, stale]);
  useLayoutEffect(() => { if (sel) near(sel); look(); }, [sel]);
  const go = (o: Op) => { moved.current = true; run(o); };
  /** One place up or down as the eye sees it: past parts that aren't on these pages. */
  const seen = onPage(spec, lay, shown.spec), step = (id: string, by: -1 | 1) => { const n = seen[seen.findIndex((s) => s.id === id) + by]; if (n) go({ op: "move", id, before: by < 0 ? n.id : after(spec, n.id) }); };

  useEffect(() => { if (!sel && !open && seen[0]) begin?.(seen[0].id); }, []);

  /** A page may lie on its side for a wide table, so each has its own shape. */
  const ratioOf = (page: number) => { const i = pages[page - 1]; return i?.naturalHeight ? i.naturalWidth / i.naturalHeight : made.ratio; };
  const Cut = ({ p, over }: { p: Piece; over?: ReactNode }) => <div className={`cut${p.edge ? ` at-${p.edge}` : ""}`} style={{ aspectRatio: String((p.w * ratioOf(p.page)) / p.h), width: `${p.w * 100}%` }}><div className="cut-in"><img src={pages[p.page - 1]?.src} alt="" draggable={false} style={{ width: `${100 / p.w}%`, left: `${(-p.x / p.w) * 100}%`, top: `${(-p.y / p.h) * 100}%` }} /></div>{over}</div>;
  /** Words changed since this file was made, on the spot, until the new one is there. */
  const news = (here: Record<string, Place[]>, p: Piece) => Object.entries(here).filter(([k]) => k !== open && textAt(spec, k) !== textAt(shown.spec, k)).map(([k, l]) => { const o = texts[k]!.find((t) => t.page === p.page)!, t = toneOf(pages[p.page - 1], o), q = l[0]!; return <div key={k} className={`fresh${/(^|\.)title$/.test(k) ? " b" : ""}`} style={{ left: `${q.x * 100}%`, top: `${q.y * 100}%`, minWidth: `${q.w * 100}%`, minHeight: `${q.h * 100}%`, background: t.bg, color: t.ink, fontSize: `${(o.line / ratioOf(p.page) / p.w / 1.22) * 100}cqw` }}>{textAt(spec, k)}</div>; });
  /** A title being typed, or typed a moment ago, takes its whole line: what the system adds behind it is still about the old words. */
  const lined = (here: Record<string, Place[]>, p: Piece) => Object.fromEntries(Object.entries(here).map(([k, l]) => [k, /(^|\.)title$/.test(k) && (k === open || textAt(spec, k) !== textAt(shown.spec, k)) ? [{ ...l[0]!, w: Math.max(l[0]!.w, (Math.min(1 - SIDE - 0.015, p.x + p.w) - p.x) / p.w - l[0]!.x) }] : l]));
  const words = (p: Piece) => { if (p.edge) return null; const here = lined(inPiece(texts, p), p), tone = (k: string) => { const o = texts[k]?.find((t) => t.page === p.page) ?? texts[k.replace(/\.note$/, ".title")]?.[0]; return o ? toneOf(pages[o.page - 1], o) : { bg: "#fff", ink: "#0b0c0c" }; }; return <>{news(here, p)}{typing(here, tone)}</>; };

  const Bar = ({ s }: { s: Section }) => {
    const i = seen.findIndex((x) => x.id === s.id), text = s.show === "text", B = ({ n, label, say, on, off }: { n: string; label: string; say?: string; on: () => void; off?: boolean }) => <button type="button" aria-label={label} title={label} disabled={off} onClick={on}><Icon n={n} />{say}</button>;
    return <div className="pdf-bar"><div role="toolbar" aria-label={`Change “${s.title || "this part"}”`} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const l = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")], k = l.indexOf(document.activeElement as HTMLElement); e.preventDefault(); l[(k + (e.key === "ArrowRight" ? 1 : -1) + l.length) % l.length]?.focus(); } }}>
      <div className="pdf-do"><B n="up" label="Move up" off={!i} on={() => step(s.id, -1)} /><B n="down" label="Move down" off={i === seen.length - 1} on={() => step(s.id, 1)} />
        {texts[`${s.id}.title`] && !text && <B n="text" say="Title" label="Change the title" on={() => type(`${s.id}.title`)} />}{text ? texts[`${s.id}.text`] && <B n="text" say="Text" label="Change the text" on={() => type(`${s.id}.text`)} /> : s.show !== "kpi" && texts[`${s.id}.title`] && <B n="note" say="Note" label={s.note ? "Change the note" : "Add a note"} on={() => type(`${s.id}.note`)} />}
        {more && s.show !== "text" && <B n="sliders" say="Change" label="Change the figure, the chart or the filters" on={() => more(s.id)} />}<B n="plus" say="Add Below" label="Add a section below" on={() => add(s.id)} /><B n="trash" label="Remove" on={() => { const next = seen[i + 1]?.id ?? seen[i - 1]?.id ?? null; go({ op: "remove", id: s.id }); pick(next); }} /></div>
        {(made.fixed?.[s.id] || locked === s.id) && <p className="pdf-why" role="status">{made.fixed?.[s.id] ? called(made.fixed[s.id]!) : LOCKED}</p>}</div></div>;
  };
  const Part = ({ id }: { id: string }) => {
    const s = order.find((x) => x.id === id) ?? shown.spec.sections.find((x) => x.id === id)!, ps = lay.pieces[id], on = sel === id, tile = !!ps && ps[0]!.w < 0.9, note = stale && !texts[`${id}.note`] && s.note && s.note !== textAt(shown.spec, `${id}.note`) ? s.note : "";
    return <div className={`pdf-cuts part${on ? " on" : ""}${tile || (!ps && s.show === "kpi") ? " tile" : ""}${tile && ps![0]!.x + ps![0]!.w > 0.6 ? " atend" : ""}`} data-sec={id} role="group" tabIndex={0} aria-label={s.title || "Untitled part"} aria-current={on || undefined} style={tile ? { flex: `0 0 ${ps![0]!.w * 100}%` } : undefined}
      onPointerDown={(e) => start(e, { self: id, drop: (before) => { pick(id); go({ op: "move", id, before }); } })}
      onClick={(e) => { if ((e.target as Element).closest("button, textarea, .typing")) return; if (on) setLocked(locked === id ? null : id); pick(id); }}
      onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(on ? null : id); } else if (e.key === "Escape") pick(null); else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); pick(id); step(id, e.key === "ArrowUp" ? -1 : 1); } else if (e.key === "Delete") { e.preventDefault(); pick(null); go({ op: "remove", id }); } }}>
      {on && !open && <Bar s={s} />}
      {ps ? ps.filter((p) => !stale || !p.edge).map((p, k) => <div key={k} style={tile ? { width: `${100 / p.w}%` } : undefined}>{Cut({ p, over: words(p) })}</div>) : <div className="coming"><b>{s.title || "New part"}</b>{s.show === "text" ? <p>{s.text}</p> : <p>Its figures are being worked out</p>}</div>}
      {note && open !== `${id}.note` && <p className="fresh-note">{note}</p>}</div>;
  };
  const hidden = stale ? [] : order.filter((s) => !lay.pieces[s.id]);
  return <><div className="pages pdf-desk pdf-cuts edit" ref={desk} tabIndex={0} role="region" aria-label="The report's pages. Click a part to change it" onScroll={look} onClick={(e) => { if (e.target === e.currentTarget) pick(null); }}>
    <div className="paper pdf"><div className="paper-in">
      {(lay.rows[0]?.before ?? []).map((p, k) => <div key={`h${k}`}>{Cut({ p, over: words(p) })}</div>)}
      {rows.map((ids, i) => { const r = stale ? null : lay.rows[i]!, tiles = ids.some((id) => (lay.pieces[id]?.[0]?.w ?? 1) < 0.9 || (!lay.pieces[id] && order.find((s) => s.id === id)?.show === "kpi")); return <div key={ids[0]} className="block">
        {i > 0 && r?.before.map((p, k) => <div key={k}>{Cut({ p })}</div>)}
        <div className={`row${tiles ? " tiles" : ""}${r ? "" : " now"}`}>{r?.left && <div style={{ flex: `0 0 ${r.left.w * 100}%` }}><div style={{ width: `${100 / r.left.w}%` }}>{Cut({ p: r.left })}</div></div>}{ids.map((id) => <Part key={id} id={id} />)}{r?.right && <div style={{ flex: `0 0 ${r.right.w * 100}%` }}><div style={{ width: `${100 / r.right.w}%` }}>{Cut({ p: r.right })}</div></div>}</div></div>; })}
      {lay.rest.map((p, k) => <div key={`r${k}`} title={p.edge ? undefined : "Written by the system from what is in the report"}>{Cut({ p })}</div>)}
    </div></div></div>{mark}
    {hidden.length > 0 && <p className="q">Not on these pages: {hidden.map((s) => s.title || "Untitled part").join(", ")}. {spec.audience === "partner" ? "Partners don't get them, or get them under another title." : `${hidden.length === 1 ? "It has" : "They have"} nothing to show for these dates or this reader.`}</p>}</>;
}

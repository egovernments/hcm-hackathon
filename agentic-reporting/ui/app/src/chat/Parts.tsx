/* The pieces of an answer. Words are plain text and never read as HTML; figures are drawn by v1's own charts from the data that came. */
import { Fragment, useState, type ReactNode } from "react";
import { Body, Paper } from "../Blocks";
import * as g from "../guide/store.ts";
import { clock, PackCtx } from "../lib";
import { newSpec } from "../store";
import type { Data } from "../types";
import type { Change, Check, Confirm, Event, How, Proposal } from "./api.ts";
import { pack } from "./pack.ts";
import { accept, addAnswer, ask, aside, busy, cancel, canUndo, confirm, dismiss, fates, covers, isUndone, onPage, reading, t, takeCopy, toEditor } from "./talk.ts";
import { openReport } from "../openReport";

type TextE = Extract<Event, { type: "text" }>; type AnswerE = Extract<Event, { type: "answer" }>;
export type Block = { k: string; text: TextE[] } | { k: string; e: Exclude<Event, { type: "text" }> };
/** Pieces of text with the same id are one message; everything else stands on its own, in the order it came. */
export function blocksOf(events: Event[]): Block[] {
  const out: Block[] = [], by = new Map<string, TextE[]>();
  for (const e of events) { if (e.type === "text") { const l = by.get(e.id); if (l) l.push(e); else { const n = [e]; by.set(e.id, n); out.push({ k: "t" + e.id, text: n }); } } else if (["answer", "proposal", "confirm", "choices", "error"].includes(e.type)) out.push({ k: e.type + e.n, e }); }
  // Say it, then show it. When charts arrive first, the words and anything waiting for a yes still go above them, so a phone shows the answer without scrolling.
  const rank = (b: Block) => "text" in b ? 0 : b.e.type === "answer" ? 2 : 1;
  if (out[0] && rank(out[0]) === 2) out.sort((a, b) => rank(a) - rank(b));
  return out;
}

/* ---------- words, each with what the check said ---------- */
/** "figures": the numbers are right and only the wording could not be confirmed. It gets the tick, and one note at the end of the answer. */
export const markOf = (c?: Check) => !c ? "unchecked" : c.result === "unchecked" && c.figuresRight === true ? "figures" : ["agrees", "corrected", "unchecked", "withheld", "plain"].includes(c.result) ? c.result : "unchecked";
const NAME = (k: string) => ({ corrected: t().corrected, withheld: t().withheld, unchecked: t().unchecked }[k]);
const jump = (from: HTMLElement, key: string, id?: string) => { const el = id && (from.getRootNode() as Document | ShadowRoot).getElementById(`ch-${key}-${id}`); if (!el) return; el.scrollIntoView({ block: "nearest", behavior: "smooth" }); el.classList.remove("ch-lit"); void el.offsetWidth; el.classList.add("ch-lit"); };
export function Mark({ c, onOpen, open }: { c?: Check; open: boolean; onOpen: () => void }) {
  const k = markOf(c); if (k === "plain") return null;
  return k === "agrees" || k === "figures" ? <button className="ch-tick" aria-label={t()[k]} title={t()[k]} aria-expanded={open} onClick={onOpen}><span className="dg-i" data-i="check" /></button>
    : <button className="ch-mark" data-r={k} aria-expanded={open} onClick={onOpen}>{NAME(k)}</button>;
}
export function Reason({ c, turn }: { c?: Check; turn: string }) {
  const k = markOf(c), s = t(); return <span className="ch-why" role="note">{k === "agrees" || (k === "figures" && c!.figures?.length) ? <>{s.from}: {(c!.figures ?? []).map((f, i) => <button key={i} className="ch-from" onClick={(e) => jump(e.currentTarget, turn, f.answer)}>{[f.label, f.place].filter(Boolean).join(", ")} <b>{f.shown}</b></button>)}</>
    : <>{c?.why ? c.why + " " : ""}{c?.was && <>{s.was} “{c.was.trim()}” </>}{k === "figures" && !c?.why && s.figuresRight}{k === "unchecked" && s.uncheckedWhy}</>}</span>;
}
export function Words({ pieces, turn }: { pieces: TextE[]; turn: string }) {
  const [open, setOpen] = useState<number | null>(null), lines: ReactNode[][] = [[]];
  pieces.forEach((p, i) => {
    const k = markOf(p.check), parts = p.text.split("\n"), end = parts.reduce((n, x, j) => x.trim() ? j : n, 0);
    parts.forEach((x, j) => { if (j) lines.push([]); const l = lines.at(-1)!; if (!x && j !== end) return;
      const lead = !l.length ? /^\s*-\s+/.exec(x)?.[0] ?? "" : ""; if (lead) l.push("-");
      const w = x.slice(lead.length); l.push(k === "plain" || k === "agrees" || k === "figures" ? <Fragment key={i + "." + j}>{w}</Fragment> : <span key={i + "." + j} className="ch-said" data-r={k}>{w.trimEnd()}</span>);
      if (j === end) { l.push(<Mark key={"m" + i} c={p.check} open={open === i} onOpen={() => setOpen(open === i ? null : i)} />); if (open === i) l.push(<Reason key={"r" + i} c={p.check} turn={turn} />); if (k !== "plain") l.push(" "); } });
  });
  const out: ReactNode[] = []; let list: ReactNode[] = []; const flush = () => { if (list.length) out.push(<ul key={"u" + out.length}>{list}</ul>); list = []; };
  lines.forEach((l, i) => { if (l[0] === "-") list.push(<li key={i}>{l.slice(1)}</li>); else { flush(); if (l.length) out.push(<p key={i}>{l}</p>); } }); flush();
  return <div className="ch-words">{out}</div>;
}

/* ---------- a figure ---------- */
function HowBox({ how, d }: { how?: How; d: Data | null }) {
  const s = t(), rows: [string, ReactNode][] = [[s.howPlain, how?.plain], [s.howCovers, [how?.area, how?.campaign, how?.period].filter(Boolean).join(". ")], [s.howRecords, how?.records?.toLocaleString(g.lang.value === "fr" ? "fr-FR" : "en-GB")]];
  return <div className="ch-how"><dl>{rows.filter(([, v]) => v).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>{how?.notes?.map((n) => <p key={n}>{n}</p>)}{d?.readAt && <p>{s.readAt.replace("{t}", clock(d.readAt))}</p>}</div>;
}
/** The real days the figures are from. */
const datesOf = (h: How) => { const d = h.dates; if (!d || typeof d === "string") return d || ""; const day = (x?: string) => x && new Date(x.slice(0, 10) + "T00:00:00Z").toLocaleDateString(g.lang.value === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }), a = day(d.from), z = day(d.to); return !a || a === z ? z ?? "" : `${a} – ${z}`; };
export function AnswerCard({ e, turn }: { e: AnswerE; turn: string }) {
  const [how, setHow] = useState(false), [added, setAdded] = useState<"" | "in" | "new">(""), s = t(), p = pack.value, sec = e.section, d = e.data?.ok ? e.data : null;
  const spec = { ...newSpec({ audience: g.person.value.role === "partner" ? "partner" : "internal" }), sections: [sec] };
  return <article className="ch-card" id={`ch-${turn}-${e.id}`} aria-label={sec.title}><h3>{sec.title}</h3>
    {e.how && <p className="ch-scope">{[e.how.area, e.how.campaign, datesOf(e.how)].filter(Boolean).join(", ")}</p>}
    <div className={"ch-chart phone" + (sec.query.kind === "rows" ? "" : " ch-asked")}>{p ? <PackCtx.Provider value={p}><Paper.Provider value={320}><Body section={sec.query.by ? { ...sec, status: false } : sec} spec={spec} data={{ result: e.data, query: sec.query, notNarrowed: [], loading: false }} live onFocus={() => setHow(true)} /></Paper.Provider></PackCtx.Provider> : <div className={"skeleton " + sec.show} />}</div>
    {d && (d as Data & { truncated?: boolean }).truncated && <p className="ch-scope">{s.truncated}</p>}
    <div className="ch-foot">{d && d.rows.length > 0 && !reading.value && (added ? <button className="dg-btn dg-btn-small" disabled={added === "new"} onClick={() => { openReport.value?.undo(); setAdded(""); }}>{added === "in" ? s.added : s.addedNew}</button> : <button className="dg-btn dg-btn-small" onClick={() => setAdded(addAnswer(sec))}>{s.add}</button>)}
      <button className="dg-btn dg-btn-text dg-btn-small" aria-expanded={how} onClick={() => setHow(!how)}>{g.s.value.how.button}</button></div>
    {how && <HowBox how={e.how} d={d} />}</article>;
}

/* ---------- a change to the report, waiting for a yes or no ---------- */
export function Changes({ l, turn }: { l: Change[]; turn: string }) {
  const [open, setOpen] = useState<number | null>(null);
  return <ul className="ch-changes">{l.map((c, i) => <li key={i} data-op={c.op}><span>{c.text}</span>{c.check && <Mark c={c.check} open={open === i} onOpen={() => setOpen(open === i ? null : i)} />}{open === i && <Reason c={c.check} turn={turn} />}</li>)}</ul>;
}
export function ProposalCard({ p, turn, message, old }: { p: Proposal; turn: string; message: string; old?: boolean }) {
  const s = t(), f = fates.value[p.id], isNew = p.kind === "new", undone = isUndone(f), wait = !f || f.state === "busy" || undone;
  return <article className="ch-card ch-ask" data-state={f?.state ?? "open"}><p className="ch-kicker">{isNew ? s.proposesNew : s.proposes}</p><h3>{p.title}</h3>
    <Changes l={p.changes} turn={turn} />
    {!!p.left?.length && <div className="ch-left"><b>{s.left}</b><ul>{p.left.map((x) => <li key={x}>{x}</li>)}</ul></div>}
    {f && !wait && <p className="ch-fate" data-bad={f.state === "failed" || undefined} role="status">{f.state === "accepted" ? s.accepted : f.state === "opened" ? s.newOpened : f.state === "dismissed" ? s.dismissed : f.text}</p>}
    {undone && <p className="ch-fate" role="status">{s.undone}</p>}
    <div className="ch-foot">
      {(wait || f?.same) && !undone && !old && <><button className="dg-btn dg-btn-primary dg-btn-small" disabled={f?.state === "busy"} onClick={() => !reading.value ? accept(p) : p.apply === "editor" && !isNew && reading.value.canEdit ? toEditor() : takeCopy(p)}>{isNew ? s.openNew : !reading.value && p.apply !== "copy" ? s.accept : reading.value && p.apply === "editor" && reading.value.canEdit ? s.inEditor : s.copy}</button><button className="dg-btn dg-btn-small" disabled={f?.state === "busy"} onClick={() => dismiss(p)}>{s.dismiss}</button>
        {!isNew && openReport.value && !reading.value && <button className="dg-btn dg-btn-text dg-btn-small" onClick={() => { onPage.value = p.id; if (covers()) aside.value = true; }}>{s.see}</button>}</>}
      {canUndo(f) && !undone && <button className="dg-btn dg-btn-small" onClick={() => openReport.value?.undo()}>{s.undo}</button>}
      {(old && !f || f?.state === "failed" && !f.same || undone) && <button className="dg-btn dg-btn-small" disabled={busy()} onClick={() => ask(message)}>{s.askAgain}</button>}</div></article>;
}

/* ---------- something only the person's click can do ---------- */
export function ConfirmCard({ x, message, old }: { x: Confirm; message: string; old?: boolean }) {
  const s = t(), f = fates.value[x.id], wait = !f || f.state === "busy";
  return <article className="ch-card ch-ask" data-state={f?.state ?? "open"}><h3>{x.title}</h3><ul className="ch-lines">{x.lines.map((l) => <li key={l}>{l}</li>)}</ul>
    {wait && x.sends && <p className="ch-sends"><span className="dg-i" data-i="info" />{s.sends}</p>}
    {wait && !old && <p className="ch-scope">{s.notYet}</p>}
    {f && !wait && <p className="ch-fate" data-bad={f.state === "failed" || undefined} role="status">{f.test && <span className="dg-tag ch-small">{s.testOnly}</span>} {f.state === "cancelled" ? s.cancelled : f.text}</p>}
    <div className="ch-foot">{wait && !old && <><button className="dg-btn dg-btn-primary dg-btn-small" disabled={!!f} onClick={() => confirm(x)}>{f ? s.working : x.button}</button><button className="dg-btn dg-btn-small" disabled={!!f} onClick={() => cancel(x)}>{s.cancel}</button></>}
      {f?.report && <button className="dg-btn dg-btn-small" onClick={() => g.bridge.open(f.report!)}>{s.openSaved}</button>}
      {(old && !f || f?.state === "failed" && f.retry) && <button className="dg-btn dg-btn-small" disabled={busy()} onClick={() => ask(message)}>{s.askAgain}</button>}</div></article>;
}

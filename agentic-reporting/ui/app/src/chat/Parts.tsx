/* The pieces of an answer. Words are plain text and never read as HTML; figures are drawn by v1's own charts from the data that came. */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { signal } from "@preact/signals";
import { Body, Paper } from "../Blocks";
import * as g from "../guide/store.ts";
import { clock, explain, fmt, mLabel, PackCtx } from "../lib";
import { newSpec } from "../store";
import type { Data, Pack, Query, Section } from "../types";
import type { Change, Check, Confirm, Event, How, Proposal } from "./api.ts";
import { pack } from "./pack.ts";
import { accept, addAnswer, ask, aside, busy, cancel, canUndo, confirm, dismiss, fates, covers, isUndone, status, makeDraft, makeReport, onPage, together, reading, t, takeCopy, toEditor, width, isPhone } from "./talk.ts";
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
const YES = /^(yes|no|oui|non)[.,!]*$/i, OFFER = /^(I can|I could|Would you like|Do you want|Shall I|Je peux|Voulez-vous|Souhaitez-vous)\b/i, SAVED = /\b(templates?|modèles?|saved reports?|rapports? enregistrés?|reports? (?:called|named)|rapports? (?:appelé|nommé)s?)\b/i;
const RESULT = /\b(\w+est|most|least|more|fewer|less|than|because|caused?|fell|rose|drop\w*|increas\w*|decreas\w*|improv\w*|miss\w*|reach\w*|behind|stock|refus\w*|treated|plus|moins|causes?|baiss\w*|hausse|augment\w*|diminu\w*|atteint\w*|manqu\w*|traités?|rupture|January|February|March|April|May|June|July|August|September|October|November|December|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\b/i;
/** The question is about finding, saving or sending a report, and the answer brought no figures. Only then does a bare yes or no say nothing about results. */
export const aboutReports = (question: string, events: Event[]) => /\b(reports?|templates?|rapports?|modèles?)\b/i.test(question) && !RESULT.test(question) && !events.some((e) => e.type === "answer");
/** A sentence nobody could check gets its tag in the text, unless it states nothing about the campaign: an offer, where a saved report is, or a bare yes or no to a question about reports (`filing`). Those are counted under the answer instead. In doubt it keeps the tag. */
export function onlyPoints(text: string, filing: boolean) {
  const s = text.trim(); if (YES.test(s)) return filing; if (!OFFER.test(s) && !SAVED.test(s)) return false;
  let rest = s.replace(/[“"«][^”"»]*[”"»]/g, "").replace(/\bbest match\b/gi, ""); for (const c of status.value?.me?.campaigns ?? []) rest = rest.split(c).join(""); return !/\d|%/.test(rest) && !RESULT.test(rest);
}
/** The sentences nobody could check, named one by one on a press. */
export function Unchecked({ l }: { l: TextE[] }) {
  const [open, setOpen] = useState(false), s = t();
  return <><button className="ch-link ch-uncheck" aria-expanded={open} onClick={() => setOpen(!open)}>{l.length === 1 ? s.notChecked1 : s.notChecked.replace("{n}", String(l.length))}</button>
    {open && <ul className="ch-how ch-unlist">{l.map((e, i) => <li key={i}>“{e.text.trim().replace(/^-\s+/, "")}” {e.check?.why || s.uncheckedWhy}</li>)}</ul>}</>;
}
const NAME = (k: string) => ({ corrected: t().corrected, withheld: t().withheld, unchecked: t().unchecked }[k]);
/** Figures below the first one stay folded until somebody wants them. */
export const unfolded = signal<Record<string, boolean>>({});
const jump = (from: HTMLElement, key: string, id?: string) => { if (id) unfolded.value = { ...unfolded.value, [`${key}-${id}`]: true }; const el = id && (from.getRootNode() as Document | ShadowRoot).getElementById(`ch-${key}-${id}`); if (!el) return; el.scrollIntoView({ block: "nearest", behavior: "smooth" }); el.classList.remove("ch-lit"); void el.offsetWidth; el.classList.add("ch-lit"); };
export function Mark({ c, onOpen, open }: { c?: Check; open: boolean; onOpen: () => void }) {
  const k = markOf(c); if (k === "plain") return null;
  return k === "agrees" || k === "figures" ? <button className="ch-tick" aria-label={t()[k]} title={t()[k]} aria-expanded={open} onClick={onOpen}><span className="dg-i" data-i="check" /></button>
    : <button className="ch-mark" data-r={k} aria-expanded={open} onClick={onOpen}>{NAME(k)}</button>;
}
export function Reason({ c, turn }: { c?: Check; turn: string }) {
  const k = markOf(c), s = t(); return <span className="ch-why" role="note">{k === "agrees" || (k === "figures" && c!.figures?.length) ? <>{s.from}: {(c!.figures ?? []).map((f, i) => <button key={i} className="ch-from" onClick={(e) => jump(e.currentTarget, turn, f.answer)}>{[f.label, f.place].filter(Boolean).join(", ")} <b>{f.shown}</b></button>)}</>
    : <>{c?.why ? c.why + " " : ""}{c?.was && <>{s.was} “{c.was.trim()}” </>}{k === "figures" && !c?.why && s.figuresRight}{k === "unchecked" && s.uncheckedWhy}</>}</span>;
}
/** The sentences the check agreed with need no mark each: one line under the answer says so and opens their figures. */
export function Words({ pieces, turn, top, filing }: { pieces: TextE[]; turn: string; filing: boolean; /** The words that open an answer: their first sentence stands out. */ top?: boolean }) {
  const [open, setOpen] = useState<number | null>(null), lines: ReactNode[][] = [[]];
  pieces.forEach((p, i) => {
    const quiet = markOf(p.check) === "unchecked" && onlyPoints(p.text, filing), k = quiet ? "plain" : markOf(p.check), parts = p.text.split("\n"), end = parts.reduce((n, x, j) => x.trim() ? j : n, 0);
    parts.forEach((x, j) => { if (j) lines.push([]); const l = lines.at(-1)!; if (!x && j !== end) return;
      const lead = !l.length ? /^\s*-\s+/.exec(x)?.[0] ?? "" : ""; if (lead) l.push("-");
      const w = x.slice(lead.length); l.push(top && !i && j === end && !lead && k !== "withheld" && pieces.length > 1 ? <strong key={i + "." + j} className={k === "unchecked" || k === "corrected" ? "ch-said" : undefined} data-r={k}>{w.trimEnd()}</strong> : k === "plain" || k === "agrees" || k === "figures" ? <Fragment key={i + "." + j}>{w}</Fragment> : <span key={i + "." + j} className="ch-said" data-r={k}>{w.trimEnd()}</span>);
      if (j === end) { if (!quiet && k !== "agrees" && k !== "figures") l.push(<Mark key={"m" + i} c={p.check} open={open === i} onOpen={() => setOpen(open === i ? null : i)} />); if (open === i) l.push(<Reason key={"r" + i} c={p.check} turn={turn} />); if (k !== "plain") l.push(" "); } });
  });
  const out: ReactNode[] = []; let list: ReactNode[] = []; const flush = () => { if (list.length) out.push(<ul key={"u" + out.length}>{list}</ul>); list = []; };
  lines.forEach((l, i) => { if (l[0] === "-") list.push(<li key={i}>{l.slice(1)}</li>); else { flush(); if (l.length) out.push(<p key={i}>{l}</p>); } }); flush();
  return <div className="ch-words">{out}</div>;
}

/* ---------- a figure ---------- */
/** The query itself, for whoever wants to check: the SQL where the server gives it, else the question as the data service took it. Partners get neither, for a query can name what is held back. */
function Sql({ q }: { q: Query }) {
  const [sql, setSql] = useState(""), s = t(); useEffect(() => { let on = true; setSql(""); if (g.person.value.role !== "partner") explain(q).then((x) => { if (on && x.sql) setSql(x.sql); }); return () => { on = false; }; }, [q]);
  return g.person.value.role === "partner" ? null : <details className="ch-sql"><summary>{sql ? s.sql : s.query}</summary><pre tabIndex={0}>{sql || JSON.stringify(q, null, 1).replace(/\n\s*(?=[\]}])|(?<=[[{,])\n\s+/g, " ").replace(/, (?="(?:measures?|dimension|by|time|filters|limit|sort|grain)")/g, ",\n  ")}</pre></details>;
}
function HowBox({ how, d, q }: { how?: How; d: Data | null; q: Query }) {
  const s = t(), said = how?.plain && how.period && how.plain.includes(how.period), rows: [string, ReactNode][] = [[s.howPlain, how?.plain], [s.howCovers, [how?.area, how?.campaign, said ? "" : how?.period].filter(Boolean).join(". ")], [s.howRecords, how?.records?.toLocaleString(g.lang.value === "fr" ? "fr-FR" : "en-GB")]];
  return <div className="ch-how"><dl>{rows.filter(([, v]) => v).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>{how?.notes?.map((n) => <p key={n}>{n}</p>)}{d?.readAt && <p>{s.readAt.replace("{t}", clock(d.readAt))}</p>}{q.kind && <Sql q={q} />}</div>;
}
/** The real days the figures are from. */
const datesOf = (h: How) => { const d = h.dates; if (!d || typeof d === "string") return d || ""; const day = (x?: string) => x && new Date(x.slice(0, 10) + "T00:00:00Z").toLocaleDateString(g.lang.value === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }), a = day(d.from), z = day(d.to); return !a || a === z ? z ?? "" : `${a} – ${z}`; };
const usable = (e: AnswerE) => e.data?.ok && e.data.rows.length > 0;
/** One number, said beside its name while the figure is folded. */
const oneOf = (e: AnswerE) => { const p = pack.value, d = e.data?.ok ? e.data : null, i = d && e.section.query.kind === "value" ? d.columns.findIndex((c) => c.role === "measure" && !c.hidden) : -1, v = i < 0 ? null : d!.rows[0]?.[i]; return p && typeof v === "number" ? fmt(v, p.measures.get(d!.columns[i].key)) : ""; };
/** Which figures are shown at once. One number is in the words already, so charts and lists go first: two of them both, of more only the first. */
export const shownOf = (l: AnswerE[]) => { const c = l.filter((e) => usable(e) && e.section.query.kind !== "value"); return (c.length > 2 ? c.slice(0, 1) : c.length ? c : l.slice(0, 1)).map((e) => e.id); };
/** A partner's record counts are cut to what they may see, so few of them says nothing about a place. Left empty, as v1's reports treat a count held back; else every bar would read "Low activity". */
const forWhom = (d: AnswerE["data"]) => { const i = g.person.value.role === "partner" && d?.ok ? d.columns.findIndex((c) => c.role === "count") : -1; return i < 0 || !d?.ok ? d : { ...d, rows: d.rows.map((r) => r.map((v, j) => j === i ? null : v)) }; };
/** "Lowest first", "sort by coverage", "top 5": the person wants the figures ranked. "Which cycle was lowest?" is a question, not a ranking. */
const RANK = /\b(lowest|highest|low(est)? to high(est)?|high(est)? to low(est)?|worst|best|weakest|strongest|smallest|largest|biggest|fewest|most|least|latest|newest|(most )?recent) first\b|\b(low(est)? to high(est)?|high(est)? to low(est)?|sort(ed|ing)?|rank(ed|ing)?|(ascending|descending)|order(ed)? (by|of) (?!(time|date|day|week|cycle)s?\b)|(top|bottom) (\d+|two|three|five|ten))\b|\b(d'abord|en premier|tri(er|és?|ées?|ez)?|class(er|és?|ées?|ez|ement)|(dé)?croissante?)(?![a-zà-ÿ])/i;
const TIME = /(^|_)(cycle|day|date|week|month|hour)$/;
/** Cycles and days go in time order, unless the person asked for a ranking or the figure's own title says it is one. */
export const inTime = (sec: Section, question: string) => sec.query.kind === "breakdown" && TIME.test(sec.query.dimension ?? "") && !RANK.test(question) && !RANK.test(sec.title);
const timed = (d: AnswerE["data"]) => !d?.ok ? d : { ...d, rows: [...d.rows].sort((a, b) => +(a[0] == null) - +(b[0] == null) || String(a[0]).localeCompare(String(b[0]), "en", { numeric: true })) };
/** Two or more figures side by side: a status would stand beside one and be read for the other, so none is shown. */
const several = (sec: Section) => !!sec.query.by || new Set([sec.query.measure, ...(sec.query.measures ?? [])]).size > 1;
/** The same order, and no status where the answer had none, in a report made from the answer. */
const handed = (sec: Section, question: string): Section => ({ ...sec, ...(several(sec) ? { status: false } : {}), ...(inTime(sec, question) ? { query: { ...sec.query, sortBy: "group", sort: "asc" } } : {}) });
/** The figure opened to its full width: the panel grows with it. */
export const wideFig = signal("");
/** At most a name and two figures stand side by side in the panel: the last two cycles of a comparison, else the first two asked for. The rest is one press away. `from`: the figure both columns are about, when their heads only say the cycle. */
export function narrow(sec: Section, d: AnswerE["data"], p: Pack): { sec: Section; d: AnswerE["data"]; less: boolean; from: string } {
  const none = { sec, d, less: false, from: "" }, q = sec.query; if (!d?.ok || sec.show !== "table" || q.kind !== "breakdown") return none;
  if (q.by && !q.measures?.length) { // one row for each place and each value of the second split, side by side in the table
    const xs = [...new Set(d.rows.map((r) => String(r[1] ?? "(none)")))].sort(); if (xs.length < 3 || xs.length > 14) return none;
    const keep = q.by === "cycle" ? xs.slice(-2) : xs.slice(0, 2), rows = d.rows.filter((r) => keep.includes(String(r[1] ?? "(none)"))), seen = new Set(rows.map((r) => r[0]));
    for (const r of d.rows) if (!seen.has(r[0])) { seen.add(r[0]); rows.push(r.map((v, i) => i === 0 ? v : i === 1 ? keep[0] : null)); } // a place with nothing in these two still has its line
    return { sec, d: { ...d, rows }, less: true, from: "" };
  }
  const ms = d.columns.filter((c) => c.role === "measure" && !c.hidden), cyc = (k: string) => /^(.*)_cycle_\d+$/.exec(k)?.[1], base = ms[0] && cyc(ms[0].key), same = base ? ms.filter((c) => cyc(c.key) === base) : [], two = (same.length > 2 ? same.slice(-2) : ms.slice(0, 2)).map((c) => c.key);
  const heads = two.map((k) => /^(.*), (cycle \d+)$/i.exec(sec.columnLabels?.[k] ?? mLabel(p, k))), from = heads.length === 2 && heads.every((h) => h && h[1] === heads[0]![1]) ? heads[0]![1] : "";
  if (ms.length < 3 && !from) return none;
  return { sec: from ? { ...sec, columnLabels: { ...sec.columnLabels, ...Object.fromEntries(two.map((k, i) => [k, heads[i]![2]])) } } : sec, d: { ...d, columns: d.columns.map((c) => c.role === "measure" && !two.includes(c.key) ? { ...c, hidden: true } : c) }, less: ms.length > 2, from };
}
export function AnswerCard({ e, turn, main, question }: { e: AnswerE; turn: string; main: boolean; question: string }) {
  const [how, setHow] = useState(false), [added, setAdded] = useState<"" | "in" | "new">(""), s = t(), p = pack.value, sec = e.section, d = e.data?.ok ? e.data : null, key = `${turn}-${e.id}`, open = unfolded.value[key] ?? (main || !usable(e));
  const spec = { ...newSpec({ audience: g.person.value.role === "partner" ? "partner" : "internal" }), sections: [sec] }, all = wideFig.value === key, room = isPhone() ? width.value - 58 : all ? 940 : 420, seen = inTime(sec, question) ? timed(forWhom(e.data)) : forWhom(e.data), cut = p ? narrow(sec, seen, p) : null, fig = all || !cut ? { sec, d: seen, less: !!cut?.less, from: "" } : cut;
  const plain = several(sec);
  const flip = () => { unfolded.value = { ...unfolded.value, [key]: !open }; };
  return <article className="ch-card" id={`ch-${key}`} data-open={open} aria-label={sec.title}><h3><button className="ch-fold" aria-expanded={open} onClick={flip}><span>{sec.title}</span>{!open && <b>{oneOf(e)}</b>}<span className="dg-i" data-i="down" /></button></h3>
    {open && <>{(e.how || fig.from) && <p className="ch-scope">{[fig.from, e.how?.area, e.how?.campaign, e.how && datesOf(e.how)].filter(Boolean).join(", ")}</p>}
    <div className={"ch-chart phone" + (sec.query.kind === "rows" ? "" : " ch-asked")}>{p ? <PackCtx.Provider value={p}><Paper.Provider value={room}><Body section={plain ? { ...fig.sec, status: false } : fig.sec} spec={spec} data={{ result: fig.d, query: sec.query, notNarrowed: [], loading: false }} live onFocus={() => setHow(true)} /></Paper.Provider></PackCtx.Provider> : <div className={"skeleton " + sec.show} />}</div>
    {fig.less && <button className="ch-link ch-cols" aria-expanded={all} onClick={() => { wideFig.value = all ? "" : key; }}>{all ? s.fewerCols : s.allCols}</button>}
    {d && ((d as Data & { truncated?: boolean }).truncated || !all && !!cut?.less && !!sec.query.by && d.rows.length >= (sec.query.limit ?? 12)) && <p className="ch-scope">{s.truncated}</p>}
    <div className="ch-foot">{d && d.rows.length > 0 && !reading.value && openReport.value && (added ? <button className="dg-btn dg-btn-text dg-btn-small" disabled={added === "new"} onClick={() => { openReport.value?.undo(); setAdded(""); }}>{added === "in" ? s.added : s.addedNew}</button> : <button className="dg-btn dg-btn-text dg-btn-small" onClick={() => setAdded(addAnswer(handed(sec, question)))}>{s.add}</button>)}
      <button className="dg-btn dg-btn-text dg-btn-small" aria-expanded={how} onClick={() => setHow(!how)}>{g.s.value.how.button}</button></div>
    {how && <HowBox how={e.how} d={d} q={sec.query} />}</>}</article>;
}

/* ---------- under the answer: the one thing to do with it, and where it comes from ---------- */
export function Next({ events, turn, last, asks, question }: { events: Event[]; turn: string; last: boolean; asks: boolean; question: string }) {
  const s = t(), [open, setOpen] = useState(false), [made, setMade] = useState<"" | "in" | "new" | "busy" | "failed">(""), figs = events.filter((e): e is AnswerE => e.type === "answer" && !!usable(e)), first = shownOf(figs)[0];
  const l = asks ? [] : together([...figs].sort((a, b) => +(b.id === first) - +(a.id === first)).map((e) => handed(e.section, question))), texts = events.filter((e): e is TextE => e.type === "text"), steps = [...new Set(events.flatMap((e) => e.type === "working" ? [e.text] : []))];
  const from = new Map(texts.flatMap((e) => ["agrees", "figures"].includes(markOf(e.check)) ? e.check!.figures ?? [] : []).map((f) => [[f.label, f.place, f.shown].join("|"), f])), marks = texts.map((e) => markOf(e.check)), sure = marks.includes("agrees") && marks.every((k) => k === "agrees" || k === "plain");
  useEffect(() => { if (made === "in" && !openReport.value) setMade(""); }, [openReport.value]);
  if (!l.length && !from.size && !steps.length) return null;
  return <div className="ch-next"><div className="ch-foot">
      {l.length > 0 && (made === "in" || made === "new" ? <><p className="ch-fate" role="status">{made === "in" ? s.addedAll : s.newOpened}</p>{made === "in" && <button className="dg-btn dg-btn-small" onClick={() => { openReport.value?.undo(); setMade(""); }}>{s.undo}</button>}</> : <button className={"dg-btn ch-make" + (last ? " dg-btn-primary" : "")} disabled={made === "busy"} onClick={() => { if (!reading.value) return setMade(makeReport(l)); setMade("busy"); makeDraft(l).then((ok) => setMade(ok ? "busy" : ""), () => setMade("failed")); }}>{!reading.value && openReport.value && openReport.value.spec.campaign === l[0].query.filters?.find((f) => f.dimension === "campaign")?.value ? s.addAll : s.make}</button>)}
      {sure && <span className="ch-ok"><span className="dg-i" data-i="check" />{s.agrees}</span>}{(from.size > 0 || steps.length > 0) && <button className="dg-btn dg-btn-text dg-btn-small ch-src" aria-expanded={open} onClick={() => setOpen(!open)}>{s.sources}</button>}</div>
    {made === "failed" && <p className="ch-fate" data-bad role="alert">{s.failed}</p>}
    {open && <div className="ch-how">{from.size > 0 && <><b>{s.from}</b><ul>{[...from.values()].map((f, i) => <li key={i}><button className="ch-from" onClick={(e) => jump(e.currentTarget, turn, f.answer)}>{[f.label, f.place].filter(Boolean).join(", ")}</button> <b>{f.shown}</b></li>)}</ul></>}
      {steps.length > 0 && <><b>{s.steps}</b><ol>{steps.map((x) => <li key={x}>{x}</li>)}</ol></>}</div>}</div>;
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

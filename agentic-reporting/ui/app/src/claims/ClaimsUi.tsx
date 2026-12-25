import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePack } from "../lib";
import { Dialog } from "../Popover";
import type { Section, Spec } from "../types";
import { applyFix, check, type Checked, type Facts, type Issue } from "../../../shared/claims/claims.ts";
import { factsOf } from "./figures";
import { isHeading, toCheck } from "../superset/plain";

export type Claims = { facts: Facts | null; failed: boolean; by: Map<string, Checked>; open: number; /** Sentences nobody could tie to a figure. */ loose: number; go: (part: string, measure?: string) => void; /** The answer once everything has been read. */ settled: () => Promise<number> };
export const ClaimsCtx = createContext<Claims | null>(null);
export const useClaims = () => useContext(ClaimsCtx);
const isWords = (s: Section) => s.show === "text" && s.block !== "issues" && !/^\|/.test(s.text ?? "") && !!s.text?.trim() && !isHeading(s);

/* Follows the page: read the figures it shows, check every written part against them. */
export function useClaimCheck(spec: Spec, view: Spec | undefined, pending: boolean, go: Claims["go"]): Claims {
  const pack = usePack(), given = useMemo(() => new Set(pack.reports.flatMap((r) => r.sections.map((s) => s.text)).filter(Boolean)), [pack]), words = spec.sections.filter((s) => isWords(s) && !given.has(s.text)), // a ready-made report's own explanation is not a claim somebody wrote
    wanted = spec.sections.some((s) => s.show === "text" && s.block !== "issues");
  const shown = view ?? spec, k = JSON.stringify([shown.audience, shown.filters, shown.sections.filter((s) => s.show !== "text").map((s) => [s.id, s.title, s.query, s.hidden])]);
  const [got, set] = useState<{ k: string; facts: Facts | null } | null>(null);
  useEffect(() => { if (!wanted || pending) return; let live = true; factsOf(pack, shown).then((facts) => live && set({ k, facts }), () => live && set({ k, facts: null })); return () => { live = false; }; }, [k, wanted, pending, pack]);
  const ready = !pending && got?.k === k, facts = ready ? got!.facts : null, tk = JSON.stringify(words.map((s) => [s.id, s.text]));
  const by = useMemo(() => new Map(facts ? words.map((s) => [s.id, check(toCheck(s.text!, facts.lines), facts)] as const) : []), [facts, tk]);
  const now = useRef({ done: false, open: 0 }), open = [...by.values()].reduce((n, c) => n + c.issues.length, 0); now.current = { done: !words.length || ready, open };
  const loose = [...by.values()].reduce((n, c) => n + c.sentences.filter((v) => v.result === "unchecked").length, 0);
  return { facts, failed: ready && !facts, by, open, loose, go, settled: async () => { for (let i = 0; i < 50 && !now.current.done; i++) await new Promise((r) => setTimeout(r, 100)); return now.current.open; } };
}

/* Marks travel through the text formatting as private characters: one opens, the next says which, one closes. */
const A = "\uE000", Z = "\uE001", BASE = 0xE100;
type Mark = { ask?: boolean; start: number; end: number; issue?: Issue; to?: { part: string; measure: string; title: string } };
const marksOf = (c: Checked): Mark[] => { const l = ([...c.issues.map((i): Mark => ({ start: i.start, end: i.end, issue: i })), ...c.matches.map((m): Mark => ({ start: m.start, end: m.end, to: { part: m.figure.part, measure: m.figure.measure, title: m.figure.partTitle } })), ...c.sentences.filter((v) => v.result === "unchecked").map((v): Mark => ({ start: v.end, end: v.end, ask: true }))]).sort((a, b) => a.start - b.start || (a.issue ? -1 : 1)); return l.filter((m, i) => !i || m.start >= l[i - 1].end).slice(0, 400); };
export function useMarks(id: string, text: string): { text: string; paint: (s: string) => ReactNode } {
  const cl = useClaims(), c = cl?.by.get(id), marks = useMemo(() => c ? marksOf(c) : [], [c]); if (!marks.length) return { text, paint: (s) => s };
  let out = "", p = 0; marks.forEach((m, i) => { out += text.slice(p, m.start) + A + String.fromCharCode(BASE + i) + text.slice(m.start, m.end) + Z; p = m.end; });
  return { text: out + text.slice(p), paint: (s) => s.split(/(\uE000[^\uE001]*\uE001)/).map((x, i) => {
    if (x[0] !== A) return x; const m = marks[x.charCodeAt(1) - BASE], w = x.slice(2, -1); if (!m) return w;
    if (m.ask) return <span key={i} className="cl-ask" role="img" aria-label="Not checked" title="Not checked. Compare this with the report yourself.">?</span>;
    return m.issue ? <mark key={i} className="cl-bad" title={m.issue.why}>{w}</mark> : <button key={i} type="button" className="cl-ok" title={`From "${m.to!.title}"`} onClick={(e) => { e.stopPropagation(); cl!.go(m.to!.part, m.to!.measure); }}>{w}</button>; }) };
}
/* The writing box, with the same underlines behind the letters. */
export function CheckedBox({ s, placeholder, onText }: { s: Section; placeholder: string; onText: (t: string) => void }) {
  const cl = useClaims(), text = s.text ?? "", back = useRef<HTMLDivElement>(null), bad = cl?.by.get(s.id)?.issues ?? []; let p = 0;
  return <div className="cl-box"><div className="cl-back" ref={back} aria-hidden="true">{bad.map((i, n) => { if (i.start < p) return null; const x = [text.slice(p, i.start), <u key={n}>{text.slice(i.start, i.end)}</u>]; p = i.end; return x; })}{text.slice(p)}{"\n"}</div>
    <textarea rows={9} value={text} placeholder={placeholder} onScroll={(e) => { if (back.current) back.current.scrollTop = e.currentTarget.scrollTop; }} onChange={(e) => onText(e.target.value)} /></div>;
}
export function ClaimList({ s, onText }: { s: Section; onText: (t: string) => void }) {
  const cl = useClaims(), c = cl?.by.get(s.id); if (!cl || !s.text?.trim()) return null;
  if (cl.failed) return <p className="hint">The numbers could not be read just now, so these words are not checked.</p>;
  if (!c) return <p className="hint" role="status">Checking the words against the figures…</p>;
  const loose = c.sentences.filter((v) => v.result === "unchecked"), sure = c.sentences.some((v) => v.result === "agrees");
  const from = [...new Map(c.matches.map((m) => [m.figure.part + text(s, m), m])).values()];
  return <div className="cl-list"><div role="status">{c.issues.length ? <h4>{c.issues.length} {c.issues.length === 1 ? "thing doesn't" : "things don't"} match the figures</h4> : !loose.length && sure ? <h4 className="cl-fine">Every sentence with a claim agrees with the figures</h4> : !loose.length ? <p className="hint">Nothing here to check against the figures.</p> : null}</div>
    {c.issues.length > 0 && <ul className="cl-issues">{c.issues.map((i, n) => <li key={n}><b>“{i.said}”</b><p>{i.why}</p>{i.fix && <button className="btn small quiet" onClick={() => onText(applyFix(s.text!, i.fix!))}>Change “{s.text!.slice(i.fix.start, i.fix.end)}” to “{i.fix.text}”</button>}</li>)}</ul>}
    {loose.length > 0 && <div className="cl-loose"><h4>Not checked: {loose.length} {loose.length === 1 ? "sentence" : "sentences"}</h4><p className="hint">The rules could not tie {loose.length === 1 ? "it" : "these"} to a figure. Compare {loose.length === 1 ? "it" : "them"} with the report yourself.</p><ul>{loose.map((v) => <li key={v.start}>{s.text!.slice(v.start, v.end).replace(/^[-*\s]+/, "")}</li>)}</ul></div>}
    {from.length > 0 && <details open={!c.issues.length}><summary>Where each number comes from</summary><ul className="cl-from">{from.map((m, n) => <li key={n}><button className="link" onClick={() => cl.go(m.figure.part, m.figure.measure)}><b>{text(s, m)}</b> {m.figure.partTitle}{m.figure.place ? `, ${m.figure.place}` : m.figure.period ? `, ${m.figure.period}` : ""}</button></li>)}</ul></details>}
    <p className="hint">Checked by fixed rules, not AI. A sentence they can’t judge is marked with a question mark.</p></div>;
}
const text = (s: Section, m: { start: number; end: number }) => (s.text ?? "").slice(m.start, m.end);

/* Before anything leaves: what is still open. A warning, never a block. */
export function ClaimSummary() {
  const cl = useClaims(); if (!cl?.open) return cl?.loose ? <p className="hint cl-soft">{cl.loose} {cl.loose === 1 ? "sentence" : "sentences"} in the written text could not be checked against the figures. Compare {cl.loose === 1 ? "it" : "them"} with the report yourself.</p> : null; const all = [...cl.by.values()].flatMap((c) => c.issues);
  return <div className="cl-warn" role="alert"><h4>{all.length} {all.length === 1 ? "thing" : "things"} in the written text {all.length === 1 ? "doesn't" : "don't"} match the figures</h4><ul>{all.slice(0, 5).map((i, n) => <li key={n}><b>“{i.said}”</b> {i.why}</li>)}</ul>{all.length > 5 && <p>And {all.length - 5} more.</p>}{cl.loose > 0 && <p>{cl.loose} more {cl.loose === 1 ? "sentence" : "sentences"} could not be checked.</p>}</div>;
}
export function ClaimGate({ what, onClose, onGo, onFix }: { what: string; onClose: () => void; onGo: () => void; onFix: () => void }) {
  return <Dialog title={`Before you ${what}`} size="small" onClose={onClose} foot={<><button className="btn quiet" onClick={onGo}>{what[0].toUpperCase() + what.slice(1)} anyway</button><button className="btn primary" onClick={onFix}>Fix the words</button></>}><ClaimSummary /></Dialog>;
}

/* Changing the report by asking. What is sent and what comes back: docs/CHAT-API.md, through v1's own client for it. */
import { useEffect, useRef, useState } from "preact/hooks";
import * as chat from "../../app/src/chat/api.ts";
import type { Check, Event, Proposal, Status } from "../../app/src/chat/api.ts";
import type { Data, Refusal } from "../../app/src/types";
import type { Filled, forChat } from "./fill.ts";
import { post, stillMe, type Can, type Saved, type Section, type Spec } from "./net.ts";

type Turn = { id: number; ask: string; events: Event[]; busy: boolean; problem?: string };
type Fate = { state: "busy" | "accepted" | "undone" | "dismissed" | "failed"; text?: string; /** How many steps back there were once it was in: its own Undo shows only while it is the last. */ step?: number };
const MARK: Record<string, string> = { corrected: "Corrected", unchecked: "Not checked", withheld: "Left out" };
const WHY: Record<string, string> = { OFFLINE: "You seem to be offline.", CUT: "The connection broke, so this answer is not complete." };

export function Chat({ can, spec, saved, campaign, part, checking, put, setup, undo, step }: { can: Can; spec: Spec; saved: Saved | null; campaign: string; part: Section | null; checking: boolean; put: (s: Spec, f?: Filled) => void; setup: ReturnType<typeof forChat>; undo: (() => void) | null; step: number }) {
  const [st, setSt] = useState<Status | null>(null), [turns, setTurns] = useState<Turn[]>([]), [text, setText] = useState(""), [fate, setFate] = useState<Record<string, Fate>>({}), talk = useRef<string>(), stop = useRef<AbortController>(), log = useRef<HTMLDivElement>(null), busy = turns.at(-1)?.busy;
  const check = () => chat.getStatus().then(setSt, () => setSt({ on: false, message: "The AI chat can't be reached just now. Everything else works." }));
  useEffect(() => { check(); return () => stop.current?.abort(); }, []);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [turns]);
  async function ask(message: string) {
    message = message.trim(); if (!message || busy || !(await stillMe())) return;
    const id = Date.now(), upd = (f: (t: Turn) => Turn) => setTurns((l) => l.map((t) => (t.id === id ? f(t) : t))), c = (stop.current = new AbortController());
    setText(""); setTurns((l) => [...l, { id, ask: message, events: [], busy: true }]);
    const body = { conversation: talk.current, message, context: { screen: "report" as const, report: { ...(saved && { id: saved.id, version: saved.version }), spec }, part: part?.id, campaign, language: "en", ...(!checking && { setup }) } };
    try { await chat.ask(body, c.signal, (e) => { if (e.type === "start") talk.current = e.conversation; upd((t) => ({ ...t, events: [...t.events, e] })); }); upd((t) => ({ ...t, busy: false })); }
    catch (e) { const x = e as chat.ChatError; if (x.code === "GONE") talk.current = undefined; upd((t) => ({ ...t, busy: false, problem: x.name === "AbortError" ? "Stopped." : x.message || WHY[x.code] || "That didn't work. Try again." })); }
  }
  const accept = async (p: Proposal) => { setFate({ ...fate, [p.id]: { state: "busy" } }); try { const r = await chat.accept(p.id, spec); put({ ...r.spec, title: spec.title }, (r as { setup?: Filled }).setup); setFate((f) => ({ ...f, [p.id]: { state: "accepted", step: Math.min(step, 30) + 1 } })); } catch (e) { const x = e as chat.ChatError; setFate((f) => ({ ...f, [p.id]: { state: "failed", text: x.code === "CHANGED" ? "The report has changed since this was suggested. Ask again." : x.message || "That didn't work. Ask again." } })); } };
  const starters = checking ? (part ? [`How is “${part.title}” worked out?`, `Which places stand out in “${part.title}”?`] : ["Which places are furthest from their target?", "What can I ask?"]) : part ? [`Remove “${part.title}”`, "Add refusals by ward to this report"] : ["Every week, with the lowest wards", "Add refusals by ward to this report", "What can I ask?"];
  return <section class="dg-card chat" aria-label="Ask for a change"><div class="dg-row"><h2 class="dg-h3">{checking ? "Ask about it" : "Ask for a change"}</h2>{st?.standIn && <span class="dg-tag" data-kind="warning">Stand-in, not AI</span>}</div>
    {!st ? <p class="q">Checking the chat</p> : !st.on ? <><p class="q">{st.message ?? "AI chat isn't switched on yet."}</p><button class="dg-btn dg-btn-small l" onClick={() => { setSt(null); check(); }}>Check Again</button></> : <>
      {st.standIn && !turns.length && <p class="q hint">Its answers are written in advance. It does change the report, once you accept.</p>}
      {!st.standIn && !turns.length && <p class="q hint">This is AI and can be wrong. Nothing changes until you accept it, and only you save and send.{!checking && " It can fill in the sections, who gets the report, when and as what. Partners and people by name you choose yourself."}</p>}
      {turns.length > 0 && <div class="log" ref={log} tabIndex={0} role="log" aria-label="Chat">{turns.map((t) => <TurnView key={t.id} can={can} t={t} fate={fate} step={step} undo={undo && ((p) => { undo(); setFate({ ...fate, [p.id]: { state: "undone" } }); })} accept={accept} dismiss={(p) => { chat.dismiss(p.id); setFate({ ...fate, [p.id]: { state: "dismissed" } }); }} ask={ask} />)}</div>}
      {(!turns.length || (checking && !busy)) && <div class="tries row">{starters.map((s) => <button class="try" onClick={() => ask(s)}>{s}</button>)}</div>}
      {part && <p class="q hint">About: {part.title}</p>}
      <form class="ask" onSubmit={(e) => { e.preventDefault(); ask(text); }}><textarea class="dg-input" rows={1} maxLength={2000} aria-label={checking ? "What do you want to know?" : "What should change?"} placeholder={checking ? (part ? `Ask about “${part.title}”` : "Ask about anything in the report") : "Such as: every week, with the lowest wards"} value={text} onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(text); } }} />
        {busy ? <button type="button" class="dg-btn dg-btn-small" onClick={() => { if (talk.current) chat.stopTalk(talk.current); stop.current?.abort(); }}>Stop</button> : <button class="dg-btn dg-btn-small" disabled={!text.trim()}>Ask</button>}</form></>}
  </section>;
}

function TurnView({ can, t, fate, step, undo, accept, dismiss, ask }: { can: Can; step: number; undo: ((p: Proposal) => void) | null; t: Turn; fate: Record<string, Fate>; accept: (p: Proposal) => void; dismiss: (p: Proposal) => void; ask: (s: string) => void }) {
  const last = t.events.at(-1), line = t.busy ? (last?.type === "working" ? last.text : "Working on it") : "";
  return <><p class="say me">{t.ask}</p>{t.events.map((e) => {
    if (e.type === "text") return <p class="say"><Words text={e.text} />{e.check && <Mark c={e.check} />}</p>;
    if (e.type === "answer") return <Answer title={e.section.title} data={e.data} how={e.how?.plain} />;
    if (e.type === "choices") return <div class="tries"><p>{e.text}</p>{e.options.map((o) => <button class="try" disabled={t.busy} onClick={() => ask(o)}>{o}</button>)}</div>;
    if (e.type === "confirm") return <div class="say card"><b>{e.title}</b>{e.lines.map((l) => <p>{l}</p>)}<p class="q">Nothing is sent from the chat here. Use the settings and the buttons at the foot of the page.</p></div>;
    if (e.type === "error") return <p class="say bad">{e.message}</p>;
    if (e.type !== "proposal") return null;
    const f = fate[e.id];
    if (e.kind === "new") return <NewType key={e.id} p={e} asked={t.ask} may={can.newType} gone={f?.state === "dismissed"} dismiss={() => dismiss(e)} />;
    return <div class="say card"><b>Suggested change</b><ul>{e.changes.map((c) => <li>{c.text}{c.check && <Mark c={c.check} />}</li>)}</ul>{!!e.left?.length && <p class="q">Could not do: {e.left.join(" ")}</p>}
      {f?.state === "accepted" ? <p class="q">{undo && f.step === step ? <>Done. It is not saved yet. <button class="dg-btn dg-btn-text dg-btn-small" onClick={() => undo(e)}>Undo</button></> : "This was put in. Look at the page for how it is now."}</p> : f?.state === "undone" ? <p class="q">Undone. The report is as it was before this change.</p> : f?.state === "dismissed" ? <p class="q">Dismissed. The report has not changed.</p> : <>{f?.text && <p class="bad">{f.text}</p>}{f?.state !== "failed" && <div class="dg-row"><button class="dg-btn dg-btn-small" disabled={f?.state === "busy"} onClick={() => accept(e)}>Accept</button><button class="dg-btn dg-btn-text dg-btn-small" onClick={() => dismiss(e)}>Dismiss</button></div>}</>}</div>;
  })}{line && <p class="q" role="status">{line}</p>}{t.problem && <p class="say bad">{t.problem}</p>}</>;
}
/** A whole new report becomes a report type of the person's own. Nothing is made before they press the button; the open report stays as it is. */
function NewType({ p, asked, may, gone, dismiss }: { p: Proposal; asked: string; may: boolean; gone: boolean; dismiss: () => void }) {
  const [title, setTitle] = useState((p.spec.title || p.title).slice(0, 80)), [question, setQuestion] = useState((p.spec.subtitle || asked).slice(0, 160)), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [made, setMade] = useState(""), taken = useRef<Spec>();
  const make = async (e: globalThis.Event) => { e.preventDefault(); if (busy) return; if (!title.trim() || !question.trim()) return setErr("Give it a name and the question it answers."); setBusy(true); setErr("");
    try { taken.current ??= (await chat.accept(p.id)).spec; setMade((await post<{ id: string }>("type", { title, question, spec: taken.current })).id); } catch (x) { setErr((x as Error).message || "That didn't work. Ask again."); } setBusy(false); };
  return <form class="say card" onSubmit={make}><b>{made ? "New report type made" : "Start a new report type?"}</b>
    {made ? <><p>“{title}” is saved for you only. The report open here has not changed.</p><a class="dg-link" href={`#/reports/${made}`}>Open It</a></> : <>
      <ul>{p.changes.map((c) => <li>{c.text}{c.check && <Mark c={c.check} />}</li>)}</ul>{!!p.left?.length && <p class="q">Could not do: {p.left.join(" ")}</p>}
      {gone ? <p class="q">Dismissed. Nothing was made.</p> : !may ? <p class="q">Your role can't make report types.</p> : <>
        <label class="dg-field"><span class="dg-label">Name</span><input class="dg-input" maxLength={80} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
        <label class="dg-field"><span class="dg-label">The question it answers</span><textarea class="dg-input" rows={2} maxLength={160} value={question} onInput={(e) => setQuestion(e.currentTarget.value)} /></label>
        <p class="q">It will work for any campaign and dates. Nothing is made until you press Create.</p>{err && <p class="bad" role="alert">{err}</p>}
        <div class="dg-row"><button class="dg-btn dg-btn-small" disabled={busy}>{busy ? "Creating" : "Create"}</button><button type="button" class="dg-btn dg-btn-text dg-btn-small" onClick={dismiss}>Dismiss</button></div></>}</>}</form>;
}
const Words = ({ text }: { text: string }) => <>{text.split("\n").map((l, i) => <>{i > 0 && <br />}{l}</>)}</>;
const Mark = ({ c }: { c: Check }) => (MARK[c.result] ? <small class="mark">{MARK[c.result]}{c.why ? `: ${c.why}` : ""}{c.was ? ` It first said: ${c.was}` : ""}</small> : null);
function Answer({ title, data, how }: { title: string; data: Data | Refusal; how?: string }) {
  if (!data.ok) return <p class="say bad">{data.error}</p>;
  const cols = data.columns.map((c, i) => ({ ...c, i })).filter((c) => !c.hidden && c.role !== "geo").slice(0, 3), num = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }), show = (v: string | number | null, f?: string) => (v === null ? "–" : typeof v !== "number" ? v : f === "percent" ? `${num.format(v * 100)}%` : num.format(v));
  return <div class="say card"><b>{title}</b><table><thead><tr>{cols.map((c) => <th class={c.role === "dim" ? "" : "num"}>{c.label}</th>)}</tr></thead><tbody>{data.rows.slice(0, 5).map((r) => <tr>{cols.map((c) => <td class={typeof r[c.i] === "number" ? "num" : ""}>{show(r[c.i] ?? null, (c as { format?: string }).format)}</td>)}</tr>)}</tbody></table>{data.rows.length > 5 && <p class="q">The first 5 of {data.rows.length}.</p>}{how && <p class="q">{how}</p>}</div>;
}

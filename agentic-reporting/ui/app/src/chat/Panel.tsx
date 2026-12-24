import { useEffect, useMemo, useRef, useState } from "react";
import { areaLabel, campFor, qText } from "../guide/ask.ts";
import * as g from "../guide/store.ts";
import { openPlace, openReport } from "../openReport";
import { suggest } from "../suggest";
import { needPack, pack } from "./pack.ts";
import { aboutReports, AnswerCard, blocksOf, ConfirmCard, markOf, Next, ProposalCard, shownOf, Unchecked, wideFig, onlyPoints, Words } from "./Parts";
import { ask, aside, busy, covers, draftText, fates, fresh, isOpen, isPhone, loadStatus, reading, selected, status, stop, t, turns, type Live } from "./talk.ts";

/** Three or four first questions, never more: about the open report and the part they picked, or else about the campaign, for this role and this page. */
function useFirst(): string[] {
  const s = t(), r = openReport.value, sel = selected(), p = pack.value, c = g.ctx.value, st = status.value, role = g.person.value.role, at = openPlace.value.at;
  const ideas = useMemo(() => p && r ? suggest(p, r.view).filter((x) => x.section.query.kind).slice(0, 2).map((x) => s.addIdea.replace("{x}", x.label)) : [], [p, r?.view, s]);
  if (reading.value) return reading.value.questions.slice(0, 4);
  if (r?.view.sections.length) return [...(sel ? [s.explain.replace("{x}", sel.title || s.untitled)] : []), s.sayReport, ...ideas].slice(0, 4);
  // What the assistant offers comes in English, and a stand-in answers only its own.
  const offered = st?.starters ?? [], own = s.first[role] ?? s.first.other, here = role === "partner" ? [] : s.firstAt[at] ?? [];
  const type = c && c.m.campTypes?.[campFor(c, g.home.value)], cat = !c ? [] : c.m.questions.map((q) => ({ q, r: c.m.reports.find((x) => x.key === q.report) })).filter((x) => x.r?.availability === "now" && (!type || !x.r.campaignTypes?.length || x.r.campaignTypes.includes(type)) && !(role === "partner" && !x.r.for.includes("partner"))).sort((a, b) => +b.r!.for.includes(role) - +a.r!.for.includes(role)).map((x) => qText(c, x.q));
  return [...new Set(st?.standIn ? [...offered, ...own] : [...here, ...own, ...cat])].slice(0, 4);
}
/** What a question will be about, said before it is asked. */
function Sees() {
  const s = t(), r = openReport.value, p = openPlace.value, sel = selected(), c = g.ctx.value;
  if (reading.value) return <div className="ch-sees"><span className="ch-at" title={reading.value.label}>{s.sees}: {reading.value.label}</span>{reading.value.note && <span>{reading.value.note}</span>}</div>;
  const l = [r?.spec.campaign || p.campaign, c ? areaLabel(c, g.home.value, true) : status.value?.me?.area, r ? `${s.report}: ${r.spec.title}` : s.wholePage[p.at]].filter(Boolean);
  return <div className="ch-sees"><span className="ch-at" title={l.join(" · ")}>{s.sees}: {l.join(" · ")}</span>{sel && <span className="dg-chip">{s.part}: {sel.title || s.untitled}<button aria-label={s.unpin} onClick={() => r!.select(null)}><span className="dg-i" data-i="close" /></button></span>}</div>;
}
/** While it works: what it has done, what it is doing, and the outline of the answer to come. */
function Waiting({ x }: { x: Live }) {
  const s = t(), steps = [s.starting, ...new Set(x.events.flatMap((e) => e.type === "working" ? [e.text] : []))], figure = x.events.some((e) => e.type === "answer"), now = figure ? s.writing : steps.pop()!;
  return <div className="ch-wait"><ul>{steps.slice(-4).map((w) => <li key={w}><span className="dg-i" data-i="check" />{w}</li>)}</ul><p className="ch-line"><i aria-hidden="true" />{now}</p>{x.slow > 0 && <p className="ch-scope">{x.slow === 2 ? s.verySlow : s.slow}</p>}
    <div className="ch-soon" aria-hidden="true"><i /><i /><i />{!figure && <b />}</div></div>;
}
function TurnView({ x, last }: { x: Live; last: boolean }) {
  const s = t(), blocks = useMemo(() => blocksOf(x.events), [x.events]), end = x.events.at(-1), line = x.state === "busy" && (end?.type === "working" ? end.text : !end || end.type === "start" ? s.starting : s.working), done = x.events.find((e) => e.type === "done");
  const gone = new Set(turns.value.flatMap((y) => y.events).flatMap((e) => e.type === "proposal" && e.replaces ? [e.replaces] : []));
  const marks = useMemo(() => { const n: Record<string, number> = {}; for (const e of x.events) if (e.type === "text") { const k = markOf(e.check); n[k] = (n[k] ?? 0) + 1; } return n; }, [x.events]), said = x.events.some((e) => e.type === "text"), unsure = x.events.filter((e): e is Extract<typeof e, { type: "text" }> => e.type === "text" && markOf(e.check) === "unchecked"), filing = aboutReports(x.message, x.events), quiet = unsure.some((e) => onlyPoints(e.text, filing)), acts = x.events.some((e) => ["proposal", "confirm", "choices", "error"].includes(e.type)), shown = shownOf(x.events.filter((e): e is Extract<typeof e, { type: "answer" }> => e.type === "answer")), lead = blocks.find((b) => "text" in b)?.k, odd = (marks.unchecked ?? 0) + (marks.corrected ?? 0) + (marks.withheld ?? 0);
  return <section className={"ch-turn" + (last ? " ch-last" : "")} aria-label={x.message}><p className="ch-me">{x.message}</p>
    {x.state === "busy" && !said && !acts && <Waiting x={x} />}
    {blocks.map((b) => "text" in b ? <Words key={b.k} pieces={b.text} turn={x.key} filing={filing} top={b.k === lead && blocks.length > 1} /> : b.e.type === "answer" ? <AnswerCard key={b.k} e={b.e} turn={x.key} main={shown.includes(b.e.id)} question={x.message} />
      : b.e.type === "proposal" ? gone.has(b.e.id) ? null : <ProposalCard key={b.k} p={b.e} turn={x.key} message={x.message} old={!last && !fates.value[b.e.id]} />
      : b.e.type === "confirm" ? <ConfirmCard key={b.k} x={b.e} message={x.message} old={!last && !fates.value[b.e.id]} />
      : b.e.type === "choices" ? <div key={b.k} className="ch-choices"><p>{b.e.text}</p>{last && <div>{b.e.options.map((o) => <button key={o} className="dg-btn dg-btn-small" disabled={busy()} onClick={() => ask(o)}>{o}</button>)}</div>}</div>
      : b.e.type === "error" ? <div key={b.k} className="dg-alert" data-kind="error" role="alert"><p>{b.e.message}</p>{b.e.retry && last && x.state !== "busy" && <button className="dg-btn dg-btn-small" onClick={() => ask(x.message, x.key)}>{s.retry}</button>}</div> : null)}
    {x.state !== "busy" && (odd > 1 || quiet) && <div className="ch-sum">{unsure.length > 0 && <Unchecked l={unsure} />}<p className="ch-scope">{[marks.agrees && `${s.agrees}: ${marks.agrees}`, marks.corrected && `${s.corrected}: ${marks.corrected}`, marks.withheld && `${s.withheld}: ${marks.withheld}`].filter(Boolean).join(" · ")}</p></div>}
    {reading.value?.changed && x.state !== "busy" && x.events.some((e) => e.type === "text" || e.type === "answer") && <p className="ch-scope">{reading.value.changed}</p>}
    {x.state !== "busy" && marks.figures > 0 && <p className="ch-scope">{s.figuresRight}</p>}
    {line && (said || acts) && <p className="ch-line"><i aria-hidden="true" />{line}</p>}
    {x.state !== "busy" && <Next question={x.message} events={x.events} turn={x.key} last={last} asks={acts} />}
    {x.state === "busy" && (said || acts) && x.slow > 0 && <p className="ch-scope">{x.slow === 2 ? s.verySlow : s.slow}</p>}
    {x.state === "stopped" && <p className="ch-scope">{s.stopped} {last && <button className="ch-link" onClick={() => ask(x.message, x.key)}>{s.askAgain}</button>}</p>}
    {done?.type === "done" && done.why === "limit" && <p className="ch-scope">{s.limit}</p>}
    {x.problem && <div className="dg-alert" data-kind="error" role="alert"><p>{x.problem.text}</p>{x.problem.retry && last && <button className="dg-btn dg-btn-small" onClick={() => ask(x.message, x.key)}>{s.retry}</button>}</div>}
  </section>;
}
const Arrow = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
/** The other two ways to the same figures, for whoever would rather tap than type. */
const Else = () => <p className="ch-else"><a href="/#/ask" onClick={() => { if (isPhone()) isOpen.value = false; }}>{t().build}</a><a href="/#/data" onClick={() => { if (isPhone()) isOpen.value = false; }}>{t().allData}</a></p>;
export default function Panel() {
  const s = t(), open = isOpen.value, phone = isPhone(), hidden = !open || (covers() && aside.value), st = status.value, l = turns.value, on = !!st?.on, [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null), log = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null), first = useFirst();
  useEffect(() => { if (open) { if (!status.value?.on) loadStatus(); } }, [open]);
  useEffect(() => { if (on && open) needPack(); }, [on, open]);
  useEffect(() => { if (draftText.value) { setText(draftText.value); draftText.value = ""; } }, [draftText.value]);
  useEffect(() => { if (open && !hidden) (phone ? head.current : box.current ?? head.current)?.focus({ preventScroll: true }); }, [open, hidden, on]);
  // Covering the whole phone screen: what is underneath can't be reached until it closes.
  useEffect(() => { if (hidden || !phone) return; const els = [...document.querySelectorAll<HTMLElement>(".skip, header.top, #main, .nav-low, .rd-skip, .rd-bar, .rd-demo, .rd-file")]; els.forEach((e) => { e.inert = true; }); return () => els.forEach((e) => { e.inert = false; }); }, [hidden, phone, openPlace.value.at]);
  // A new question goes to the top and stays there, so the first line of the answer is what they see, however long it gets.
  const tail = l.at(-1);
  useEffect(() => { const el = log.current, q = el?.querySelector<HTMLElement>(".ch-turn:last-of-type"); if (el && q) el.scrollTop += q.getBoundingClientRect().top - el.getBoundingClientRect().top - 8; }, [tail?.key, hidden]);
  useEffect(() => { const el = box.current; if (!el) return; el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight + 2, 160) + "px"; }, [text, on, hidden]);
  const go = (m: string) => { setText(""); ask(m); (phone ? head.current : box.current)?.focus({ preventScroll: true }); }; // the tapped question goes away, so the focus moves on and Escape still closes
  const submit = () => { if (text.trim() && !busy() && text.length <= 2000) go(text); };
  const wide = !phone && !!wideFig.value && l.some((x) => wideFig.value.startsWith(x.key + "-"));
  useEffect(() => { if (hidden) wideFig.value = ""; }, [hidden]);
  return <aside className={"ch-panel" + (wide ? " ch-wide" : "")} role={phone ? "dialog" : undefined} aria-modal={phone || undefined} aria-label={s.title} hidden={hidden} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); isOpen.value = false; } }}>
    <header className="ch-head"><h2 ref={head} tabIndex={-1}>{s.title}</h2>{st?.standIn && <span className="dg-tag ch-small" data-kind="info" title={s.standInNote}>{s.standIn}</span>}
      {l.length > 0 && on && <button className="dg-btn dg-btn-text dg-btn-small" onClick={() => { fresh(); box.current?.focus(); }}>{s.fresh}</button>}
      <button className="ch-x" aria-label={s.close} onClick={() => { isOpen.value = false; }}><span className="dg-i" data-i="close" /></button></header>
    {st?.notice && <p className="ch-notice" role="note">{st.notice}</p>}
    {!on ? <div className="ch-off">{st ? <><h3>{st.message ?? s.failed}</h3>{!/works/.test(st.message ?? "") && <p>{s.off}</p>}{st.code !== "NOT_FOR_YOU" && <button className="dg-btn dg-btn-small" onClick={() => { status.value = null; loadStatus(); }}>{st.code === "NO_KEY" ? s.checkAgain : s.retry}</button>}</> : <p className="ch-line"><i aria-hidden="true" />{s.checking}</p>}<Else /></div> : <>
      <div className="ch-log" ref={log} role="log" aria-live="polite" aria-busy={busy()} tabIndex={0} aria-label={s.title}>
        {!l.length && <div className="ch-hello"><h3>{openReport.value ? s.helloReport : s.hello}</h3><ul>{first.map((q) => <li key={q}><button className="ch-q" onClick={() => go(q)}><span>{q}</span><Arrow /></button></li>)}</ul><p className="ch-scope">{st!.standIn ? s.standInNote : s.helloNote}</p><Else /></div>}
        {l.map((x, i) => <TurnView key={x.key} x={x} last={i === l.length - 1} />)}
      </div>
      <form className="ch-box" onSubmit={(e) => { e.preventDefault(); submit(); }}><Sees />
        <div><textarea ref={box} rows={1} className="dg-input" aria-label={s.box} placeholder={s.placeholder} value={text} onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !(e as any).isComposing) { e.preventDefault(); submit(); } }} />
          {busy() ? <button type="button" className="dg-btn dg-btn-small ch-stop" onClick={stop}>{s.stop}</button> : <button className="ch-send" aria-label={s.send} title={s.send} disabled={!text.trim() || text.length > 2000}><Arrow /></button>}</div>
        {text.length > 2000 && <p className="dg-error">{s.tooLong}</p>}</form></>}
  </aside>;
}

import { useEffect, useMemo, useRef, useState } from "react";
import { areaLabel, campFor, qText } from "../guide/ask.ts";
import * as g from "../guide/store.ts";
import { openPlace, openReport } from "../openReport";
import { suggest } from "../suggest";
import { needPack, pack } from "./pack.ts";
import { AnswerCard, blocksOf, ConfirmCard, markOf, ProposalCard, Words } from "./Parts";
import { ask, aside, busy, covers, fates, fresh, isOpen, isPhone, loadStatus, reading, selected, status, stop, t, turns, type Live } from "./talk.ts";

/** First questions: from the open report and the part they picked, then from the assistant and the catalogue. */
function useFirst(): [string, string[]][] {
  const s = t(), r = openReport.value, sel = selected(), p = pack.value, c = g.ctx.value, starters = status.value?.starters ?? [], role = g.person.value.role;
  const ideas = useMemo(() => p && r ? suggest(p, r.view).filter((x) => x.section.query.kind).slice(0, 2).map((x) => s.addIdea.replace("{x}", x.label)) : [], [p, r?.view, s]);
  const type = c && c.m.campTypes?.[campFor(c, g.home.value)], cat = !c ? [] : c.m.questions.map((q) => ({ q, r: c.m.reports.find((x) => x.key === q.report) })).filter((x) => x.r?.availability === "now" && (!type || !x.r.campaignTypes?.length || x.r.campaignTypes.includes(type)) && !(role === "partner" && !x.r.for.includes("partner"))).sort((a, b) => +b.r!.for.includes(role) - +a.r!.for.includes(role)).map((x) => qText(c, x.q));
  const mine = r?.view.sections.length ? [...(sel ? [s.explain.replace("{x}", sel.title || s.untitled)] : []), s.sayReport, ...ideas] : [];
  if (reading.value) return [[s.aboutReport, reading.value.questions]];
  return [[s.aboutReport, mine.slice(0, 4)], [s.aboutData, [...new Set([...starters.slice(0, 3), ...cat])].slice(0, r ? 3 : 5)]].filter(([, l]) => l.length) as [string, string[]][];
}
/** What a question will be about, said before it is asked. */
function Sees() {
  const s = t(), r = openReport.value, p = openPlace.value, sel = selected(), c = g.ctx.value;
  if (reading.value) return <div className="ch-sees"><span>{s.sees}: {reading.value.label}</span>{reading.value.note && <span>{reading.value.note}</span>}</div>;
  const l = [r?.spec.campaign || p.campaign, c ? areaLabel(c, g.home.value, true) : status.value?.me?.area, r ? `${s.report}: ${r.spec.title}` : s.wholePage[p.at]].filter(Boolean);
  return <div className="ch-sees"><span>{s.sees}: {l.join(" · ")}</span>{sel && <span className="dg-chip">{s.part}: {sel.title || s.untitled}<button aria-label={s.unpin} onClick={() => r!.select(null)}><span className="dg-i" data-i="close" /></button></span>}</div>;
}
function TurnView({ x, last }: { x: Live; last: boolean }) {
  const s = t(), blocks = useMemo(() => blocksOf(x.events), [x.events]), end = x.events.at(-1), line = x.state === "busy" && (end?.type === "working" ? end.text : !end || end.type === "start" ? s.starting : s.working), done = x.events.find((e) => e.type === "done");
  const gone = new Set(turns.value.flatMap((y) => y.events).flatMap((e) => e.type === "proposal" && e.replaces ? [e.replaces] : []));
  const marks = useMemo(() => { const n: Record<string, number> = {}; for (const e of x.events) if (e.type === "text") { const k = markOf(e.check); n[k] = (n[k] ?? 0) + 1; } return n; }, [x.events]), odd = (marks.unchecked ?? 0) + (marks.corrected ?? 0) + (marks.withheld ?? 0);
  return <section className={"ch-turn" + (last ? " ch-last" : "")} aria-label={x.message}><p className="ch-me">{x.message}</p>
    {blocks.map((b) => "text" in b ? <Words key={b.k} pieces={b.text} turn={x.key} /> : b.e.type === "answer" ? <AnswerCard key={b.k} e={b.e} turn={x.key} />
      : b.e.type === "proposal" ? gone.has(b.e.id) ? null : <ProposalCard key={b.k} p={b.e} turn={x.key} message={x.message} old={!last && !fates.value[b.e.id]} />
      : b.e.type === "confirm" ? <ConfirmCard key={b.k} x={b.e} message={x.message} old={!last && !fates.value[b.e.id]} />
      : b.e.type === "choices" ? <div key={b.k} className="ch-choices"><p>{b.e.text}</p>{last && <div>{b.e.options.map((o) => <button key={o} className="dg-btn dg-btn-small" disabled={busy()} onClick={() => ask(o)}>{o}</button>)}</div>}</div>
      : b.e.type === "error" ? <div key={b.k} className="dg-alert" data-kind="error" role="alert"><p>{b.e.message}</p>{b.e.retry && last && x.state !== "busy" && <button className="dg-btn dg-btn-small" onClick={() => ask(x.message, x.key)}>{s.retry}</button>}</div> : null)}
    {x.state !== "busy" && odd > 1 && <p className="ch-scope ch-sum">{[marks.agrees && `${s.agrees}: ${marks.agrees}`, marks.unchecked && `${s.unchecked}: ${marks.unchecked}`, marks.corrected && `${s.corrected}: ${marks.corrected}`, marks.withheld && `${s.withheld}: ${marks.withheld}`].filter(Boolean).join(" · ")}</p>}
    {reading.value?.changed && x.state !== "busy" && x.events.some((e) => e.type === "text" || e.type === "answer") && <p className="ch-scope">{reading.value.changed}</p>}
    {x.state !== "busy" && marks.figures > 0 && <p className="ch-scope">{s.figuresRight}</p>}
    {line && <p className="ch-line"><i aria-hidden="true" />{line}</p>}
    {x.state === "busy" && x.slow > 0 && <p className="ch-scope">{x.slow === 2 ? s.verySlow : s.slow}</p>}
    {x.state === "stopped" && <p className="ch-scope">{s.stopped} {last && <button className="ch-link" onClick={() => ask(x.message, x.key)}>{s.askAgain}</button>}</p>}
    {done?.type === "done" && done.why === "limit" && <p className="ch-scope">{s.limit}</p>}
    {x.problem && <div className="dg-alert" data-kind="error" role="alert"><p>{x.problem.text}</p>{x.problem.retry && last && <button className="dg-btn dg-btn-small" onClick={() => ask(x.message, x.key)}>{s.retry}</button>}</div>}
  </section>;
}
export default function Panel() {
  const s = t(), open = isOpen.value, phone = isPhone(), hidden = !open || (covers() && aside.value), st = status.value, l = turns.value, on = !!st?.on, [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null), log = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null), first = useFirst();
  useEffect(() => { if (open) { if (!status.value?.on) loadStatus(); } }, [open]);
  useEffect(() => { if (on && open) needPack(); }, [on, open]);
  useEffect(() => { if (open && !hidden) (phone ? head.current : box.current ?? head.current)?.focus({ preventScroll: true }); }, [open, hidden, on]);
  // Covering the whole phone screen: what is underneath can't be reached until it closes.
  useEffect(() => { if (hidden || !phone) return; const els = [...document.querySelectorAll<HTMLElement>(".skip, header.top, #main, .nav-low, .rd-skip, .rd-bar, .rd-demo, .rd-file")]; els.forEach((e) => { e.inert = true; }); return () => els.forEach((e) => { e.inert = false; }); }, [hidden, phone, openPlace.value.at]);
  // A new question goes to the top and stays there, so the first line of the answer is what they see, however long it gets.
  const tail = l.at(-1);
  useEffect(() => { const el = log.current, q = el?.querySelector<HTMLElement>(".ch-turn:last-of-type"); if (el && q) el.scrollTop += q.getBoundingClientRect().top - el.getBoundingClientRect().top - 8; }, [tail?.key, hidden]);
  useEffect(() => { const el = box.current; if (!el) return; el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight + 2, 160) + "px"; }, [text, on, hidden]);
  const go = (m: string) => { setText(""); ask(m); };
  const submit = () => { if (text.trim() && !busy() && text.length <= 2000) go(text); };
  return <aside className="ch-panel" role={phone ? "dialog" : undefined} aria-modal={phone || undefined} aria-label={s.title} hidden={hidden} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); isOpen.value = false; } }}>
    <header className="ch-head"><h2 ref={head} tabIndex={-1}>{s.title}</h2>{st?.standIn && <span className="dg-tag ch-small" data-kind="info" title={s.standInNote}>{s.standIn}</span>}
      {l.length > 0 && on && <button className="dg-btn dg-btn-text dg-btn-small" onClick={() => { fresh(); box.current?.focus(); }}>{s.fresh}</button>}
      <button className="ch-x" aria-label={s.close} onClick={() => { isOpen.value = false; }}><span className="dg-i" data-i="close" /></button></header>
    {st?.notice && <p className="ch-notice" role="note">{st.notice}</p>}
    {!on ? <div className="ch-off">{st ? <><h3>{st.message ?? s.failed}</h3>{!/works/.test(st.message ?? "") && <p>{s.off}</p>}<button className="dg-btn dg-btn-small" onClick={() => { status.value = null; loadStatus(); }}>{st.code === "NO_KEY" ? s.checkAgain : s.retry}</button></> : <p className="ch-line"><i aria-hidden="true" />{s.checking}</p>}</div> : <>
      <div className="ch-log" ref={log} role="log" aria-live="polite" aria-busy={busy()} tabIndex={0} aria-label={s.title}>
        {!l.length && <div className="ch-hello"><p>{s.hello}</p><p className="ch-scope">{s.helloNote}</p>{st!.standIn && <p className="ch-scope">{s.standInNote}</p>}{first.map(([h, qs]) => <section key={h}><h3>{h}</h3><ul>{qs.map((q) => <li key={q}><button className="ch-q" onClick={() => go(q)}>{q}</button></li>)}</ul></section>)}</div>}
        {l.map((x, i) => <TurnView key={x.key} x={x} last={i === l.length - 1} />)}
      </div>
      <form className="ch-box" onSubmit={(e) => { e.preventDefault(); submit(); }}><Sees />
        <div><textarea ref={box} rows={1} className="dg-input" aria-label={s.box} placeholder={s.placeholder} value={text} onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !(e as any).isComposing) { e.preventDefault(); submit(); } }} />
          {busy() ? <button type="button" className="dg-btn dg-btn-small" onClick={stop}>{s.stop}</button> : <button className="dg-btn dg-btn-primary dg-btn-small" disabled={!text.trim() || text.length > 2000}>{s.send}</button>}</div>
        {text.length > 2000 && <p className="dg-error">{s.tooLong}</p>}</form></>}
  </aside>;
}

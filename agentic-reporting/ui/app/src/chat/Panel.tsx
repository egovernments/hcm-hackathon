import { signal } from "@preact/signals";
import { useEffect, useMemo, useRef, useState } from "react";
import { areaLabel, campFor, qText } from "../guide/ask.ts";
import * as g from "../guide/store.ts";
import { openPlace, openReport } from "../openReport";
import { suggest } from "../suggest";
import { needPack, pack } from "./pack.ts";
import { aboutReports, AnswerCard, blocksOf, ConfirmCard, markOf, Next, ProposalCard, shownOf, Unchecked, wideFig, onlyPoints, Words } from "./Parts";
import { Asked, Chips, Composer, Icon, Now } from "./View.tsx";
import { ask, aside, busy, covers, draftText, fates, forgotten, fresh, isOpen, isPhone, loadStatus, reading, selected, status, stop, t, turns, type Live } from "./talk.ts";
import { person } from "../access.ts";
import { keepTyped, typedBy } from "./typed.ts";

/** Three or four first questions, never more: about the open report and the part they picked, or else about the campaign, for this role and this page. */
function useFirst(): string[] {
  const s = t(), r = openReport.value, sel = selected(), p = pack.value, c = g.ctx.value, st = status.value, role = g.person.value.role, at = openPlace.value.at;
  const ideas = useMemo(() => p && r ? suggest(p, r.view).filter((x) => x.section.query.kind).slice(0, 2).map((x) => s.addIdea.replace("{x}", x.label)) : [], [p, r?.view, s]);
  if (reading.value) return reading.value.questions.slice(0, 4);
  if (r?.setup) return r.setup.checking ? sel ? [s.worked.replace("{x}", sel.title || s.untitled), s.standOut.replace("{x}", sel.title || s.untitled)] : s.checkFirst : [...(sel ? [s.remove.replace("{x}", sel.title || s.untitled)] : []), ...s.setupFirst];
  if (r?.view.sections.length) return [...(sel ? [s.explain.replace("{x}", sel.title || s.untitled)] : []), s.sayReport, ...ideas].slice(0, 4);
  // What the assistant offers comes in English, and a stand-in answers only its own.
  const offered = st?.starters ?? [], own = s.first[role] ?? s.first.other, here = role === "partner" ? [] : s.firstAt[at] ?? [];
  const type = c && c.m.campTypes?.[campFor(c, g.home.value)], cat = !c ? [] : c.m.questions.map((q) => ({ q, r: c.m.reports.find((x) => x.key === q.report) })).filter((x) => x.r?.availability === "now" && (!type || !x.r.campaignTypes?.length || x.r.campaignTypes.includes(type)) && !(role === "partner" && !x.r.for.includes("partner"))).sort((a, b) => +b.r!.for.includes(role) - +a.r!.for.includes(role)).map((x) => qText(c, x.q));
  return [...new Set(st?.standIn ? [...offered, ...own] : [...here, ...own, ...cat])].slice(0, 4);
}
/** What a question will be about, said before it is asked. */
function Sees() {
  const s = t(), r = openReport.value, p = openPlace.value, sel = selected(), c = g.ctx.value;
  if (reading.value) return <><span className="ch-at" title={`${s.sees} ${reading.value.label}`}>{s.sees} {reading.value.label}</span>{reading.value.note && <span>{reading.value.note}</span>}</>;
  const l = [r?.spec.campaign || p.campaign, c ? areaLabel(c, g.home.value, true) : status.value?.me?.area, r ? `${s.report}: ${r.spec.title}` : s.wholePage[p.at]].filter(Boolean), short = [r?.spec.campaign || p.campaign, c && areaLabel(c, g.home.value, true).split(", ")[0], r?.spec.title].filter(Boolean).join(", ");
  return <>{short && <span className="ch-at" title={`${s.sees} ${l.join(", ")}`}>{s.sees} {short}</span>}{sel && <span className="dg-chip">{sel.title || s.untitled}<button type="button" aria-label={s.unpin} onClick={() => r!.select(null)}><span className="dg-i" data-i="close" /></button></span>}</>;
}
function TurnView({ x, last }: { x: Live; last: boolean }) {
  const s = t(), blocks = useMemo(() => blocksOf(x.events), [x.events]), end = x.events.at(-1), line = x.state === "busy" && (end?.type === "working" ? end.text : !end || end.type === "start" ? s.starting : s.writing), done = x.events.find((e) => e.type === "done");
  const gone = new Set(turns.value.flatMap((y) => y.events).flatMap((e) => e.type === "proposal" && e.replaces ? [e.replaces] : []));
  const texts = x.events.filter((e): e is Extract<typeof e, { type: "text" }> => e.type === "text"), filing = aboutReports(x.message, x.events), hidden = texts.filter((e) => markOf(e.check) === "unchecked" && onlyPoints(e.text, filing)), acts = x.events.some((e) => ["proposal", "confirm", "choices", "error"].includes(e.type)), shown = shownOf(x.events.filter((e): e is Extract<typeof e, { type: "answer" }> => e.type === "answer"));
  return <section className={"ch-turn" + (last ? " ch-last" : "")} aria-label={x.message}><Asked text={x.message} />
    {blocks.map((b) => "text" in b ? <Words key={b.k} pieces={b.text} turn={x.key} filing={filing} /> : b.e.type === "answer" ? <AnswerCard key={b.k} e={b.e} turn={x.key} main={shown.includes(b.e.id)} question={x.message} />
      : b.e.type === "proposal" ? gone.has(b.e.id) ? null : <ProposalCard key={b.k} p={b.e} turn={x.key} message={x.message} old={!last && !fates.value[b.e.id]} />
      : b.e.type === "confirm" ? <ConfirmCard key={b.k} x={b.e} message={x.message} old={!last && !fates.value[b.e.id]} />
      : b.e.type === "choices" ? <div key={b.k} className="ch-choices"><p>{b.e.text}</p>{last && <Chips list={b.e.options} onPick={ask} off={busy()} />}</div>
      : b.e.type === "error" ? <div key={b.k} className="dg-alert" data-kind="error" role="alert"><p>{b.e.message}</p>{b.e.retry && last && x.state !== "busy" && <button className="dg-btn dg-btn-small" onClick={() => ask(x.message, x.key)}>{s.retry}</button>}</div> : null)}
    {x.state !== "busy" && hidden.length > 0 && <div><Unchecked l={hidden} /></div>}
    {reading.value?.changed && x.state !== "busy" && (texts.length > 0 || shown.length > 0) && <p className="ch-scope">{reading.value.changed}</p>}
    {x.state !== "busy" && texts.some((e) => markOf(e.check) === "figures") && <p className="ch-scope">{s.figuresRight}</p>}
    {line && <Now text={line} />}
    {x.state !== "busy" && <Next question={x.message} events={x.events} turn={x.key} asks={acts} />}
    {x.state === "busy" && x.slow > 0 && <p className="ch-scope">{x.slow === 2 ? s.verySlow : s.slow}</p>}
    {x.state === "stopped" && <p className="ch-scope">{s.stopped} {last && <button className="ch-link" onClick={() => ask(x.message, x.key)}>{s.askAgain}</button>}</p>}
    {done?.type === "done" && done.why === "limit" && <p className="ch-scope">{s.limit}</p>}
    {x.problem && <div className="dg-alert" data-kind="error" role="alert"><p>{x.problem.text}</p>{x.problem.retry && last && <button className="dg-btn dg-btn-small" onClick={() => ask(x.message, x.key)}>{s.retry}</button>}</div>}
  </section>;
}
/** The other two ways to the same figures, for whoever would rather tap than type. */
const Else = () => <p className="ch-else"><a href="/#/ask" onClick={() => { if (isPhone()) isOpen.value = false; }}>{t().build}</a><a href="/#/data" onClick={() => { if (isPhone()) isOpen.value = false; }}>{t().allData}</a></p>;
/** The conversation over the whole page, with a reading column in the middle. */
const full = signal(false);
export default function Panel() {
  const s = t(), open = isOpen.value, phone = isPhone(), hidden = !open || (covers() && aside.value), st = status.value, l = turns.value, on = !!st?.on, who = person.value.id, [text, setText] = useState(() => typedBy(who)?.text ?? "");
  const box = useRef<HTMLTextAreaElement>(null), log = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null), first = useFirst();
  useEffect(() => { if (open) { if (!status.value?.on) loadStatus(); } }, [open]);
  useEffect(() => { if (on && open) needPack(); }, [on, open]);
  useEffect(() => { if (draftText.value) { setText(draftText.value); draftText.value = ""; } }, [draftText.value]);
  useEffect(() => { keepTyped(who, text, open); }, [text, open]);
  useEffect(() => { if (open && !hidden) (phone ? head.current : box.current ?? head.current)?.focus({ preventScroll: true }); }, [open, hidden, on]);
  // Covering the whole phone screen: what is underneath can't be reached until it closes.
  useEffect(() => { if (hidden || !phone) return; const els = [...document.querySelectorAll<HTMLElement>(".skip, header.top, #main, .nav-low, .rd-skip, .rd-bar, .rd-demo, .rd-file")]; els.forEach((e) => { e.inert = true; }); return () => els.forEach((e) => { e.inert = false; }); }, [hidden, phone, openPlace.value.at]);
  // A new question goes to the top and stays there, so the first line of the answer is what they see, however long it gets.
  const tail = l.at(-1);
  useEffect(() => { const el = log.current, q = el?.querySelector<HTMLElement>(".ch-turn:last-of-type"); if (el && q) el.scrollTop += q.getBoundingClientRect().top - el.getBoundingClientRect().top - 8; }, [tail?.key, hidden]);
  const go = (m: string) => { setText(""); ask(m); (phone ? head.current : box.current)?.focus({ preventScroll: true }); }; // the tapped question goes away, so the focus moves on and Escape still closes
  const all = full.value && !phone, wide = !phone && !all && !!wideFig.value && l.some((x) => wideFig.value.startsWith(x.key + "-"));
  useEffect(() => { if (hidden) { wideFig.value = ""; full.value = false; } }, [hidden]);
  return <aside className={"ch-panel ch-talk" + (all ? " ch-page" : wide ? " ch-wide" : "")} role={phone || all ? "dialog" : undefined} aria-modal={phone || undefined} aria-label={s.title} hidden={hidden} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); if (all) full.value = false; else isOpen.value = false; } }}>
    <header className="ch-head"><h2 ref={head} tabIndex={-1}>{s.title}</h2>{st?.standIn && <span className="dg-tag" data-kind="info" title={s.standInNote}>{s.standIn}</span>}<span className="ch-gap" />
      {l.length > 0 && on && <button className="ch-icon ch-new" onClick={() => { fresh(); box.current?.focus(); }}><Icon i="fresh" /><span>{s.fresh}</span></button>}
      {!phone && on && <button className="ch-icon ch-full" aria-label={all ? s.beside : s.wholePageView} title={all ? s.beside : s.wholePageView} onClick={() => { full.value = !all; }}><Icon i={all ? "small" : "full"} /></button>}
      <button className="ch-icon" aria-label={s.close} title={s.close} onClick={() => { isOpen.value = false; }}><Icon i="close" /></button></header>
    {on && forgotten.value && <p className="ch-notice" role="status">{s.forgotten}</p>}
    {st?.notice && <p className="ch-notice" role="note">{st.notice}</p>}
    {!on ? <div className="ch-hello ch-off">{st ? <><h3>{st.message ?? s.failed}</h3>{!/works/.test(st.message ?? "") && <p>{s.off}</p>}{st.code !== "NOT_FOR_YOU" && <button className="dg-btn dg-btn-small" onClick={() => { status.value = null; loadStatus(); }}>{st.code === "NO_KEY" ? s.checkAgain : s.retry}</button>}</> : <Now text={s.checking} />}<Else /></div> : <>
      <div className="ch-log" ref={log} role="log" aria-live="polite" aria-busy={busy()} tabIndex={0} aria-label={s.title}>
        {!l.length && <div className="ch-hello"><h3>{openReport.value ? s.helloReport : s.hello}</h3><p className="ch-scope">{st!.standIn ? s.standInNote : openReport.value?.setup && !openReport.value.setup.checking ? s.setupNote : s.helloNote}</p><Chips list={first} onPick={go} /><Else /></div>}
        {l.map((x, i) => <TurnView key={x.key} x={x} last={i === l.length - 1} />)}
      </div>
      <Composer box={box} s={openReport.value?.setup && !openReport.value.setup.checking ? { ...s, placeholder: s.setupBox } : s} value={text} onInput={setText} onSend={() => go(text)} onStop={stop} busy={busy()}><Sees /></Composer></>}
  </aside>;
}

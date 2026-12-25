/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { bridge } from "../guide/store.ts";
import { usePack } from "../lib.ts";
import { newSpec, withCampaign } from "../store.ts";
import type { Pack } from "../types.ts";
import { Crumbs, Dialog, Loading, Problem, useRead } from "./bits.tsx";
import { post, howOften, list, low, shortDay, type Can, type Draft, type Me, type Send, type Type } from "./net.ts";

/** What people need first, in this order; then what campaign teams ask for by name. Only those whose every part is in the data get a card. */
const FIRST = ["t_daily-progress", "t_campaign-review", "t_areas-to-check"], CARDS = [...FIRST, "t_performance-by-area", "t_stock-ledger", "t_registration", "t_sync-status", "t_sop-anomalies", "t_mop-up"];
const WHO: Record<string, string> = { national: "national", state: "state", district: "district", supervisor: "field supervisor", partner: "partner", analyst: "analyst" };
const live = (t: Type) => t.sends.filter((s) => s.active && !s.finished);

/** What the next page is for: the parts and texts, and who gets it. Whoever sees no figures only does the second. */
const toDo = (may: boolean, quiet?: boolean) => (!may ? "View" : quiet ? "Set Up" : "Edit and Set Up");

function Row({ t, may, quiet }: { t: Type; may: boolean; quiet?: boolean }) {
  const on = live(t), to = [...new Set(on.flatMap((s) => s.toWords))], last = t.sends.map((s) => s.last).filter((x) => !!x).sort((a, b) => (a!.at < b!.at ? 1 : -1))[0];
  return <tr><th scope="row"><a class="dg-link" href={`#/setup/${t.id}`}>{t.title}</a><small>{t.answers}</small>{t.waiting.length > 0 && <small>Not in the data yet: {list(t.waiting.map((x, i) => (i ? low(x) : x)))}</small>}{t.by && <small>{t.by === "you" ? "Your own template" : `Made by: ${t.by}`}</small>}</th>
    <td data-l="Who gets it">{on.length ? list(to.map((x, i) => (i ? low(x) : x))) : <span class="q">No one yet</span>}</td>
    <td data-l="How often">{on.length ? on.map((s) => <div>{howOften(s)}</div>) : <span class="q">Not scheduled</span>}</td>
    {!quiet && <td data-l="Last sent">{last ? <>{shortDay(last.at)}{last.test && <small>As a test</small>}{!["sent", "running"].includes(last.status) && <small>{last.status === "not_met" ? "Nothing to report" : "Not everyone got it"}</small>}</> : <span class="q">Never</span>}</td>}
    <td><a class="dg-btn dg-btn-small" href={`#/setup/${t.id}`} aria-label={`${toDo(may, quiet)}: ${t.title}`}>{toDo(may, quiet)}</a></td></tr>;
}
/** "Bed net distribution" is the ordinary report by area, opened with the bed net campaign. */
const NETS = "t_performance-by-area";
function Card({ id, title, answers, campaign, may, quiet }: { id: string; title: string; answers: string; campaign?: string; may: boolean; quiet?: boolean }) {
  const q = campaign ? `?campaign=${encodeURIComponent(campaign)}` : "", go = `#/setup/${id}${q}`;
  return <li class="dg-card"><h3><a href={go}>{title}</a></h3><p class="q">{answers}{campaign && ` For ${campaign}.`}</p>
    <div class="dg-row"><a class="dg-btn dg-btn-small" href={go} aria-label={`${toDo(may, quiet)}: ${title}`}>{toDo(may, quiet)}</a><a class="dg-btn dg-btn-text dg-btn-small" href={`#/setup/${id}/preview${q}`} aria-label={`Preview: ${title}`}>Preview</a></div></li>;
}
/** For somebody who sees no figures: only whether it ran. */
const RAN: Record<string, string> = { planned: "Planned", under_way: "Under way", done: "It ran", not_run: "It did not run", paused: "Switched off", ended: "Ended" };
const FATE: Record<string, string> = { not_met: "Nothing to report last time", failed: "Not delivered", running: "Being sent now" };
/** Everything this person has set up, one line each. Switching off keeps the settings. */
function Active({ d, again }: { d: { can: Can; types: Type[]; drafts?: Draft[]; quiet?: boolean }; again: () => void }) {
  const [busy, setBusy] = useState(""), [now, setNow] = useState<Record<string, Send>>({}), [err, setErr] = useState(""), drafts = d.drafts ?? [], rows = d.types.flatMap((t) => t.sends.map((s) => ({ t, s: now[s.id] ? { ...s, ...now[s.id], last: s.last, campaign: s.campaign } : s }))).sort((a, b) => Number(b.s.active) - Number(a.s.active) || a.t.title.localeCompare(b.t.title));
  const turn = async (s: Send) => { setBusy(s.id); setErr(""); try { const r = await post<{ sends: Send[] }>("pause", { ids: [s.id], active: !s.active }); setNow({ ...now, [s.id]: r.sends[0]! }); } catch (x) { setErr((x as Error).message); again(); } setBusy(""); };
  return <section class="su-shelf" aria-label="Active reports"><div><h2 class="dg-h3">Active reports</h2><p class="q">What you have set up. Switched off, a report keeps its settings and nothing is sent.</p></div>{err && <p class="bad" role="alert">{err}</p>}
    {!rows.length && !drafts.length ? <div class="dg-card dg-empty"><p>Nothing is set up yet. Pick a template above.</p></div> : <div class="dg-card"><table class="dg-table su-types"><thead><tr><th>Report</th><th>Cadence</th><th>Campaign</th><th>Status</th><th>Active</th></tr></thead><tbody>{rows.map(({ t, s }) => <tr key={s.id}>
      <th scope="row"><a class="dg-link" href={`#/setup/${t.id}`}>{t.title}</a><small>To {list(s.toWords.map(low))}{s.audience === "partner" ? ", in the partner version" : ""}</small></th><td data-l="Cadence">{howOften(s)}</td><td data-l="Campaign">{s.campaign ?? "All"}</td>
      <td data-l="Status">{d.quiet ? <><div>{RAN[s.status ?? ""] ?? "Planned"}</div>{s.last && <small>Last time, {shortDay(s.last.at)}: {low(RAN[s.last.status] ?? "under way")}</small>}{s.active && s.next && <small>Next: {shortDay(s.next)}</small>}</> : <>{s.active && s.channel && s.channel !== "email" && <div>Nothing is sent: only email is connected</div>}{s.status === "stopped" && <div>Stopped by the system</div>}{s.last ? <div>{s.last.status === "sent" ? `Last sent ${shortDay(s.last.at)}` : s.finished && s.status === "not_sent" ? "Not sent" : FATE[s.last.status] ?? "Not everyone got it"}{s.last.status !== "sent" && s.last.why && <small>{s.last.why}</small>}{s.last.test && s.last.status === "sent" && <small>As a test</small>}</div> : <div>{s.status === "not_sent" ? "Not sent" : "Not sent yet"}</div>}{s.active && s.next && <small>Next: {shortDay(s.next)}</small>}</>}</td>
      <td data-l="Active">{s.finished ? <span class="q">Done</span> : <button class="switch" role="switch" aria-checked={s.active} aria-label={`${t.title}, ${low(howOften(s))}`} disabled={!d.can.may || busy === s.id} onClick={() => turn(s)}><i aria-hidden="true" />{s.active ? "On" : "Off"}</button>}</td></tr>)}{drafts.map((r) => <tr key={r.id}><th scope="row"><a class="dg-link" href={`#/setup/${r.id}`}>{r.title}</a><small>Draft, nobody else has it yet</small></th><td data-l="Cadence">Not scheduled</td><td data-l="Campaign">{r.campaign}</td><td data-l="Status">Saved {shortDay(r.at)}</td><td data-l="Active"><a class="dg-btn dg-btn-small" href={`#/setup/${r.id}`} aria-label={`Continue: ${r.title}`}>Continue</a></td></tr>)}</tbody></table></div>}</section>;
}
export function List() {
  const { d, e, again } = useRead<{ me: Me; can: Can; nets: string | null; types: Type[]; drafts?: Draft[]; quiet?: boolean }>("types"), [q, setQ] = useState(""), [tab, setTab] = useState(0), [making, setMaking] = useState(false), [every, setEvery] = useState(false), all1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (every) { all1.current?.focus({ preventScroll: true }); all1.current?.scrollIntoView({ block: "start" }); } }, [every]);
  const pack = usePack() as Pack | null; // none for the administrator, who sees no figures
  const all = d?.types ?? [], tabs: [string, Type[]][] = [["All", all], ["Being sent", all.filter((t) => live(t).length)], ["Not set up", all.filter((t) => !live(t).length)]];
  const few = all.length <= 12, shown = few ? all : CARDS.map((id) => all.find((t) => t.id === id && !t.waiting.length)).filter((t) => !!t); // partners have one or two: all of them fit
  const found = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return tabs[tab]![1].filter((t) => { const s = `${t.title} ${t.answers} ${t.by === "you" ? "your own" : t.by ?? ""} ${t.for.map((x) => WHO[x] ?? x).join(" ")}`.toLowerCase(); return w.every((x) => s.includes(x)); }).sort((a, b) => a.title.localeCompare(b.title)); }, [d, q, tab]);
  const first = FIRST.map((id) => found.find((t) => t.id === id)).filter((t) => !!t), rest = found.filter((t) => !FIRST.includes(t.id)), split = !q && first.length > 0 && rest.length > 0;
  return <div class="dg-main">
    <div class="head"><Crumbs at={[["Home", "#/home"], ["Templates"]]} /><div class="dg-row"><h1 class="dg-title" tabIndex={-1}>Templates</h1>{d?.can.newType && <button class="dg-btn dg-btn-text dg-push" onClick={() => setMaking(true)}>Save a New Template</button>}</div><p class="dg-lead">Start a new report from a template{pack && d?.can.may && <>, or <button class="dg-link" type="button" onClick={() => bridge.start(newSpec(withCampaign(pack)))}>from an empty page</button></>}. Choose what goes into each report, who gets it, and when.{d && d.can.limits.length > 0 && ` ${d.can.limits.join(" ")}`}</p></div>
    {d && !d.can.may && <div class="dg-alert"><strong>You can look, but not change</strong><p>{d.can.why}</p></div>}
    {making && d && <NewType types={d.types} onClose={() => setMaking(false)} />}
    {e ? <Problem e={e} again={again} /> : !d ? <Loading what="Getting the reports" /> : <>
    <section class="su-shelf" aria-label="Report templates"><div class="dg-row"><h2 class="dg-h3">Report templates</h2>{!few && <button class="dg-btn dg-btn-primary dg-push" aria-expanded={every} onClick={() => setEvery(!every)}>{every ? "Show Fewer" : `Browse All ${all.length} Templates`}</button>}</div>
      {!every && <ul class="cards">{shown.map((t) => <Card key={t.id} id={t.id} title={t.title} answers={t.answers} may={d.can.may} quiet={d.quiet} />)}{d.nets && all.some((t) => t.id === NETS) && <Card id={NETS} title="Bed net distribution" answers="How many nets were given out, where, and against which target?" campaign={d.nets} may={d.can.may} quiet={d.quiet} />}</ul>}</section>
    {every && <section class="dg-card" aria-label="All templates"><h2 class="vh" ref={all1} tabIndex={-1}>All templates</h2>
      <div class="su-find"><div class="su-seg" role="group" aria-label="Show">{tabs.map(([t, l], i) => <button aria-pressed={tab === i} onClick={() => setTab(i)}>{t} ({l.length})</button>)}</div>
        <label class="search"><span class="dg-i" data-i="search" /><input class="dg-input" type="search" aria-label="Find a template" placeholder="Find a template" value={q} onInput={(x) => setQ(x.currentTarget.value)} /></label></div>
      <p class="q" role="status">{q ? `${found.length} of ${all.length} found` : tab ? "" : first.length > 1 ? "The ones people ask for most come first." : ""}</p>
      {!found.length ? <div class="dg-empty"><p>{q ? `No template matches “${q}”.` : "None yet."}</p>{q && <button class="dg-btn dg-btn-small" onClick={() => setQ("")}>Clear Search</button>}</div>
        : <table class="dg-table su-types"><thead><tr><th>Template</th><th>Who gets it</th><th>How often</th>{!d.quiet && <th>Last sent</th>}<th><span class="vh">Open</span></th></tr></thead>
          <tbody>{first.map((t) => <Row key={t.id} t={t} may={d.can.may} quiet={d.quiet} />)}</tbody>
          {rest.length > 0 && <tbody>{split && <tr class="grp"><th colSpan={d.quiet ? 4 : 5} scope="rowgroup">All others, A to Z</th></tr>}{rest.map((t) => <Row key={t.id} t={t} may={d.can.may} quiet={d.quiet} />)}</tbody>}</table>}
    </section>}
    <Active d={d} again={again} /></>}
    {d && d.me.role !== "admin" && <p class="q">See also: <a class="dg-link" href="#/campaigns">Finished campaigns</a> <a class="dg-link" href="#/integrations">Ways to send</a></p>}
  </div>;
}

/** Starts as the person's own: nobody else sees it until someone who may approve types offers it. */
function NewType({ types, onClose }: { types: Type[]; onClose: () => void }) {
  const [title, setTitle] = useState(""), [question, setQuestion] = useState(""), [from, setFrom] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const make = async (e: Event) => { e.preventDefault(); setErr(""); if (!title.trim() || !question.trim()) return setErr("Give it a name and the question it answers."); setBusy(true);
    try { const { id } = await post<{ id: string }>("type", { title, question, from }); location.hash = `#/setup/${id}`; } catch (x) { setErr((x as Error).message); setBusy(false); } };
  return <Dialog title="Save a new template" onClose={onClose}><form class="dlg" onSubmit={make}>
    <label class="dg-field"><span class="dg-label">Name</span><input class="dg-input" maxLength={80} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
    <label class="dg-field"><span class="dg-label">The question it answers</span><input class="dg-input" maxLength={160} value={question} onInput={(e) => setQuestion(e.currentTarget.value)} /><span class="dg-hint">For example: Which wards need a second visit?</span></label>
    <label class="dg-field"><span class="dg-label">Start from</span><select class="dg-input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}><option value="">Empty, I'll add the sections</option><optgroup label="A copy of">{types.slice().sort((a, b) => a.title.localeCompare(b.title)).map((t) => <option value={t.id}>{t.title}</option>)}</optgroup></select></label>
    <p class="q">It is saved for you only.</p>
    {err && <p class="bad" role="alert">{err}</p>}
    <button class="dg-btn dg-btn-primary l" disabled={busy}>{busy ? "Creating" : "Create"}</button></form></Dialog>;
}

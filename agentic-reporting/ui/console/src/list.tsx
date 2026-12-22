import { useMemo, useState } from "preact/hooks";
import { Crumbs, Dialog, Loading, Problem, useRead } from "./bits.tsx";
import { post, howOften, list, low, shortDay, type Can, type Me, type Type } from "./net.ts";

/** What people need first, in this order. */
const FIRST = ["t_daily-progress", "t_campaign-review", "t_areas-to-check"];
const WHO: Record<string, string> = { national: "national", state: "state", district: "district", supervisor: "field supervisor", partner: "partner", analyst: "analyst" };
const live = (t: Type) => t.sends.filter((s) => s.active);

function Row({ t, may }: { t: Type; may: boolean }) {
  const on = live(t), to = [...new Set(on.flatMap((s) => s.toWords))], last = t.sends.map((s) => s.last).filter((x) => !!x).sort((a, b) => (a!.at < b!.at ? 1 : -1))[0];
  return <tr><th scope="row"><a class="dg-link" href={`#/reports/${t.id}`}>{t.title}</a><small>{t.answers}</small>{t.by && <small>{t.by === "you" ? "Your own type" : `Made by: ${t.by}`}</small>}</th>
    <td data-l="Who gets it">{on.length ? list(to.map((x, i) => (i ? low(x) : x))) : <span class="q">No one yet</span>}</td>
    <td data-l="How often">{on.length ? on.map((s) => <div>{howOften(s)}</div>) : <span class="q">Not scheduled</span>}</td>
    <td data-l="Last sent">{last ? <>{shortDay(last.at)}{last.test && <small>As a test</small>}{!["sent", "running"].includes(last.status) && <small>{last.status === "not_met" ? "Nothing to report" : "Not everyone got it"}</small>}</> : <span class="q">Never</span>}</td>
    <td><a class="dg-btn dg-btn-small" href={`#/reports/${t.id}`} aria-label={`${!may ? "View" : on.length ? "Change" : "Set up"}: ${t.title}`}>{!may ? "View" : on.length ? "Change" : "Set Up"}</a></td></tr>;
}
export function List() {
  const { d, e, again } = useRead<{ me: Me; can: Can; types: Type[] }>("types"), [q, setQ] = useState(""), [tab, setTab] = useState(0), [making, setMaking] = useState(false);
  const all = d?.types ?? [], tabs: [string, Type[]][] = [["All", all], ["Being sent", all.filter((t) => live(t).length)], ["Not set up", all.filter((t) => !live(t).length)]];
  const found = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return tabs[tab]![1].filter((t) => { const s = `${t.title} ${t.answers} ${t.by === "you" ? "your own" : t.by ?? ""} ${t.for.map((x) => WHO[x] ?? x).join(" ")}`.toLowerCase(); return w.every((x) => s.includes(x)); }).sort((a, b) => a.title.localeCompare(b.title)); }, [d, q, tab]);
  const first = FIRST.map((id) => found.find((t) => t.id === id)).filter((t) => !!t), rest = found.filter((t) => !FIRST.includes(t.id)), split = !q && first.length > 0 && rest.length > 0;
  return <main class="dg-main" id="main" tabIndex={-1}>
    <div class="head"><Crumbs at={[["Home", "#/campaigns"], ["Report setup"]]} /><div class="dg-row"><h1 class="dg-title" tabIndex={-1}>Report setup</h1>{d?.can.newType && <button class="dg-btn dg-btn-primary dg-push" onClick={() => setMaking(true)}>New Report Type</button>}</div><p class="dg-lead">Choose what goes into each report, who gets it, and when.{d && d.can.limits.length > 0 && ` ${d.can.limits.join(" ")}`}</p></div>
    {d && !d.can.may && <div class="dg-alert"><strong>You can look, but not change</strong><p>{d.can.why}</p></div>}
    {making && d && <NewType types={d.types} onClose={() => setMaking(false)} />}
    {e ? <Problem e={e} again={again} /> : !d ? <Loading what="Getting the report types" /> : <section class="dg-card" aria-label="Report types">
      <div class="find"><div class="seg" role="group" aria-label="Show">{tabs.map(([t, l], i) => <button aria-pressed={tab === i} onClick={() => setTab(i)}>{t} ({l.length})</button>)}</div>
        <label class="search"><span class="dg-i" data-i="search" /><input class="dg-input" type="search" aria-label="Find a report type" placeholder="Find a report type" value={q} onInput={(x) => setQ(x.currentTarget.value)} /></label></div>
      <p class="q" role="status">{q ? `${found.length} of ${all.length} found` : tab ? "" : first.length > 1 ? "The ones people ask for most come first." : ""}</p>
      {!found.length ? <div class="dg-empty"><p>{q ? `No report type matches “${q}”.` : "None yet."}</p>{q && <button class="dg-btn dg-btn-small" onClick={() => setQ("")}>Clear Search</button>}</div>
        : <table class="dg-table types"><thead><tr><th>Report type</th><th>Who gets it</th><th>How often</th><th>Last sent</th><th><span class="vh">Open</span></th></tr></thead>
          <tbody>{first.map((t) => <Row key={t.id} t={t} may={d.can.may} />)}</tbody>
          {rest.length > 0 && <tbody>{split && <tr class="grp"><th colSpan={5} scope="rowgroup">All others, A to Z</th></tr>}{rest.map((t) => <Row key={t.id} t={t} may={d.can.may} />)}</tbody>}</table>}
    </section>}
  </main>;
}

/** Starts as the person's own: nobody else sees it until someone who may approve types offers it. */
function NewType({ types, onClose }: { types: Type[]; onClose: () => void }) {
  const [title, setTitle] = useState(""), [question, setQuestion] = useState(""), [from, setFrom] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const make = async (e: Event) => { e.preventDefault(); setErr(""); if (!title.trim() || !question.trim()) return setErr("Give it a name and the question it answers."); setBusy(true);
    try { const { id } = await post<{ id: string }>("type", { title, question, from }); location.hash = `#/reports/${id}`; } catch (x) { setErr((x as Error).message); setBusy(false); } };
  return <Dialog title="New report type" onClose={onClose}><form class="dlg" onSubmit={make}>
    <label class="dg-field"><span class="dg-label">Name</span><input class="dg-input" maxLength={80} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
    <label class="dg-field"><span class="dg-label">The question it answers</span><input class="dg-input" maxLength={160} value={question} onInput={(e) => setQuestion(e.currentTarget.value)} /><span class="dg-hint">For example: Which wards need a second visit?</span></label>
    <label class="dg-field"><span class="dg-label">Start from</span><select class="dg-input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}><option value="">Empty, I'll add the parts</option><optgroup label="A copy of">{types.slice().sort((a, b) => a.title.localeCompare(b.title)).map((t) => <option value={t.id}>{t.title}</option>)}</optgroup></select></label>
    <p class="q">It is saved for you only.</p>
    {err && <p class="bad" role="alert">{err}</p>}
    <button class="dg-btn dg-btn-primary l" disabled={busy}>{busy ? "Creating" : "Create"}</button></form></Dialog>;
}

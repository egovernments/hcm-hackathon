/* One report type: what is in it, who gets it and when, and the real file beside them. */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { unsaved } from "./app.tsx";
import { Crumbs, Dialog, Loading, Problem, useRead } from "./bits.tsx";
import { Chat } from "./chat.tsx";
import { DAYS, Refused, cap, datesText, get, lastly, howOften, list, longDay, low, often, outside, post, type Channel, type Saved, type Section, type Send, type Setup, type Spec, type Titles, type Type, type When } from "./net.ts";
import { Preview } from "./preview.tsx";

const HOW: [When["type"], string][] = [["daily", "Every day"], ["weekly", "Every week"], ["monthly", "Every month"], ["campaign_days", "Every campaign day"], ["end_of_cycle", "At the end of each cycle"]];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
/** Which days one report is about, counted back from the last day with data at each sending. */
const COVERS: [number, string][] = [[1, "The last day"], [7, "The last 7 days"], [30, "The last 30 days"], [0, "The whole campaign so far"]];
const covers = (w: When, n: number) => (n === 1 ? (w.type === "daily" || w.type === "campaign_days" ? "Each report covers the day before, or the last day with data if that day has none." : "Each report covers the last day with data.") : n ? `Each report covers the last ${n} days with data.` : "Each report covers the campaign from its first day.");
type Plan = { to: string[]; partner: boolean; yes: string[]; last: number; when: When; format: string };
/** What each way of sending can carry. Only email is connected. */
const FORMATS: Record<string, [string, string, string?][]> = {
  email: [["link", "Interactive report (link)", "Opens in the browser. No file attached"], ["pdf", "PDF"], ["docx", "Word"], ["xlsx", "Excel"]],
  whatsapp: [["pdf", "PDF"], ["message", "Short message and a link"]], sms: [["line", "One line and a link"]],
};
const AS: Record<string, string> = { link: "as a link", pdf: "as a PDF", docx: "as a Word file", xlsx: "as an Excel file" };
const planned = (d: Setup): Plan => {
  const s = main(d.sends), p = d.partnerSends[0], w = (s ?? p)?.when;
  return { to: s?.to ?? [], partner: !!p, yes: d.yes, last: w ? w.range?.last ?? 0 : d.type.usual, format: (s ?? p)?.format ?? "pdf", when: w && w.type !== "condition" ? { type: w.type, time: w.time, ...(w.type === "weekly" && { weekday: w.weekday }), ...(w.type === "monthly" && { monthDay: w.monthDay }), endsOn: w.endsOn ?? d.lastDays[0] } : d.type.usual === 1 ? { type: "daily", time: "07:00", endsOn: d.lastDays[0] } : { type: "weekly", weekday: "monday", time: "07:00", endsOn: d.lastDays[0] } };
};
/** Setting up changes one schedule. Alerts, such as "a facility falls below 70%", are listed and left alone. */
const main = (l: Send[]) => l.find((s) => s.when.type !== "condition");

export function SetUp({ id }: { id: string }) {
  const [campaign, setCampaign] = useState(""), { d, e, again } = useRead<Setup>(`setup?type=${encodeURIComponent(id)}${campaign ? `&campaign=${encodeURIComponent(campaign)}` : ""}`);
  return <main class="dg-main" id="main" tabIndex={-1}>
    {e ? <><Crumbs at={[["Home", "#/campaigns"], ["Report setup", "#/reports"], ["Not found"]]} /><Problem e={e} again={again} /></> : !d ? <Loading what="Opening the report" /> : <Open key={d.campaign + (d.saved?.id ?? "")} d={d} pick={setCampaign} />}
  </main>;
}

function Open({ d, pick }: { d: Setup; pick: (c: string) => void }) {
  const [spec, setSpec] = useState<Spec>(d.spec), [past, setPast] = useState<Spec[]>([]), [sel, setSel] = useState<string | null>(null), [adding, setAdding] = useState(false), [step, setStep] = useState(0);
  const [saved, setSaved] = useState<Saved | null>(d.saved), [kept, setKept] = useState(JSON.stringify(d.spec.sections)), [sends, setSends] = useState({ own: d.sends, partner: d.partnerSends });
  const [plan, setPlan] = useState<Plan>(() => planned(d)), [was, setWas] = useState(() => JSON.stringify(planned(d))), [version, setVersion] = useState(d.type.version), [offered, setOffered] = useState(d.type.offered), [first1, setFirst1] = useState<string | null>(null), [busy, setBusy] = useState(""), [msg, setMsg] = useState<{ kind: string; text: string; more?: string[]; link?: string } | null>(null);
  const parts = spec.sections, partsChanged = JSON.stringify(parts) !== kept, changed = partsChanged || JSON.stringify(plan) !== was, live = [...sends.own, ...sends.partner].some((s) => s.active && s.when.type !== "condition");
  useEffect(() => { unsaved.current = d.can.may && changed; return () => { unsaved.current = false; }; }, [changed]);
  const lastSaved = useRef(d.saved ? planned(d).last : 0);
  const share1 = [...plan.to, ...(plan.partner ? ["role:partner"] : [])], ask = JSON.stringify([saved?.id, plan.when, plan.last, share1]);
  useEffect(() => { // when the first one goes, in the sharing service's own words
    setFirst1(null); if (!saved || !share1.length || !d.can.may) return; const c = new AbortController(), t = setTimeout(() => post<{ startNote: string | null }>("next", { report: saved.id, when: { ...plan.when, ...(plan.last && { range: { last: plan.last } }) }, to: share1 }, c.signal).then((x) => setFirst1(x.startNote), () => {}), 400);
    return () => { clearTimeout(t); c.abort(); };
  }, [ask]);
  const put = (sections: Section[]) => { setPast([...past.slice(-30), spec]); setSpec({ ...spec, sections }); setMsg(null); };
  const undo = () => { const p = past.at(-1); if (!p) return; setPast(past.slice(0, -1)); setSpec(p); };
  const take = (p: Plan) => { setPlan(p); setMsg(null); };

  const s0 = main(sends.own), p0 = main(sends.partner), nobody = !plan.to.length && !plan.partner;
  const body = () => ({ type: d.type.real, campaign: d.campaign, spec, version, changed: partsChanged || plan.last !== lastSaved.current, last: plan.last, titlesForPartners: plan.yes, titleChanged: JSON.stringify(plan.yes) !== JSON.stringify((JSON.parse(was) as Plan).yes), saved, to: plan.to, partner: plan.partner, when: plan.when, format: plan.format, scheduleId: s0?.id, partnerSend: p0 && { id: p0.id, reportId: p0.reportId } });
  const fresh = async () => { const n = await get<Setup>(`setup?type=${encodeURIComponent(d.type.id)}&campaign=${encodeURIComponent(d.campaign)}`); setSends({ own: n.sends, partner: n.partnerSends }); return n; };
  async function doing(what: string, f: () => Promise<void>) {
    setBusy(what); setMsg(null);
    try { await f(); } catch (x) { const r = x as Refused; if (r.saved) { setSaved(r.saved); setKept(JSON.stringify(parts)); await fresh().catch(() => {}); } setMsg({ kind: "error", text: r.code === "CONFLICT" || r.code === "VERSION" ? "Someone saved this report since you opened it. Reload the page to see their version." : r.message }); }
    setBusy("");
  }
  const kept1 = (v: Saved) => { setSaved(v); setKept(JSON.stringify(parts)); lastSaved.current = plan.last; };
  /** A type of one's own is changed together with the report made from it, so they never differ. */
  const keepType = async () => { if (!d.type.own || !partsChanged) return; const r = await post<{ version: number }>("type/save", { type: d.type.real, version, campaign: d.campaign, spec }); setVersion(r.version); };
  const saveType = () => doing("type", async () => { const r = await post<{ version: number; saved: Saved | null }>("type/save", body()); setVersion(r.version); setKept(JSON.stringify(parts)); if (r.saved) kept1(r.saved); setMsg({ kind: "success", text: "Your report type is saved." }); });
  const offer = () => doing("offer", async () => { const r = await post<{ offered: boolean }>("type/offer", { type: d.type.real, on: !offered }); setOffered(r.offered); setMsg({ kind: "success", text: r.offered ? "Everyone in the campaign team can now use this type." : "Only you can use this type now." }); });
  const remove = () => { if (!confirm(`Remove the report type “${d.type.title}”? Reports already made from it stay.`)) return; return doing("remove", async () => { await post("type/remove", { type: d.type.real }); unsaved.current = false; location.hash = "#/reports"; }); };
  const save = () => { if (nobody) { setStep(1); setMsg({ kind: "error", text: "Choose who gets it first." }); return; }
    return doing("save", async () => { await keepType(); const r = await post<{ saved: Saved; sends: Send[]; leftOut: string[] }>("save", body()); kept1(r.saved); setWas(JSON.stringify(plan)); await fresh();
      setMsg({ kind: "success", text: `${live ? "Saved" : "Started"}. ${first(r.sends)}`, more: r.leftOut.length ? [`${r.leftOut.length} ${r.leftOut.length === 1 ? "part is" : "parts are"} not in the partner version. See why`, ...r.leftOut] : undefined }); }); };
  const first = (l: Send[]) => { const n = l.map((s) => s.next).filter((x) => !!x).sort()[0]; const note = l.map((s) => s.startNote).find((x) => !!x); return note ? `${note} Everything goes to the test inbox.` : n ? `The ${live ? "next" : "first"} one goes on ${longDay(n)}, to the test inbox.` : ""; };
  const test = () => doing("test", async () => { await keepType(); const r = await post<{ saved: Saved; status: string; open: string | null; again: boolean; attached: boolean }>("test", body()); kept1(r.saved);
    setMsg(r.again ? { kind: "info", text: "You sent yourself this a moment ago. Wait a minute to send it again.", link: r.open ?? undefined } : r.status === "sent" ? { kind: "success", text: r.attached ? `A test is in the ${outside.value ? "team's " : ""}test inbox, addressed to you. Nobody else got it.` : `A test is in the ${outside.value ? "team's " : ""}test inbox, but the file could not be attached.`, link: r.open ?? d.testInbox ?? undefined } : { kind: "error", text: "The test did not arrive. Try again." }); });
  const pause = (active: boolean) => doing("pause", async () => { await post("pause", { ids: [s0, p0].filter((s) => !!s).map((s) => s!.id), active }); const n = await fresh(), p = planned({ ...d, sends: n.sends, partnerSends: n.partnerSends }); setPlan(p); setWas(JSON.stringify(p)); setMsg({ kind: "success", text: active ? "Sending again." : "Stopped. Nothing more is sent until you start it again." }); });

  const names = [...(plan.to.includes(d.me.id) ? ["you"] : []), ...d.groups.filter((g) => plan.to.includes(g.key)).map((g) => low(g.label)), ...plan.to.filter((k) => k !== d.me.id && !k.startsWith("role:")).map((k) => (d.names.find((x) => x.key === k)?.person ? nameOf(d, k) : low(nameOf(d, k)))), ...(plan.partner ? ["partners"] : [])];
  const STEPS = ["What is in it", "Who and when", "Preview"];
  return <>
    <div class="head"><Crumbs at={[["Home", "#/campaigns"], ["Report setup", "#/reports"], [d.type.title]]} />
      <div class="dg-row top"><div><h1 class="dg-title" tabIndex={-1}>{d.type.title}</h1><p class="q">{[d.type.answers, ...d.can.limits].join(" ")}</p></div>
        <label class="dg-field camp dg-push"><span class="dg-label">Campaign</span><select class="dg-input" value={d.campaign} onChange={(e) => { if (changed && !confirm("Leave without saving your changes?")) { e.currentTarget.value = d.campaign; return; } pick(e.currentTarget.value); }}>{d.campaigns.map((c) => <option value={c.id}>{c.label}</option>)}</select></label></div></div>
    {!d.can.may && <div class="dg-alert"><strong>You can look, but not change</strong><p>{d.can.why}</p></div>}
    <ol class="dg-steps narrow">{STEPS.map((t, i) => <li aria-current={i === step ? "step" : undefined} data-done={i < step || undefined}><button onClick={() => setStep(i)}>{t}</button></li>)}</ol>
    {msg && <div class="dg-alert" data-kind={msg.kind} role={msg.kind === "error" ? "alert" : "status"}><strong>{msg.text}</strong>{msg.more && <details><summary>{msg.more[0]}</summary><ul>{msg.more.slice(1).map((m) => <li>{m}</li>)}</ul></details>}{msg.link && <a class="dg-link" href={msg.link} target="_blank" rel="noreferrer">Open the test email</a>}</div>}
    <div class="tri" data-step={step}>
      <div class="col what"><section class="dg-card"><div class="dg-row"><h2 class="dg-h3">What is in it</h2><span class="q dg-push">{parts.length} {parts.length === 1 ? "part" : "parts"}</span></div>
        <Parts parts={parts} sel={sel} may={d.can.may} pick={setSel} put={put} />
        {d.can.may && <div class="dg-row"><button class="dg-btn dg-btn-small" onClick={() => setAdding(true)}>Add a Part</button>{past.length > 0 && <button class="dg-btn dg-btn-text dg-btn-small" onClick={undo}>Undo</button>}</div>}
        {d.type.own && <div class="own"><h3 class="dg-h3">Your own report type</h3>
          <button class="dg-btn dg-btn-small l" disabled={!!busy || !partsChanged} onClick={saveType}>{busy === "type" ? "Saving" : partsChanged ? "Save Report Type" : "Saved"}</button>
          <label class={`ck${d.can.offer ? "" : " off"}`}><input type="checkbox" checked={offered} disabled={!d.can.offer || !!busy} onChange={offer} /><span>Offer it to the campaign team<small>{d.can.whyOffer ?? "Everyone in the team can then set it up for themselves"}</small></span></label>
          <button class="dg-btn dg-btn-text dg-btn-small l" disabled={!!busy} onClick={remove}>Remove Report Type</button></div>}
        {d.type.waiting.length > 0 && <p class="q">Not in the data yet: {list(d.type.waiting.map((x, i) => (i ? low(x) : x)))}.</p>}
      </section>
        {d.can.may && <Chat can={d.can} spec={spec} saved={saved} campaign={d.campaign} part={parts.find((p) => p.id === sel) ?? null} put={(n) => { setPast([...past.slice(-30), spec]); setSpec(n); setMsg(null); }} />}</div>
      <section class="col prev" aria-label="Preview"><Preview spec={spec} usual={lastly(plan.last, d.lastDay)} rounds={d.rounds} part={sel} asOf={d.asOf} as={d.me.label} format={plan.format} /></section>
      <section class="dg-card col who" aria-label="Who and when">{d.can.may ? <Who d={d} spec={spec} note={first1} plan={plan} saved={saved} take={take} /> : <ReadOnly sends={[...sends.own, ...sends.partner]} />}
        {d.can.may && live && <button class="dg-btn dg-btn-text dg-btn-small l" disabled={!!busy} onClick={() => pause(false)}>Stop Sending</button>}
        {sends.own.some((s) => s.when.type === "condition" && s.active) && <><hr class="dg-rule" /><h3 class="dg-h3">Alerts</h3>{sends.own.filter((s) => s.when.type === "condition" && s.active).map((s) => <p class="q">{howOften(s)}. This stays as it is.</p>)}</>}
      </section>
    </div>
    {d.can.may && <div class="dg-actionbar"><p class="sum">{nobody ? <b>Choose who gets it.</b> : <><b>{often(plan.when)}, by email {AS[plan.format] ?? ""},</b> to {list(names)}{plan.when.endsOn && `, until ${longDay(plan.when.endsOn)}`}.</>}{changed ? "" : live ? " Being sent now." : ""}</p>
      <div class="acts"><button class="dg-btn" disabled={!!busy} onClick={test}>{busy === "test" ? "Sending" : "Send Me a Test"}</button>
        {step < 2 && <button class="dg-btn dg-btn-primary narrow" onClick={() => { setStep(step + 1); scrollTo(0, 0); }}>Next</button>}
        <button class={`dg-btn dg-btn-primary${step < 2 ? " wide" : ""}`} disabled={!!busy || (live && !changed)} onClick={save}>{busy === "save" ? "Saving" : live ? "Save Changes" : "Save and Start"}</button></div></div>}
    {adding && <AddPart d={d} have={parts} onClose={() => setAdding(false)} add={(s) => { const i = parts.findIndex((p) => p.id === sel), at = i < 0 ? parts.length : i + 1, n = { ...s, id: `c${Date.now().toString(36)}` }; put([...parts.slice(0, at), n, ...parts.slice(at)]); setSel(n.id); setAdding(false); }} />}
  </>;
}

function Parts({ parts, sel, may, pick, put }: { parts: Section[]; sel: string | null; may: boolean; pick: (id: string | null) => void; put: (l: Section[]) => void }) {
  const [drag, setDrag] = useState<number | null>(null), [over, setOver] = useState<number | null>(null), box = useRef<HTMLOListElement>(null);
  const move = (i: number, j: number) => { if (j < 0 || j >= parts.length || i === j) return; const l = [...parts], [x] = l.splice(i, 1); l.splice(j, 0, x!); put(l); };
  useEffect(() => { box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }, [sel, parts]);
  if (!parts.length) return <p class="q">Nothing yet. Add a part.</p>;
  return <ol class="parts" ref={box}>{parts.map((p, i) => <li key={p.id} class={`${p.id === sel ? "on" : ""}${over === i && drag !== null ? (drag < i ? " below" : " above") : ""}`} draggable={may}
    onDragStart={(e) => { setDrag(i); e.dataTransfer!.effectAllowed = "move"; }} onDragOver={(e) => { if (drag === null) return; e.preventDefault(); setOver(i); }} onDragEnd={() => { setDrag(null); setOver(null); }} onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, i); setDrag(null); setOver(null); }}>
    <button class="name" aria-expanded={may ? p.id === sel : undefined} onClick={() => pick(p.id === sel ? null : p.id)}>{p.title || "Untitled part"}</button>
    {may && p.id === sel && <div class="do"><button aria-label={`Move ${p.title} up`} disabled={!i} onClick={() => move(i, i - 1)}>Up</button><button aria-label={`Move ${p.title} down`} disabled={i === parts.length - 1} onClick={() => move(i, i + 1)}>Down</button><button aria-label={`Remove ${p.title}`} onClick={() => { pick(null); put(parts.filter((x) => x.id !== p.id)); }}>Remove</button></div>}
  </li>)}</ol>;
}

function AddPart({ d, have, add, onClose }: { d: Setup; have: Section[]; add: (s: Section) => void; onClose: () => void }) {
  const { d: t } = useRead<{ types: Type[] }>("types"), [from, setFrom] = useState(d.type.own ? "t_daily-progress" : d.type.id), { d: l, e, again } = useRead<{ parts: Section[] }>(`parts?from=${encodeURIComponent(from)}&campaign=${encodeURIComponent(d.campaign)}`);
  const inIt = useMemo(() => new Set(have.map((p) => JSON.stringify([p.title, p.query]))), [have]);
  return <Dialog title="Add a part" onClose={onClose}>
    <p class="q">Parts come from the ready report types you can use. A new part goes after the one you picked, or at the end.</p>
    <label class="dg-field"><span class="dg-label">Take it from</span><select class="dg-input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>{(t?.types ?? [{ id: d.type.id, title: d.type.title }]).slice().sort((a, b) => a.title.localeCompare(b.title)).map((x) => <option value={x.id}>{x.title}</option>)}</select></label>
    {e ? <Problem e={e} again={again} /> : !l ? <Loading what="Getting its parts" /> : <ul class="pickparts">{l.parts.map((p) => { const has = inIt.has(JSON.stringify([p.title, p.query])); return <li><span>{p.title}<small>{{ kpi: "One figure", bar: "Bar chart", line: "Line chart", table: "Table", map: "Map", text: "Words" }[p.show]}</small></span>{has ? <span class="q">Already in it</span> : <button class="dg-btn dg-btn-small" aria-label={`Add ${p.title}`} onClick={() => add(p)}>Add</button>}</li>; })}</ul>}
  </Dialog>;
}

const nameOf = (d: Setup, k: string) => d.names.find((x) => x.key === k)?.label ?? d.sends.flatMap((s) => s.to.map((x, i) => [x, s.toWords[i]!] as const)).find(([x]) => x === k)?.[1] ?? k;
function Message({ c, id, onClose }: { c: Channel; id: string; onClose: () => void }) {
  const { d, e, again } = useRead<{ text: string; notice: string }>(`message?report=${encodeURIComponent(id)}&channel=${c.key}`);
  return <Dialog title={`${c.label} message, preview only`} onClose={onClose}>{e ? <Problem e={e} again={again} /> : !d ? <Loading what="Writing the message" /> : <><p class="say pre">{d.text}</p><p class="q">{d.notice} It is made from the report as last saved. The link works only on our private network.</p></>}</Dialog>;
}
/** One question for all titles, in the sharing service's words. Nothing ticked means partners see the usual names. */
function PartnerTitles({ spec, yes, set }: { spec: Spec; yes: string[]; set: (l: string[]) => void }) {
  const [t, setT] = useState<Titles | null>(null), [e, setE] = useState(""), key = JSON.stringify([spec.title, spec.sections]);
  useEffect(() => { const c = new AbortController(), w = setTimeout(() => post<Titles>("titles", { spec }, c.signal).then((x) => { setT(x); setE(""); }, (x) => x.name !== "AbortError" && setE(x.message)), 300); return () => { clearTimeout(w); c.abort(); }; }, [key]);
  if (e) return <p class="sub" role="alert">{e} Until this works, partners see the usual titles.</p>;
  if (!t || (!t.titles.length && !t.notShown.length)) return null;
  return <fieldset class="sub">{t.question && <legend>{t.question}</legend>}{t.titles.map((x) => <label class="ck"><input type="checkbox" checked={yes.includes(x.title)} onChange={() => set(yes.includes(x.title) ? yes.filter((y) => y !== x.title) : [...yes, x.title])} /><span>{x.title}<small>If not ticked, they see “{x.instead}”</small></span></label>)}
    {t.notShown.map((x) => <p>{x.why} They see “{x.instead}”.</p>)}</fieldset>;
}
function Who({ d, spec, note, plan, saved, take }: { d: Setup; spec: Spec; note: string | null; plan: Plan; saved: Saved | null; take: (p: Plan) => void }) {
  const tick = (k: string) => take({ ...plan, to: plan.to.includes(k) ? plan.to.filter((x) => x !== k) : [...plan.to, k] }), w = plan.when, when = (x: Partial<When>) => take({ ...plan, when: { ...w, ...x } });
  const Tick = ({ k, label, note }: { k: string; label: string; note?: string }) => <label class="ck"><input type="checkbox" checked={plan.to.includes(k)} onChange={() => tick(k)} /><span>{label}{note && <small>{note}</small>}</span></label>;
  const [byName, setByName] = useState(false), [message, setMessage] = useState<Channel | null>(null), single = (k: string) => k !== d.me.id && !k.startsWith("role:"), No = ({ label, why }: { label: string; why: string | null }) => <label class="ck off"><input type="checkbox" disabled /><span>{label}{why && <small>{why}</small>}</span></label>;
  const days = w.endsOn && !d.lastDays.includes(w.endsOn) ? [w.endsOn, ...d.lastDays] : d.lastDays, made = d.madeUpDays[0];
  return <>
    <fieldset><legend class="dg-h3">Who gets it</legend><Tick k={d.me.id} label="You" note={d.me.label} />{d.groups.map((g) => <Tick k={g.key} label={g.label} note={g.key === "role:national" ? undefined : `${g.people} ${g.people === 1 ? "person" : "people"}, own area only`} />)}
      {(byName || plan.to.some(single)) && (byName ? [...new Set([...d.names.map((x) => x.key), ...plan.to.filter(single)])] : plan.to.filter(single)).map((k) => <Tick k={k} label={nameOf(d, k)} />)}
      {d.names.length > 0 && !byName && <button type="button" class="dg-link small" onClick={() => setByName(true)}>Choose people by name</button>}
      {!d.can.others ? <No label="Other people" why={d.can.whyOthers} /> : d.can.partners ? <label class="ck"><input type="checkbox" checked={plan.partner} onChange={() => take({ ...plan, partner: !plan.partner })} /><span>Partners<small>They get their own version, with only the parts that are safe to share outside</small></span></label> : <No label="Partners" why={d.can.whyPartners} />}
      {plan.partner && <PartnerTitles spec={spec} yes={plan.yes} set={(yes) => take({ ...plan, yes })} />}</fieldset>
    <hr class="dg-rule" />
    <fieldset class="when"><legend class="dg-h3">When</legend>
      <label class="dg-field"><span class="dg-label">How often</span><select class="dg-input" value={w.type} onChange={(e) => { const type = e.currentTarget.value as When["type"]; take({ ...plan, last: plan.last === 0 ? 0 : { weekly: 7, monthly: 30 }[type as string] ?? (type === "end_of_cycle" ? 0 : 1), when: { type, time: w.time, endsOn: w.endsOn, ...(type === "weekly" && { weekday: w.weekday ?? "monday" }), ...(type === "monthly" && { monthDay: w.monthDay ?? 1 }) } }); }}>{HOW.map(([k, t]) => <option value={k}>{t}</option>)}</select></label>
      <div class="two">{w.type === "monthly" && <label class="dg-field"><span class="dg-label">On</span><select class="dg-input" value={String(w.monthDay)} onChange={(e) => when({ monthDay: e.currentTarget.value === "last" ? "last" : Number(e.currentTarget.value) })}>{Array.from({ length: 28 }, (_, i) => <option value={String(i + 1)}>Day {i + 1}</option>)}<option value="last">Last day</option></select></label>}{w.type === "weekly" && <label class="dg-field"><span class="dg-label">On</span><select class="dg-input" value={w.weekday} onChange={(e) => when({ weekday: e.currentTarget.value })}>{DAYS.map((x) => <option value={x}>{cap(x)}</option>)}</select></label>}
        <label class="dg-field"><span class="dg-label">At</span><select class="dg-input" value={w.time} onChange={(e) => when({ time: e.currentTarget.value })}>{(TIMES.includes(w.time) ? TIMES : [w.time, ...TIMES].sort()).map((x) => <option value={x}>{x}</option>)}</select></label></div>
      {d.can.partnerOnly ? <p class="q">Each report covers the whole campaign so far.</p> : <label class="dg-field"><span class="dg-label">Dates in each report</span><select class="dg-input" value={String(plan.last)} onChange={(e) => take({ ...plan, last: Number(e.currentTarget.value) })}>{COVERS.map(([n, t]) => <option value={String(n)}>{t}</option>)}</select><span class="dg-hint">{covers(w, plan.last)}{plan.last > 0 && d.lastDay && ` With today's data that is ${datesText(lastly(plan.last, d.lastDay)!)}.`}{plan.partner && plan.last > 0 && " Partners always get the whole campaign so far: their figures have no days."}</span></label>}
      <label class="dg-field"><span class="dg-label">Send until</span><select class="dg-input" value={w.endsOn} onChange={(e) => when({ endsOn: e.currentTarget.value })}>{days.map((x) => <option value={x}>{longDay(x)}</option>)}</select><span class="dg-hint">{cap(d.timezone.split("/")[1] ?? d.timezone)} time.{made && ` ${made.name} is made up, so that schedules have days to run on.`}</span></label>
      {note && <p class="note" role="status">{note}</p>}</fieldset>
    <hr class="dg-rule" />
    <fieldset><legend class="dg-h3">How</legend>{["email", "whatsapp", "sms"].map((k) => d.channels.find((c) => c.key === k)).filter((c) => !!c).map((c) => { const on = c!.connected; return <div class={`way${on ? "" : " off"}`} role="group" aria-label={c!.label}>
      <p><b>{c!.label}</b><small>{on ? "Goes to the test inbox. Send it as:" : "Not connected, so preview only. It could carry:"}</small></p>
      {FORMATS[c!.key]!.filter(([f]) => c!.formats.includes(f) && (!on || d.can.files[f] !== false)).map(([f, t, n]) => <label class={`ck${on ? "" : " off"}`}><input type="radio" name={`as-${c!.key}`} checked={on && plan.format === f} disabled={!on} onChange={() => take({ ...plan, format: f })} /><span>{t}{n && <small>{n}</small>}</span></label>)}
      {!on && (saved ? <button type="button" class="dg-link small" onClick={() => setMessage(c!)}>See the message</button> : <small>You can see the message once this report is saved.</small>)}</div>; })}<a class="dg-link" href="#/integrations">Open Integrations</a></fieldset>
    {message && saved && <Message c={message} id={saved.id} onClose={() => setMessage(null)} />}
  </>;
}
const ReadOnly = ({ sends }: { sends: Send[] }) => <><h2 class="dg-h3">Who gets it, and when</h2>{sends.some((s) => s.active) ? sends.filter((s) => s.active).map((s) => <p>{howOften(s)}, to {list(s.toWords.map(low))}</p>) : <p class="q">You have not been given a schedule for this report.</p>}</>;

/* Send a report now, or again and again, or only when something falls below a limit. The sharing service decides who may get what; this shows
   its words before anything leaves. Nobody is ticked in advance, and nothing is saved or sent until a button that says so is pressed. */
import { useRef, useEffect, useMemo, useState } from "react";
import { AskTyped, SAY_YES, wantsYes } from "./edit/AskTyped";
import { holdsFigure, someSeeLess, typedIn } from "./edit/typed";
import { ShareExtra } from "./supersetParts";
import { ClaimSummary, useClaims } from "./claims/ClaimsUi";
import { Dialog } from "./Popover";
import { mayAny, may, readerLink, signedIn } from "./access.ts";
import { ask } from "./net";
import { mLabel, usePack } from "./lib";
import { PARTNER_DATES, saying } from "./dates";
import { share, ShareError, useApp, type Saved } from "./store";
import type { Spec } from "./types";

type Who = { id: string; label: string; /** With the name, for people with an account. Shown here, never kept. */ line?: string; roleLabel: string; area?: { code?: string; label: string }; inReport: boolean; why?: string };
type People = { people: Who[]; groups: { key: string; label: string; people: string[] }[]; me: { id: string; label: string }; linkNote: string | null; note: string | null };
/** Once the report is saved the list is read again, for its campaign. Whoever isn't on it any more is no longer chosen. */
const stillThere = (l: string[], d: People) => l.every((x) => x === "me" || d.people.some((p) => p.id === x) || d.groups.some((g) => g.key === x)) ? l : l.filter((x) => x === "me" || d.people.some((p) => p.id === x) || d.groups.some((g) => g.key === x));
type Channel = { key: string; label: string; connected: boolean; formats: string[]; notice: string };
type Condition = { measure: string; per: string; op: "below" | "above"; value: number };
type Titles = { question: string | null; titles: { title: string; instead: string }[]; notShown: { title: string; instead: string; why: string }[] };
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"], cap = (t: string) => t[0].toUpperCase() + t.slice(1);
const PER: [string, string][] = [["state", "state"], ["lga", "district"], ["ward", "ward"], ["facility", "health facility"]];
/** Whole teams, in words people use. A team we have no words for keeps the service's own. */
const TEAM: Record<string, string> = { "role:national": "All national managers", "role:state": "All state managers", "role:district": "All district officers", "role:supervisor": "All field supervisors", "role:partner": "All partners", "role:analyst": "All data analysts" };
const FILE: Record<string, string> = { pdf: "PDF", xlsx: "Excel", docx: "Word", pptx: "PowerPoint", link: "No file, only the link" };
/** What went wrong, in words that say what to do. The browser's own message never reaches a person. */
export function sendError(e: unknown, what = "The report wasn't sent.") {
  if (e instanceof ShareError) return e.status === 401 ? `${what} Sign in again, then come back to this page.` : e.status === 503 ? `${what} The data can't be reached. Try again in a minute.` : e.message;
  return `${what} Check your connection and try again.`;
}

export function SendDialog({ kind, spec, saved, mine, onClose, ensureSaved, showCounted, onFix, onRepeat, seen = false }: { kind: "share" | "schedule"; spec: Spec; /** The saved report, when nothing changed since. */ saved: Saved | null; mine: boolean; onClose: () => void; ensureSaved: (titles?: string[], typedOk?: string[]) => Promise<Saved>; showCounted: () => void; onFix: () => void; /** Opens the same window for a repeat. */ onRepeat?: () => void; /** "I have checked" was pressed a moment ago, in the Send window. */ seen?: boolean }) {
  const app = useApp(), pack = usePack(), cl = useClaims(), sched = kind === "schedule", can = mayAny(sched ? "schedule" : "share"), partner = spec.audience === "partner";
  const [read, setRead] = useState(!cl), [checked, setChecked] = useState(seen), [rep, setRep] = useState<Saved | null>(saved?.where === "service" ? saved : null);
  const [who, setWho] = useState<People | null>(null), [whoErr, setWhoErr] = useState(""), [chans, setChans] = useState<Channel[]>([]), [conds, setConds] = useState<{ key: string; label: string; when: { condition: Condition } }[]>([]);
  const [ch, setCh] = useState(sched ? "email" : "app"), [to, setTo] = useState<string[]>([]), [format, setFormat] = useState("pdf"), [note, setNote] = useState(""), [noteOk, setNoteOk] = useState<boolean | null>(null);
  const [when, setWhen] = useState("weekly"), [time, setTime] = useState("07:00"), [weekday, setWeekday] = useState("monday"), [monthDay, setMonthDay] = useState("1"), [ends, setEnds] = useState(""), [last, setLast] = useState(spec.range && "last" in spec.range ? String(spec.range.last) : ""), [cond, setCond] = useState<Condition | null>(null);
  const [titles, setTitles] = useState<Titles | null>(null), [titlesOk, setTitlesOk] = useState<boolean | null>(null);
  const [prev, setPrev] = useState<any>(null), [plan, setPlan] = useState<any>(null), [msg, setMsg] = useState<{ ok: boolean; t: string; short?: string; link?: string; more?: string[]; again?: string } | null>(null), [busy, setBusy] = useState(false), [list, setList] = useState<any[]>([]);
  const saved_ = useRef<Saved | null>(null), told = useRef<HTMLSpanElement>(null);
  // The answer to a press stands beside the button, on every height of screen, and the keyboard goes there.
  useEffect(() => { if (msg?.ok) told.current?.focus(); }, [msg]); useEffect(() => { setMsg((m) => (m?.ok ? null : m)); }, [when, time, weekday, monthDay, ends, last, cond]);
  useEffect(() => { cl?.settled().then(() => setRead(true)); }, []);
  useEffect(() => { if (!app.share || !can) return;
    share<People>(app.role, `/people?for=${sched ? "schedule" : "send"}&${rep ? `reportId=${rep.id}` : `audience=${partner ? "partner" : "internal"}`}`).then((d) => { setWho(d); setWhoErr(""); setTo((l) => stillThere(l, d)); }).catch((e) => setWhoErr(sendError(e, "The list of people can't be read.")));
  }, [rep?.id]);
  useEffect(() => { if (!app.share || !can) return;
    share(app.role, "/options").then((d) => { setChans(d.channels ?? []); setConds((d.conditions ?? []).filter((c: any) => c.available && c.when?.condition)); }).catch(() => {});
    if (partner && !rep) share<Titles>(app.role, "/partner-titles", "POST", { spec }).then(setTitles).catch(() => {});
  }, []);
  const refresh = (id: string) => share(app.role, `/${sched ? "schedules" : "shares"}?reportId=${id}`).then((d) => setList(d[sched ? "schedules" : "shares"] ?? [])).catch(() => {});
  useEffect(() => { if (app.share && rep) refresh(rep.id); }, [rep?.id]);

  const groups = who?.groups ?? [], byId = new Map((who?.people ?? []).map((p) => [p.id, p])), inGroup = (id: string) => groups.some((g) => to.includes(g.key) && g.people.includes(id));
  const toPartner = to.includes("role:partner") || (who?.people ?? []).some((p) => to.includes(p.id) && groups.find((g) => g.key === "role:partner")?.people.includes(p.id));
  // Asked anew for other words and other readers.
  const said = note.trim(), [more, setMore] = useState<string[]>([]), texts = useMemo(() => typedIn(pack, spec), [pack, spec]), typed = [...new Set([...texts, ...(holdsFigure(said) ? [said] : []), ...more])], away = typed.length > 0 && (more.length > 0 || someSeeLess(app.me?.area?.code, [...to.filter((x) => x !== "me" && !x.startsWith("role:")), ...groups.filter((g) => to.includes(g.key) && g.key !== "role:partner").flatMap((g) => g.people)].map((id) => byId.get(id)))), asked = JSON.stringify([typed, to]), [yes, setYes] = useState("");
  const typedOk = away && yes === asked ? typed : [], held = (e: unknown) => { const w = wantsYes(e); if (w) { setMore((m) => [...new Set([...m, ...w])]); setMsg({ ok: false, t: SAY_YES }); } return !!w; };
  const channel = chans.find((c) => c.key === ch), preview = ch !== "app" && channel?.connected === false, noMail = !sched && !may("share.email");
  const rule = useMemo(() => ({ ...(when === "weekly" ? { type: when, weekday, time } : when === "monthly" ? { type: when, monthDay: monthDay === "last" ? "last" : +monthDay, time } : when === "condition" ? { type: when, time, condition: cond } : { type: when, time }), ...(ends ? { endsOn: ends } : {}), ...(last ? { range: { last: +last } } : {}) }), [when, time, weekday, monthDay, ends, last, cond]);
  const pickCond = (c: Condition) => setCond(c);
  useEffect(() => { if (when === "condition" && !cond && conds.length) { const c = conds.find((x) => x.key === "low_coverage") ?? conds[0]; pickCond(c.when.condition.measure === "target_achievement" ? { ...c.when.condition, per: "ward", value: .8 } : c.when.condition); if (!to.length) setTo(["me"]); } }, [when, conds]);
  // What will arrive, and when, in the service's own words. Nothing is saved or sent by asking.
  useEffect(() => { setPrev(null); if (!rep || !app.share || !checked || !to.length) return; let on = true; const h = setTimeout(() => {
    share(app.role, "/preview", "POST", { reportId: rep.id, channel: ch === "app" ? "email" : ch, to, ...(note ? { note, ...(toPartner ? { noteForPartners: noteOk === true } : {}) } : {}), ...(ch === "email" ? { format } : ch === "app" ? { format: "link" } : {}), ...(sched && last ? { range: { last: +last } } : {}) }).then((d) => on && setPrev(d.preview ?? d)).catch((e) => on && setPrev({ error: sendError(e, "The message can't be shown yet.") }));
  }, 300); return () => { on = false; clearTimeout(h); }; }, [rep?.id, checked, ch, to.join(), format, note, noteOk, last]);
  useEffect(() => { if (!sched || !rep || !checked || (when === "condition" && !cond)) return; let on = true; const h = setTimeout(() => {
    share(app.role, "/schedules/check", "POST", { when: rule, reportId: rep.id, ...(to.length ? { to } : {}) }).then((d) => on && setPlan(d)).catch((e) => on && setPlan({ error: sendError(e, "The dates can't be worked out yet.") }));
  }, 300); return () => { on = false; clearTimeout(h); }; }, [rep?.id, checked, rule, to.join()]);

  if (!app.share) return <Dialog title={sched ? "Repeat every week" : "Send"} size="small" onClose={onClose}><p><strong>Sending is not running at the moment.</strong> Nothing can be sent. Your report is safe: save it, and come back to this when the service is on.</p></Dialog>;
  saved_.current = rep;
  const ask1 = titles?.question && titlesOk === null, noteAsk = !!note.trim() && toPartner && noteOk === null;
  const keep = async () => { setBusy(true); setMsg(null); let r: Saved | null = null; try { r = await ensureSaved(partner && titles ? (titlesOk ? titles.titles.map((t) => t.title) : []) : undefined, typedOk); setRep(r); } catch (e) { if (!held(e)) setMsg({ ok: false, t: sendError(e, "The report wasn't saved.") }); } setBusy(false); return r; };
  const names = to.map((k) => k === "me" ? "you" : TEAM[k]?.replace(/^All/, "all") ?? groups.find((x) => x.key === k)?.label ?? byId.get(k)?.line ?? byId.get(k)?.label ?? k).join("; ");
  const go = async () => {
    const rep = saved_.current ?? await keep(); if (!rep) return; setBusy(true); setMsg(null);
    const extra = { ...(note.trim() ? { note: note.trim(), ...(toPartner ? { noteForPartners: noteOk === true } : {}) } : {}), ...(typedOk.length ? { typedOk } : {}) };
    try {
      if (sched) { const s = (await share(app.role, "/schedules", "POST", { reportId: rep.id, name: spec.title, when: rule, channel: ch, to, format, ...extra })).schedule; setMsg({ ok: true, link: readerLink(rep.id), short: `Set. It goes to ${names}.`, t: `Set. ${s?.plain ?? ""}`, more: [s?.startNote, s?.ifNoRecords].filter(Boolean) }); }
      else {
        const d = await share(app.role, "/shares", "POST", ch === "app" ? { reportId: rep.id, channel: "app", with: to.map((x) => x.startsWith("role:") ? { role: x.slice(5) } : { person: x }), ...extra } : { reportId: rep.id, channel: ch, to, format, ...extra }), s = d.share ?? d;
        setMsg({ ok: true, short: (s.leftOut ?? []).length + (s.withoutFile ?? []).length || s.canTryAgain ? "Sent, but not everything. See above." : `${ch === "app" ? "Shared with" : "Sent to"} ${names}.`, link: readerLink(rep.id), t: s.summary ?? (ch === "app" ? "Shared. They can open it here, for their own area." : "Sent."), again: s.canTryAgain ? s.runId : undefined,
          more: [ch === "email" && "It went to the test inbox. No real person got it.", ...(s.leftOut ?? []).map((x: any) => `${x.label} was left out: ${x.why}`), ...(s.withoutFile ?? []).map((x: any) => `${x.label}: ${x.why}`)].filter(Boolean) });
      }
      refresh(rep.id);
    } catch (e) { if (!held(e)) setMsg({ ok: false, t: sendError(e, sched ? "The schedule wasn't set." : "The report wasn't sent.") }); }
    setBusy(false);
  };
  const tryAgain = async (run: string) => { setBusy(true); try { const d = await share(app.role, `/runs/${run}/try-again`, "POST", {}), s = d.share ?? d.run ?? d; setMsg((m) => ({ ...m!, t: s.summary ?? "Sent again.", again: s.canTryAgain ? s.runId : undefined, more: [] })); } catch (e) { setMsg({ ok: false, t: sendError(e) }); } setBusy(false); };
  const tick = (key: string, on: boolean) => { const g = groups.find((x) => x.key === key); setMsg(null); setMore([]); setTo(on ? [...to.filter((x) => !g?.people.includes(x)), key] : to.filter((x) => x !== key)); };
  const text = prev && (prev.text ?? prev.body ?? prev.message), left = !to.length ? "Choose who gets it." : away && yes !== asked ? SAY_YES : noteAsk ? "Say if partners may read your message." : preview ? `${channel?.label} is not connected, so nothing can be sent this way.` : "";
  const nobody = !sched && noMail && !!who && !groups.length, foot = !checked || !can || nobody ? undefined : msg ? <><span className={"told " + (msg.ok ? "ok" : "err")} role={msg.ok ? "status" : "alert"} tabIndex={-1} ref={told}>{msg.ok ? msg.short ?? msg.t : msg.t}</span>{msg.ok ? <><button className="btn text" onClick={onClose}>Close</button><button className="btn primary" disabled>{sched ? "Set" : "Sent"}</button></> : <button className="btn primary" disabled={busy || !!left} onClick={go}>{busy ? "Working…" : rep ? sched ? "Start sending" : "Send" : sched ? "Save and start sending" : "Save and send"}</button>}</> : !rep
    ? <><span className="hint">{ask1 ? "First answer the question about the titles." : left || (partner ? "This also saves the partner version, without the parts partners don't get." : mine ? "This also saves the report." : "This is someone else's report. Yours is saved beside it, and theirs doesn't change.")}</span><button className="btn text" disabled={busy || !!ask1} onClick={keep}>{sched ? "See the days first" : "See the message first"}</button><button className="btn primary" disabled={busy || !!ask1 || !!left} onClick={go}>{busy ? "Working…" : sched ? "Save and start sending" : "Save and send"}</button></>
    : <><span className="hint">{left || (ch === "app" ? "People open it in this tool." : "Test only: this goes to the test inbox, not to real people.")}</span><button className="btn primary" disabled={busy || !!left} onClick={go}>{busy ? "Working…" : sched ? "Start sending" : "Send"}</button></>;

  return <Dialog title={sched ? "Repeat every week" : "Send this report"} size="mid" onClose={onClose} foot={foot}>
    {!can ? <p><strong>The {app.me?.label ?? app.role} role can't send reports{sched ? " regularly" : ""}.</strong> You can still save it and download it.</p>
      : !checked ? <div className="gate"><ClaimSummary /><p className="lead">Have you checked how this is counted?</p><p>People will act on these numbers. Click a few of them first and read how they were worked out.</p><div className="row-btns">{cl?.open ? <button className="btn primary" onClick={onFix}>Fix the words</button> : <button className="btn primary" onClick={() => { showCounted(); onClose(); }}>Show me</button>}<button className="btn quiet" disabled={!read} onClick={() => setChecked(true)}>{!read ? "Checking the words…" : cl?.open ? "Carry on anyway" : "I have checked"}</button></div></div>
      : nobody ? <p className="nobody"><strong>There is nobody your role can send a report to.</strong> You can save it and download it.</p>
      : <div className="send">
        {!sched && <ShareExtra spec={spec} savedId={rep?.id ?? null} />}
        {!rep && titles?.question && <fieldset className="ask-titles"><legend>{titles.question}</legend><ul>{titles.titles.map((t) => <li key={t.title}><b>{t.title}</b><small>Otherwise they see "{t.instead}"</small></li>)}</ul>
          <div className="seg"><button aria-pressed={titlesOk === true} onClick={() => setTitlesOk(true)}>Yes, show these</button><button aria-pressed={titlesOk === false} onClick={() => setTitlesOk(false)}>No, use the other names</button></div></fieldset>}
        {!rep && titles?.notShown.map((t) => <p className="hint" key={t.title}>{t.why} They see "{t.instead}".</p>)}
        <fieldset><legend>How</legend><div className="seg">{[...(sched ? [] : [{ key: "app", label: "In this tool" }]), ...(chans.length ? chans : [{ key: "email", label: "Email" }])].map((c: any) => <button key={c.key} aria-pressed={ch === c.key} disabled={c.key === "email" && noMail} title={c.key === "email" && noMail ? "Your role sends in this tool only" : undefined} onClick={() => { setCh(c.key); setMsg(null); }}>{c.label}{c.connected === false && <small>Preview only</small>}</button>)}</div>{ch !== "app" && channel && <p className="hint">{channel.notice}</p>}</fieldset>
        <fieldset><legend>Who</legend>{whoErr ? <p className="err">{whoErr}</p> : !who ? <p className="hint">Reading the list of people…</p> : <>
          {(sched || ch !== "app") && <label className="tick"><input type="checkbox" checked={to.includes("me")} onChange={(e) => tick("me", e.target.checked)} />Me</label>}
          {groups.map((g) => <div className="who-group" key={g.key}><label className="tick"><input type="checkbox" checked={to.includes(g.key)} onChange={(e) => tick(g.key, e.target.checked)} />{TEAM[g.key] ?? g.label}</label>
            <div className="ticks">{g.people.map((id) => byId.get(id)!).filter(Boolean).map((p) => <label key={p.id} className="tick" title={p.why}><input type="checkbox" disabled={!p.inReport || to.includes(g.key)} checked={to.includes(p.id) || (inGroup(p.id) && p.inReport)} onChange={(e) => tick(p.id, e.target.checked)} /><span>{p.line ?? p.label}{!p.inReport && <small>Not about their area</small>}</span></label>)}</div></div>)}
          {who.note && <p className="hint">{who.note}</p>}
          {signedIn.value && <p className="hint">You can send to people in this list only. Someone outside it can't get the report by email.</p>}
          {!partner && app.role !== "partner" && <p className="hint">{may("share.partner") ? "Partners aren't listed, because this is the internal version. Switch to the partner version to send it to them." : "Partners aren't listed. Only national and state officers can send to them."}</p>}</>}</fieldset>
        {!sched && onRepeat && <p><button type="button" className="link" onClick={onRepeat}>Repeat every week</button></p>}
        {sched && <fieldset><legend>When</legend><div className="when">
          <select value={when} onChange={(e) => setWhen(e.target.value)} aria-label="How often"><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option><option value="campaign_days">On campaign days</option><option value="end_of_cycle">At the end of a cycle</option>{conds.length > 0 && <option value="condition">Tell me when…</option>}</select>
          {when === "weekly" && <select value={weekday} onChange={(e) => setWeekday(e.target.value)} aria-label="Which day">{DAYS.map((d) => <option key={d} value={d}>on {cap(d)}</option>)}</select>}
          {when === "monthly" && <select value={monthDay} onChange={(e) => setMonthDay(e.target.value)} aria-label="Which day of the month">{Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>on day {i + 1}</option>)}<option value="last">on the last day</option></select>}
          <label>at <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" /></label><label>until <input type="date" value={ends} onChange={(e) => setEnds(e.target.value)} aria-label="Last day to send" /></label></div>
          {when === "condition" && cond && <div className="when" role="group" aria-label="The limit"><select value={cond.measure} onChange={(e) => { const c = conds.find((x) => x.when.condition.measure === e.target.value)!.when.condition; pickCond(c); }} aria-label="Which number">{[...new Map(conds.map((c) => [c.when.condition.measure, c])).keys()].map((m) => <option key={m} value={m}>{mLabel(pack, m)}</option>)}</select>
            <select value={cond.per} onChange={(e) => pickCond({ ...cond, per: e.target.value })} aria-label="In which places">{PER.map(([k, l]) => <option key={k} value={k}>in any {l}</option>)}</select>
            <select value={cond.op} onChange={(e) => pickCond({ ...cond, op: e.target.value as "below" })} aria-label="Below or above"><option value="below">is below</option><option value="above">is above</option></select>
            <Limit value={cond.value} percent={pack.measures.get(cond.measure)?.format === "percent"} onChange={(v) => pickCond({ ...cond, value: v })} /></div>}
          {partner ? <p className="hint">{PARTNER_DATES}</p> : <label className="field">Which days it reports on<select value={last} onChange={(e) => setLast(e.target.value)}><option value="">The report's dates: {spec.range && "last" in spec.range ? "the whole campaign" : saying(pack, spec).main}</option>{[1, 3, 5, 7].map((n) => <option key={n} value={n}>{n === 1 ? "The last day with data" : `The last ${n} days with data`}</option>)}</select></label>}
          {plan ? <div className="hint" role="status">{plan.error ?? <><p>{plan.plain}</p>{plan.startNote && <p><strong>{plan.startNote}</strong></p>}{plan.note && <p>{plan.note}</p>}{plan.ifNoRecords && <p>{plan.ifNoRecords}</p>}</>}</div> : <p className="hint">{ends ? "" : "Without a last day, it stops on the last campaign day. "}{rep ? "" : "The exact days are shown once the report is saved."}</p>}</fieldset>}
        {ch === "email" && <fieldset><legend>Attach</legend><select value={format} onChange={(e) => setFormat(e.target.value)} aria-label="File type">{(channel?.formats ?? ["pdf", "xlsx", "docx"]).filter((f) => FILE[f]).map((f) => <option key={f} value={f}>{FILE[f]}</option>)}</select></fieldset>}
        <label className="field">Message <span className="opt-l">optional</span><textarea rows={2} maxLength={500} value={note} onChange={(e) => { setNote(e.target.value); setMsg(null); }} /></label>
        {!!note.trim() && toPartner && <fieldset><legend>May partners read your message too?</legend><div className="seg"><button aria-pressed={noteOk === true} onClick={() => setNoteOk(true)}>Yes</button><button aria-pressed={noteOk === false} onClick={() => setNoteOk(false)}>No, leave it out for them</button></div></fieldset>}
        {away && <AskTyped texts={typed} message={said} yes={yes === asked} onYes={(on) => { setYes(on ? asked : ""); setMsg(null); }} />}
        {to.length > 0 && (rep ? prev && !(prev.error && prev.error === msg?.t) && <fieldset><legend>What will arrive</legend>{prev.linksOnly?.text && !sched && <p className="links-only"><strong>{prev.linksOnly.text}</strong></p>}{(ch !== "app" || prev.error) && <div className="msg">{prev.error ?? <>{prev.subject && <b>{prev.subject}</b>}<p>{text}</p></>}</div>}{ch === "app" && !prev.error && !prev.linksOnly?.text && <p className="hint">Each person sees the figures for their own area.</p>}</fieldset>
          : <p className="hint">{!sched && who?.linkNote ? who.linkNote + " " : ""}You see the exact message once the report is saved.</p>)}
        {msg && (msg.ok || !foot || msg.more || msg.again || msg.link) && <div className={msg.ok ? "ok" : "err"}><p>{msg.t}{msg.link && <> Readers open it here: <a href={msg.link} target="_blank" rel="noreferrer">{msg.link}</a></>}</p>{msg.more?.map((x) => <p key={x}>{x}</p>)}{msg.again && <button className="btn small" disabled={busy} onClick={() => tryAgain(msg.again!)}>Try the file again</button>}</div>}
        {list.length > 0 && <div className="done"><h4>{sched ? "Being sent regularly" : "Already sent"}</h4><ul>{list.slice(0, 6).map((x) => <li key={x.id}><span>{sched ? <>{x.plain ?? x.name}{x.startNote && <small>{x.startNote}</small>}</> : `${{ app: "In this tool", email: "Email", sms: "SMS", whatsapp: "WhatsApp" }[x.channel as string] ?? x.channel}${x.withLabel ? ", " + x.withLabel : ""}${x.at || x.createdAt ? ", " + new Date(x.at ?? x.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""}`}</span>{(sched || x.channel === "app") && <button className="link" onClick={async () => { try { await share(app.role, `/${sched ? "schedules" : "shares"}/${x.id}`, "DELETE"); if (rep) refresh(rep.id); } catch (e) { setMsg({ ok: false, t: sendError(e, sched ? "It wasn't stopped." : "It wasn't taken back.") }); } }}>{sched ? "Stop" : "Take back"}</button>}</li>)}</ul></div>}
      </div>}
    {!checked && msg && <p className="err">{msg.t}</p>}
  </Dialog>;
}
/** A limit, typed as people say it: 80%, not 0.8. */
function Limit({ value, percent, onChange }: { value: number; percent?: boolean; onChange: (v: number) => void }) {
  const [t, setT] = useState(String(percent ? Math.round(value * 1000) / 10 : value));
  useEffect(() => { setT(String(percent ? Math.round(value * 1000) / 10 : value)); }, [percent, value]);
  return <label className="limit"><input type="number" inputMode="decimal" step="any" min="0" value={t} aria-label={percent ? "Limit, in percent" : "Limit"} onChange={(e) => setT(e.target.value)} onBlur={() => { const n = +t; if (t && Number.isFinite(n)) onChange(percent ? n / 100 : n); else setT(String(percent ? value * 100 : value)); }} />{percent && "%"}</label>;
}
void ask;

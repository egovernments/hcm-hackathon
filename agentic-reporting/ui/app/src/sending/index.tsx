/* Schedules and Inbox as places of the one app. Both only ask the sharing service, as the person who is signed in: it decides what is theirs. */
import "./sending.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { countInbox } from "../frame/frame.mjs";
import { mayAny, person, signedIn } from "../access.ts";
import { toast } from "../guide/store.ts";
import { Dialog } from "../Popover";
import { sendError } from "../Send";
import { share, ShareError } from "../store";
import { bytes, here, KIND, mailHeight, mailPage, SANDBOX, TEST, when } from "./mail.mjs";
import { askAgainIn, bothNames, changeAt, fileOf, isDue, ownName, STATE, whoOf, type Plan, type Run } from "./words.ts";

const call = <T,>(path: string, method = "GET", body?: unknown) => share<T>(person.peek().role, path, method, body);
/** A page of the server. On a copy without sign-in the address says who is asking, as everywhere else in the app. */
const page = (path: string) => (signedIn.value || /[?&]as=/.test(path) ? path : `${path}${path.includes("?") ? "&" : "?"}as=${encodeURIComponent(person.value.id)}`);
/** Reads something once, and again on request. An answer for something asked earlier is dropped. */
function useAsk<T>(path: string) {
  const [d, setD] = useState<T | null>(null), [e, setE] = useState<unknown>(null), n = useRef(0);
  const again = () => { const mine = ++n.current; setE(null); return call<T>(path).then((x) => { if (mine === n.current) setD(x); }, (x) => { if (mine === n.current) setE(x); }); };
  useEffect(() => { setD(null); again(); return () => { n.current++; }; }, [path]);
  return { d, e, again, setD };
}
const Head = ({ title, children }: { title: string; children?: ReactNode }) => <header className="sd-head"><h1>{title}</h1>{children}</header>;
const Trouble = ({ e, what, again }: { e: unknown; what: string; again: () => void }) => <div className="err" role="alert"><p>{e instanceof ShareError && e.code === "INBOX_AWAY" ? e.message : sendError(e, what)}</p>{!(e instanceof ShareError && [403, 404].includes(e.status)) && <button className="btn small" onClick={again}>Try again</button>}</div>;

/* ---------- what is sent by itself ---------- */
export function Schedules() {
  const { d, e, again, setD } = useAsk<{ schedules: Plan[] }>("/schedules"), [busy, setBusy] = useState(""), [err, setErr] = useState(""), [gone, setGone] = useState<Plan | null>(null), all = d?.schedules;
  // A page left open would keep a time that has passed: ask again just after the next one, and whenever the person comes back to this tab.
  useEffect(() => { const wait = askAgainIn(all ?? []), t = wait === null ? 0 : window.setTimeout(again, wait), back = () => { if (!document.hidden) again(); }; document.addEventListener("visibilitychange", back); return () => { clearTimeout(t); document.removeEventListener("visibilitychange", back); }; }, [d]);
  const mine = useAsk<{ reports: { id: string; fromTemplate: string | null }[] }>("/reports?mine=1").d?.reports;
  const put = (s: Plan) => setD((x) => x && { schedules: x.schedules.map((o) => (o.id === s.id ? s : o)) });
  const turn = async (s: Plan) => { setBusy(s.id); setErr(""); try { const r = await call<{ schedule: Plan }>(`/schedules/${s.id}`, "PATCH", { active: !s.active }); put(r.schedule); toast(s.active ? `Switched off: "${bothNames(s)}". Its settings are kept.` : `Switched on: "${bothNames(s)}". ${r.schedule.startNote ?? ""}`.trim()); } catch (x) { setErr(sendError(x, "Nothing was changed.")); } setBusy(""); };
  const drop = async (s: Plan) => { setBusy(s.id); setErr(""); setGone(null); try { await call(`/schedules/${s.id}`, "DELETE"); setD((x) => x && { schedules: x.schedules.filter((o) => o.id !== s.id) }); toast(`Deleted: "${bothNames(s)}". The report itself is still there.`); } catch (x) { setErr(sendError(x, "It wasn't deleted.")); } setBusy(""); };
  const on = all?.filter((s) => s.active && !s.finished) ?? [], off = all?.filter((s) => !s.active || s.finished) ?? [];
  const row = (s: Plan) => <Row key={s.id} s={s} change={changeAt(s.report.id, !!mine?.find((x) => x.id === s.report.id)?.fromTemplate)} busy={busy === s.id} onTurn={() => turn(s)} onDrop={() => setGone(s)} />;
  return <div className="sd frame"><Head title="Schedules"><p>Reports that go out by themselves. You see the ones you set up.</p></Head>
    {err && <p className="err" role="alert">{err}</p>}
    {e ? <Trouble e={e} what="Your schedules can't be read." again={again} /> : !all ? <p role="status">Reading your schedules…</p> : !all.length ? <section><h2>Nothing is scheduled yet</h2><p>{mayAny("schedule") ? <>Open a report and choose “Repeat every week”. <a href="#/reports">Go to Reports</a></> : "Your role can't schedule reports."}</p></section> : <>
      <section aria-label="Switched on"><h2>Switched on</h2>{on.length ? <ul className="sd-list">{on.map(row)}</ul> : <p>Nothing goes out by itself right now.</p>}</section>
      {off.length > 0 && <section aria-label="Off or finished"><h2>Off or finished</h2><ul className="sd-list">{off.map(row)}</ul></section>}</>}
    {gone && <Dialog title="Delete this schedule?" size="small" onClose={() => setGone(null)} foot={<><button className="btn text" onClick={() => setGone(null)}>Keep it</button><button className="btn primary" onClick={() => drop(gone)}>Delete</button></>}><p>“{bothNames(gone)}” will not go out any more. The report and the emails already sent stay.</p></Dialog>}
  </div>;
}
function Row({ s, change, busy, onTurn, onDrop }: { s: Plan; change: string; busy: boolean; onTurn: () => void; onDrop: () => void }) {
  const [more, setMore] = useState(false), state = STATE[s.draft ? "draft" : s.status] ?? s.status, last = s.lastRun;
  return <li><div className="sd-what"><h3>{s.report.title}</h3>{ownName(s) && <p className="sd-quiet">{ownName(s)}</p>}<p>{s.plain}</p><p className="sd-quiet">To {whoOf(s)}. {fileOf(s)}</p></div>
    <div className="sd-state"><b className={s.active && !s.finished ? "sd-on" : ""}>{state}</b>{s.active && s.nextRunAt && <span>{isDue(s) ? "Due, but not started yet: " : "Next: "}<time dateTime={s.nextRunAt}>{when(s.nextRunAt)}</time></span>}{last && <span>Last: <time dateTime={last.startedAt}>{when(last.startedAt)}</time>. {last.summary ?? last.reason}</span>}</div>
    {s.startNote && <p className="hint sd-wide">{s.startNote}</p>}
    <div className="sd-do"><a className="btn small" href={page(`/r/${encodeURIComponent(s.report.id)}`)}>Open the report</a>{mayAny("schedule") && !s.finished && <a className="btn small quiet" href={change}>Change</a>}
      {!s.finished && <button className="btn small quiet" disabled={busy} onClick={onTurn}>{busy ? "Working…" : s.active ? "Switch off" : "Switch on"}</button>}<button className="btn small quiet" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Hide what was sent" : "What was sent"}</button><button className="btn small quiet" disabled={busy} onClick={onDrop}>Delete</button></div>
    {more && <Runs id={s.id} />}</li>;
}
/** Each time it went out: to whom, and what came of it. The service leaves out what this person may not see. */
function Runs({ id }: { id: string }) {
  const { d, e, again } = useAsk<{ runs: Run[] }>(`/schedules/${id}/runs`);
  return <div className="sd-wide">{e ? <Trouble e={e} what="What was sent can't be read." again={again} /> : !d ? <p role="status">Reading…</p> : !d.runs.length ? <p>It hasn't gone out yet.</p> : <ol className="sd-runs">{d.runs.slice(0, 10).map((r) => <li key={r.id}><b>{when(r.startedAt)}{r.trigger === "test" && ", as a test"}</b> {r.summary ?? r.reason ?? ""}{r.status === "failed" && r.reason ? ` ${r.reason}` : ""}
    {r.deliveries.length > 0 && <ul>{r.deliveries.map((x) => <li key={x.id}>{x.to.label}: {{ sent: "delivered to the test inbox", simulated: "simulated, nothing left", failed: "not delivered", skipped: "nothing sent", waiting: "waiting for data", sending: "on its way" }[x.status] ?? x.status}{x.error ? `. ${x.error}` : ""}</li>)}</ul>}</li>)}</ol>}</div>;
}

/* ---------- the emails sent to this person ---------- */
type Mail = { id: string; unread: boolean; from_engine: boolean; by: string | null; report: { id: string; title: string; version: number | null; link: string | null } | null; from: { name: string; address: string }; subject: string; at: string };
type Listed = Mail & { files: number };
type Opened = Mail & { text: string; html: string; files: { n: number; name: string; type: string; size: number }[] };
const mailId = () => /^#\/inbox\/(g_[a-z0-9]{4,20})$/.exec(location.hash)?.[1] ?? "";
const sender = (m: Mail) => m.by ?? (m.from.name || m.from.address);
/** The number in the bar follows at once, not only when the person comes back to this tab. */
const recount = () => { const a = document.querySelector(".to-inbox"); if (a) countInbox(a); };

export function Inbox() {
  const [id, setId] = useState(mailId);
  useEffect(() => { const on = () => setId(mailId()); addEventListener("hashchange", on); addEventListener("popstate", on); return () => { removeEventListener("hashchange", on); removeEventListener("popstate", on); }; }, []);
  return id ? <One key={id} id={id} /> : <List />;
}
function List() {
  const { d, e, again } = useAsk<{ unread: number; emails: Listed[] }>("/mail");
  return <div className="sd frame"><Head title="Inbox"><p>{d && d.emails.length > 0 && `${d.unread ? `${d.unread} unread` : "Everything is read"}. Times are Lagos time. `}{TEST}</p></Head>
    {e ? <Trouble e={e} what="Your inbox can't be opened." again={again} /> : !d ? <p role="status">Opening your inbox…</p> : !d.emails.length ? <section><h2>No emails yet</h2><p>When someone sends you a report by email, it appears here.</p></section>
      : <ol className="sd-mails">{d.emails.map((m) => <li key={m.id} className={m.unread ? "new" : ""}><a href={`#/inbox/${m.id}`}><span className="sd-from">{sender(m)}</span><time dateTime={m.at}>{when(m.at)}</time><span className="sd-subject">{m.subject}</span><span className="sd-quiet">{[m.unread && "Unread", m.files && `${m.files} ${m.files === 1 ? "file" : "files"}`].filter(Boolean).join(", ")}</span></a></li>)}</ol>}</div>;
}
function One({ id }: { id: string }) {
  const { d, e, again } = useAsk<{ email: Opened }>(`/mail/${id}`), m = d?.email;
  useEffect(() => { if (m?.unread) call(`/mail/${id}/read`, "POST", { read: true }).then(recount, () => { /* it stays unread, and nothing is lost */ }); }, [m]);
  const unread = () => call(`/mail/${id}/read`, "POST", { read: false }).then(() => { recount(); location.hash = "#/inbox"; }, (x) => toast(sendError(x, "It wasn't marked.")));
  const to = m?.report?.link ? here(m.report.link) : null, file = (n: number) => `/r/inbox/${id}/${n}`;
  return <div className="sd frame"><p><a href="#/inbox">Back to the inbox</a></p>
    {e ? <Trouble e={e} what="This email can't be opened." again={again} /> : !m ? <p role="status">Opening the email…</p> : <>
      <Head title={m.subject}><p>From {sender(m)}{m.by && <span className="sd-quiet"> by {m.from.name || "email"}, {m.from.address}</span>}. <time dateTime={m.at}>{when(m.at)}</time>, Lagos time.</p>
        <div className="sd-do">{to ? <a className="btn primary" href={page(to)}>Open the report</a> : m.report && <p>The report itself is no longer shared with you. The email stays.</p>}<button className="btn quiet" onClick={unread}>Mark as unread</button></div></Head>
      {m.files.length > 0 && <section><h2>{m.files.length === 1 ? "1 file" : `${m.files.length} files`}</h2><ul className="sd-files">{m.files.map((f) => <li key={f.n}><span><b>{KIND[f.type] ?? "File"}</b> {f.name} <span className="sd-quiet">{bytes(f.size)}</span></span><span className="sd-do">{f.type === "application/pdf" && <a className="btn small" href={page(file(f.n) + "?open=1")} target="_blank" rel="noopener">Open</a>}<a className="btn small quiet" href={page(file(f.n))} download>Download</a></span></li>)}</ul></section>}
      <section><h2>The email</h2>{m.html ? <><iframe className="sd-page" title="The email as it was sent" sandbox={SANDBOX} referrerPolicy="no-referrer" style={{ height: mailHeight(m.text) }} srcDoc={mailPage(m.html)} /><details><summary>As plain text</summary><pre>{m.text}</pre></details></> : <pre>{m.text}</pre>}<p className="hint">{TEST}</p></section></>}</div>;
}

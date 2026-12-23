// Your inbox, /r/inbox: the emails sent to whoever is signed in. The sharing service decides whose an email is and answers 404 for anybody else's;
// this file only draws what it gives. read.mjs passes everything under /r/inbox on to here, with the person from the sign-in.
//   GET  /r/inbox                  the newest first          GET /r/inbox/unread          { unread: 3 }, or null when nobody can say
//   GET  /r/inbox/<id>             one email                 GET /r/inbox/<id>/<n>[?open] a file of it; ?open shows a PDF in the browser
//   POST /r/inbox/<id>?unread      back to unread
import { ours } from "./ours.mjs";
import { esc } from "../src/read/html.mjs";

const SHARE = process.env.SHARE ?? process.env.SHARE_URL ?? "http://127.0.0.1:8515", ZONE = "Africa/Lagos", ID = /^g_[a-z0-9]{4,20}$/;
const KIND = { "application/pdf": "PDF", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel" };
const TEST = "This is our test inbox. Nobody outside gets these emails.";
const fmt = (o) => { const f = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, ...o }); return (d) => f.format(d); }, dayOf = fmt({ day: "numeric", month: "long", year: "numeric" }), clock = fmt({ hour: "2-digit", minute: "2-digit" });
export function when(iso, now = new Date()) { const d = new Date(iso), day = dayOf(d); return `${day === dayOf(now) ? "Today" : day === dayOf(new Date(+now - 864e5)) ? "Yesterday" : day.replace(` ${dayOf(now).split(" ")[2]}`, "")}, ${clock(d)}`; }
const bytes = (b) => b < 1e6 ? `${Math.max(1, Math.round(b / 1000))} KB` : `${(b / 1e6).toFixed(1)} MB`;
const sender = (e) => esc(e.by ?? (e.from.name || e.from.address)), clip = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M20 11l-8.500 8.500a5 5 0 0 1-7-7L13 4a3.500 3.500 0 0 1 5 5l-8.500 8.500a1.800 1.800 0 0 1-2.500-2.500L15 7"/></svg>';
/** The report on this same site, whatever address the email itself carries. */
const here = (link) => { try { const u = new URL(link); return /^\/r\/[\w@.-]+$/.test(u.pathname) ? u.pathname + u.search : null; } catch { return null; } };

const rows = (list) => `<ol class="ib">${list.map((e) => `<li${e.unread ? ' class="new"' : ""}><a href="/r/inbox/${esc(e.id)}"><span class="ib-who">${sender(e)}</span><time datetime="${esc(e.at)}">${esc(when(e.at))}</time><b>${esc(e.subject)}</b>${e.unread ? '<i>Unread</i>' : ""}${e.files ? `<span class="ib-n">${clip}${e.files} ${e.files === 1 ? "file" : "files"}</span>` : ""}</a></li>`).join("")}</ol>`;
export const listBody = ({ emails, unread }) => `<style>${CSS}</style><div class="rd-top"><h1>Inbox</h1><p>${emails.length ? `${unread ? `${unread} unread` : "Everything is read"}. Times are Lagos time. ` : ""}${TEST}</p></div>${emails.length ? `<section aria-label="Your emails">${rows(emails)}</section>` : `<section><h2>No emails yet</h2><p>When someone sends you a report by email, it appears here.</p></section>`}`;
/** The email's own page runs nothing and fetches nothing: the frame allows no scripts and no forms, its first line forbids every address, and links open in a new tab. Its height can't be asked for from outside, so it is guessed from the text. */
const RULE = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`;
export const mailFrame = (html, text = "") => `<iframe class="ib-mail" title="The email as it was sent" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" style="height:${Math.min(42, 15 + text.split("\n").reduce((n, l) => n + (l.trim() ? 1.5 * Math.ceil(l.length / 60) : 0), 0))}rem" srcdoc="${esc(`<!doctype html>${RULE}<base target="_blank">${html}`)}"></iframe>`;
export function mailBody(e) {
  const to = e.report?.link ? here(e.report.link) : null;
  return `<style>${CSS}</style><p class="ib-back"><a href="/r/inbox">Back to the inbox</a></p><div class="rd-top"><h1>${esc(e.subject)}</h1>
<dl class="ib-head"><dt>From</dt><dd>${sender(e)}${e.by ? `<small>by ${esc(e.from.name || "email")}, ${esc(e.from.address)}</small>` : ""}</dd><dt>Sent</dt><dd><time datetime="${esc(e.at)}">${esc(when(e.at))}</time>, Lagos time</dd></dl>
<div class="ib-do">${to ? `<a class="rd-button ib-go" href="${esc(to)}">Open the report</a>` : e.report ? `<p>The report itself is no longer shared with you. The email stays.</p>` : ""}<form method="post" action="/r/inbox/${esc(e.id)}?unread"><button class="rd-button">Mark as unread</button></form></div></div>
${e.files.length ? `<section><h2>${e.files.length === 1 ? "1 file" : `${e.files.length} files`}</h2><ul class="ib-files">${e.files.map((f) => `<li><span><b>${esc(KIND[f.type] ?? "File")}</b> ${esc(f.name)} <small>${bytes(f.size)}</small></span><span>${f.type === "application/pdf" ? `<a href="/r/inbox/${esc(e.id)}/${f.n}?open" target="_blank" aria-label="Open ${esc(f.name)} in a new tab">Open</a>` : ""}<a href="/r/inbox/${esc(e.id)}/${f.n}" download aria-label="Download ${esc(f.name)}">Download</a></span></li>`).join("")}</ul></section>` : ""}
<section><h2>The email</h2>${e.html ? `${mailFrame(e.html, e.text)}<details><summary>As plain text</summary><pre class="ib-text">${esc(e.text)}</pre></details>` : `<pre class="ib-text">${esc(e.text)}</pre>`}<p class="ib-note">${TEST}</p></section>`;
}
const CSS = `.ib,.ib-files{list-style:none;margin:0;padding:0}.ib li+li,.ib-files li+li{border-top:1px solid var(--border)}.ib a{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--space-1) var(--space-4);padding:var(--space-3) var(--space-2) var(--space-3) var(--space-5);position:relative;color:var(--text);text-decoration:none;min-height:44px}.ib a:hover{background:var(--selected)}.ib b{font-weight:400;grid-column:1;overflow-wrap:anywhere}.ib .new b,.ib .new .ib-who{font-weight:700}.ib .new a::before{content:"";position:absolute;left:var(--space-1);top:1.35rem;width:.6rem;height:.6rem;border-radius:50%;background:var(--primary)}.ib time,.ib-n,.ib i,.ib-head small,.ib-files small{color:var(--text-2);font-size:var(--text-sm);font-style:normal}.ib i{grid-column:2;grid-row:2;justify-self:end;font-weight:700;color:var(--link)}.ib-n{grid-column:1;display:inline-flex;align-items:center;gap:var(--space-1)}.ib-back{margin:0}.ib-back a{display:inline-flex;align-items:center;min-height:44px}.ib-head{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--space-1) var(--space-4);margin:0}.ib-head dt{color:var(--text-2)}.ib-head dd{margin:0;overflow-wrap:anywhere}.ib-head small{display:block}.ib-do{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-3)}.ib-do p{margin:0}.rd-button.ib-go{background:var(--primary);border-color:var(--primary);color:var(--on-primary,#fff)}.rd-button.ib-go:hover{filter:brightness(.92)}.ib-files li{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0 var(--space-4)}.ib-files span{overflow-wrap:anywhere}.ib-files a{display:inline-flex;align-items:center;min-height:44px;margin-right:var(--space-4)}.ib-mail{display:block;width:100%;border:1px solid var(--border);background:#fff}.ib-text{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}.ib-note{color:var(--text-2);font-size:var(--text-sm)}@media(max-width:640px){.ib-back{padding-inline:var(--space-4)}.ib a{grid-template-columns:minmax(0,1fr)}.ib i{grid-column:1;grid-row:auto;justify-self:start}}`;

/** `kit` is read.mjs' own: the page frame, a move to another address, JSON, and its kind of refusal. */
export async function inbox(req, res, [id, n, ...more], u, r, { page, go, json, Say }) {
  const NONE = () => new Say(404, "This email isn't in your inbox", "It was not sent to you, or it is no longer there.");
  const share = async (path, body) => {
    let a; try { a = await ours(SHARE + path, { method: body ? "POST" : "GET", headers: { ...r.who, "x-app": "v1", ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) }); } catch { /* below */ }
    if (a?.ok) return a; if (a?.status === 404) throw NONE(); if (a?.status === 401) throw new Say(401, "Sign in to read your emails", "Your sign-in has run out.");
    if (a?.status === 403) throw new Say(403, "You have no inbox here", "Your role gets no reports."); throw new Say(503, "Your inbox can't be opened right now", "Your emails are safe. Try again in a minute.");
  };
  if (id === undefined) { const l = await (await share("/mail")).json(); return page(req, res, 200, u, r, { title: `Inbox${l.unread ? ` (${l.unread})` : ""}`, body: listBody(l) }); }
  if (!ID.test(id) || more.length || (n !== undefined && !/^\d{1,2}$/.test(n))) throw NONE();
  if (n !== undefined) {
    const a = await share(`/mail/${id}/files/${n}`), b = Buffer.from(await a.arrayBuffer()), type = a.headers.get("content-type"), open = u.searchParams.has("open") && type === "application/pdf", name = /filename="([^"]+)"/.exec(a.headers.get("content-disposition") ?? "")?.[1] ?? "file";
    res.writeHead(200, { "content-type": type in KIND ? type : "application/octet-stream", "content-length": b.length, "content-disposition": `${open ? "inline" : "attachment"}; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin", "content-security-policy": "frame-ancestors 'none'" }); return res.end(req.method === "HEAD" ? undefined : b);
  }
  if (req.method === "POST") { if (!["same-origin", undefined].includes(req.headers["sec-fetch-site"]) || !u.searchParams.has("unread")) throw new Say(403, "This can't be done from here", "Open the email first."); await share(`/mail/${id}/read`, { read: false }); return go(res, "/r/inbox"); }
  const { email } = await (await share(`/mail/${id}`)).json(); if (email.unread && req.method === "GET") await share(`/mail/${id}/read`, { read: true }).catch(() => {});
  return page(req, res, 200, u, r, { title: email.subject, body: mailBody(email) });
}
/** The number for the header, asked for by the page after it is there. It never waits for the figures' service and never says 0 when nobody knows. `none`: an account that gets no reports, so the entry goes away. */
export async function unreadCount(req, res, who, json) {
  let unread = null; try { const a = await ours(SHARE + "/mail/unread", { headers: { ...who, "x-app": "v1" }, signal: AbortSignal.timeout(4000) }); if (a.status === 403) return json(req, res, 200, { none: true }); if (a.ok) unread = (await a.json()).unread; } catch { /* the entry stays without a number */ }
  return json(req, res, 200, { unread: Number.isInteger(unread) ? unread : null });
}

// What the server does for the Inbox of the app (#/inbox, src/sending): the old addresses lead there, and files and the number come from here.
// The sharing service decides whose an email is and answers 404 for anybody else's. read.mjs passes everything under /r/inbox on to here, with the person from the sign-in.
//   GET /r/inbox, /r/inbox/<id>    on to the app             GET /r/inbox/unread          { unread: 3 }, or null when nobody can say
//   GET /r/inbox/<id>/<n>[?open]   a file of an email; ?open shows a PDF in the browser
import { ours } from "./ours.mjs";
import { KIND } from "../src/sending/mail.mjs";

const SHARE = process.env.SHARE ?? process.env.SHARE_URL ?? "http://127.0.0.1:8515", ID = /^g_[a-z0-9]{4,20}$/;

/** `kit` is read.mjs' own: a move to another address, and its kind of refusal. Who isn't signed in was sent to the sign-in before, and comes back to the address they had. */
export async function inbox(req, res, [id, n, ...more], u, r, { go, Say }) {
  const NONE = () => new Say(404, "This email isn't in your inbox", "It was not sent to you, or it is no longer there.");
  const share = async (path) => {
    let a; try { a = await ours(SHARE + path, { headers: { ...r.who, "x-app": "v1" }, signal: AbortSignal.timeout(15000) }); } catch { /* below */ }
    if (a?.ok) return a; if (a?.status === 404) throw NONE(); if (a?.status === 401) throw new Say(401, "Sign in to read your emails", "Your sign-in has run out.");
    if (a?.status === 403) throw new Say(403, "You have no inbox here", "Your role gets no reports."); throw new Say(503, "Your inbox can't be opened right now", "Your emails are safe. Try again in a minute.");
  };
  if (id === undefined) return go(res, "/#/inbox");
  if (!ID.test(id) || more.length || (n !== undefined && !/^\d{1,2}$/.test(n))) throw NONE();
  if (n === undefined) return go(res, "/#/inbox/" + id);
  const a = await share(`/mail/${id}/files/${n}`), b = Buffer.from(await a.arrayBuffer()), type = a.headers.get("content-type"), open = u.searchParams.has("open") && type === "application/pdf", name = /filename="([^"]+)"/.exec(a.headers.get("content-disposition") ?? "")?.[1] ?? "file";
  res.writeHead(200, { "content-type": type in KIND ? type : "application/octet-stream", "content-length": b.length, "content-disposition": `${open ? "inline" : "attachment"}; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin", "content-security-policy": "frame-ancestors 'none'" }); return res.end(req.method === "HEAD" ? undefined : b);
}
/** The number for the header, asked for by the page after it is there. It never waits for the figures' service and never says 0 when nobody knows. `none`: an account that gets no reports, so the entry goes away. */
export async function unreadCount(req, res, who, json) {
  let unread = null; try { const a = await ours(SHARE + "/mail/unread", { headers: { ...who, "x-app": "v1" }, signal: AbortSignal.timeout(4000) }); if (a.status === 403) return json(req, res, 200, { none: true }); if (a.ok) unread = (await a.json()).unread; } catch { /* the entry stays without a number */ }
  return json(req, res, 200, { unread: Number.isInteger(unread) ? unread : null });
}

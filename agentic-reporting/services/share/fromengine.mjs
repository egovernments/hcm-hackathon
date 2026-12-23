// One short email from the event engine to one of our people. The engine names an account and the post it means, never an address; it gets in only from
// this machine and with its own key (entries.mjs). Everything that decides who gets what is looked up here, in Keycloak as it is at this moment.
// These emails stay in the test inbox: the copy to real addresses (outgoing.mjs) is never asked for, and the answer says so.
import { createHash } from "node:crypto";
import * as P from "./policy.mjs";
import { mustAllow } from "./mail.mjs";

const { Refusal } = P, TENANT = "HCMDEMO", ROLES = new Set(["national", "state", "district", "supervisor"]), FIELDS = ["id", "to", "role", "place", "subject", "text", "stays"]; // no partners: the engine's messages may hold figures they mustn't get
export const SENDER = "Campaign live (demo)", HOST = "@hack-share.example.org", STAYS = "test inbox";
const bad = (m) => { throw new Refusal(422, "ENGINE_MAIL", m); };
const words = (v, most, name) => (typeof v !== "string" || !v.trim() || v.length > most ? bad(`"${name}" must be text of at most ${most} characters.`) : v);
const html = (s) => `<p>${s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]).replaceAll("\n", "<br>")}</p>`;

export function makeFromEngine({ db, store, mailer, signIn, clock, most = 100, log = console.log }) {
  /** The one person this account is now, if they hold exactly that post. Whatever isn't clear means: nobody. */
  async function whoGets({ to, role, place }) {
    const later = () => { throw new Refusal(503, "TRY_LATER", "The list of people can't be read right now, so nothing was sent."); };
    if (!(await signIn.refresh(TENANT))) later();
    const known = P.everyone(TENANT).filter((p) => p.username === to); let p = null;
    if (known.length === 1) try { p = await signIn.confirm(known[0]); } catch { later(); }
    if (!p || p.username !== to || p.role !== role || p.area !== place.replaceAll("/", "|") || !p.email) throw new Refusal(422, "NOBODY", "Nobody with this account holds that post, so nothing was sent.");
    return p;
  }
  const answer = (m, alreadyHere) => ({ status: alreadyHere ? 200 : 201, result: m.status === "sending" ? "unsure" : m.status, alreadyHere, stays: STAYS });
  /** -> { result: "sent" | "failed" | "unsure" }. The same id again sends nothing and gets the first result, whatever else it says. */
  return async function fromEngine(e) {
    const extra = Object.keys(e).find((k) => !FIELDS.includes(k)); if (extra) bad(`Unknown field: ${extra.slice(0, 40)}.`);
    if (typeof e.id !== "string" || !/^act_[\w~-]{4,150}$/.test(e.id)) bad("\"id\" must be the id of an action.");
    if (e.stays !== STAYS) bad(`"stays" must be "${STAYS}": these emails go nowhere else.`);
    if (typeof e.to !== "string" || !/^[a-z0-9][a-z0-9-]{0,60}$/.test(e.to)) bad("\"to\" must be an account name.");
    if (!ROLES.has(e.role)) throw new Refusal(422, "ROLE", "The engine writes only to people of the programme itself."); if (typeof e.place !== "string" || !/^(\*|[^/|]{1,60}(\/[^/|]{1,60}){0,2})$/.test(e.place)) bad("\"place\" must be a place, or * for the whole country.");
    const subject = words(e.subject, 150, "subject").replace(/[\u0000-\u001f\u007f]+/g, " ").trim(), text = words(e.text, 2000, "text"), id = `g_${createHash("sha256").update(e.id).digest("hex").slice(0, 20)}`;
    const row = () => db.get("SELECT * FROM messages WHERE id = ?", id), before = row(); if (before) return answer(before, true);
    // The test inbox keeps 500 emails and drops the oldest: the engine must not push out people's reports.
    if (db.get("SELECT count(*) AS n FROM messages WHERE json_extract(detail, '$.engine') IS NOT NULL AND at > ?", new Date(+clock() - 86400000).toISOString()).n >= most) throw new Refusal(429, "ENOUGH", "The engine has sent enough emails for today, so nothing was sent.");
    const p = await whoGets(e), address = mustAllow(p.email);
    if (!(await mailer.testInbox())) throw new Refusal(503, "NOT_OUR_INBOX", "Our test inbox doesn't answer, so nothing was sent.");
    // Written down before it is sent. Whoever comes second with the same id, even in the same moment, finds it here.
    if (!db.tx(() => { if (row()) return false; db.insert("messages", { id, run_id: null, item_id: null, to_key: p.id, to_role: p.role, address, channel: "email", status: "sending", simulated: 0, subject, text, html: html(text), detail: JSON.stringify({ engine: e.id }), at: clock().toISOString() }); return true; })) return answer(row(), true);
    let status = "sent";
    try { await mailer.send({ to: address, from: SENDER, subject, text, html: html(text), messageId: id + HOST }); } // without `account`, so no copy leaves
    catch (x) { status = x.command === "CONN" || x.code === "ECONNREFUSED" || x.responseCode >= 400 ? "failed" : "unsure"; log(`an email from the engine: ${status}`); }
    db.tx(() => { db.run("UPDATE messages SET status = ? WHERE id = ?", status, id); store.audit({ id: "engine", role: "none", tenant: p.tenant, area: p.area }, "engine.email", { outcome: status === "sent" ? "done" : "failed", to: p.id }); });
    return answer({ status }, false);
  };
}

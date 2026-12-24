// Setting reports up, for the pages under #/setup, #/campaigns and #/integrations. Everything here answers under /setup/ (index.mjs).
// It keeps nothing of its own: reports, people and schedules live in the sharing service, figures come through this app as the person who asked.
// Who may do what is the access policy's to say (platform/access/policy.yaml), read again at every request. No role is named here.
// This file: the calls to other services, and what a person may do.
//   SHARE                the sharing service. SELF: this app's own address, for what its other pages already answer
//   BRIDGE, SUPERSET     the bridge to Superset, and Superset's address in a browser. Without both there is no "Open in Superset"
//   SCHEDULES=off        reports can only be sent once, now: for a set of finished campaigns
//   SETUP_LOG            folder for "who opened what" (default state/opened-setup, kept for 30 days)
import { appendFile, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { loadPolicy, roleRules } from "../../../../platform/access/lib/policy.mjs";
import { No } from "./dates.mjs";

export const { SHARE = process.env.SHARE_URL ?? "http://127.0.0.1:8515", BRIDGE = "", DATA_TENANT = "ng.state" } = process.env;
/** "off" is the reports app's word for no Superset at this address. */
export const SUPERSET = process.env.SUPERSET === "off" ? "" : process.env.SUPERSET ?? "";
export const SELF = process.env.SELF ?? `http://${process.env.HOST ?? "127.0.0.1"}:${process.env.PORT ?? 8518}${process.env.BASE_PATH ?? ""}`;
/** The report as a page for reading, and in the editor: both are this app's own. */
export const pageOf = (id) => `/r/${id}`, editorOf = (id) => `/#/report/${id}`;
/** Opened on the app's public name? There no private address reaches the page. */
export const outside = () => (process.env.PUBLIC ?? "").startsWith("https:");

export const who = (req) => Object.fromEntries(["authorization", "x-demo-role", "x-demo-person"].filter((h) => req.headers[h]).map((h) => [h, req.headers[h]]));
/** Whose previews. By tenant and Keycloak id: a username can be given to somebody else later. */
export const keyOf = (req) => (req.person ? `p:${req.person.tenant}:${req.person.sub}` : `d:${req.headers["x-demo-person"] ?? req.headers["x-demo-role"] ?? ""}`);

// ---- who opened what: one line a request in state/opened/DAY.jsonl, kept for 30 days. Ids only: no names, no words, no figures
const LOG = process.env.SETUP_LOG ?? join(import.meta.dirname, "../../state/opened-setup"), KEEP_DAYS = 30, today = () => new Date().toISOString().slice(0, 10);
mkdirSync(LOG, { recursive: true, mode: 0o700 });
function forget() { const first = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10); try { for (const f of readdirSync(LOG)) if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(f) && f.slice(0, 10) < first) rmSync(join(LOG, f)); } catch (e) { console.error("log: old days not removed:", e.code); } }
forget(); setInterval(forget, 6 * 36e5).unref();
/** Which kept things a request, or its answer, names. Anything that doesn't look like an id is left out, so nothing typed gets in. */
const idsIn = (x) => [x?.id, x?.type, x?.from, x?.report, x?.scheduleId, x?.saved?.id, x?.partnerSend?.id, x?.partnerSend?.reportId, ...(Array.isArray(x?.ids) ? x.ids : []), ...(Array.isArray(x?.sends) ? x.sends.map((s) => s?.id) : [])].filter((i) => typeof i === "string");
export const ID = /^[a-z]{1,4}_[\w-]{3,60}$/, OWN_ID = /^[\w.-]{3,80}$/; // what a browser says must look like share's ids; what this server or its address says may be a preview's
export const note = (req, x, shape = ID) => { req.things = new Set([...(req.things ?? []), ...idsIn(x).filter((i) => shape.test(i))]); };
/** Written when the answer is out. An id the person may not see gets "not found", so that counts as refused too. */
export function logged(req, res, p) {
  if (!/^\/(api|chat)\//.test(p) || p === "/api/people" || p === "/chat/status") return;
  const q = new URL(req.url, "http://x").searchParams; note(req, { type: q.get("type"), from: q.get("from"), report: q.get("report") });
  const m = /^\/(api\/preview|chat\/(?:conversations|proposals|actions))\/([\w.-]{3,80})(?:\/([\w.]{1,12}))?$/.exec(p); if (m) note(req, { id: m[2] }, OWN_ID);
  const did = m ? `${m[1]}${m[3] ? `/${m[3]}` : ""}` : /^\/(api|chat)\/[a-z/]{1,30}$/.test(p) ? p.slice(1) : "other";
  res.once("close", () => { const person = req.person, line = { at: new Date().toISOString(), tenant: person?.tenant ?? null, person: person?.sub ?? (/^[\w-]{1,30}$/.test(req.headers["x-demo-person"] ?? "") ? `demo:${req.headers["x-demo-person"]}` : null), did: `${/^[A-Z]{3,7}$/.test(req.method) ? req.method : "?"} ${did}`, things: [...(req.things ?? [])].slice(0, 40), status: res.statusCode, refused: [401, 403, 404].includes(res.statusCode) };
    appendFile(join(LOG, `${today()}.jsonl`), JSON.stringify(line) + "\n", { mode: 0o600 }, (e) => e && console.error("log: a line is missing:", e.code)); });
}

/** One call to a service, as the person. Its own words come back when it refuses. */
export async function call(req, base, path, { method = "GET", body, raw } = {}) {
  let r;
  try { r = await fetch(base + path, { method, headers: { ...who(req), "x-app": "console", ...(body !== undefined && { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(90_000) }); }
  catch { throw new No(502, "SERVICE_DOWN", base === SHARE ? "The service that keeps reports and schedules can't be reached just now. Try again in a minute." : base === BRIDGE ? "The bridge to Superset can't be reached just now. Try again in a minute." : "The reports app can't be reached just now. Try again in a minute."); }
  if (r.ok && raw) return Buffer.from(await r.arrayBuffer());
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new No(r.status, j.error?.code ?? "FAILED", j.error?.message ?? (typeof j.error === "string" ? j.error : "That didn't work. Try again.")), Array.isArray(j.error?.texts ?? j.texts) && { texts: j.error?.texts ?? j.texts });
  return j;
}
/** `typedOk`: the texts with a number of their own that the writer said yes to, word for word. The sharing service asks for them before others can read them. */
export const share = (req, path, o) => call(req, SHARE, path, o?.body && Array.isArray(req.said?.typedOk) && /^\/(reports|shares|schedules)(\/[\w-]+)?$/.test(path) ? { ...o, body: { ...o.body, typedOk: req.said.typedOk } } : o);
export async function body(req) { if (req.said) return req.said; const l = []; let n = 0; for await (const c of req) { n += c.length; if (n > 3e6) throw new No(413, "TOO_LARGE", "This report is too large."); l.push(c); } let b; try { b = JSON.parse(Buffer.concat(l).toString() || "{}"); } catch { throw new No(400, "BAD_REQUEST", "That request can't be read."); } note(req, b); return (req.said = b); }

// ---- what this person may do here
const plural = (l) => (l.length < 2 ? l[0] ?? "nobody" : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`), small1 = (t) => t[0].toLowerCase() + t.slice(1);
/** The policy's answer for one role, and never more than the sharing service allows as well: that one enforces it. */
export function rights(me) {
  let P; try { P = loadPolicy(); } catch { throw new No(503, "NO_POLICY", "The access rules can't be read just now, so nothing can be changed."); }
  // The demo people follow the rules of the tenant whose data this is, as in the sharing service.
  const T = P.data.tenants, tenant = me.signIn?.tenant ?? Object.keys(T).find((t) => T[t].rows === DATA_TENANT), rules = T[tenant] && P.data.roles[me.role] ? roleRules(P, tenant, me.role) : null;
  const act = (k, too = true) => { const x = rules?.actions[k]; return { ok: !!x?.ok && !!too, only: x?.only ?? null, who: P.data.actions[k].who.map((r) => `${small1(P.data.roles[r].label)}s`) }; }, can = me.can ?? {};
  const x = { build: act("build", can["report.create"]), save: act("save", can["report.create"]), self: act("schedule", can.schedule), others: act("schedule_for_others", can["schedule.others"]), send: act("share_by_message", can["share.email"]), partners: act("share_with_partners", can["share.partner"]), type: act("save_template", can["template.create"]), offer: act("approve_template", can["share.everyone"]) };
  const files = Object.fromEntries([["pdf", "export_pdf"], ["docx", "export_word"], ["xlsx", "export_excel"]].map(([f, k]) => [f, act(k, me.files?.includes(f)).ok]));
  const may = x.build.ok && x.save.ok && x.self.ok, others = x.others.ok, role = me.role && P.data.roles[me.role] ? small1(P.data.roles[me.role].label) : "you";
  return { may, others, newType: may && x.type.ok, offer: may && x.type.ok && x.offer.ok, whyOffer: x.offer.ok ? null : `Only ${plural(x.offer.who)} can offer a type to others`, partners: others && x.partners.ok, files, superset: may && !!BRIDGE && !!SUPERSET && act("publish_to_superset").ok && act("export_superset").ok, partnerOnly: rules?.version === "partner",
    why: `A ${role} can look at report types, but not set them up.`,
    whyOthers: others ? null : `${role[0].toUpperCase() + role.slice(1)}s set up reports for themselves only`,
    whyPartners: x.partners.ok ? null : x.send.only ? `You can send ${x.send.only} only` : x.partners.who.length ? `Only ${plural(x.partners.who)} send to partners` : null, // nobody at all here: then partners aren't mentioned
    limits: may ? [x.build.only && `You build ${x.build.only}.`, !others ? "You set up reports for yourself only." : x.send.only && `You send ${x.send.only} only.`].filter(Boolean) : [] };
}
export async function mustSetUp(req) { const { me } = await share(req, "/me"), can = rights(me); if (!can.may) throw new No(403, "READ_ONLY", can.why); return { me, can }; }

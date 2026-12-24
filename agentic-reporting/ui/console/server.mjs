// The report part of the HCM console, as a prototype. http://127.0.0.1:8540
// It keeps nothing of its own: reports, people and schedules live in the sharing service, figures come from the protected data
// service through it, finished campaigns from the reports app, chat from the assistant. Every call goes out as the person who asked.
//   HOST, PORT, PUBLIC   where it listens, and the address people type (Keycloak sends them back to it)
//   SIGN_IN              both (Keycloak, or the menu of made-up people) | token (Keycloak only: there is no menu, and a browser's own
//                        x-demo-... headers are dropped before anything reads them or passes them on)
// Who may do what is the access policy's to say (platform/access/policy.yaml), read again at every request. No role is named in this file.
//   SHARE, APP, CHAT     the services behind it
//   OUTSIDE              the public names this page is also opened on, with commas. There, no private address reaches the page
//                        (the sign-in is offered there once PUBLIC is that name)
//   LOG                  folder for "who opened what" (default state/opened, kept for 30 days)
//   EDITOR_LINK=1        offer to open one's own saved report in the reports app's editor, which leads back to #/reports/<its number>
//   APP_OUTSIDE          the reports app's public address, for links on those names. This server itself always calls APP
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { promisify } from "node:util";
import { createDoor } from "../../platform/identity/lib/node/door.mjs";
import { load } from "../../platform/identity/lib/node/index.mjs";
import { loadPolicy, roleRules } from "../../platform/access/lib/policy.mjs";
import { No, catalogue, dated, lastDayOf, lastDays, movingRange, ownDates, pickedRange, rangeFor, roundsOf, undatedFor } from "./dates.mjs";
import { chat } from "../app/server/chat.mjs";
import { explain, marks, question, sent } from "./explain.mjs";
import { isOpen, quiet, quietRights } from "./quiet.mjs"; // setting up without seeing figures
import { areaOf, asPrinted, below } from "./places.mjs";
import { NotThis, basis, placeOf, rowsBehind } from "./rows.mjs";
import { onDates, seesLess } from "../../services/share/said.mjs";
import { cantSave, placesOf } from "./words.mjs";
import { notADraft } from "./drafts.mjs";

const { HOST = "127.0.0.1", PORT = "8540", SIGN_IN = "both", SHARE = process.env.SHARE_URL ?? "http://127.0.0.1:8515", APP = process.env.APP_URL ?? "http://127.0.0.1:8518" } = process.env;
/** Opened on a public name? The Host is only compared with our own list; it never becomes part of a link. */
const OUTSIDE = new Set((process.env.OUTSIDE ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean)), APP_OUTSIDE = process.env.APP_OUTSIDE ?? null;
const outside = (req) => OUTSIDE.has((req.headers.host ?? "").toLowerCase());
const PUBLIC = process.env.PUBLIC ?? process.env.CONSOLE_URL ?? `http://${HOST}:${PORT}`, DATA_TENANT = process.env.DATA_TENANT ?? "ng.state";
if (HOST === "0.0.0.0") throw new Error("Bind to one address, not to all of them.");
const ONLY = SIGN_IN === "token";
const door = createDoor({ client: load("app"), baseUrl: PUBLIC, mode: SIGN_IN, private: /^\/(api|chat)\// });
const WEB = process.env.WEB ?? join(import.meta.dirname, "web"), SHARED = join(import.meta.dirname, "../shared"), run = promisify(execFile);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".json": "application/json" };

const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
const who = (req) => Object.fromEntries(["authorization", "x-demo-role", "x-demo-person"].filter((h) => req.headers[h]).map((h) => [h, req.headers[h]]));
/** Whose previews. By tenant and Keycloak id: a username can be given to somebody else later. */
const keyOf = (req) => (req.person ? `p:${req.person.tenant}:${req.person.sub}` : `d:${req.headers["x-demo-person"] ?? req.headers["x-demo-role"] ?? ""}`);

// ---- who opened what: one line a request in state/opened/DAY.jsonl, kept for 30 days. Ids only: no names, no words, no figures
const LOG = process.env.LOG ?? join(import.meta.dirname, "state/opened"), KEEP_DAYS = 30, today = () => new Date().toISOString().slice(0, 10);
mkdirSync(LOG, { recursive: true, mode: 0o700 });
function forget() { const first = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10); try { for (const f of readdirSync(LOG)) if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(f) && f.slice(0, 10) < first) rmSync(join(LOG, f)); } catch (e) { console.error("log: old days not removed:", e.code); } }
forget(); setInterval(forget, 6 * 36e5).unref();
/** Which kept things a request, or its answer, names. Anything that doesn't look like an id is left out, so nothing typed gets in. */
const idsIn = (x) => [x?.id, x?.type, x?.from, x?.report, x?.scheduleId, x?.saved?.id, x?.partnerSend?.id, x?.partnerSend?.reportId, ...(Array.isArray(x?.ids) ? x.ids : []), ...(Array.isArray(x?.sends) ? x.sends.map((s) => s?.id) : [])].filter((i) => typeof i === "string");
const ID = /^[a-z]{1,4}_[\w-]{3,60}$/, OWN_ID = /^[\w.-]{3,80}$/; // what a browser says must look like share's ids; what this server or its address says may be a preview's
const note = (req, x, shape = ID) => { req.things = new Set([...(req.things ?? []), ...idsIn(x).filter((i) => shape.test(i))]); };
/** Written when the answer is out. An id the person may not see gets "not found", so that counts as refused too. */
function logged(req, res, p) {
  if (!/^\/(api|chat)\//.test(p) || p === "/api/people" || p === "/chat/status") return;
  const q = new URL(req.url, PUBLIC).searchParams; note(req, { type: q.get("type"), from: q.get("from"), report: q.get("report") });
  const m = /^\/(api\/preview|chat\/(?:conversations|proposals|actions))\/([\w.-]{3,80})(?:\/([\w.]{1,12}))?$/.exec(p); if (m) note(req, { id: m[2] }, OWN_ID);
  const did = m ? `${m[1]}${m[3] ? `/${m[3]}` : ""}` : /^\/(api|chat)\/[a-z/]{1,30}$/.test(p) ? p.slice(1) : "other";
  res.once("close", () => { const person = req.person, line = { at: new Date().toISOString(), tenant: person?.tenant ?? null, person: person?.sub ?? (/^[\w-]{1,30}$/.test(req.headers["x-demo-person"] ?? "") ? `demo:${req.headers["x-demo-person"]}` : null), did: `${/^[A-Z]{3,7}$/.test(req.method) ? req.method : "?"} ${did}`, things: [...(req.things ?? [])].slice(0, 40), status: res.statusCode, refused: [401, 403, 404].includes(res.statusCode) };
    appendFile(join(LOG, `${today()}.jsonl`), JSON.stringify(line) + "\n", { mode: 0o600 }, (e) => e && console.error("log: a line is missing:", e.code)); });
}

/** One call to a service, as the person. Its own words come back when it refuses. */
async function call(req, base, path, { method = "GET", body, raw } = {}) {
  let r;
  try { r = await fetch(base + path, { method, headers: { ...who(req), "x-app": "console", ...(body !== undefined && { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(90_000) }); }
  catch { throw new No(502, "SERVICE_DOWN", base === SHARE ? "The service that keeps reports and schedules can't be reached just now. Try again in a minute." : "The reports app can't be reached just now. Try again in a minute."); }
  if (r.ok && raw) return Buffer.from(await r.arrayBuffer());
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new No(r.status, j.error?.code ?? "FAILED", j.error?.message ?? (typeof j.error === "string" ? j.error : "That didn't work. Try again.")), Array.isArray(j.error?.texts ?? j.texts) && { texts: j.error?.texts ?? j.texts });
  return j;
}
/** `typedOk`: the texts with a number of their own that the writer said yes to, word for word. The sharing service asks for them before others can read them. */
const share = (req, path, o) => call(req, SHARE, path, o?.body && Array.isArray(req.said?.typedOk) && /^\/(reports|shares|schedules)(\/[\w-]+)?$/.test(path) ? { ...o, body: { ...o.body, typedOk: req.said.typedOk } } : o);
async function body(req) { if (req.said) return req.said; const l = []; let n = 0; for await (const c of req) { n += c.length; if (n > 3e6) throw new No(413, "TOO_LARGE", "This report is too large."); l.push(c); } let b; try { b = JSON.parse(Buffer.concat(l).toString() || "{}"); } catch { throw new No(400, "BAD_REQUEST", "That request can't be read."); } note(req, b); return (req.said = b); }

// ---- what this person may do here
const plural = (l) => (l.length < 2 ? l[0] ?? "nobody" : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`), small1 = (t) => t[0].toLowerCase() + t.slice(1);
/** The policy's answer for one role, and never more than the sharing service allows as well: that one enforces it. */
function rights(me) {
  let P; try { P = loadPolicy(); } catch { throw new No(503, "NO_POLICY", "The access rules can't be read just now, so nothing can be changed."); }
  // The demo people follow the rules of the tenant whose data this is, as in the sharing service.
  const T = P.data.tenants, tenant = me.signIn?.tenant ?? Object.keys(T).find((t) => T[t].rows === DATA_TENANT), rules = T[tenant] && P.data.roles[me.role] ? roleRules(P, tenant, me.role) : null;
  const act = (k, too = true) => { const x = rules?.actions[k]; return { ok: !!x?.ok && !!too, only: x?.only ?? null, who: P.data.actions[k].who.map((r) => `${small1(P.data.roles[r].label)}s`) }; }, can = me.can ?? {};
  const x = { build: act("build", can["report.create"]), save: act("save", can["report.create"]), self: act("schedule", can.schedule), others: act("schedule_for_others", can["schedule.others"]), send: act("share_by_message", can["share.email"]), partners: act("share_with_partners", can["share.partner"]), type: act("save_template", can["template.create"]), offer: act("approve_template", can["share.everyone"]) };
  const files = Object.fromEntries([["pdf", "export_pdf"], ["docx", "export_word"], ["xlsx", "export_excel"]].map(([f, k]) => [f, act(k, me.files?.includes(f)).ok]));
  const may = x.build.ok && x.save.ok && x.self.ok, others = x.others.ok, role = me.role && P.data.roles[me.role] ? small1(P.data.roles[me.role].label) : "you";
  return { may, others, newType: may && x.type.ok, offer: may && x.type.ok && x.offer.ok, whyOffer: x.offer.ok ? null : `Only ${plural(x.offer.who)} can offer a type to others`, partners: others && x.partners.ok, files, partnerOnly: rules?.version === "partner",
    why: `A ${role} can look at report types, but not set them up.`,
    whyOthers: others ? null : `${role[0].toUpperCase() + role.slice(1)}s set up reports for themselves only`,
    whyPartners: x.partners.ok ? null : x.send.only ? `You can send ${x.send.only} only` : x.partners.who.length ? `Only ${plural(x.partners.who)} send to partners` : null, // nobody at all here: then partners aren't mentioned
    limits: may ? [x.build.only && `You build ${x.build.only}.`, !others ? "You set up reports for yourself only." : x.send.only && `You send ${x.send.only} only.`].filter(Boolean) : [] };
}
async function mustSetUp(req) { const { me } = await share(req, "/me"), can = rights(me); if (!can.may) throw new No(403, "READ_ONLY", can.why); return { me, can }; }

// ---- what a schedule says, in the list's few words
const ROLE = { national: "National programme managers", state: "State programme managers", district: "District data officers", supervisor: "Field supervisors", partner: "Partners", analyst: "Data analysts" };
const named = (l) => l.replace(/^([^,]+), (.+)$/, "$1 ($2)"); // "Field supervisor (Belepim, Triavizu ward)": these stand in lists
const toWords = (to, me) => to.map((x) => (x.key === me.id ? "You" : x.key.startsWith("role:") ? ROLE[x.key.slice(5)] ?? x.label : named(x.label)));
const sendOf = (s, me, report) => ({ id: s.id, name: s.name, reportId: s.report.id, audience: report?.audience ?? "internal", campaign: report?.campaign, when: s.when, plain: s.plain, active: s.active, channel: s.channel, format: s.format, formats: s.formats, finished: !!s.finished, status: s.status ?? null,
  to: s.to.map((x) => x.key), toWords: toWords(s.to, me), next: s.nextRunAt, startNote: s.startNote ?? null, last: s.lastRun && { at: s.lastRun.finishedAt ?? s.lastRun.startedAt, test: s.lastRun.trigger !== "schedule", status: s.lastRun.status, why: s.lastRun.reason ?? null } });
async function mine(req, me) {
  const [{ reports }, { schedules }] = await Promise.all([share(req, "/reports"), share(req, "/schedules")]), by = new Map(reports.map((r) => [r.id, r]));
  return { reports, sends: schedules.map((s) => ({ ...sendOf(s, me, by.get(s.report.id)), type: by.get(s.report.id)?.fromTemplate ?? null })) };
}

/** A ready-made type has the same address for everyone, though each tenant has its own copy with its own id. */
const nameOf = (t) => (t.catalogueKey ? `t_${t.catalogueKey}` : t.id);
/** The standard types, the person's own, and those a colleague offers. Drafts that wait for approval stay with their author. */
const typesFor = async (req) => (await share(req, "/templates")).templates.filter((t) => t.status === "official" || t.right === "own" || t.status === "unofficial");
/** How many days one report of this kind usually covers. 0: what the type itself says. */
const USUAL = { daily: 1, "end of cycle": 0, after: 0 };

async function types(req) {
  const [{ me }, templates, o] = await Promise.all([share(req, "/me"), typesFor(req), share(req, "/options")]), { sends } = await mine(req, me);
  return { me: small(me), can: rights(me), nets: o.campaigns.find((c) => c.type === "ITN")?.id ?? null, types: templates.map((t) => ({ id: nameOf(t), title: t.title, answers: onDates(t.answers ?? t.subtitle), by: t.status === "official" ? null : t.right === "own" ? "you" : named(t.owner.label), for: t.for ?? [], when: t.when, campaignTypes: t.campaignTypes ?? [], waiting: t.waitingForData ?? [], sends: sends.filter((s) => s.type === t.id) })) };
}
const small = (me) => ({ id: me.id, role: me.role, label: me.label, area: me.area });

// ---- one report type, with this person's own setup of it when there is one
const filled = (c, me) => ({ campaign: c, area: me.area?.code === "*" ? "" : me.area?.code ?? "", period: "all" });
async function setup(req, q) {
  const asked = q.get("type") ?? "", [{ me }, o, templates] = await Promise.all([share(req, "/me"), share(req, "/options"), typesFor(req)]), can = rights(me), aud = can.partnerOnly ? "partner" : "internal";
  // By its number: the report editor knows a report, not the type it was made from.
  if (q.get("report") && !asked) { const { reports } = await share(req, "/reports"), r = reports.find((x) => x.id === q.get("report") && x.right === "own"), of = r && templates.find((x) => x.id === r.fromTemplate); if (!of) throw new No(404, "NOT_FOUND", "This report can't be set up here. It may have been deleted, or somebody else made it."); return setup(req, new URLSearchParams({ type: nameOf(of), campaign: r.campaign, report: r.id })); }
  const t = templates.find((x) => nameOf(x) === asked); if (!t) throw new No(404, "NOT_FOUND", "There is no such report type for you."); const id = t.id, forPartners = t.audience === "partner"; // "Partner summary": its copies are partner reports, whoever sets them up
  const fits = o.campaigns.filter((c) => !t.campaignTypes?.length || t.campaignTypes.includes(c.type));
  const { reports, sends } = await mine(req, me), here = sends.filter((s) => s.type === id);
  const c = fits.find((x) => x.id === q.get("campaign")) ?? fits.find((x) => here.some((s) => s.campaign === x.id)) ?? fits.find((x) => x.type === "SMC") ?? fits[0];
  if (!c) throw new No(422, "NO_CAMPAIGN", "None of your campaigns can use this report type.");
  const title = `${t.title}, ${me.area?.code === "*" ? "all areas" : me.area?.label}`;
  // Their own copy: the one that is being sent, or else the one an earlier test left behind.
  const partner = can.partnerOnly ? [] : here.filter((s) => s.audience === "partner" && s.campaign === c.id && (!forPartners || s.to.includes("role:partner")));
  const own = reports.filter((r) => r.fromTemplate === id && r.right === "own" && r.campaign === c.id && r.audience === (forPartners ? "partner" : aud) && !partner.some((s) => s.reportId === r.id)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const wanted = q.get("report"), copy = wanted ? own.find((r) => r.id === wanted) : own.find((r) => here.some((s) => s.reportId === r.id)) ?? own.find((r) => r.title === title) ?? own.find((r) => r.titleWas === title);
  if (wanted && !copy) throw new No(404, "NOT_FOUND", "This report can't be set up here. It may have been deleted, or somebody else made it.");
  const made = copy ? await share(req, `/reports/${copy.id}`) : await share(req, `/templates/${id}/use`, { method: "POST", body: { values: filled(c.id, me), title } });
  const internal = here.filter((s) => copy && s.reportId === copy.id);
  const theirs = partner[0] && (await share(req, `/reports/${partner[0].reportId}`)).report.spec;
  let groups = [], names = []; const away = (code) => seesLess(me.area?.code, code);
  if (can.may && can.others) {
    const x = await share(req, `/people?audience=${aud}&for=schedule`);
    groups = x.groups.filter((g) => g.key !== "role:partner").map((g) => ({ key: g.key, label: ROLE[g.key.slice(5)] ?? g.label, people: g.people.length, away: g.people.some((id) => away(x.people.find((p) => p.id === id)?.area?.code)) }));
    names = x.people.filter((p) => p.role !== "partner").map((p) => ({ key: p.id, label: p.line ?? named(p.label), ...(p.name && { person: true }), away: away(p.area?.code) })); // a colleague's name is only shown here, to choose; what is saved is the id
  }
  return { type: { id: asked, real: id, title: t.title, answers: onDates(t.answers ?? t.subtitle), waiting: t.waitingForData ?? [], own: t.right === "own" && t.status === "unofficial", version: t.version, offered: t.access?.level === "everyone", usual: can.partnerOnly || forPartners ? 0 : USUAL[t.when] ?? 0, cycle: t.when === "end of cycle" }, me: small(me), can, campaign: c.id, campaigns: fits.map((x) => ({ id: x.id, label: x.label })), ended: c.ended, timezone: c.timezone,
    lastDays: lastDays(c), lastDay: lastDayOf(c.id), ownDates: copy && !can.partnerOnly && !forPartners ? ownDates(made.report.spec) : null, rounds: can.partnerOnly || forPartners ? [] : roundsOf(c.id).map((p) => ({ name: p.cycle, from: p.from, to: p.to })), madeUpDays: c.cycles.filter((x) => x.madeUp), spec: made.report?.spec ?? made.spec, changedTexts: made.report?.changedTexts ?? [], title, saved: copy ? { id: copy.id, version: made.report.version } : null, editor: copy && can.may && !can.partnerOnly && !forPartners ? editorOf(req, copy.id) : null, draft: !!copy && can.may && !notADraft(copy, sends), sends: internal, partnerSends: partner, yes: [...(theirs?.titlesForPartners ?? []), ...(theirs?.titleForPartners ? [theirs.title] : [])],
    place: areaOf(made.report?.spec ?? made.spec), groups, names, channels: o.channels, sending: o.sending ?? null, editText: can.may && process.env.EDIT_TEXT !== "off" && !!o.texts?.notes, asOf: o.dataAsOf, testInbox: outside(req) ? null : o.testInbox };
}

// ---- saving: the person's own copy first, then who gets it
async function saveCopy(req, me, b) {
  let r = b.saved, before; const spec = Array.isArray(b.spec?.sections) ? dated(b.spec, rangeFor(b)) : null;
  if (!Array.isArray(spec?.sections) || !spec.sections.length) throw new No(422, "EMPTY", "Add at least one part first.");
  if (!r) {
    const u = await share(req, `/templates/${encodeURIComponent(b.type)}/use`, { method: "POST", body: { values: filled(b.campaign, me), title: typeof b.title === "string" ? b.title : spec.title, save: true } }); before = u.report.spec;
    r = { id: u.report.id, version: u.report.version }; if (!b.changed && !Number(b.last)) return r;
  } else if (!b.changed) { await share(req, `/reports/${encodeURIComponent(r.id)}`); return r; } // the sharing service says 404 if it is not theirs to see
  const why = cantSave(spec, before ?? (await share(req, `/reports/${encodeURIComponent(r.id)}`)).report.spec); if (why) throw Object.assign(new No(422, "TEXT", why), { saved: r });
  const { report } = await share(req, `/reports/${encodeURIComponent(r.id)}`, { method: "PUT", body: { spec, baseVersion: r.version, note: "Changed in report setup" } });
  return { id: report.id, version: report.version };
}
/** How the email carries the report. With "link" there is no file: each reader opens it in the browser. */
const FILES = ["link", "pdf", "docx", "xlsx"];
const fileOf = (b, can) => { if (!FILES.includes(b.format) || can.files[b.format] === false) throw new No(422, "FORMAT", "Choose a link, PDF, Word or Excel."); return b.format; };
/** One file goes the way it always did; several only where the sharing service puts them into one email. */
const carried = (b, can) => { const l = [...new Set(Array.isArray(b.formats) && b.formats.length ? b.formats : [b.format])].map((format) => fileOf({ format }, can)); return l.length > 1 ? { channel: "email", formats: l } : { channels: [{ channel: "email", format: l[0] }] }; };
async function save(req) {
  const { me, can } = await mustSetUp(req), b = undatedFor(can, await body(req)), { range: _, ...timed } = b.when ?? {}, when = { ...timed, ...movingRange(b) }, to = [...new Set(b.to ?? [])].filter((k) => k !== "role:partner"), done = [];
  if (!to.length && !b.partner) throw new No(422, "NOBODY", "Choose at least one person or role to send it to.");
  if (b.partner && !can.partners) throw new No(403, "NO_PARTNERS", `${can.whyPartners ?? can.whyOthers ?? "Partners get no reports here"}.`);
  if (!can.others && to.some((k) => k !== me.id)) throw new No(403, "SELF_ONLY", `${can.whyOthers}.`);
  if (when.type === "once") throw new No(422, "ONCE", "Choose how often it is sent."); const one = { when, ...carried(b, can) }, saved = await saveCopy(req, me, b), theirs = { ...one, when: timed };
  const fail = (e, what) => Object.assign(e instanceof No ? e : new No(500, "FAILED", "That didn't work."), { saved, message: `${what} ${e.message}` });
  try {
    if (to.length) done.push((b.scheduleId ? await share(req, `/schedules/${encodeURIComponent(b.scheduleId)}`, { method: "PATCH", body: { ...one, to, active: true } }) : await share(req, "/schedules", { method: "POST", body: { reportId: saved.id, name: b.spec.title, to, ...one } })).schedule);
    else if (b.scheduleId) await share(req, `/schedules/${encodeURIComponent(b.scheduleId)}`, { method: "DELETE" });
  } catch (e) { throw fail(e, "Your report is saved, but it isn't being sent yet."); }
  let leftOut = [];
  try {
    // Partners get a version of their own, made by the sharing service from the parts that are safe for them. A changed report gets a new one.
    const old = b.partnerSend; let keep = b.partner && old && !b.changed && !b.titleChanged;
    if (keep) done.push((await share(req, `/schedules/${encodeURIComponent(old.id)}`, { method: "PATCH", body: { ...theirs, active: true } })).schedule);
    else if (b.partner) {
      const { report } = await share(req, `/reports/${encodeURIComponent(saved.id)}/copy`, { method: "POST", body: { title: b.spec.title, audience: "partner", titlesForPartners: Array.isArray(b.titlesForPartners) ? b.titlesForPartners : [] } }); leftOut = report.hidden ?? [];
      try {
        const { report: { spec, version } } = await share(req, `/reports/${encodeURIComponent(report.id)}`);
        if (!spec.sections.length) throw new No(422, "NOTHING_FOR_PARTNERS", "None of the parts in this report are safe to share outside. Add one that is, such as a part from “Partner summary”.");
        if (spec.range) await share(req, `/reports/${encodeURIComponent(report.id)}`, { method: "PUT", body: { spec: dated(spec, null), baseVersion: version, note: "Whole campaign: partners' figures have no days", titlesForPartners: Array.isArray(b.titlesForPartners) ? b.titlesForPartners : [] } });
        done.push((await share(req, "/schedules", { method: "POST", body: { reportId: report.id, name: report.title, to: ["role:partner"], ...theirs } })).schedule); }
      catch (e) { await share(req, `/reports/${report.id}`, { method: "DELETE" }).catch(() => {}); throw e; }
    }
    if (old && !keep) { await share(req, `/schedules/${encodeURIComponent(old.id)}`, { method: "DELETE" }); await share(req, `/reports/${encodeURIComponent(old.reportId)}`, { method: "DELETE" }); }
  } catch (e) { throw fail(e, to.length ? "Your own readers will get it, but partners won't yet." : "Your report is saved, but partners won't get it yet."); }
  return { saved, sends: done.map((s) => sendOf(s, me)), leftOut };
}
/** Kept, and nothing is sent. Who gets it and when is kept too where the sharing service can hold a paused schedule. */
async function draft(req) {
  const { me, can } = await mustSetUp(req), b = undatedFor(can, await body(req)), to = [...new Set(b.to ?? [])].filter((k) => k !== "role:partner"); if (!can.others && to.some((k) => k !== me.id)) throw new No(403, "SELF_ONLY", `${can.whyOthers}.`);
  const saved = await saveCopy(req, me, { ...b, changed: true }); let plan = null;
  try {
    const { range: _, ...timed } = b.when ?? {}, when = { ...timed, ...movingRange(b) }, one = { when, ...carried(b, can), active: false };
    if (to.length && when.type !== "once") {
      if (b.scheduleId) { const old = (await share(req, "/schedules")).schedules.find((s) => s.id === b.scheduleId); if (old?.active) throw new No(409, "BEING_SENT", "This report is being sent. Stop sending it first, or save your changes."); plan = (await share(req, `/schedules/${encodeURIComponent(b.scheduleId)}`, { method: "PATCH", body: { ...one, to } })).schedule; }
      else if ((await share(req, "/options")).sending?.drafts) plan = (await share(req, "/schedules", { method: "POST", body: { reportId: saved.id, name: b.spec.title, to, ...one } })).schedule;
    }
  } catch (e) { throw Object.assign(e instanceof No ? e : new No(500, "FAILED", "That didn't work."), { saved }); }
  return { saved, plan: !!plan };
}
/** The plan of a draft was never switched on; the sharing service takes it away together with the report. */
async function removeDraft(req) {
  const { me } = await mustSetUp(req), { id } = await body(req), { reports, sends } = await mine(req, me), r = reports.find((x) => x.id === id); if (!r) throw new No(404, "NOT_FOUND", "This draft isn't there any more.");
  const why = notADraft(r, sends); if (why) throw new No(409, "NOT_A_DRAFT", why); await share(req, `/reports/${encodeURIComponent(r.id)}`, { method: "DELETE" }); return { ok: true };
}
/** Once: now, or on a date where the sharing service can plan that. A schedule that is running stays as it is. */
async function once(req) {
  const { me, can } = await mustSetUp(req), asked = undatedFor(can, await body(req)), to = [...new Set(asked.to ?? [])], { type, date, time } = asked.when ?? {}, b = !date && to.some((k) => k !== me.id) ? { ...asked, format: "link", formats: ["link"] } : asked /* what goes to others now carries no file: the sharing service's rule */, how = carried(b, can);
  if (!to.length) throw new No(422, "NOBODY", "Choose at least one person or role to send it to."); if (to.includes("role:partner") || b.partner) throw new No(422, "PARTNERS_LATER", "Partners get their own version, and only by schedule. Choose another cadence for them.");
  if (!can.others && to.some((k) => k !== me.id)) throw new No(403, "SELF_ONLY", `${can.whyOthers}.`);
  const saved = await saveCopy(req, me, b);
  if (date) try { const { schedule: s } = await share(req, "/schedules", { method: "POST", body: { reportId: saved.id, name: b.spec.title, to, when: { type, date, time, ...movingRange(b) }, ...how } }); return { saved, planned: s.nextRunAt }; } catch (e) { throw Object.assign(e, { saved }); }
  try { const { share: s } = await share(req, "/shares", { method: "POST", body: { reportId: saved.id, channel: "email", to, ...(how.formats ? { formats: how.formats } : { format: how.channels[0].format }) } }), l = s.deliveries ?? []; return { saved, again: !!s.duplicate, page: pageOf(req, saved.id), sent: l.filter((d) => d.status === "sent").length, of: l.length, status: s.status, wait: stillAt(s), why: [...new Set(l.filter((d) => d.status !== "sent").map((d) => d.error).filter(Boolean))].slice(0, 3) }; }
  catch (e) { throw Object.assign(e, { saved }); }
}

// ---- where the figures come from
/** The figures for the calculations are asked as the person, through the reports app, so nobody sees more here than in the report itself. */
async function explained(req) {
  const b = await body(req), { me } = await share(req, "/me"); if (!Array.isArray(b.spec?.sections)) throw new No(422, "EMPTY", "There is nothing to explain yet."); const spec = dated(b.spec, b.spec.audience === "partner" ? null : pickedRange(b.dates)), closed = b.spec.audience === "partner" || rights(me).partnerOnly /* a partner version shows a share, perhaps not the counts behind it */, l = closed ? spec.sections : await asPrinted(spec, (q) => figures(req, q)), ask = closed ? [] : l.map((s) => [s.id, question(s)]).filter(([, q]) => q), got = {};
  const asking = closed ? {} : narrowed(req, { ...spec, sections: l }, me); // beside the figures, so nobody waits longer for it
  (await figures(req, ask.map(([, q]) => q))).forEach((a, i) => { got[ask[i][0]] = a; }); // without figures there are still the formula and the sources
  const asked = await asking;
  return { at: closed ? null : placeOf(me), parts: l.map((s) => ({ ...explain(s, { cat: catalogue(), spec, answer: got[s.id], upTo: null }), ...(asked[s.id] && { asked: asked[s.id] }), rows: !closed && !!basis(s, spec, me) })) };
}
/** The question of each part, by its id, as the sharing service narrows it for this person. A part they may not have is missing there, so it is here. Never for partners; without an answer within 5 seconds there is none, and the rest is shown all the same. */
async function narrowed(req, spec, me) {
  let timer; const late = new Promise((_, no) => { timer = setTimeout(no, 5000, new Error("late")); });
  try { const { spec: s } = await Promise.race([share(req, "/scope", { method: "POST", body: { spec } }), late]); return Object.fromEntries(s.sections.filter((x) => x.id).map((x) => [x.id, sent(x.query, { cat: catalogue(), area: me.area?.code })])); } catch { return {}; } finally { clearTimeout(timer); }
}
/** The answers to these questions, asked as the person, in their order; undefined where there is none. */
async function figures(req, queries) {
  const out = Array(queries.length); for (let i = 0; i < queries.length; i += 20) { const t = (await call(req, APP, "/studio/batch", { method: "POST", body: { queries: queries.slice(i, i + 20) }, raw: true }).catch(() => "")).toString();
    for (const line of t.split("\n")) { try { const [n, a] = JSON.parse(line); if (Number.isInteger(n) && n < 20) out[i + n] = a; } catch { /* not a line of figures */ } } }
  return out;
}
/** Facilities and days at the smallest, inside the person's own area; never for partners, nor for a report's partner version. */
async function rows(req) {
  const b = await body(req), { me } = await share(req, "/me"); if (b.spec?.audience === "partner" || rights(me).partnerOnly) throw new No(403, "TEAM_ONLY", "The rows behind a figure are for the campaign team only.");
  if (!Array.isArray(b.spec?.sections)) throw new No(422, "EMPTY", "There is nothing to show yet."); const spec = dated(b.spec, pickedRange(b.dates)), section = spec.sections.find((s) => s.id === b.part);
  try { return await rowsBehind({ section, spec, me, step: b.step, periods: catalogue().periods, ask: (l) => figures(req, l) }); } catch (e) { throw e instanceof NotThis ? new No(e.status, "ROWS", e.message) : e; }
}

// ---- the person's own report types
/** A type is for any campaign, place and dates, so what the report on screen was filled in with comes out again. */
function asType(spec, me) {
  const place = (me.area?.code ?? "*").split("|"), LEVELS = ["state", "lga", "ward", "facility", "community"], mine = (f) => (f.op ?? "eq") === "eq" && (f.dimension === "campaign" || place[LEVELS.indexOf(f.dimension)] === f.value);
  const free = dated(spec, null), { campaign, filled, range, titleForPartners, ...rest } = free;
  return { ...rest, campaign: "", filters: (free.filters ?? []).filter((f) => !mine(f)), sections: free.sections.map((s) => { if (!s.query?.kind) return s; const { time, ...q } = s.query; return { ...s, query: { ...q, filters: (q.filters ?? []).filter((f) => !mine(f)) } }; }) };
}
const BLANKS = [{ key: "campaign", label: "Which campaign?", required: true }, { key: "area", label: "Which area?", required: false }, { key: "period", label: "Which dates?", required: false }];
const words = (v, most, what) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); if (!s || s.length > most) throw new No(422, "WORDS", s ? `Keep ${what} under ${most} characters.` : `Write ${what}.`); return s; };
async function newType(req) {
  const { me, can } = await mustSetUp(req), b = await body(req); if (!can.newType) throw new No(403, "NO_TYPES", "You can't make report types.");
  const title = words(b.title, 80, "a name"), subtitle = words(b.question, 160, "the question it answers"); let sections = [];
  if (Array.isArray(b.spec?.sections)) sections = asType(b.spec, me).sections; // suggested by the chat, and confirmed by the person
  else if (b.from) { const t = (await typesFor(req)).find((x) => nameOf(x) === b.from); if (!t) throw new No(404, "NOT_FOUND", "There is no such report type for you."); sections = (await share(req, `/templates/${encodeURIComponent(t.id)}`)).template.spec.sections; }
  const { template } = await share(req, "/templates", { method: "POST", body: { spec: { title, subtitle, audience: can.partnerOnly ? "partner" : "internal", campaign: "", filters: [], sections }, blanks: BLANKS, requiresApproval: false } });
  return { id: template.id };
}
async function saveType(req) {
  const { me } = await mustSetUp(req), b = await body(req), t = (await typesFor(req)).find((x) => x.id === b.type);
  if (!t || t.right !== "own") throw new No(403, "NOT_YOURS", "Only its author can change this report type.");
  const spec = { ...asType(b.spec, me), title: t.title, subtitle: t.subtitle }, { template } = await share(req, `/templates/${encodeURIComponent(t.id)}`, { method: "PUT", body: { spec, baseVersion: b.version, blanks: BLANKS, requiresApproval: false } });
  const saved = b.saved ? await saveCopy(req, me, { ...b, changed: true }) : null; // the copy being sent, or tested, keeps up with its type
  return { version: template.version, saved };
}
/** Offered to everyone in the organisation's campaign team, or taken back. Partners never see it: share keeps internal types from them. */
async function offer(req) {
  const { can } = await mustSetUp(req), b = await body(req); if (!can.offer) throw new No(403, "NO_OFFER", `${can.whyOffer ?? "You can't offer a type to others"}.`);
  await share(req, `/templates/${encodeURIComponent(b.type)}/access`, { method: "PUT", body: b.on ? { level: "everyone" } : { level: "private", with: [] } }); return { offered: !!b.on };
}

/** To the person who pressed it, and nobody else: the address is never read from the request. */
/** The report as a page for reading, opened with the reader's own sign-in. With the organisation in it, a public name needs no second password. */
const pageOf = (req, id) => inApp(req, `/r/${id}`), editorOf = (req, id) => (process.env.EDITOR_LINK === "1" ? inApp(req, `/#/report/${id}`) : null);
const inApp = (req, p) => { return !outside(req) ? APP + p : req.person?.tenant ? `${APP_OUTSIDE}/auth/login?${new URLSearchParams({ tenant: req.person.tenant, next: p })}` : null; };
async function test(req) {
  const { me, can } = await mustSetUp(req), b = undatedFor(can, await body(req)), format = fileOf(b, can), saved = await saveCopy(req, me, b);
  try {
    const { share: s } = await share(req, "/shares", { method: "POST", body: { reportId: saved.id, channel: "email", to: [me.id], format} }), d = s.deliveries?.[0];
    return { saved, status: s.status ?? d?.status, wait: stillAt(s), open: outside(req) ? null : d?.openInTestInbox ?? null, again: !!s.duplicate, attached: !!d?.attachment?.attached, page: pageOf(req, saved.id) };
  } catch (e) { throw Object.assign(e, { saved }); }
}

/** The sharing service is still at it, and says why. */
const stillAt = (s) => (s.status === "running" ? s.summary ?? "Still being sent." : null);

// ---- the preview: the very file people get, turned into pictures of its pages
const TMP = mkdtempSync(join(tmpdir(), "hack-console-")), files = new Map(), queue = [];
let busy = 0; const turn = async (f) => { if (busy >= 2) await new Promise((r) => queue.push(r)); busy++; try { return await f(); } finally { busy--; queue.shift()?.(); } };
process.on("exit", () => rmSync(TMP, { recursive: true, force: true })); for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(0));
const flat = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
async function preview(req) {
  const b = await body(req); if (!b.spec?.sections?.length) throw new No(422, "EMPTY", "There is nothing to show yet. Add a part."); const spec = dated(b.spec, b.spec.audience === "partner" ? null : pickedRange(b.dates));
  let gone = false; req.socket.once("close", () => { gone = true; });
  return turn(async () => {
    if (gone) throw new No(499, "GONE", "Not needed any more.");
    const t0 = Date.now(), slow = () => { const s = Math.round((Date.now() - t0) / 1000); if (s > 9) console.log(`preview: the file took ${s} s, ${spec.sections.length} parts`); };
    const pdf = await share(req, "/export", { method: "POST", body: { spec, format: "pdf" }, raw: true }).finally(slow), id = randomBytes(18).toString("base64url"), dir = join(TMP, id), file = join(dir, "r.pdf");
    await mkdir(dir, { mode: 0o700 }); await writeFile(file, pdf, { mode: 0o600 });
    const [info, text, boxes] = await Promise.all([run("pdfinfo", [file]), run("pdftotext", ["-layout", file, "-"], { maxBuffer: 2e7 }), run("pdftotext", ["-bbox-layout", file, "-"], { maxBuffer: 4e7 }).catch(() => ({ stdout: "" }))]), pages = Number(/Pages:\s+(\d+)/.exec(info.stdout)?.[1] ?? 1), size = /Page size:\s+([\d.]+) x ([\d.]+)/.exec(info.stdout);
    // Where each part starts: the page with its title as a heading of its own, not the line in the contents.
    const upTo = /Data up to ([^\n]*\d{4}[^\n]*?)\s*$/m.exec(text.stdout.split("\f")[0])?.[1] ?? null; // the file's own words, so the page can't say something else
    const lines = text.stdout.split("\f").map((p) => p.split("\n").filter((l) => !/(\. ){4}/.test(l)).map((l) => flat(l.replace(/^\s*\d+\.\s+/, "")))), where = {};
    for (const s of spec.sections) { const t = flat(s.title ?? ""); if (!t) continue; const i = lines.findIndex((l) => l.some((x) => x === t)), j = i < 0 ? lines.findIndex((l) => l.some((x) => x.includes(t))) : i; if (j >= 0) where[s.id] = j + 1; }
    files.set(id, { key: keyOf(req), dir, file, pages, made: new Map() });
    for (const [k, f] of files) { if (files.size <= 40) break; files.delete(k); rmSync(f.dir, { recursive: true, force: true }); }
    const at = marks(boxes.stdout, spec.sections.map((s) => ({ ...s, or: below(s, spec).map((x) => x.title) }))); return { id, pages, ratio: size ? Number(size[1]) / Number(size[2]) : 0.707, where, marks: at, texts: placesOf(boxes.stdout, spec, at), upTo, at: new Date().toISOString() };
  });
}
async function previewPart(req, res, id, what) {
  const f = files.get(id); if (!f || f.key !== keyOf(req)) throw new No(404, "GONE", "This preview has gone. Change something or reload the page.");
  const n = Number(what); let buf;
  if (what === "file.pdf") buf = await readFile(f.file);
  else { if (!(n >= 1 && n <= f.pages)) throw new No(404, "GONE", "There is no such page.");
    if (!f.made.has(n)) f.made.set(n, turn(() => run("pdftoppm", ["-f", String(n), "-l", String(n), "-r", "130", "-png", "-singlefile", f.file, join(f.dir, `p${n}`)])).catch((e) => { f.made.delete(n); throw e; }));
    await f.made.get(n); buf = await readFile(join(f.dir, `p${n}.png`)); }
  res.writeHead(200, { "content-type": what === "file.pdf" ? "application/pdf" : "image/png", "cache-control": "private, max-age=600" }).end(buf);
}

/** Parts to add: those of the other official types, filled in for the same campaign and place. */
async function parts(req, q) {
  const [{ me }, templates] = await Promise.all([share(req, "/me"), typesFor(req)]), t = templates.find((x) => nameOf(x) === q.get("from")); if (!t) throw new No(404, "NOT_FOUND", "There is no such report type for you.");
  const u = await share(req, `/templates/${encodeURIComponent(t.id)}/use`, { method: "POST", body: { values: filled(q.get("campaign") ?? "", me) } });
  return { parts: u.spec.sections };
}

const API = {
  "GET /api/people": async (req) => ({ people: (await share(req, "/roles")).roles.flatMap((r) => r.people.map((p) => ({ id: p.id, role: r.key, label: p.label, code: p.area?.code ?? null }))), canSignIn: process.env.SIGN_IN_LINK === "1" && (!outside(req) || (req.headers.host ?? "").toLowerCase() === new URL(PUBLIC).host), outside: outside(req) }),
  "GET /api/types": (req) => types(req), "GET /api/setup": (req, q) => setup(req, q), "GET /api/parts": (req, q) => parts(req, q),
  "POST /api/preview": (req) => preview(req), "POST /api/save": (req) => save(req), "POST /api/draft": (req) => draft(req), "POST /api/draft/remove": (req) => removeDraft(req), "POST /api/once": (req) => once(req),
  "POST /api/explain": (req) => explained(req), "POST /api/rows": (req) => rows(req), "POST /api/test": (req) => test(req),
  "POST /api/pause": async (req) => { const { me } = await mustSetUp(req), b = await body(req), out = []; for (const id of b.ids ?? []) out.push(sendOf((await share(req, `/schedules/${encodeURIComponent(id)}`, { method: "PATCH", body: { active: !!b.active } })).schedule, me)); return { sends: out }; },
  "POST /api/type": (req) => newType(req), "POST /api/type/save": (req) => saveType(req), "POST /api/type/offer": (req) => offer(req),
  "POST /api/type/remove": async (req) => { await mustSetUp(req); const b = await body(req), t = (await typesFor(req)).find((x) => x.id === b.type); if (t?.right !== "own") throw new No(403, "NOT_YOURS", "Only its author can remove this report type.");
    const { sends } = await mine(req, (await share(req, "/me")).me); if (sends.some((s) => s.type === t.id && s.active)) throw new No(409, "BEING_SENT", "This report is still being sent. Stop sending it first."); await share(req, `/templates/${encodeURIComponent(t.id)}`, { method: "DELETE" }); return { ok: true }; },
  "POST /api/titles": async (req) => { const { question, titles, notShown } = await share(req, "/partner-titles", { method: "POST", body: { spec: (await body(req)).spec } }); return { question, titles, notShown }; },
  "POST /api/next": async (req) => { const b = await body(req), x = await share(req, "/schedules/check", { method: "POST", body: { reportId: b.report, when: b.when, to: b.to } }); return { next: x.nextRuns?.[0] ?? null, startNote: x.startNote ?? null }; },
  "GET /api/message": async (req, q) => { const { preview: p } = await share(req, "/preview", { method: "POST", body: { reportId: q.get("report"), channel: q.get("channel") } }); return { text: p.text, notice: p.notice }; },
  "GET /api/campaigns": async (req) => { const [c, { me }] = await Promise.all([call(req, APP, "/r/campaigns.json"), share(req, "/me")]), { sends } = await mine(req, me);
    return { me: small(me), can: rights(me), area: c.area, app: outside(req) ? APP_OUTSIDE : APP, organisation: outside(req) ? req.person?.tenant ?? null : null, campaigns: c.campaigns.map((x) => ({ ...x, sends: sends.filter((s) => s.campaign === x.name && s.active) })) }; },
  "GET /api/channels": async (req) => { const [{ me }, o] = await Promise.all([share(req, "/me"), share(req, "/options")]); return { me: small(me), channels: o.channels, ...(outside(req) ? { testInbox: inApp(req, "/r/inbox"), own: true } /* the reports app's Inbox: what was sent to this person */ : { testInbox: o.testInbox }) }; },
};
// ---- the access administrator: a short list of their own, everything else is closed before anything is asked
const DEMO_TENANT = () => { try { const T = loadPolicy().data.tenants; return Object.keys(T).find((t) => T[t].rows === DATA_TENANT); } catch { return null; } };
const ONLY_SETUP = quiet({ No, catalogue, store: {
  options: (req) => share(req, "/setup/options").catch(notThere), list: async (req) => (await share(req, "/setup/schedules").catch(notThere))?.schedules ?? null,
  put: async (req, id, body) => (await share(req, `/setup/schedules${id ? `/${encodeURIComponent(id)}` : ""}`, { method: id ? "PATCH" : "POST", body })).schedule } });
function notThere(e) { if ([403, 404].includes(e.status)) return null; throw e; } // a sharing service without this part yet
async function quietly(req, r, p, u) {
  if (!isOpen(p)) throw new No(403, "NO_FIGURES", "You set reports up without seeing figures, so this is closed to you.");
  const page = req.headers["x-page-person"]; if (page && req.person && page !== `${req.person.tenant}:${req.person.sub}`) throw new No(409, "OTHER_PERSON", "Somebody else has signed in since this page was opened. Nothing was saved.");
  const f = ONLY_SETUP[`${req.method} ${p}`]; if (!f) throw new No(404, "NOT_FOUND", "There is nothing here."); return f(req, r, req.method === "POST" ? await body(req) : null, u.searchParams);
}
createServer(async (req, res) => {
  const u = new URL(req.url, PUBLIC), p = u.pathname;
  try {
    if (p === "/healthz") return json(res, 200, { ok: true });
    if (ONLY) for (const h of Object.keys(req.headers)) if (h.startsWith("x-demo-")) delete req.headers[h];
    if (ONLY && p === "/api/people" && req.method === "GET") return json(res, 200, { people: [], canSignIn: true, mustSignIn: true, outside: outside(req) }); // asked before anyone is signed in
    logged(req, res, p);
    if (await door(req, res)) return;
    const q = /^\/(api|chat)\//.test(p) && p !== "/api/people" ? quietRights(req, { tenant: DEMO_TENANT(), demo: !ONLY }) : null; if (q) return json(res, 200, await quietly(req, q, p, u));
    if (p.startsWith("/chat/")) return await chat(req, res, p.slice(6));
    if (p.startsWith("/api/")) {
      // The page says for whom it was opened. Somebody else may have signed in since, in another tab: nothing typed by one person is saved as another.
      const page = req.headers["x-page-person"]; if (page && req.person && page !== `${req.person.tenant}:${req.person.sub}`) throw new No(409, "OTHER_PERSON", "Somebody else has signed in since this page was opened. Nothing was saved.");
      const f = API[`${req.method} ${p}`]; if (f) { if (req.method === "POST") await body(req); /* first, so that the log can name what was refused */ const out = await f(req, u.searchParams); if (req.method === "POST") note(req, out, OWN_ID); return json(res, 200, out); }
      const m = /^\/api\/preview\/([\w-]{20,40})\/(\d{1,3}|file\.pdf)$/.exec(p); if (m && req.method === "GET") return await previewPart(req, res, m[1], m[2]);
      throw new No(404, "NOT_FOUND", "There is nothing here.");
    }
    if (!["GET", "HEAD"].includes(req.method)) throw new No(405, "NO", "There is nothing here.");
    const [root, rest] = p.startsWith("/shared/") ? [SHARED, p.slice(8)] : [WEB, p === "/" ? "index.html" : p.slice(1)], file = normalize(join(root, decodeURIComponent(rest)));
    if (!file.startsWith(root + "/") || !TYPES[extname(file)]) throw new No(404, "NOT_FOUND", "There is nothing here.");
    const buf = await readFile(file).catch(() => { throw new No(404, "NOT_FOUND", "There is nothing here."); });
    res.writeHead(200, { "content-type": TYPES[extname(file)], "cache-control": extname(file) === ".woff2" ? "public, max-age=86400" : "no-cache", "content-security-policy": "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "same-origin" }).end(buf);
  } catch (e) {
    if (res.headersSent) return res.destroy();
    if (!(e instanceof No)) console.error("console:", p, e.message);
    json(res, e.status ?? 500, { error: { code: e.code ?? "FAILED", message: e instanceof No ? e.message : "Something went wrong here. Try again." }, ...(e.saved && { saved: e.saved }), ...(e.texts && { texts: e.texts }) });
  }
}).listen(Number(PORT), HOST, () => console.log(`Report setup on ${PUBLIC}, sign-in: ${SIGN_IN}`));

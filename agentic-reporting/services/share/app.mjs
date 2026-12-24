// Wires the parts together and answers HTTP. No framework.
import { createServer } from "node:http";
import { openDb, asking, appOf } from "./db.mjs";
import { markTitle, checkFormula, cleanSpec, makeStore, stampFixed } from "./store.mjs";
import { makeLens } from "./lens.mjs";
import { placesCut } from "./places.mjs";
import { makeMailer } from "./mail.mjs";
import { makeSetup } from "./setup.mjs";
import { loadOutgoing } from "./outgoing.mjs";
import { makeMailbox } from "./mailbox.mjs";
import { makeFromEngine } from "./fromengine.mjs";
import { FORMATS, TOGETHER, WAYS, fileName, forFile, makeEngine } from "./engine.mjs";
import * as P from "./policy.mjs";
import { learnPlaces, reworded, stamp } from "./wording.mjs";
import { makeSignIn } from "./signin.mjs";
import { SETTINGS } from "./config.mjs";
import { DEMO, current } from "./rules.mjs";
import { cleanEntry, whichProgram } from "./entries.mjs";
import { loadTickets } from "./tickets.mjs";
import { seedCampaigns, seedContent, syncTemplates } from "./seed.mjs";

const { Refusal } = P;
const PERIODS = [["all", "The whole campaign", null], ["last_1_day", "The last day", { last: "1d" }], ["last_7_days", "The last 7 days", { last: "7d" }], ["last_30_days", "The last 30 days", { last: "30d" }]];
const CONDITIONS = [
  { key: "low_success", label: "A ward falls below 70% successful visits", find: ["success_rate"], per: "ward", op: "below", value: 0.7 },
  { key: "low_coverage", label: "A facility falls below 70% of its target", find: ["target_achievement"], per: "facility", op: "below", value: 0.7, needs: "Campaign targets for each area" },
  { key: "low_nets", label: "A district falls below 70% of its target nets", find: ["net_coverage"], per: "lga", op: "below", value: 0.7, needs: "Bed-net targets" },
  { key: "stock_low", label: "Stock runs low: a facility had a day with none left", find: ["stock_out_days"], per: "facility", op: "above", value: 0, needs: "Stock records" },
  { key: "no_sync", label: "A ward has staff who never sent their data", find: ["distributors_never_synced"], per: "ward", op: "above", value: 0, needs: "Sync records" },
  { key: "new_outlier", label: "A ward newly needs a look", find: ["areas_flagged"], per: "ward", op: "above", value: 0 },
  { key: "many_missed", label: "More than 25% of enrolled households in a ward are not visited", find: ["missed_rate"], per: "ward", op: "above", value: 0.25 },
  { key: "many_refusals", label: "More than 15% of visits in a ward are refused", find: ["refusal_rate"], per: "ward", op: "above", value: 0.15 },
];

export function makeRender(base) {
  return async ({ spec, format, who, texts }) => {
    const role = who.role, person = P.headersFor(who);
    if (!person) throw new Error("this person is not signed in right now, so the file can't be made for them yet");
    const r = await fetch(`${base}/render`, { method: "POST", headers: { "content-type": "application/json", ...person }, body: JSON.stringify({ spec, format, role, ...(texts && { texts }) }), signal: AbortSignal.timeout(60000) });
    const type = r.headers.get("content-type") ?? "";
    if (r.ok && texts && type.includes("application/json")) { const t = await r.json(); return { bytes: Buffer.from(t.file, "base64"), type: "application/pdf", texts: t }; }
    if (!r.ok || type.includes("application/json")) throw Object.assign(new Error(`the export service answered ${r.status}: ${(await r.text()).slice(0, 300)}`), { status: r.status });
    const bytes = Buffer.from(await r.arrayBuffer());
    if (!bytes.length) throw new Error("the export service sent an empty file");
    return { bytes, type: type.split(";")[0] };
  };
}

/** The rewritten sentences and texts with live figures, as this reader gets them: { said, parts }. */
export function makeWords(base) {
  return async ({ spec, who, wait = 60000 }) => {
    const person = P.headersFor(who); if (!person) throw new Error("this person is not signed in right now");
    const r = await fetch(`${base}/words`, { method: "POST", headers: { "content-type": "application/json", ...person }, body: JSON.stringify({ spec, role: who.role }), signal: AbortSignal.timeout(wait) });
    if (!r.ok) throw Object.assign(new Error(`the export service answered ${r.status}`), { status: r.status }); return r.json();
  };
}

export async function makeApp(cfg = {}) {
  const { dbPath, cataloguePath, clock = () => new Date(), insideUrl = process.env.APP_URL ?? "http://127.0.0.1:8518", publicUrl = process.env.SHARE_PUBLIC_URL || insideUrl, log = console.log } = cfg;
  const db = openDb(dbPath);
  /** The public address knows only real sign-ins, so made-up people keep the inside one, where their role works. */
  const link = (id, reader) => `${reader?.tenant === DEMO ? insideUrl : publicUrl}/r/${id}`;
  let engine;
  const store = makeStore(db, { clock, link, notify(by, item, g, note, toPartners) {
    const people = g.who_kind === "person" ? [P.person(g.who)] : g.who_kind === "role" ? P.peopleInRole(g.who, item.tenant) : P.everyone(item.tenant);
    const again = (p) => db.get("SELECT 1 FROM messages WHERE item_id = ? AND to_key = ? AND channel = 'app' AND version = ? AND at > ?", item.id, p.id, item.version, new Date(+clock() - 60000).toISOString()); // a double click
    for (const p of people) if (p && p.id !== by.id && !again(p) && !(p.role === "partner" && item.audience !== "partner")) engine.tell(p, item.id, `${by.label} shared "${store.titleFor(p, store.row(item.id) ?? item)}" with you`, (p.role !== "partner" || toPartners ? note : "") || "Open it to see it for your area.");
  } });
  const signIn = makeSignIn({ mode: cfg.signIn, verify: cfg.verify, people: cfg.people, clock, remember: store.remember, log });
  const lens = cfg.lens ?? makeLens({ base: cfg.lensUrl, now: cfg.dataNow, cataloguePath });
  const mailer = cfg.mailer ?? makeMailer({ port: cfg.smtpPort, copy: loadOutgoing({ ...SETTINGS.outgoing, log }) });
  const render = cfg.render ?? makeRender(cfg.exportUrl ?? process.env.EXPORT_URL ?? "http://127.0.0.1:8514");
  const words = cfg.words ?? makeWords(cfg.exportUrl ?? process.env.EXPORT_URL ?? "http://127.0.0.1:8514");
  engine = makeEngine({ db, store, lens, mailer, render, words, signIn, clock, link, log, retryFileAfter: cfg.retryFileAfter, connected: cfg.connected ?? SETTINGS.connected, together: cfg.together, tickets: cfg.tickets === undefined ? loadTickets(SETTINGS.tickets) : cfg.tickets });

  const scopeFor = (me, spec) => lens.as(me, { partner: lens.asPartner(me, spec) }).scope(spec, { reach: me.area, campaigns: engine.campaignsFor(me), who: me });
  /** A report that isn't saved: this person already holds its fixed figures. */
  const unsaved = (me, spec, saved = null) => { const s = cleanSpec(spec, { checkAudience: false }); return stamp(me, stampFixed(me, s), saved, new Date(clock()).toISOString()); };
  /** Before a rewritten sentence is kept: which names are places? Then it isn't shown to readers elsewhere. */
  const knowPlaces = async (me, spec) => { if (!SETTINGS.liveTexts || (!spec?.said && !spec?.sections?.some?.((s) => s?.said))) return; learnPlaces(P.everyone(me.tenant).map((p) => ({ code: p.area }))); if (P.hasData(me)) learnPlaces(await lens.as(me).areas().catch(() => []), me.area === "*"); };
  /** What a refusal of the export service means to the person. */
  const noFile = (me, e, what) => { if (e.status === 401 && me.signedIn) return new Refusal(401, "SIGN_IN_AGAIN", `Your sign-in has run out, so ${what}. Sign in again, then try once more.`);
    return e.status === 503 ? new Refusal(503, "DATA_UNAVAILABLE", `The data can't be reached right now, so ${what}. Your report is safe; try again in a minute.`) : new Refusal(502, "EXPORT_DOWN", "The texts could not be filled in. Your report is safe; try again in a minute.", { detail: e.message }); };
  /** The words of a report as this person gets them. Same limits and same record as a file. */
  async function wordsFor(me, spec, item) {
    P.mustHaveData(me); if (!reworded(spec)) return { said: null, parts: {} };
    const s = await scopeFor(me, spec), file = s.spec.sections.length ? forFile(s, me.area, me) : null, detail = { item, format: "words", title: spec.title, name: item ? undefined : spec.title };
    if (!file || !reworded(file)) return { said: null, parts: {} };
    let w; try { w = await words({ spec: file, who: me }); } catch (e) { store.audit(me, "report.export", { ...detail, outcome: "failed", reason: e.message }); throw noFile(me, e, "the texts could not be filled in"); }
    store.audit(me, "report.export", detail); return w;
  }

  /** `quiet` is ours alone, never from a request: no line in the activity list. */
  async function useTemplate(me, id, { values = {}, title, save = false } = {}, { quiet = false } = {}) {
    P.mustHaveData(me);
    const t = store.view(me, store.open(me, id, "template"), { full: true });
    const val = (k) => values[k] || t.blanks.find((b) => b.key === k)?.default || "";
    const has = (k) => t.blanks.some((b) => b.key === k);
    const missing = t.blanks.filter((b) => b.required && !val(b.key)).map((b) => ({ key: b.key, label: b.label }));
    const fill = {};
    if (has("campaign") && val("campaign")) { const c = engine.campaignsFor(me).find((x) => !x.notYours && [x.id, x.label].includes(val("campaign"))); if (!c) throw new Refusal(422, "CAMPAIGN", "That campaign is not in the data."); fill.campaign = c.id; }
    if (has("area") && val("area") && val("area") !== "*") { if (!P.reaches(me, val("area"))) throw new Refusal(403, "OTHER_AREA", `You can see ${P.placeLabel(me.area)}. ${P.placeLabel(val("area"))} is outside it.`); if (!(await lens.as(me).areas(val("area").split("|").length)).some((a) => a.code === val("area"))) throw new Refusal(422, "AREA", "That area is not in the data."); fill.area = val("area"); }
    if (has("period") && val("period")) { const p = val("period"); const known = PERIODS.find((x) => x[0] === p); if (!known && typeof p !== "object") throw new Refusal(422, "PERIOD", "Pick one of the periods."); fill.period = known ? known[2] : p; }
    const words = { campaign: engine.campaigns().find((c) => c.id === fill.campaign)?.label ?? "", area: fill.area ? P.placeLabel(fill.area) : "", period: PERIODS.find((x) => x[0] === val("period"))?.[1] ?? "" };
    const put = (s) => String(s ?? "").replace(/\{\{(campaign|area|period)\}\}/g, (_, k) => words[k]);
    const { spec, notes } = await lens.as(me, { partner: lens.asPartner(me, t.spec) }).scope({ ...t.spec, campaign: fill.campaign ?? t.spec.campaign }, { fill, campaigns: engine.campaignsFor(me) });
    Object.assign(spec, { title: title || put(spec.title), subtitle: put(spec.subtitle), sections: spec.sections.map((s) => ({ ...s, title: put(s.title), note: put(s.note), text: put(s.text) })), filled: { campaign: fill.campaign ?? null, area: fill.area ?? null, period: val("period") || null } });
    delete spec.titleForPartners; delete spec.titlesForPartners; delete spec.basedOn; if (t.catalogueKey) spec.basedOn = t.catalogueKey; delete spec.id; delete spec.createdBy; delete spec.createdAt;
    if (save && missing.length) throw new Refusal(422, "BLANKS", `Fill in: ${missing.map((m) => m.label).join(" ")}`, { missing });
    const report = save ? store.create(me, "report", { spec, note: `From the template "${t.title}", version ${t.version}` }, { fromTemplate: t.id }) : undefined;
    if (!save && !quiet) store.audit(me, "template.use", { item: store.row(t.id), filled: spec.filled });
    return { spec, notes, missing, report };
  }

  async function exportFile(me, spec, format, item, texts = false) {
    if (!Object.hasOwn(FORMATS, format)) throw new Refusal(422, "FORMAT", "That file type does not exist.");
    P.mustFile(me, format);
    const s = await scopeFor(me, spec), detail = { item, format, title: spec.title, name: item ? undefined : spec.title };
    if (!s.spec.sections.length) throw new Refusal(422, "NOTHING_LEFT", "No part of this report is open to your role.", { notes: s.notes });
    let f;
    try { f = await render({ spec: forFile(s, me.area, me), format, who: me, ...(texts && format === "pdf" && { texts }) }); }
    catch (e) { store.audit(me, "report.export", { ...detail, outcome: "failed", reason: e.message }); if (e.status === 401 && me.signedIn) throw new Refusal(401, "SIGN_IN_AGAIN", "Your sign-in has run out, so no file was made. Sign in again, then download it.");
      if (e.status === 503) throw new Refusal(503, "DATA_UNAVAILABLE", "The data can't be reached right now, so no file was made. Your report is safe; try again in a minute.");
      throw new Refusal(502, "EXPORT_DOWN", "The file could not be made. Your report is safe; try again in a minute.", { detail: e.message }); }
    store.audit(me, "report.export", { ...detail, bytes: f.bytes.length, leftOut: s.notes.length });
    if (f.texts) return f.texts; // for the page where texts are changed: the file, and where each text stands in it
    const name = fileName(me.role === "partner" || s.spec.audience === "partner" ? P.partnerTitle(spec) : spec.title, format, f.type); // a partner version is made to be passed on
    return { file: f.bytes, type: f.type || FORMATS[format][1], name, notes: s.notes };
  }

  async function areasFor(me, under) {
    if (!P.hasData(me)) return { areas: [] };
    const deepest = { partner: 2, national: 4 }[me.role] ?? 5;
    const all = await lens.as(me).areas(), wanted = under ? under.split("|").length + 1 : deepest; // levels needed
    const areas = all.filter((a) => P.reaches(me, a.code) && a.code.split("|").length <= deepest && (!under || (a.code.startsWith(`${under}|`) && a.code.split("|").length === wanted)));
    return { areas, ...(all.cut < Math.min(wanted, deepest) && { note: placesCut(all.cut) }) };
  }
  async function options(me) {
    const { measures } = await lens.as(me).meta(), listed = await areasFor(me);
    let formats = Object.keys(FORMATS).filter((f) => P.canFile(me, f)), exportReady = false;
    try { const r = await fetch(`${cfg.exportUrl ?? process.env.EXPORT_URL ?? "http://127.0.0.1:8514"}/formats`, { signal: AbortSignal.timeout(2500) }); exportReady = r.ok; } catch { /* not up */ }
    const lines = P.linesFor(P.everyone(me.tenant).filter((p) => P.mayServe(me, p))); // only people they may send to
    const conditions = CONDITIONS.map(({ find, needs, ...c }) => {
      const m = find.map((f) => typeof f === "string" ? measures.get(f) : [...measures.values()].find((x) => f.test(x.key) && (c.value > 1 || x.format === "percent"))).find(Boolean);
      const condition = m && { measure: m.key, per: c.per, op: c.op, value: c.value };
      const hidden = condition && lens.conditionSections(condition).map((s) => P.hiddenFrom(me, s)).find(Boolean);
      return { key: c.key, label: c.label, available: Boolean(m) && !hidden, ...(condition && !hidden ? { when: { type: "condition", time: "07:00", condition } } : { needs: hidden ? `Hidden for your role: ${hidden}` : `Not connected yet: ${needs ?? "this measure"}` }) };
    });
    return {
      campaigns: engine.campaignsFor(me).filter((c) => !c.notYours).map((c) => ({ id: c.id, label: c.label, type: c.type, timezone: c.timezone, cycles: c.cycles, endsOn: c.endsOn, ended: c.ended })), calendarNote: "Rounds marked madeUp are invented, so schedules have days to run on. The data itself stops on 31 August 2026.",
      areas: listed.areas.filter((a) => a.level !== P.LEVEL_NAMES[4]), areasNote: [listed.note, "Communities: GET /areas?under=<code>"].filter(Boolean).join(" "), ...(listed.note && { areasCut: listed.note }), periods: PERIODS.map(([key, label]) => ({ key, label })),
      sending: { together: TOGETHER.formats.filter((f) => f === "link" || formats.includes(f)), maxMegabytes: (cfg.together ?? TOGETHER).bytes / 2 ** 20, excelRows: (cfg.together ?? TOGETHER).excelRows, once: true, drafts: true }, texts: { notes: true, live: SETTINGS.liveTexts }, // what a page may offer; an older version doesn't say this
      formats, exportReady, channels: [["email", "Email"], ["whatsapp", "WhatsApp"], ["sms", "SMS"]].map(([key, label]) => { const on = (cfg.connected ?? SETTINGS.connected).includes(key); return { key, label, connected: on, simulated: key !== "email", formats: WAYS[key].filter((f) => key !== "email" || f === "link" || formats.includes(f)), notice: key === "email" ? "Test only: this goes to the test inbox, not to real people." : on ? "Simulated, not sent" : `${label} is not connected. You can preview the message, not send it.` }; }),
      conditions, people: P.everyone(me.tenant).filter((p) => store.knows(me, p)).map((p) => ({ id: p.id, ...(lines.get(p.id) ?? { name: null, line: p.label }), role: p.role, label: p.label, area: P.placeLabel(p.area), areaCode: p.area })), ...(!P.peopleKnown(me.tenant) && { peopleNote: "The list of people can't be read from the sign-in service right now. Share with a role instead." }), testInbox: mailer.inbox, dataAsOf: lens.now,
    };
  }

  const tickets = cfg.tickets === undefined ? loadTickets(SETTINGS.tickets) : cfg.tickets, setup = makeSetup({ db, store, lens, mailer, signIn, engine, useTemplate, tickets, clock, log });

  const mailbox = makeMailbox({ db, store, mailer, engine, clock }), fromEngine = makeFromEngine({ db, store, mailer, signIn, clock, log, most: cfg.engineMost });

  // ---- routes: [method, pattern, handler(me, params, body, query)]
  const routes = [];
  const on = (method, path, fn) => routes.push([method, new RegExp(`^${path.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`), fn]);
  const flag = (v) => v === "1" || v === "true";
  // Without figures: whoever comes in here comes in nowhere else, and nobody else comes in here.
  const setupRoutes = [
    ["GET", /^\/setup\/options$/, (me) => setup.options(me)],
    ["GET", /^\/setup\/schedules$/, (me) => ({ schedules: setup.list(me) })],
    ["POST", /^\/setup\/schedules$/, async (me, _, b) => ({ status: 201, schedule: await setup.create(me, b) })],
    ["POST", /^\/setup\/schedules\/check$/, (me, _, b) => setup.check(me, b)],
    ["GET", /^\/setup\/schedules\/(?<id>[^/]+)$/, (me, { id }) => ({ schedule: setup.one(me, id) })],
    ["PATCH", /^\/setup\/schedules\/(?<id>[^/]+)$/, async (me, { id }, b) => ({ schedule: await setup.change(me, id, b) })],
    ["DELETE", /^\/setup\/schedules\/(?<id>[^/]+)$/, (me, { id }) => { setup.remove(me, id); return { deleted: true }; }],
  ];
  on("GET", "/me", (me) => ({ me: P.describe(me) }));
  on("GET", "/options", (me) => options(me));
  on("GET", "/areas", async (me, _, __, q) => areasFor(me, q.get("under")));
  for (const kind of ["report", "template"]) {
    const base = `/${kind}s`, one = (v) => ({ [kind]: v });
    on("GET", base, (me, _, __, q) => ({ [`${kind}s`]: store.list(me, kind, { q: q.get("q") ?? "", mine: flag(q.get("mine")), official: flag(q.get("official")) }) }));
    on("POST", base, async (me, _, b) => { await knowPlaces(me, b.spec); return { status: 201, ...one(store.create(me, kind, b)) }; });
    on("GET", `${base}/:id`, async (me, { id }, _, q) => {
      const v = store.view(me, store.open(me, id, kind), { full: true, version: q.get("version") }); store.opened(me, store.row(id), v.version);
      if (!flag(q.get("scoped"))) return one(v);
      const { spec, notes, covers } = await scopeFor(me, v.spec); return { ...one(v), scoped: { spec, notes, covers } };
    });
    on("PUT", `${base}/:id`, async (me, { id }, b) => { await knowPlaces(me, b.spec); return one(store.save(me, kind, id, b)); });
    on("DELETE", `${base}/:id`, (me, { id }) => { store.remove(me, kind, id); return { deleted: true }; });
    on("GET", `${base}/:id/versions`, (me, { id }) => ({ versions: store.versions(me, kind, id) }));
    on("GET", `${base}/:id/versions/:n`, (me, { id, n }) => { const v = store.version(me, kind, id, n); store.opened(me, store.row(id), v.version); return { version: v }; });
    on("POST", `${base}/:id/restore`, (me, { id }, b) => one(store.restore(me, kind, id, b.version)));
    on("POST", `${base}/:id/copy`, (me, { id }, b) => ({ status: 201, ...one(store.copy(me, kind, id, b)) }));
    on("PUT", `${base}/:id/access`, async (me, { id }, b) => { const at = since(), access = store.setAccess(me, kind, id, b); await engine.keepFigures(me, store.row(id), at); return { access }; });
  }
  on("GET", "/reports/:id/history", (me, { id }) => store.history(me, id));
  on("POST", "/reports/:id/checked", (me, { id }) => ({ checked: store.markChecked(me, id) }));
  on("POST", "/reports/:id/export", (me, { id }, b) => { const r = store.open(me, id, "report"); return exportFile(me, store.view(me, r, { full: true, version: b.version }).spec, b.format ?? "pdf", r); });
  on("POST", "/export", async (me, _, b) => { await knowPlaces(me, b.spec);
    let saved; if (typeof b.spec?.id === "string") try { saved = store.view(me, store.open(me, b.spec.id, "report"), { full: true }).spec; } catch { /* not theirs, or gone: no earlier answer to go by */ }
    return exportFile(me, markTitle(unsaved(me, b.spec, saved), b, saved), b.format ?? "pdf", null, b.texts === true);
  });
  on("POST", "/words", (me, _, b) => { if (b.report === undefined) return wordsFor(me, unsaved(me, b.spec), null); const r = store.open(me, b.report, "report"); return wordsFor(me, store.view(me, r, { full: true, version: b.version }).spec, r); });
  on("POST", "/scope", async (me, _, b) => { const { spec, notes, covers } = await scopeFor(me, unsaved(me, b.spec)); return { spec, notes, covers }; });
  on("POST", "/templates/:id/use", async (me, { id }, b) => { const r = await useTemplate(me, id, b); return { status: r.report ? 201 : 200, ...r }; });
  on("POST", "/templates/:id/submit", (me, { id }) => ({ template: store.submit(me, id) }));
  on("POST", "/templates/:id/decision", (me, { id }, b) => ({ template: store.decide(me, id, b) }));
  on("GET", "/metrics", (me, _, __, q) => ({ metrics: store.listMetrics(me, { campaign: q.get("campaign") }), note: "Proposals for people to agree on. Nothing is calculated from them." }));
  on("POST", "/metrics", async (me, _, b) => ({ status: 201, metric: store.proposeMetric(me, b, (await lens.as(me).meta()).measures) }));
  on("POST", "/metrics/check", async (me, _, b) => checkFormula(b.formula, (await lens.as(me).meta()).measures));
  on("POST", "/metrics/:id/decision", (me, { id }, b) => ({ metric: store.decideMetric(me, id, b) }));
  on("POST", "/preview", async (me, _, b) => { const r = store.open(me, b.reportId, "report"); const preview = await engine.preview(me, r, b); store.audit(me, "report.preview", { item: r, channel: b.channel }); return { preview }; });
  const since = () => clock().toISOString();
  /** Figures as the person who shared it saw them; only shown to someone whose area holds that place. */
  const deliveryOf = (me, s) => {
    const delivery = s.run_id ? engine.viewRun(db.get("SELECT * FROM runs WHERE id = ?", s.run_id), me) : null, f = s.figures ? JSON.parse(s.figures) : null;
    return { delivery, figures: delivery?.figures ?? (f && P.reaches(me, f.area ? f.area.replaceAll("/", "|") : "*") ? f : null) };
  };
  on("GET", "/shares", (me, _, __, q) => {
    const all = db.all("SELECT s.*, i.owner FROM shares s JOIN items i ON i.id = s.item_id WHERE i.deleted = 0 ORDER BY s.at DESC").filter((s) => (s.owner === me.id || s.by === me.id) && (!q.get("reportId") || s.item_id === q.get("reportId")));
    return { shares: all.map((s) => ({ id: s.id, report: { id: s.item_id, title: store.titleFor(me, store.row(s.item_id)) }, channel: s.channel, simulated: ["sms", "whatsapp"].includes(s.channel), with: s.channel === "app" ? { [s.who_kind]: s.who_kind === "everyone" ? true : s.who } : JSON.parse(s.who), right: s.right, by: store.who(s.by), at: s.at, note: s.note, ...deliveryOf(me, s) })) };
  });
  on("POST", "/shares", async (me, _, b) => {
    const r = store.open(me, b.reportId);
    if (b.channel === "app") { const at = since(), shares = store.share(me, r, b.with, b.right, b.note, b.noteForPartners === true, b.typedOk); await engine.keepFigures(me, r, at); return { status: 201, shares, link: link(r.id, me), access: store.accessOf(r.id, undefined, me) }; }
    if (r.kind !== "report") throw new Refusal(422, "REPORT_ONLY", "Use the template first, then send the report it makes.");
    return { status: 201, share: await engine.sendNow(me, r, b) };
  });
  on("POST", "/runs/:id/try-again", async (me, { id }) => ({ status: 201, share: await engine.tryAgain(me, id) }));
  on("GET", "/people", async (me, _, __, q) => engine.peopleFor(me, q.get("reportId") ? store.open(me, q.get("reportId"), "report") : null, { scheduled: q.get("for") === "schedule", audience: q.get("audience") ?? "internal" }));
  on("DELETE", "/shares/:id", (me, { id }) => { store.unshare(me, id); return { deleted: true }; });
  on("GET", "/schedules", async (me, _, __, q) => ({ schedules: await engine.schedules(me, q.get("reportId")) }));
  on("POST", "/schedules", async (me, _, b) => ({ status: 201, schedule: await engine.createSchedule(me, b) }));
  on("POST", "/partner-titles", (me, _, b) => P.titlesToConfirm(unsaved(me, b.spec)));
  on("POST", "/schedules/check", async (me, _, b) => engine.checkWhen(me, store.open(me, b.reportId, "report"), b.when, b.timezone, b.to));
  on("PATCH", "/schedules/:id", async (me, { id }, b) => ({ schedule: await engine.changeSchedule(me, id, b) }));
  on("DELETE", "/schedules/:id", (me, { id }) => { engine.removeSchedule(me, id); return { deleted: true }; });
  on("POST", "/schedules/:id/test", async (me, { id }, b) => ({ run: await engine.testSchedule(me, id, b) }));
  on("GET", "/schedules/:id/runs", (me, { id }) => ({ runs: engine.runs(me, id) }));
  on("GET", "/mail", (me) => mailbox.list(me));
  on("GET", "/mail/unread", (me) => mailbox.unread(me));
  on("GET", "/mail/:mail", (me, { mail }) => mailbox.one(me, mail));
  on("GET", "/mail/:mail/files/:n", (me, { mail, n }) => mailbox.file(me, mail, n));
  on("POST", "/mail/:mail/read", (me, { mail }, b) => mailbox.mark(me, mail, b.read));
  on("GET", "/inbox", (me) => ({ for: P.describe(me).label, messages: engine.inbox(me) }));
  on("GET", "/audit", (me, _, __, q) => ({ entries: store.readAudit(me, Object.fromEntries(q)), sees: P.can(me, "audit.all") ? "everyone" : me.role === "state" ? "people in your state" : "you, and your reports" }));

  const ORIGIN = new RegExp(process.env.ALLOWED_ORIGINS ?? "^http://(127\\.0\\.0\\.1|localhost):851\\d$");
  const HEAD = { "cache-control": "no-store", "x-content-type-options": "nosniff", vary: "Origin, Authorization, X-Demo-Role, X-Demo-Person" };
  const readBody = (req, most = 1e6) => new Promise((ok, no) => { let n = 0; const parts = []; req.on("data", (c) => { n += c.length; if (n > most) { no(new Refusal(413, "TOO_BIG", "That is too much to save at once.")); req.resume(); } else parts.push(c); }); req.on("end", () => ok(Buffer.concat(parts).toString("utf8"))); req.on("error", no); });

  /** Who still comes with a demo role: one line in the service's log per program and address, once an hour. For the day these roles go off. */
  const demoSeen = new Map();
  function noteDemo(req, path) {
    const clean = (x) => String(x ?? "").replace(/[^\w .:/();,+-]/g, "?").slice(0, 120), key = `app ${clean(req.headers["x-app"]) || "none"}, agent ${clean(req.headers["user-agent"]) || "none"}, from ${clean(req.socket.remoteAddress)}`;
    if (Date.now() - (demoSeen.get(key) ?? 0) < 36e5 || demoSeen.size > 500) return;
    demoSeen.set(key, Date.now()); log(`demo role used: ${key}, first at ${req.method} /${clean(path.split("/")[1])}`);
  }
  const server = createServer((req, res) => asking.run(appOf(req.headers), async () => {
    const origin = ORIGIN.test(req.headers.origin ?? "") ? { "access-control-allow-origin": req.headers.origin, "access-control-expose-headers": "Content-Disposition, X-Left-Out" } : {};
    let me, url;
    const how = () => me?.signedIn || me?.setup || !signIn.demo ? {} : { "x-demo-simulation": "roles are simulated, not security" };
    const send = (status, body) => { res.writeHead(status, { ...HEAD, ...how(), ...origin, "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify({ ...(me?.signedIn || me?.setup || !signIn.demo ? {} : { simulation: P.SIMULATION }), ...body })); };
    try {
      url = new URL(req.url, "http://x");
      const path = decodeURIComponent(url.pathname).replace(/(.)\/$/, "$1");
      if (req.method === "OPTIONS") { res.writeHead(204, { ...HEAD, ...origin, "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE", "access-control-allow-headers": "Content-Type, Authorization, X-Demo-Role, X-Demo-Person, X-App", "access-control-max-age": "600" }); return res.end(); }
      if (path === "/health" && req.method === "GET") return send(200, { ok: true, askedOfData: lens.asked?.() });
      if (path === "/roles" && req.method === "GET") return send(200, { signIn: signIn.mode, roles: Object.entries(P.roles()).map(([key, r]) => ({ key, label: r.label, plain: r.plain, can: r.can, people: signIn.demo && !req.headers.authorization ? P.demoMenu(key) : [] })) });
      const landing = /^\/r\/([a-z]_[a-z0-9_-]{1,130})$/i.exec(path);
      if (landing && req.method === "GET" && !req.headers["x-app"]) {
        // Older emails point here. The report page is on another port now. Our apps don't use it.
        res.writeHead(302, { location: `${insideUrl}/r/${landing[1]}${url.search}`, "cache-control": "no-store" });
        return res.end();
      }
      if (path === "/audit/entries") { // another program of ours, not a person
        if (req.method !== "POST") throw new Refusal(405, "NO_ROUTE", "There is nothing at this address.");
        const source = whichProgram(req, { bridge: cfg.bridgeKey ?? SETTINGS.bridgeKey, chat: cfg.chatKey ?? SETTINGS.chatKey });
        const raw = await readBody(req, 16000); let e; try { e = JSON.parse(raw); } catch { /* below */ }
        if (!e || typeof e !== "object" || Array.isArray(e)) throw new Refusal(400, "BAD_JSON", "Send one entry as a JSON object.");
        const x = cleanEntry(e, { tenants: signIn.tenants(), roles: Object.keys(current().data.roles), source });
        if (x.tenant && x.simulated === false && !(await signIn.refresh(x.tenant))) throw new Refusal(503, "TRY_LATER", "The list of people can't be read right now. Send it again later."); // so it is filed under the right person
        const added = store.addOutside(source, x); return send(added ? 201 : 200, { saved: true, alreadyHere: !added });
      }
      if (path === "/mail/from-engine") { // the event engine, not a person; its key opens nothing else, and no other program's key opens this
        if (req.method !== "POST") throw new Refusal(405, "NO_ROUTE", "There is nothing at this address.");
        whichProgram(req, { engine: cfg.engineKey ?? SETTINGS.engineKey });
        const raw = await readBody(req, 16000); let e; try { e = JSON.parse(raw); } catch { /* below */ }
        if (!e || typeof e !== "object" || Array.isArray(e)) throw new Refusal(400, "BAD_JSON", "Send one email as a JSON object.");
        const { status, ...out } = await fromEngine(e); return send(status, out);
      }
      const narrow = /^\/setup(\/|$)/.test(path);
      try { me = await (narrow ? signIn.identifySetup(req.headers) : signIn.identify(req.headers)); } finally { if (req.headers["x-demo-role"] && !req.headers.authorization) noteDemo(req, path); }
      if (!narrow && me.signedIn && !/^\/(me|areas|metrics)$/.test(path)) await signIn.refresh(me.tenant);
      // Read before every request, so a closed mark counts at once. A partner then gets who they are and nothing else.
      const shutOut = me.role === "partner" && lens.openToPartners?.() === false; if (shutOut && path !== "/me") throw lens.closed();
      if (!narrow && !shutOut && !P.labelsKnown() && P.hasData(me) && P.howFor(me)) await lens.as(me).meta().catch(() => {}); // once after a start: the words for titles made from a question
      let allowed = false;
      for (const [method, re, fn] of narrow ? setupRoutes : routes) {
        const m = re.exec(path); if (!m) continue;
        allowed = true; if (method !== req.method) continue;
        let body = {};
        if (method !== "GET") {
          const raw = await readBody(req);
          if (raw || method !== "DELETE") {
            if (!/^application\/json/i.test(req.headers["content-type"] ?? "")) throw new Refusal(415, "JSON_ONLY", "Send JSON (Content-Type: application/json).");
            try { body = raw ? JSON.parse(raw) : {}; } catch { throw new Refusal(400, "BAD_JSON", "That is not valid JSON."); }
            if (!body || typeof body !== "object" || Array.isArray(body)) throw new Refusal(400, "BAD_JSON", "Send a JSON object.");
          }
        }
        const { status = 200, ...out } = (await fn(me, m.groups?.id && !narrow ? { ...m.groups, id: store.ownId(me, m.groups.id) } : m.groups ?? {}, body, url.searchParams)) ?? {};
        if (out.file) { res.writeHead(200, { ...HEAD, ...origin, "content-type": out.type, "content-length": out.file.length, "content-disposition": `attachment; filename="${out.name}"`, "x-left-out": String(out.notes.length) }); return res.end(out.file); }
        return send(status, out);
      }
      throw new Refusal(allowed ? 405 : 404, "NO_ROUTE", "There is nothing at this address.");
    } catch (e) {
      if (e instanceof URIError || e.code === "ERR_INVALID_URL") return send(400, { error: { code: "BAD_URL", message: "That address is not valid." } });
      const known = e instanceof Refusal;
      if (!known) log(req.method, url?.pathname, e);
      if (me && known && [403, 404, 422].includes(e.status) && (e.status === 403 || ["INTERNAL_ONLY", "NOT_FOUND", "ADDRESS_NOT_ALLOWED", "NOT_PARTNER_SAFE", "PARTNER_VERSIONS_ONLY", "NO_SHARED_AREA"].includes(e.code))) {
        const id = /^\/(?:reports|templates)\/([^/]+)/.exec(url.pathname)?.[1], found = id && store.row(id), item = found?.tenant === me.tenant ? found : null;
        store.audit(me, `${req.method} ${url.pathname}`.slice(0, 200), { item: item ?? undefined, outcome: "refused", reason: e.message, code: e.code });
      }
      send(known ? e.status : 500, { error: { code: known ? e.code : "FAILED", message: known ? e.message : "Something went wrong on our side. Nothing was lost.", ...(known ? e.extra : {}) } });
    }
  }));

  server.keepAliveTimeout = 65000; // longer than callers keep an idle connection, or they may meet a closing one
  async function refresh() {
    const catalogue = lens.catalogue(); if (lens.openToPartners?.() === false) return { waiting: "the catalogue is missing or broken" }; // the templates stay as they are
    for (const t of signIn.tenants()) syncTemplates(store, catalogue, t);
    return syncTemplates(store, catalogue);
  }
  async function start({ port = Number(process.env.PORT ?? 8515), host = process.env.HOST ?? "127.0.0.1", every = 15000, seed = true } = {}) {
    seedCampaigns(db, cfg.campaigns); // without a list of its own: the made-up ones
    await new Promise((ok, no) => server.once("error", no).listen(port, host, ok));
    const prepareContent = async () => { const r = await refresh(); if (seed && signIn.demo) await seedContent({ db, lens, store, engine, useTemplate, log }); return r; };
    let ready = false;
    const boot = async () => { try { log("templates:", JSON.stringify(await prepareContent())); ready = true; } catch (e) { log("catalogue not ready, trying again shortly:", e.message); } };
    await boot();
    const timers = [setInterval(() => { engine.tick().catch((e) => log("tick:", e)); setup.tick().catch((e) => log(`setup tick: ${e.name}`)); }, every), setInterval(() => (ready ? refresh().catch((e) => log("templates:", e.message)) : boot()), 60000)];
    engine.tick().catch((e) => log("tick:", e)); setup.tick().catch((e) => log(`setup tick: ${e.name}`));
    return () => { timers.forEach(clearInterval); server.close(); db.close(); };
  }
  return { server, db, store, engine, setup, lens, useTemplate, refresh, start };
}

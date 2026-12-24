import http from "node:http";
import { readFileSync } from "node:fs";
import { MAX_ENTRIES, MAX_QUESTION, readForm, replyTo } from "./lib/ask.js";
import { factsAbout, readAdvice } from "./lib/advice.js";
import { isIn, openDraft, stepOf } from "./lib/ask-add.js";
import { copyFor, runQuery, search } from "./lib/search.js";
import { MIN_PASSWORD, passwordProblem } from "./lib/password.js";
import { list as listOfValues, packed } from "./lib/plan.js";
import { CATEGORIES } from "./lib/categories.js";
import { PlanTooLong } from "./lib/claude.js";
import { COLUMNS, STATUSES, checkEntries, districtFinder, isTemplate, parseCsv, readDate, readLink, readTable, validateCampaign } from "./lib/csv.js";
import { addDays, dayInZone, daysBetween, isDay, readableRange } from "./lib/dates.js";
import { UnreadableFile, readUpload } from "./lib/files.js";
import { progressOf } from "./lib/facts.js";
import { buildIcs } from "./lib/ics.js";
import { matchRows } from "./lib/match.js";
import { orgTopic } from "./lib/notify.js";
import { REASONS } from "./lib/replies.js";
import { tangledMonths, untangle } from "./lib/untangle.js";
import { describeTables, readChosen, tableOf } from "./lib/columns.js";
import { SheetProblem, fetchSheet as readLinkedSheet, sheetUrl } from "./lib/sheet.js";
import { isCalendar, readEvents } from "./lib/events.js";
import { aboutPage } from "./lib/about.js";
import { movesView, outcomeOf } from "./lib/report.js";
import { CAUSES, PRIVATE, WEAK, coverOf, fitsGap, gapsOf, lessonView, lessonsFor, levelOf, readResults, resultView, tipFor, totalsOf } from "./lib/insights.js";
import { guidePage } from "./lib/guide.js";
import { planState } from "./lib/plans.js";
import { SHARED, activeRoundOf, actsFor, termsOf, withRounds } from "./lib/rounds.js";
import { findOverlaps, overlapsWith, suggestClearDates } from "./lib/overlaps.js";
import { alertWarning, joinResults } from "./lib/learned.js";
import { KINDS as EMERGENCIES, REMIND_DAYS, concerns, reachOf, readChange, readDistricts, readEmergency } from "./lib/emergency.js";
import { KINDS, NEARBY, WITHIN, findWorkers, kindOf, typeKey } from "./lib/workers.js";

import { typeOf } from "./public/parts.js";

const FILES = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/parts.js": ["parts.js", "text/javascript"], "/layout.js": ["layout.js", "text/javascript"], "/fit.js": ["fit.js", "text/javascript"], "/drag.js": ["drag.js", "text/javascript"], "/import.js": ["import.js", "text/javascript"], "/style.css": ["style.css", "text/css"], "/icon.svg": ["icon.svg", "image/svg+xml"], "/powered-by-digit.png": ["powered-by-digit.png", "image/png"] };
const MAX_BODY = 1024 * 1024, MAX_FILE = 4 * 1024 * 1024;
const MAX_ROWS = 200, MAX_PLAN = 60000; // characters
const FRESH_DAYS = 14;
const MAX_IN_ROUND = 8;
const REPLY_DAYS = 7;
const MAX_CAMPAIGNS = 300; // for each organisation, so one cannot slow the calendar for everyone
const HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
};

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const html = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const readBody = async (req, max) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, `The file is larger than ${max === MAX_BODY ? 1 : MAX_FILE / 1024 / 1024} MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** Slows down guessing and mail flooding. In memory, so it is per server process. */
const createLimiter = (limit, windowMs, message = "Too many attempts. Try again in a few minutes.") => {
  const hits = new Map();
  /** With `count` false it only asks whether the limit is reached. */
  return (key, count = true) => {
    const now = Date.now();
    if (hits.size > 5000) hits.clear();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) throw new HttpError(429, message);
    if (count) hits.set(key, [...recent, now]);
  };
};

export const createApp = ({ store, notifier, config, sync = null, syncState = {}, readQuestion = null, writeQuery = null, readPlan = null, readKind = null, advise = null, fetchSheet = readLinkedSheet, now = () => Date.now() }) => {
  const today = () => dayInZone(now(), config.timeZone);
  const limitSignIn = createLimiter(10, 600000), limitMail = createLimiter(5, 600000), limitJoin = createLimiter(5, 600000);
  // Each question costs money: a limit for one person, and one for everybody together
  const limitSearch = createLimiter(60, 600000, "That is a lot of searches. Try again in a few minutes.");
  const limitAsk = createLimiter(20, 600000, "That is a lot of questions. Try again in a few minutes."), limitAskAll = createLimiter(config.askDailyLimit ?? 300, 86400000, "The calendar has answered its limit of questions for today. Everything else still works.");
  const limitPlan = createLimiter(8, 600000, "That is a lot of plans. Try again in a few minutes, or use the template."), limitPlanAll = createLimiter(config.planDailyLimit ?? 100, 86400000, "The calendar has read its limit of plans for today. Files made from the template still work.");
  const limitAdvice = createLimiter(20, 600000, "That is a lot of suggestions. Try again in a few minutes.");
  const alertSoon = () => notifier.run().catch((e) => console.error("Alerts failed:", e.message));
  const changed = () => { store.overlaps(config.windowDays); alertSoon(); };
  const districtName = (code) => store.one("SELECT name FROM districts WHERE code = ?", code)?.name || code;
  const requireOrg = (org) => { if (!org) throw new HttpError(401, "Sign in first"); return org; };
  const districtExists = (code) => Boolean(store.one("SELECT 1 FROM districts WHERE code = ?", code));
  const openOverlap = (o) => ({ key: o.key, type: o.type, reason: o.reason, gap: o.gap, start: o.start, end: o.end, districts: o.districts, a: o.a.id, b: o.b.id, decision: o.decision, note: o.note, decidedBy: o.decidedBy, joint: o.joint, talking: o.talking, settled: o.settled, open: o.open, waiting: o.waiting });
  const orgName = (id) => store.one("SELECT name FROM orgs WHERE id = ?", id)?.name;

  const readEmail = (address) => {
    const email = String(address ?? "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) throw new HttpError(400, "Enter a valid email address");
    return email;
  };
  const readPassword = (password, about) => {
    const problem = passwordProblem(String(password ?? ""), about);
    if (problem) throw new HttpError(400, problem);
    return String(password);
  };
  /** Sends the link that confirms an organisation's own address. Joining does not wait for it, and it can be sent again. */
  const askToConfirm = async (account, shared = false) => {
    const topic = orgTopic(account.id);
    if (!notifier.enabled || !account.email || account.confirmed) return;
    const sending = notifier.subscribe(account.email, topic);
    store.run("UPDATE subscribers SET shared = ? WHERE district = ? AND email = ?", Number(shared), topic, account.email);
    await sending;
  };
  const laterMail = (work) => work.catch((e) => console.error("Email failed:", e.code || e.message));
  const requireAccount = (org) => store.account(requireOrg(org).id);
  const requireCoordinator = (org) => { if (requireOrg(org).role !== "coordinator") throw new HttpError(403, "Only a coordinator can do this"); return org; };

  /** Asks an address to confirm before it gets any alert. */
  const requestAlerts = async (address, topic, ip) => {
    if (!notifier.enabled) throw new HttpError(503, "Email is not set up on this server. Use the calendar feed instead.");
    limitMail(ip);
    const email = readEmail(address);
    limitMail(email);
    try { await notifier.subscribe(email, topic); } catch (e) { console.error("Confirmation email failed:", e.code || e.message); throw new HttpError(502, "The confirmation email could not be sent. Try again later."); }
    return email;
  };

  const metrics = () => {
    store.overlaps(config.windowDays); // flags anything new first, for example after seeding
    const campaigns = store.campaigns().filter((c) => c.status !== "cancelled");
    const partner = campaigns.filter((c) => c.source !== "HCM");
    const flagged = store.all("SELECT * FROM overlaps");
    const rounds = store.rounds(today());
    const agreedAt = (key) => rounds.filter((r) => key.split("|").every((id) => r.accepted.some((m) => m.campaignId === id))).map((r) => r.agreedAt);
    // Acted on: "no problem" recorded, a joint round, or a campaign moved or cancelled, before the second one began.
    // Agreeing that dates must change is not enough: it counts once they do
    const acted = flagged.filter((r) => [r.decision === "dismissed" ? r.decided_at : null, r.resolved_at, ...agreedAt(r.key)].some((t) => t && dayInZone(t, config.timeZone) < r.start));
    const count = (type) => store.one("SELECT count(*) n FROM events WHERE type = ?", type).n;
    const share = (n, d) => (d ? Math.round((100 * n) / d) : 0);
    return {
      partnersActive: new Set(partner.map((c) => c.orgId)).size, campaigns: campaigns.length,
      outsideHcmPercent: share(partner.length, campaigns.length),
      freshPercent: share(partner.filter((c) => now() - c.updated < FRESH_DAYS * 86400000).length, partner.length), freshDays: FRESH_DAYS,
      overlapsFlagged: flagged.length, overlapsActedBeforeStart: acted.length, jointRounds: rounds.filter((r) => ["agreed", "done"].includes(r.status)).length,
      emailSubscribers: store.one("SELECT count(*) n FROM subscribers WHERE confirmed = 1").n, alertsSent: count("alert_sent"), icsDownloads: count("ics_fetched"), imports: count("import_saved"), questions: count("question_asked"), districtReplies: count("district_reply"), emailUpdates: count("updated_by_email"),
    };
  };

  const limitSheet = createLimiter(12, 600000);
  const checkRoom = (org) => {
    if (store.one("SELECT count(*) n FROM campaigns WHERE org_id = ?", org.id).n > MAX_CAMPAIGNS) throw new HttpError(400, `An organisation can have at most ${MAX_CAMPAIGNS} campaigns`);
  };

  /** Whose earlier dates and report this person may see: the organisation's own, and all for coordinators. */
  const mayReview = (org, c) => Boolean(org) && (org.role === "coordinator" || c.orgId === org.id);
  const movesFor = (org) => {
    const changes = store.dateChanges();
    return (c) => { const moved = mayReview(org, c) && changes.get(c.id); return moved ? { moves: movesView(moved, config.timeZone) } : {}; };
  };
  /** One page about a finished campaign: what was planned, what moved, what was reached, and what the next one should know. */
  const reportOn = (org, id) => {
    const campaigns = store.campaigns(), c = campaigns.find((x) => x.id === id);
    if (!c || !mayReview(org, c)) throw new HttpError(403, "This report is for the organisation and coordinators");
    if (c.end >= today() || c.status === "cancelled") throw new HttpError(409, "There is a report once the campaign has finished");
    const { moves = [] } = movesFor(org)(c), rows = store.allResults().filter((r) => r.campaign_id === c.id), first = rows[0];
    const joined = store.rounds(today()).filter((r) => r.agreedAt && r.status !== "ended" && r.accepted.some((m) => m.campaignId === c.id)).flatMap((r) => r.accepted.filter((m) => m.campaignId !== c.id).map((m) => ({ name: m.campaign.name, org: m.campaign.org })));
    return { id: c.id, first: moves[0]?.from ?? [c.start, c.end], moves, outcome: outcomeOf(rows, campaigns, resultView), cause: first ? resultView(first).cause : null, note: first?.note ?? "", worked: first?.worked ?? "", tip: first ? tipFor(first.cause) : "", joined };
  };

  const saveOne = (org, input, id = null) => {
    if (id) {
      const existing = store.one("SELECT org_id FROM campaigns WHERE id = ?", id);
      if (!existing) throw new HttpError(404, "Campaign not found");
      if (existing.org_id !== org.id) throw new HttpError(403, "Only the organisation that owns a campaign can change it");
    }
    const { errors, value } = validateCampaign(input, districtFinder(store.districts()), today());
    if (errors) throw new HttpError(400, errors.join(". "), { errors });
    let saved;
    try { saved = store.transaction(() => { const r = id ? store.saveCampaign(org.id, value, id) : store.addCampaign(org.id, value); checkRoom(org); return r; }); } catch (e) {
      if (/UNIQUE/.test(e.message)) throw new HttpError(409, "Another of your campaigns already uses this reference");
      throw e;
    }
    store.log(`campaign_${saved.result}`, org.id, { source: value.source });
    changed();
    return saved;
  };

  /* Many campaigns at once: from a file, or from a plan the AI has read. */
  /** Checks each row and finds the campaign it is about, if this organisation already has it. */
  const checkPlan = (org, entries) => {
    const mine = org ? store.campaigns().filter((c) => c.orgId === org.id) : [];
    const rows = checkEntries(entries, districtFinder(store.districts()), today());
    const matches = matchRows(rows.map((r, i) => (r.value && !entries[i].skip ? { ...r.value, asNew: entries[i].asNew } : null)), mine, today());
    return rows.map((r, i) => {
      const match = matches[i], entry = entries[i];
      // What a row does not say stays as it was
      return { ...r, entry, match, value: match ? { ...r.value, ...(text(entry.status) ? {} : { status: match.status }), ...(text(entry.source) && entry.source !== "Imported plan" ? {} : { source: match.source }) } : r.value };
    });
  };
  /** What saving a row would do: add a campaign, change one, or nothing. */
  const actionOf = ({ value, match }) => (!value ? null : !match ? "new" : ["name", "category", "start", "end", "status"].every((k) => match[k] === value[k]) && [...match.districts].sort().join() === [...value.districts].sort().join() ? "same" : "update");
  const summary = (plan) => ({ total: plan.length, valid: plan.filter((r) => r.value).length, errors: plan.filter((r) => r.errors).map(({ line, name, errors }) => ({ line, name, errors })) });
  /** What the person sees before publishing: each row as read, what is missing, and what else is planned there. */
  const planReport = (org, entries) => {
    const find = districtFinder(store.districts()), plan = checkPlan(org, entries);
    const replaced = new Set(plan.flatMap((r) => (r.match ? [r.match.id] : [])));
    const drafts = plan.map((r, i) => (r.value && !r.entry.skip ? { ...r.value, id: `row-${i}`, org: "in this plan" } : null));
    const others = [...store.campaigns().filter((c) => !replaced.has(c.id)), ...drafts.filter(Boolean)];
    const line = (v, max) => String(v ?? "").trim().slice(0, max);
    // `suggestion`, for a clash: the nearest dates that are free
    const report = { ...summary(plan), rows: plan.map(({ line: number, errors = [], value, entry, match }, i) => {
      const asked = (Array.isArray(entry.districts) ? entry.districts : []).map((d) => line(d, 120)).filter(Boolean), known = asked.map(find);
      const over = Boolean(value) && value.end < today();
      const action = actionOf({ value, match });
      return {
        line: number, errors, over, action, was: action === "update" ? { start: match.start, end: match.end } : null,
        entry: {
          name: line(entry.name, 120), category: line(entry.category, 80), start: readDate(entry.start) ?? "", end: readDate(entry.end) ?? "", districts: [...new Set(known.filter((d) => typeof d === "string"))],
          status: STATUSES.includes(line(value?.status ?? entry.status, 20).toLowerCase()) ? line(value?.status ?? entry.status, 20).toLowerCase() : "planned", source: line(entry.source, 60), reference: line(entry.reference, 80), ...(entry.microplan === undefined ? {} : { microplan: line(entry.microplan, 500) }),
        },
        unknown: asked.filter((_, n) => typeof known[n] !== "string"), quote: line(entry.quote, 300), organiser: line(entry.organiser, 80), worked: Array.isArray(entry.worked) ? entry.worked.map((w) => line(w, 20)).slice(0, 5) : [],
        overlaps: drafts[i] && !over && value.status !== "cancelled" ? overlapsWith(drafts[i], others, config.windowDays).filter((o) => o.other.end >= today()).map(({ other, type, reason, districts }) => ({ type, reason, districts, other: { name: other.name, org: other.org, category: other.category, status: other.status, start: other.start, end: other.end } })) : [],
      };
    }) };
    report.rows.forEach((r, i) => { if (r.overlaps.some((o) => o.type === "clash")) r.suggestion = suggestClearDates(drafts[i], others, config.windowDays, addDays(today(), 1)); });
    return report;
  };

  /** Saves the good rows of a checked plan. Returns how many were added and changed, and which campaigns they are. */
  const savePlan = (org, plan) => {
    const counts = { created: 0, updated: 0, unchanged: 0 }, ids = [];
    plan.filter((r) => r.value && !r.entry.skip).forEach(({ value, match }) => {
      const { id, result } = match ? store.saveCampaign(org.id, value, match.id) : store.addCampaign(org.id, value);
      counts[result]++; ids.push(id);
      if (result === "unchanged") store.confirmCampaign(org.id, id); // sending the same row again says it still holds
    });
    checkRoom(org);
    return { counts, ids };
  };

  /* An organisation's own sheet or online calendar, read every day, so that nothing has to be entered twice. */
  const SHEET_MS = 23 * 3600000, FEW = 5, MOST_EVENTS = 200;
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  /**
   * What the events of a calendar say. One that already is a campaign keeps the type and districts it has here, and takes its name and dates from
   * the calendar. A new one is a campaign only once its owner says so (`answers`): a calendar may hold meetings and private events too.
   */
  const readCalendar = (org, file, { skipped = [], answers = null }) => {
    const districts = store.districts(), findDistrict = districtFinder(districts), mine = new Map(store.campaigns().filter((c) => c.orgId === org.id).map((c) => [c.reference, c])), left = new Set(skipped);
    const events = readEvents(file.toString("utf8"), { timeZone: config.timeZone, districts, findDistrict }), entries = [], fresh = [];
    events.forEach((e, i) => {
      const c = mine.get(e.reference), a = answers?.get(e.reference), entry = { line: i + 1, reference: e.reference, name: e.name, start: e.start, end: e.end, quote: e.note, source: "" };
      if (a?.skip) { left.add(e.reference); return; }
      if (a) left.delete(e.reference);
      if (left.has(e.reference)) { if (e.end >= today() && !e.cancelled) fresh.push({ ...entry, category: c?.category ?? e.category, districts: c?.districts ?? e.districts, skip: true }); return; }
      if (c) return entries.push({ ...entry, category: a?.category ?? c.category, districts: a?.districts ?? c.districts, status: e.cancelled ? "cancelled" : a?.status ?? "", quote: "" });
      if (e.end < today() || e.cancelled) return;
      if (a) return entries.push({ ...entry, category: a.category, districts: a.districts, status: a.status, asNew: a.asNew, source: "Online calendar" });
      fresh.push({ ...entry, category: e.category, districts: e.districts, source: "Online calendar", worked: [e.category && "category", e.districts.length && "districts"].filter(Boolean), skip: !e.likely });
    });
    const waiting = fresh.filter((e) => !e.skip);
    return { kind: "calendar", plan: checkPlan(org, entries), fresh, waiting, skipped: events.map((e) => e.reference).filter((r) => left.has(r)), empty: !events.length };
  };
  const readSheet = async (org, url, how = {}) => {
    const file = await fetchSheet(url);
    if (isCalendar(file)) return readCalendar(org, file, how);
    const upload = readUpload(file), tables = upload.sheets?.map((s) => s.rows) ?? (upload.text ? [parseCsv(upload.text)] : []), table = tables.find(isTemplate);
    if (!table) throw new SheetProblem(`The sheet needs these columns in its first row: ${COLUMNS.slice(1, 6).join(", ")}. Our template has them.`);
    const { fatal, entries } = readTable(table, districtFinder(store.districts()));
    if (fatal) throw new SheetProblem(fatal);
    // What was already over before the calendar knew the sheet stays out of it
    return { kind: "sheet", plan: checkPlan(org, entries).map((r) => (r.value && !r.match && r.value.end < today() ? { ...r, entry: { ...r.entry, skip: true } } : r)), waiting: [], skipped: [] };
  };
  /** Publishes what the sheet or calendar says now. Many changes at once may be a mistake in it, so those wait for its owner. */
  const applySheet = async (org, { url, known, note: before = "", kind = "sheet", skipped = [], waiting = 0 }, { sure = false, answers = null } = {}) => {
    const save = (x) => store.saveSheet(org.id, { url, known, kind, skipped, waiting, news: x.note !== before, ...x });
    let plan, read;
    try { read = await readSheet(org, url, { skipped, answers }); plan = read.plan; } catch (e) {
      if (!(e instanceof SheetProblem || e instanceof UnreadableFile)) throw e;
      if (sure) throw new HttpError(400, e.message);
      return save({ state: "problem", note: e.message });
    }
    const changes = plan.filter((r) => !r.entry.skip && ["new", "update"].includes(actionOf(r))).length;
    if (!sure && changes > Math.max(FEW, known.length / 2)) return save({ state: "held", note: `${count(changes, "campaign")} would change at once, so nothing was published. Look at the ${kind}, then publish it.` });
    let saved;
    try { saved = store.transaction(() => savePlan(org, plan)); } catch (e) {
      if (sure || !(e instanceof HttpError)) throw e;
      return save({ state: "problem", note: e.message });
    }
    const { counts: { created, updated }, ids } = saved, bad = plan.filter((r) => r.errors), here = new Map(store.campaigns().map((c) => [c.id, c])), isEvent = read.kind === "calendar", dropped = new Set(read.skipped), news = read.waiting;
    // A row that is gone may be a mistake too. Its campaign stays until its owner cancels it
    const gone = known.filter((id) => !ids.includes(id)).map((id) => here.get(id)).filter((c) => c && canRun(c) && !dropped.has(c.reference)), some = (names) => `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
    const done = [created && `${created} added`, updated && `${updated} changed`].filter(Boolean).join(", ");
    const note = [done ? `${done}. Published.` : `Nothing new in the ${read.kind}.`, news.length && `${count(news.length, "event")} ${news.length === 1 ? "waits" : "wait"} for your answer: ${some(news.map((e) => e.name))}.`,
      bad.length && `${count(bad.length, isEvent ? "event" : "row")} could not be read: ${bad.slice(0, 3).map((r) => `${isEvent ? r.entry.name : `row ${r.line}`}, ${r.errors[0]}`).join("; ")}.`, gone.length && `No longer in the ${read.kind}: ${some(gone.map((c) => c.name))}. Cancel ${gone.length === 1 ? "it" : "them"} here if ${gone.length === 1 ? "it" : "they"} will not take place.`].filter(Boolean).join(" ");
    const look = bad.length || gone.length || news.length;
    save({ kind: read.kind, skipped: read.skipped, waiting: news.length, state: look ? "look" : "ok", known: [...ids, ...gone.map((c) => c.id)], note, news: Boolean(created || updated) || (look > 0 && note !== before) });
    store.log("sheet_read", org.id, { created, updated, errors: bad.length });
    if (created || updated) changed();
  };
  const onSheet = async (org, body) => {
    const old = store.sheet(org.id);
    if (body.action === "remove") { store.dropSheet(org.id); return { ok: true }; }
    limitSheet(org.id);
    if (["read", "publish"].includes(body.action)) {
      if (!old) throw new HttpError(404, "Nothing is linked");
      await applySheet(org, old, { sure: body.action === "publish" });
      alertSoon();
      return { ok: true };
    }
    const url = sheetUrl(body.url) && String(body.url).trim(), skipped = old?.url === url ? old.skipped : [];
    if (!url) throw new HttpError(400, "Use a full link that starts with https://");
    if (body.action === "link") {
      const answers = new Map((Array.isArray(body.rows) ? body.rows.slice(0, MOST_EVENTS) : []).map((r) => [text(r?.reference), { category: text(r?.category), districts: Array.isArray(r?.districts) ? r.districts.map(text) : [], status: text(r?.status), asNew: r?.asNew === true, skip: r?.skip === true }]));
      await applySheet(org, { url, known: old?.known ?? [], skipped }, { sure: true, answers });
      return { ok: true };
    }
    let read;
    try { read = await readSheet(org, url, { skipped }); } catch (e) { if (e instanceof SheetProblem || e instanceof UnreadableFile) throw new HttpError(400, e.message); throw e; }
    if (read.kind === "calendar") {
      const all = [...read.plan.map((r) => r.entry).filter((e) => e.end >= today()), ...read.fresh.sort((x, y) => Boolean(x.skip) - Boolean(y.skip))], shown = all.slice(0, MOST_EVENTS);
      if (!shown.length) throw new HttpError(400, "There are no coming events in this calendar. Repeating events do not count.");
      const report = planReport(org, shown);
      return { ...report, kind: "calendar", more: all.length > shown.length, rows: report.rows.map((r, i) => ({ ...r, on: !shown[i].skip })) };
    }
    if (!read.plan.length) throw new HttpError(400, "There are no campaigns in this sheet yet");
    return { ...planReport(org, read.plan.map((r) => r.entry)), kind: "sheet" };
  };
  /** Runs every hour. Each sheet is read once a day. */
  const readSheets = async () => {
    for (const sheet of store.sheets()) {
      if (Date.now() - sheet.checked < SHEET_MS) continue;
      const org = store.one("SELECT id, name, role FROM orgs WHERE id = ?", sheet.org_id);
      try { await applySheet(org, sheet); } catch (e) { console.error("A linked sheet could not be read:", e.name); } // never the link
    }
  };

  /** A coordinator may ask a partner to change a campaign. The owner changes it or says why it stays; nothing is forced. */
  const onRequest = (org, id, act, body) => {
    const c = store.campaigns().find((x) => x.id === id);
    if (!c) throw new HttpError(404, "Campaign not found");
    const { request, canAsk } = planState(store, today())(c, org), isCoordinator = org.role === "coordinator";
    if (act === "reply") {
      if (c.orgId !== org.id) throw new HttpError(403, "Only the organisation that owns a campaign can reply");
      if (request?.at !== body.at || request.state === "changed") throw new HttpError(409, "This request changed a moment ago. Look at it again.");
      if (!text(body.reason)) throw new HttpError(400, "Say why the dates stay, so the coordinator knows");
      store.keepPlan(id, text(body.reason));
      store.log("change_declined", org.id);
    } else {
      if (!isCoordinator) throw new HttpError(403, "Only a coordinator can ask for a change");
      if (act === "close") {
        if (!request) throw new HttpError(409, "This request is already closed");
        store.closeRequest(id);
        store.log("change_closed", org.id, { state: request.state });
        return { ok: true };
      }
      if (c.source === "HCM") throw new HttpError(409, "This campaign is in HCM. Change it there.");
      if (c.orgId === org.id) throw new HttpError(409, "This is your own campaign");
      if (!canAsk) throw new HttpError(409, "This campaign has started, is over or is cancelled");
      if (body.start !== c.start || body.end !== c.end) throw new HttpError(409, "The dates changed a moment ago. Look at them again.");
      if (!text(body.reason)) throw new HttpError(400, "Say what should change, so the owner knows what to do next");
      store.askChange(c, text(body.reason), org.name);
      store.log("change_asked", org.id);
    }
    alertSoon();
    return { ok: true };
  };

  /** "Still correct", "It has started" or "It has finished". The last two also set the status, once the dates allow it. */
  const confirmOne = (org, id, { status } = {}) => {
    if (status !== undefined) {
      const c = store.campaigns().find((x) => x.id === id);
      if (!c || c.orgId !== org.id) throw new HttpError(403, "Only the organisation that owns a campaign can confirm it");
      const isRight = ["planned", "confirmed"].includes(c.status) && (status === "confirmed" ? c.start <= today() : status === "completed" && c.end < today());
      if (!isRight || !store.setStatus(org.id, id, status)) throw new HttpError(409, "The status of this campaign cannot change that way now");
      store.log("campaign_confirmed", org.id);
      return { ok: true };
    }
    if (!store.confirmCampaign(org.id, id)) throw new HttpError(403, "Only the organisation that owns a campaign can confirm it");
    store.log("campaign_confirmed", org.id);
    return { ok: true };
  };

  /** How a finished campaign went. HCM campaigns keep their results in HCM. */
  const saveResultsOf = (org, id, body) => {
    const c = store.campaigns().find((x) => x.id === id);
    if (!c || c.orgId !== org.id) throw new HttpError(403, "Only the organisation that owns a campaign can add its results");
    if (c.source === "HCM" || c.status === "cancelled" || c.end >= today()) throw new HttpError(409, "Results can be added once a campaign has finished");
    let read;
    try { read = readResults(body, c); } catch (e) { throw new HttpError(400, e.message); }
    store.saveResults(c, read);
    store.log("results_saved", org.id);
    return { ok: true };
  };

  /** What an organisation may learn from others: shared results, once a coordinator has verified it. Coordinators see everything anyway. */
  const learnsFrom = (org) => {
    const all = org ? store.allResults() : [], isVerified = Boolean(org) && !store.unverified().has(org.id);
    return { own: all.filter((r) => org.role === "coordinator" || r.org_id === org.id), others: isVerified && org.role !== "coordinator" ? all.filter((r) => r.org_id !== org.id && r.shared !== PRIVATE) : [] };
  };
  const gapsFor = (org, { own, others }) => gapsOf([...own, ...others], store.campaigns(), (r) => org?.role === "coordinator" || r.org_id === org?.id);
  /** The same for Ask AI. Someone who is not signed in gets only the sums that Insights shows everyone. */
  const learnedBy = (org) => {
    const seen = learnsFrom(org), isCoordinator = org?.role === "coordinator";
    return {
      access: !org ? null : isCoordinator ? "all" : store.unverified().has(org.id) ? "own" : "shared",
      results: joinResults(seen.own.map((r) => ({ ...resultView(r), org: r.org, tip: tipFor(r.cause) })), seen.others.filter(isLesson).map(lessonView), levelOf), gaps: gapsFor(org, seen), totals: totalsOf(store.allResults(), isCoordinator),
    };
  };
  const isLesson = (r) => (r.cause && r.cause !== "none") || r.note || r.worked || r.missed;
  /** "We will cover this": a campaign takes over places that an earlier one missed. Without a campaign, the promise is taken back. */
  const coverGap = (org, key, body) => {
    const { own, others } = learnsFrom(org), gap = [...own, ...others].find((r) => r.key === key && r.missed && !r.closed), campaigns = store.campaigns();
    if (!gap) throw new HttpError(404, "These places are not open any more");
    const now = coverOf(gap, campaigns);
    if (now && now.orgId !== org.id) throw new HttpError(409, `${now.org} already covers this`);
    if (body.campaign === null) { store.coverGap(key, null); return { ok: true }; }
    const c = campaigns.find((x) => x.id === body.campaign);
    if (!c || c.orgId !== org.id) throw new HttpError(403, "Choose one of your own campaigns");
    if (!fitsGap(gap, c) || c.end < today()) throw new HttpError(409, "Choose a campaign of the same type, in the same district, that is not over");
    store.coverGap(key, c.id);
    store.log("gap_covered", org.id);
    return { ok: true };
  };

  const canRun = (c) => ["planned", "confirmed"].includes(c.status) && c.end >= today();
  const text = (v) => String(v ?? "").trim().slice(0, 300);
  const sheetFor = (org) => { const s = store.sheet(org.id); return s && { url: s.url, checked: s.checked, note: s.note, state: s.state, kind: s.kind, waiting: s.waiting }; };

  /** What the chat needs to check a form and to answer it. */
  const inRounds = (rounds) => new Set(rounds.filter((r) => ["proposed", "agreed", "review"].includes(r.status)).flatMap((r) => r.live.map((m) => m.campaignId)));
  const askContext = (body, org) => {
    const campaigns = store.campaigns(), districts = store.districts(), rounds = store.rounds(today());
    return {
      campaigns, districts, orgs: [...new Set(campaigns.map((c) => c.org))], me: org?.name || null, overlaps: withRounds(store.overlaps(config.windowDays), rounds), fixed: inRounds(rounds), today: today(), windowDays: config.windowDays, learned: learnedBy(org), asker: org ?? null, alerts: openEmergencies(org),
      find: districtFinder(districts), nameOf: districtName, here: districtExists(String(body.here ?? "")) ? body.here : null, shown: Array.isArray(body.shown) ? body.shown : [],
    };
  };
  const listOf = (v) => (Array.isArray(v) ? v.slice(-MAX_ENTRIES) : []);
  /** What a special search runs on. It holds only what the person asking can see in the calendar. */
  const searchCopy = (context) => {
    const facts = factsFor(null, []), rounds = store.rounds(today()).filter((r) => r.members.length > 1);
    return copyFor({ ...context, moves: movesFor(context.asker), campaigns: context.campaigns.map((c) => ({ ...c, targets: facts(c).targets })), rounds, replies: store.replies(today()), added: store.addedOn(), orgName: store.orgName });
  };

  /* What HCM's project service adds to a campaign, once it is launched there. */
  const hcmNumber = (c) => (c.source === "HCM" ? c.reference : null);
  /** Everyone sees how many people are to be reached. How far a campaign has come is for its owner, coordinators, and those whose campaigns meet it. */
  const factsFor = (org, overlaps) => {
    const facts = store.facts();
    if (!facts.size) return () => ({});
    const near = new Set(org ? overlaps.filter((o) => o.a.orgId === org.id || o.b.orgId === org.id).flatMap((o) => [o.a.id, o.b.id]) : []);
    return (c) => {
      const f = facts.get(hcmNumber(c));
      if (!f || c.status === "cancelled") return {};
      const mayAsk = org && (org.role === "coordinator" || c.orgId === org.id || near.has(c.id));
      const progress = mayAsk ? Object.entries(f.progress).filter(([, p]) => p.start <= today() && p.end >= today()).map(([district, p]) => ({ district, ...progressOf({ ...p, today: today() }) })) : [];
      return { ...(Object.keys(f.targets).length ? { targets: f.targets } : {}), ...(Object.keys(f.dates).length ? { districtDates: f.dates } : {}), ...(progress.length ? { progress } : {}) };
    };
  };
  /** How many workers and which stores two campaigns share, for the people who decide about them. */
  const sharedFor = (org) => {
    const pairs = org ? store.pairs() : new Map();
    return (o) => {
      const p = pairs.size && (org.role === "coordinator" || [o.a.orgId, o.b.orgId].includes(org.id)) && hcmNumber(o.a) && hcmNumber(o.b) && pairs.get([hcmNumber(o.a), hcmNumber(o.b)].sort().join("|"));
      return p ? { shared: p } : {};
    };
  };

  /* "These dates will not work here", said for a district. */
  const openReply = (r) => ({ id: r.id, campaign: r.campaign.id, district: r.district, by: r.by, reason: r.reason, note: r.note, answer: r.answer, answeredBy: r.answeredBy });
  const saveReply = (who, by, body, district) => {
    const campaign = store.campaigns().find((c) => c.id === body.campaign);
    if (!campaign || campaign.status === "cancelled" || !campaign.districts.includes(district)) throw new HttpError(404, "Choose a campaign in this district");
    if (campaign.start <= today()) throw new HttpError(409, "This campaign has already started. Contact its organisation.");
    if (!Object.hasOwn(REASONS, String(body.reason))) throw new HttpError(400, "Choose a reason");
    if (body.reason === "other" && !text(body.note)) throw new HttpError(400, "Say what the reason is");
    store.saveReply({ campaign, district, who, by, reason: body.reason, note: text(body.note) });
    store.log("district_reply", who.startsWith("org:") ? who.slice(4) : null, { reason: body.reason });
    alertSoon();
    return campaign;
  };
  const answerReply = (org, body) => {
    const r = store.replies(today()).find((x) => x.id === body.id);
    if (!r) throw new HttpError(404, "This is no longer open. The dates may have changed.");
    if (!actsFor(org, r.campaign)) throw new HttpError(403, "Only the organisation that owns the campaign can answer. A coordinator answers for HCM campaigns.");
    if (!text(body.answer)) throw new HttpError(400, "Say why the dates stay, so the district knows");
    store.answerReply(r.id, text(body.answer), org.name);
    alertSoon();
    return { ok: true };
  };

  /* Find workers: workers by the campaigns they were assigned to before. They are HCM's people, so only coordinators see them, and only for a campaign that is in HCM. */
  const isHcm = (c) => c.source === "HCM";
  const mayTell = (org, c) => org?.role === "coordinator" && isHcm(c) && canRun(c) && c.districts.length > 0;
  const toldState = (org, c, messages) => {
    if (!messages || !mayTell(org, c)) return {};
    const list = messages.get(c.id) || [], current = list.filter((m) => m.start === c.start && m.end === c.end);
    return { tell: { count: current.length, at: current.length ? Math.max(...current.map((m) => m.at)) : null, outdated: list.length - current.length } };
  };
  const campaignToTell = (org, id) => {
    if (org.role !== "coordinator") throw new HttpError(403, "Only a coordinator can see workers");
    const c = store.campaigns().find((x) => x.id === id);
    if (!c) throw new HttpError(404, "Campaign not found");
    if (!isHcm(c)) throw new HttpError(409, "Workers are known only for campaigns in HCM");
    if (!mayTell(org, c)) throw new HttpError(409, "This campaign is over, cancelled or has no district yet");
    return c;
  };
  const workersFor = (org, body) => {
    const c = campaignToTell(org, body.campaign), told = new Map((store.messages().get(c.id) || []).map((m) => [m.worker, m]));
    const chosen = store.workKinds(), kind = kindOf(c, chosen), within = WITHIN.includes(body.within) ? body.within : NEARBY, places = store.districts();
    // An address never leaves the server
    const open = ({ email, ...w }) => { const m = told.get(w.id); return { ...w, told: m ? { at: m.at, emailed: Boolean(m.emailed), outdated: m.start !== c.start || m.end !== c.end } : null }; };
    return { kind, canSuggest: !kind && !store.hasSuggestion(typeKey(c)) && maySuggest(c), within, ranges: places.some((d) => d.lat !== null) ? WITHIN : [], ...Object.fromEntries(Object.entries(findWorkers(store.workers(), { campaign: c, kind, chosen, places, within })).map(([k, list]) => [k, list.map(open)])) };
  };
  /** "Other" says nothing that the AI could go by. */
  const maySuggest = (c) => Boolean(readKind) && !typeKey(c).startsWith("campaign:");
  /** The AI works out the kind of work for a new campaign type. It is sent the type and nothing else, once for each type. */
  const suggestKind = async (org, body, ip) => {
    const c = campaignToTell(org, body.campaign), type = typeKey(c);
    if (kindOf(c) || store.hasSuggestion(type) || !maySuggest(c)) return { ok: true };
    limitAsk(ip); limitAskAll("all");
    let raw;
    try { raw = await readKind(c.category); } catch (e) {
      console.error("Kind of work could not be suggested:", e.status || e.name, e.type || "");
      throw new HttpError(502, "The kind of work could not be worked out just now");
    }
    const kind = typeof raw?.kind === "string" && Object.hasOwn(KINDS, raw.kind) ? raw.kind : null;
    store.saveWorkKind(type, kind);
    store.log("work_kind_suggested", org.id, { kind });
    return { ok: true };
  };
  /** Everyone chosen is recorded. Those with an email address get the message too. */
  const tellWorkers = async (org, body) => {
    const c = campaignToTell(org, body.campaign), message = text(body.message), known = new Map(store.workers().map((w) => [w.id, w]));
    const ids = [...new Set(Array.isArray(body.workers) ? body.workers : [])];
    if (!ids.length) throw new HttpError(400, "Choose at least one worker");
    if (ids.some((id) => !known.has(id))) throw new HttpError(400, "One of these workers is no longer on the list. Search again.");
    if (!message) throw new HttpError(400, "Write a message");
    store.saveMessage(c, ids, message, org.name);
    const reachable = notifier.enabled ? ids.map((id) => known.get(id)).filter((w) => w.email) : [];
    const sent = await Promise.all(reachable.map(async (w) => {
      try { await notifier.tellWorker(w, c, message, org.name); store.markEmailed(c.id, w.id); return true; } catch (e) { console.error("Worker email failed:", e.code || e.name); return false; } // never the address
    }));
    const emailed = sent.filter(Boolean).length;
    store.log("workers_told", org.id, { workers: ids.length, emailed });
    return { count: ids.length, emailed, failed: sent.length - emailed };
  };

  /* Emergency alerts: a coordinator warns a whole district at once, until a day it chooses. Only coordinators send, change and end, and only they see how many it reached. */
  const limitEmergency = createLimiter(6, 600000, "That is a lot of alerts. Try again in a few minutes.");
  const readOr400 = (read) => { try { return read(); } catch (e) { throw new HttpError(400, e.message); } };
  /** `onTop`: the notice shows on every page. For coordinators, and for an organisation with a campaign there soon until it closes the notice. Others see it where they look at the district. */
  const openEmergencies = (org) => {
    const list = store.emergencies(today()), isPartner = org?.role === "partner", campaigns = isPartner && list.length ? store.campaigns() : [], closed = isPartner ? store.closedEmergencies(org.id) : new Set();
    return list.map(({ id, kind, title, districts, at, until, workers, emailed, message, by }) => ({
      id, kind, title, districts, at, until, day: dayInZone(at, config.timeZone), onTop: org?.role === "coordinator" || (isPartner && !closed.has(id) && concerns(org.id, campaigns, districts, today())),
      ...(org ? { message, by } : {}), ...(org?.role === "coordinator" ? { workers, emailed } : {}),
    }));
  };
  const reachIn = (districts) => reachOf({ districts, today: today(), workers: store.workers(), campaigns: store.campaigns(), partners: store.partners(), alertEmail: store.alertEmail, followers: store.districtFollowers() });
  /** Ten at a time, so that a large district does not flood the mail server. A failed one does not stop the others. Gives back who got it. */
  const mailAll = async (people, work) => {
    const sent = [];
    for (let i = 0; notifier.enabled && i < people.length; i += 10) sent.push(...(await Promise.all(people.slice(i, i + 10).map((p) => work(p).then(() => p, (e) => { console.error("Emergency email failed:", e.code || e.name); return null; })))).filter(Boolean));
    return sent;
  };
  const openEmergency = (id) => { const e = store.emergencies(today()).find((x) => x.id === id); if (!e) throw new HttpError(404, "This alert has already ended"); return e; };
  /** Who heard about an alert. One that is older than this list falls back on whoever would hear today. */
  const warned = (e) => { const told = store.emergencyTold(e.id); return told.length || !e.emailed ? told : reachIn(e.districts).mail; };
  const isOut = (e) => { if (store.emergencies(today()).some((x) => x.id !== e.id && x.title.toLowerCase() === e.title.toLowerCase() && x.districts.some((d) => e.districts.includes(d)))) throw new HttpError(409, "This alert is already out in one of these districts. End it first, or give the new one another title."); };
  /** Who hears of a change: the people it newly reaches, and those already warned when the message is new. */
  const changeReach = (e, districts) => {
    const told = warned(e), known = new Set(told.map((p) => p.email.toLowerCase())), reach = reachIn(districts);
    return { told, reach, fresh: districts.length > e.districts.length ? reach.mail.filter((p) => !known.has(p.email.toLowerCase())) : [] };
  };
  const sendEmergency = async (org, body) => {
    const e = { ...readOr400(() => readEmergency(body, districtExists, today())), by: requireCoordinator(org).name };
    isOut(e);
    limitEmergency(org.id);
    const reach = reachIn(e.districts), id = store.addEmergency(e);
    if (e.until <= addDays(today(), REMIND_DAYS)) store.remindedOfEmergency(id, e.until); // chosen a moment ago, so no reminder is needed
    const sent = await mailAll(reach.mail, (p) => notifier.tellEmergency(p, e));
    store.tellEmergency(id, sent);
    store.countEmergency(id, reach.workers, sent.length);
    store.log("emergency_sent", org.id, { kind: e.kind, districts: e.districts.length, workers: reach.workers, emailed: sent.length });
    return { id, workers: reach.workers, emailed: sent.length, failed: notifier.enabled ? reach.mail.length - sent.length : 0 };
  };
  const changeEmergency = async (org, id, body) => {
    requireCoordinator(org);
    const e = openEmergency(id), { next, isNew, isWider, isLonger } = readOr400(() => readChange(e, body, districtExists, today()));
    if (!isNew && !isWider && next.until === e.until) throw new HttpError(400, "Nothing has changed yet");
    isOut(next);
    const { told, reach, fresh } = changeReach(e, next.districts), again = isNew && body.tell ? told : [];
    if (fresh.length + again.length) limitEmergency(org.id);
    if (!store.changeEmergency(next)) throw new HttpError(404, "This alert has already ended");
    if (isNew || isWider || isLonger) store.reopenEmergency(id);
    if (next.until !== e.until && next.until <= addDays(today(), REMIND_DAYS)) store.remindedOfEmergency(id, next.until);
    const by = { ...next, by: org.name }, first = await mailAll(fresh, (p) => notifier.tellEmergency(p, by)), second = await mailAll(again, (p) => notifier.tellEmergency(p, by, "update"));
    store.tellEmergency(id, first);
    store.countEmergency(id, reach.workers, e.emailed + first.length);
    store.log("emergency_changed", org.id, { message: isNew, districts: next.districts.length, emailed: first.length + second.length });
    return { emailed: first.length + second.length, failed: notifier.enabled ? fresh.length + again.length - first.length - second.length : 0 };
  };
  const endEmergency = async (org, id, body) => {
    requireCoordinator(org);
    const e = openEmergency(id), told = body.tell ? warned(e) : [];
    if (!store.endEmergency(id)) throw new HttpError(404, "This alert has already ended");
    const emailed = (await mailAll(told, (p) => notifier.tellEmergency(p, { ...e, by: org.name }, "over"))).length;
    store.forgetEmergencies(today());
    store.log("emergency_ended", org.id, { emailed });
    return { emailed };
  };
  /** Hides the notice for one organisation. It still shows where someone looks at the district or plans there. */
  const closeEmergency = (org, id) => {
    if (org.role === "coordinator") throw new HttpError(400, "End the alert instead. A coordinator sees every open alert.");
    store.closeEmergency(openEmergency(id).id, org.id);
    return {};
  };
  const EMERGENCY = { end: endEmergency, change: changeEmergency, close: closeEmergency };

  /** What anyone may see of a joint round. */
  const openRound = (r) => ({
    id: r.id, status: r.status, districts: r.districts, shared: r.shared, start: r.start, end: r.end, replyBy: r.replyBy, late: r.late, note: r.note, lead: orgName(r.lead), createdBy: orgName(r.createdBy), changes: r.changes.map((x) => x.text), blocked: r.blocked, started: r.started, merge: Boolean(r.merge), split: r.split ?? null,
    members: r.members.map((m) => ({ campaign: m.campaignId, answer: m.answer, reason: m.reason, by: m.by, how: m.how, look: r.look.includes(m.campaignId) })),
  });

  /** Runs a change to a joint round, and records the moment it becomes agreed. */
  const changeRound = (org, id, change) => {
    const find = () => store.rounds(today()).find((r) => r.id === id);
    const before = find();
    if (!before) throw new HttpError(404, "Joint round not found");
    if (["ended", "done"].includes(before.status)) throw new HttpError(409, "This joint round is over. Plan a new one from the overlap.");
    store.transaction(() => change(before));
    const after = find();
    if (after.status === "agreed" && (before.status !== "agreed" || !before.agreedAt)) {
      store.run("UPDATE rounds SET agreed_at = ? WHERE id = ?", now(), id);
      store.log("round_agreed", org.id, { campaigns: after.accepted.length });
    }
    alertSoon();
    return { id, status: after.status };
  };
  const agree = (org, round, campaigns) => campaigns.forEach((c) => {
    store.answerRound(round.id, c.id, { answer: "yes", by: org.name, terms: termsOf(round.live.map((m) => m.campaign)) });
    // The others now rely on this campaign too, as it is today
    round.accepted.filter((m) => m.campaignId !== c.id && !m.terms[c.id]).forEach((m) => { m.terms = { ...m.terms, ...termsOf([c]) }; store.run("UPDATE round_members SET terms = ? WHERE round_id = ? AND campaign_id = ?", JSON.stringify(m.terms), round.id, m.campaignId); });
  });
  const checkFree = (rounds, campaign, districts) => {
    const taken = activeRoundOf(rounds, campaign.id, districts);
    if (taken) throw new HttpError(409, `${campaign.name} already has a joint round in ${taken.districts.filter((d) => districts.includes(d)).map(districtName).join(", ")}. Open it to invite another campaign.`);
  };

  const proposeRound = (org, body) => {
    const overlap = store.overlaps(config.windowDays).find((o) => o.key === body.key);
    if (!overlap) throw new HttpError(404, "These campaigns no longer overlap");
    if (overlap.end < today()) throw new HttpError(409, "These campaigns are over");
    const campaigns = [overlap.a, overlap.b];
    if (org.role !== "coordinator" && !campaigns.some((c) => c.orgId === org.id)) throw new HttpError(403, "Only the two organisations or a coordinator can plan a joint round");
    const districts = overlap.districts.filter((d) => Array.isArray(body.districts) && body.districts.includes(d));
    if (!districts.length) throw new HttpError(400, "Choose at least one district");
    const asked = Object.keys(SHARED).filter((k) => Array.isArray(body.shared) && body.shared.includes(k));
    const shared = asked.includes("visit") ? ["visit"] : asked;
    if (!shared.length) throw new HttpError(400, "Choose what is shared");
    const { start, end, replyBy } = body;
    if (!isDay(start) || !isDay(end) || end < start || daysBetween(start, end) > 730) throw new HttpError(400, "Enter the joint dates, with the end on or after the start");
    if (end < today()) throw new HttpError(400, "The joint dates have already passed");
    if (!isDay(replyBy) || replyBy < today()) throw new HttpError(400, "The reply date must be today or later");
    if (![...campaigns.map((c) => c.orgId), org.id].includes(body.lead)) throw new HttpError(400, "Choose who leads");
    const rounds = store.rounds(today());
    campaigns.forEach((c) => checkFree(rounds, c, districts));
    const id = store.transaction(() => {
      const added = store.addRound({ districts, shared, start, end, lead: body.lead, replyBy, note: text(body.note), createdBy: org.id });
      campaigns.forEach((c) => store.answerRound(added, c.id, { answer: "waiting" }));
      store.run("UPDATE overlaps SET decision = NULL, note = NULL, decided_by = NULL, decided_at = NULL WHERE key = ?", overlap.key); // the proposal replaces it
      return added;
    });
    store.log("round_proposed", org.id, { districts: districts.length });
    return changeRound(org, id, (r) => agree(org, r, campaigns.filter((c) => actsFor(org, c))));
  };

  /**
   * Puts two campaigns into one bar. Nothing is changed in either. Whoever may act for both does it at once; otherwise
   * the other organisation is asked first. A third one can join only when the same organisation acts for all of them.
   */
  const advised = new Map(); // by the facts it is about, so that the same question is paid for once
  /** What the AI makes of merging two campaigns. Past results are used only for the people who may see them. */
  const adviceOn = async (org, body, ip) => {
    if (!advise) throw new HttpError(503, "AI suggestions are not set up on this server");
    const all = store.campaigns(), ids = Array.isArray(body.campaigns) ? [...new Set(body.campaigns.map(String))] : [], [a, b] = ids.map((id) => all.find((c) => c.id === id));
    if (ids.length !== 2 || !a || !b) throw new HttpError(400, "Choose two campaigns");
    const mine = (c) => org.role === "coordinator" || actsFor(org, c);
    if (!mine(a) && !mine(b)) throw new HttpError(403, "One of the two campaigns must be yours");
    if (!a.districts.some((d) => b.districts.includes(d))) throw new HttpError(409, "They do not share a district");
    const facts = store.facts(), past = (c) => (mine(c) ? store.pastResults(c.orgId) : []);
    const about = factsAbout(a, b, { campaigns: all, districtName, today: today(), windowDays: config.windowDays, targets: (c) => facts.get(hcmNumber(c))?.targets || {}, sharedStaff: sharedFor(org)({ a, b }).shared?.staff || 0, past });
    const sample = about.facts.some((f) => f.kind === "past") && [a, b].flatMap(past).some((p) => p.sample), key = JSON.stringify(about.facts);
    if (!advised.has(key)) {
      limitAdvice(ip); limitAskAll("all");
      if (advised.size > 300) advised.clear();
      store.log("merge_advice", org.id);
      const answer = advise(about.facts).then((raw) => { const read = readAdvice(raw, about); if (!read) throw new Error("nothing in it could be checked"); return read; });
      advised.set(key, answer);
      answer.catch(() => advised.delete(key));
    }
    try { return { ...(await advised.get(key)), sample }; } catch (e) {
      console.error("No merge suggestion:", e.status || e.name, e.status ? e.type || "" : e.message);
      throw new HttpError(502, "The suggestion could not be written just now");
    }
  };
  const mergeCampaigns = (org, body) => {
    const ids = Array.isArray(body.campaigns) ? [...new Set(body.campaigns.map(String))] : [], known = new Map(store.campaigns().map((c) => [c.id, c])), [a, b] = ids.map((id) => known.get(id));
    if (ids.length !== 2 || !a || !b) throw new HttpError(400, "Choose two campaigns");
    if ([a, b].some((c) => c.status === "cancelled" || c.end < today())) throw new HttpError(409, "A campaign that is over or cancelled cannot be merged");
    if (org.role !== "coordinator" && ![a, b].some((c) => actsFor(org, c))) throw new HttpError(403, "One of the two campaigns must be yours");
    const active = store.rounds(today()).filter((r) => ["proposed", "agreed", "review"].includes(r.status)), roundOf = (c) => active.find((r) => r.live.some((m) => m.campaignId === c.id)), [ra, rb] = [roundOf(a), roundOf(b)];
    if (ra && ra === rb) throw new HttpError(409, ra.status === "proposed" ? "These two are already waiting for approval" : "These two are already merged");
    if (ra && rb) throw new HttpError(409, "Both are already merged with others. Separate one of them first.");
    const overlap = store.overlaps(config.windowDays).find((o) => o.key === [a.id, b.id].sort().join("|"));
    if (!overlap) throw new HttpError(409, a.districts.some((d) => b.districts.includes(d)) ? `They are more than ${config.windowDays} days apart, so one bar would not fit both` : "They do not share a district");
    const into = ra || rb, added = ra ? b : a;
    if (into) {
      if (!into.merge || into.status !== "agreed" || ![...into.live.map((m) => m.campaign), added].every((c) => actsFor(org, c))) throw new HttpError(409, "One of them is already merged, and its other side would have to agree too. Separate it first, then merge again.");
      if (into.live.length >= MAX_IN_ROUND) throw new HttpError(409, `One bar can hold at most ${MAX_IN_ROUND} campaigns`);
      if (!into.districts.some((d) => added.districts.includes(d))) throw new HttpError(409, "All campaigns in one bar must share a district");
      return changeRound(org, into.id, (r) => agree(org, { ...r, live: [...r.live, { campaign: added }] }, [added]));
    }
    const [start, end] = [a.start < b.start ? a.start : b.start, a.end > b.end ? a.end : b.end], lead = [a, b].find((c) => actsFor(org, c)) || a;
    const id = store.transaction(() => {
      const made = store.addRound({ districts: overlap.districts, shared: ["visit"], start, end, lead: lead.orgId, replyBy: addDays(today(), REPLY_DAYS), note: text(body.note), createdBy: org.id, gap: config.windowDays });
      [a, b].forEach((c) => store.answerRound(made, c.id, { answer: "waiting" }));
      store.run("UPDATE overlaps SET decision = NULL, note = NULL, decided_by = NULL, decided_at = NULL WHERE key = ?", overlap.key);
      return made;
    });
    store.log("merge_asked", org.id, { districts: overlap.districts.length });
    return changeRound(org, id, (r) => agree(org, r, [a, b].filter((c) => actsFor(org, c))));
  };

  const answerRound = (org, id, body) => changeRound(org, id, (r) => {
    const mine = r.live.filter((m) => actsFor(org, m.campaign));
    if (!mine.length) throw new HttpError(403, "Only the organisations in this joint round can answer. A coordinator answers for HCM campaigns.");
    if (body.answer === "no") {
      // Two bars instead of one needs no explanation. Turning down another organisation does
      if (!text(body.reason) && !(r.merge && (r.agreedAt || r.createdBy === org.id))) throw new HttpError(400, "Say why, so the others know what to do next");
      // Once it is running, a side can still refuse a change, but not walk away from what it agreed
      if (!r.merge && r.started && !r.blocked && mine.every((m) => m.answer === "yes" && !r.look.includes(m.campaignId))) throw new HttpError(409, "This joint round has started. If your campaign cannot go on, change its dates or cancel it. The others are told.");
      mine.forEach((m) => store.answerRound(id, m.campaignId, { answer: "no", reason: text(body.reason), by: org.name, terms: m.terms }));
    } else if (body.answer === "yes") {
      if (r.blocked) throw new HttpError(409, `${r.changes.map((x) => x.text).join(" ")} Leave this joint round and plan a new one.`);
      agree(org, r, mine.map((m) => m.campaign));
    } else throw new HttpError(400, "Answer yes or no");
    store.log("round_answered", org.id, { answer: body.answer });
  });

  const inviteToRound = (org, id, body) => changeRound(org, id, (r) => {
    if (r.merge) throw new HttpError(409, "Merge the campaigns instead");
    if (org.role !== "coordinator" && !r.accepted.some((m) => m.campaign.orgId === org.id)) throw new HttpError(403, "Only an organisation that has accepted, or a coordinator, can invite others");
    const campaign = store.campaigns().find((c) => c.id === body.campaign);
    if (!campaign || campaign.status === "cancelled" || campaign.end < today()) throw new HttpError(404, "Campaign not found");
    if (r.live.some((m) => m.campaignId === campaign.id)) throw new HttpError(409, "This campaign is already in the joint round");
    if (r.live.length >= MAX_IN_ROUND) throw new HttpError(400, `A joint round can have at most ${MAX_IN_ROUND} campaigns`);
    if (r.districts.some((d) => !campaign.districts.includes(d))) throw new HttpError(400, `${campaign.name} does not cover every district of this joint round`);
    checkFree(store.rounds(today()), campaign, r.districts);
    store.answerRound(id, campaign.id, { answer: "waiting" });
    if (actsFor(org, campaign)) agree(org, { ...r, live: [...r.live, { campaign }] }, [campaign]);
    store.log("round_invited", org.id);
  });

  const routes = {
    "GET /api/bootstrap": ({ org }) => ({
      org: org && { ...org, verified: !store.unverified().has(org.id), email: store.account(org.id).email, confirmed: Boolean(store.account(org.id).confirmed), sheet: sheetFor(org), alertEmail: store.alertEmail(org.id), follows: store.follows(store.alertEmail(org.id)), contact: store.one("SELECT email, confirmed, shared FROM subscribers WHERE district = ? ORDER BY confirmed DESC", orgTopic(org.id)) ?? null }, today: today(), windowDays: config.windowDays, reasons: REASONS, causes: CAUSES.map(([code, label]) => [code, label]), categories: CATEGORIES, statuses: STATUSES, districts: store.districts(), emergencies: openEmergencies(org), emergencyKinds: EMERGENCIES,
      emailEnabled: notifier.enabled, askEnabled: Boolean(readQuestion), adviceEnabled: Boolean(advise), planEnabled: Boolean(readPlan), publicUrl: config.publicUrl, hcm: { live: Boolean(sync), lastSync: syncState.at || null, error: syncState.error || null, hidden: syncState.hidden || 0 },
    }),
    /** The microplan link goes only to its owner, coordinators, and the sides of a joint round that accepted. */
    "GET /api/campaigns": ({ org }) => {
      const links = org ? store.microplans() : new Map();
      const partners = new Set(org ? store.rounds(today()).filter((r) => r.agreedAt && r.status !== "ended" && r.accepted.some((m) => m.campaign.orgId === org.id)).flatMap((r) => r.accepted.map((m) => m.campaignId)) : []);
      const unverified = store.unverified(), answers = planState(store, today()), unsure = new Set(org?.role === "coordinator" && notifier.enabled ? store.partners().filter((p) => p.email && !p.confirmed).map((p) => p.id) : []), hidden = (c) => (org && (org.role === "coordinator" || c.orgId === org.id) ? {} : { reference: undefined }); // an owner's own number is not public
      const messages = org && store.hasWorkers() ? store.messages() : null, all = store.campaigns(), facts = factsFor(org, org ? findOverlaps(all, config.windowDays) : []), moves = movesFor(org);
      const results = org ? store.allResults().filter((r) => org.role === "coordinator" || r.org_id === org.id) : [], learned = (c) => {
        if (!org || (org.role !== "coordinator" && c.orgId !== org.id)) return {};
        const saved = results.filter((r) => r.campaign_id === c.id), lessons = c.status !== "cancelled" && c.end >= today() ? lessonsFor(c, results) : [];
        return { ...(lessons.length ? { lessons } : {}), ...(saved.length ? { results: { rows: saved.map(resultView), cause: saved[0].cause, note: saved[0].note, worked: saved[0].worked, shared: saved[0].shared } } : {}) };
      };
      return { campaigns: all.map((c) => ({ ...c, ...learned(c), ...hidden(c), ...(unverified.has(c.orgId) ? { unverified: true } : {}), ...(unsure.has(c.orgId) ? { unconfirmed: true } : {}), ...answers(c, org), ...facts(c), ...moves(c), ...toldState(org, c, messages), ...(links.has(c.id) && (org.role === "coordinator" || c.orgId === org.id || partners.has(c.id)) ? { microplan: links.get(c.id) } : {}) })) };
    },
    /** Results of earlier campaigns: an organisation's own (coordinators: all), and sums that name nobody. */
    "GET /api/insights": ({ org }) => {
      const all = store.allResults(), isCoordinator = org?.role === "coordinator", { own, others } = learnsFrom(org), byDate = (a, b) => b.month.localeCompare(a.month);
      return { verified: Boolean(org) && !store.unverified().has(org.id), shared: others.filter(isLesson).map(lessonView).sort(byDate), gaps: gapsFor(org, { own, others }).map((g) => ({ ...g, mine: g.mine && !isCoordinator })), weak: WEAK, sample: !all.length ? null : all.every((r) => r.sample) ? "all" : all.some((r) => r.sample) ? "some" : null, totals: totalsOf(all, isCoordinator), results: own.map((r) => ({ ...resultView(r), campaign: r.campaign_id, ...(isCoordinator ? { org: r.org } : {}) })).sort((a, b) => a.percent - b.percent) };
    },
    "GET /api/rounds": () => ({ rounds: store.rounds(today()).filter((r) => r.members.length > 1).map(openRound) }),
    "POST /api/merge/advice": ({ org, body, ip }) => adviceOn(requireOrg(org), body, ip),
    "POST /api/merge": ({ org, body }) => mergeCampaigns(requireOrg(org), body),
    "POST /api/rounds": ({ org, body }) => proposeRound(requireOrg(org), body),
    "GET /api/overlaps": ({ query, org }) => {
      const shared = sharedFor(org);
      const asked = query.get("window");
      const days = asked === null ? config.windowDays : Number(asked);
      if (!Number.isInteger(days) || days < 0 || days > 60) throw new HttpError(400, "window must be 0 to 60 days");
      const saved = new Map(store.all("SELECT * FROM overlaps").map((r) => [r.key, r]));
      return { windowDays: days, overlaps: withRounds(findOverlaps(store.campaigns(), days).map((o) => { const s = saved.get(o.key); return { ...o, decision: s?.decision ?? null, note: s?.note ?? null, decidedBy: s?.decided_by ?? null }; }), store.rounds(today())).map((o) => ({ ...openOverlap(o), ...shared(o) })) };
    },
    "GET /api/metrics": () => metrics(),
    "POST /api/subscriptions/stop": ({ org, body }) => {
      const email = store.alertEmail(requireOrg(org).id);
      if (email && districtExists(body.district)) store.unfollow(email, body.district);
      return { ok: true };
    },
    "POST /api/sheet": ({ org, body }) => onSheet(requireOrg(org), body),
    /** Suggests which campaigns to move so that a month's clashes go away. Changes nothing. */
    "GET /api/untangle": ({ query }) => {
      const rounds = store.rounds(today()), overlaps = withRounds(store.overlaps(config.windowDays), rounds), months = tangledMonths(overlaps, today());
      const asked = query.get("month"), district = query.get("district") || "";
      if (asked && !/^20\d{2}-(0[1-9]|1[0-2])$/.test(asked)) throw new HttpError(400, "month must look like 2027-01");
      if (district && !districtExists(district)) throw new HttpError(404, "Unknown district");
      const fixed = inRounds(rounds);
      const options = { district, today: today(), windowDays: config.windowDays, fixed, settled: new Set(overlaps.filter((o) => o.settled).map((o) => o.key)) }, campaigns = store.campaigns();
      const plan = (month) => untangle(campaigns, { ...options, month });
      // Without a month, the first one in which moving a campaign helps
      for (const month of asked ? [] : months) { const r = plan(month); if (r.moves.length) return { months, ...r }; }
      return { months, ...plan(asked || months[0] || today().slice(0, 7)) };
    },
    "GET /api/replies": () => ({ replies: store.replies(today()).map(openReply) }),
    "POST /api/replies": ({ org, body }) => {
      requireOrg(org);
      if (store.campaigns().some((c) => c.id === body.campaign && c.orgId === org.id)) throw new HttpError(400, "This is your own campaign. Change its dates instead.");
      saveReply(orgTopic(org.id), org.name, body, String(body.district));
      return { ok: true };
    },
    /** How many an alert would reach, before it is sent. No address leaves the server. */
    "POST /api/emergencies/reach": ({ org, body }) => { requireCoordinator(org); const districts = readOr400(() => readDistricts(body, districtExists)), e = body.id ? openEmergency(String(body.id)) : null;
      if (e) { const all = [...new Set([...e.districts, ...districts])], { told, fresh } = changeReach(e, all); return { fresh: fresh.length, told: told.length }; }
      const { mail, ...r } = reachIn(districts); return { ...r, addresses: mail.length }; },
    "POST /api/emergencies": ({ org, body }) => sendEmergency(requireCoordinator(org), body),
    "POST /api/workers/find": ({ org, body }) => workersFor(requireOrg(org), body),
    "POST /api/workers/suggest": ({ org, body, ip }) => suggestKind(requireOrg(org), body, ip),
    "POST /api/workers/tell": ({ org, body }) => tellWorkers(requireOrg(org), body),
    "POST /api/replies/answer": ({ org, body }) => answerReply(requireOrg(org), body),
    "POST /api/replies/remove": ({ org, body }) => { store.dropReply(String(body.id), orgTopic(requireOrg(org).id)); return { ok: true }; },
    "GET /api/template.csv": () => ({ raw: `${COLUMNS.join(",")}\r\nVITA-01,Vitamin A round 1,Vitamin A,${(store.districts().slice(0, 2).map((d) => d.name).join(";") || "District A;District B").replace(/"/g, "")},${addDays(today(), 30)},${addDays(today(), 34)},planned,DHIS2,\r\n`, type: "text/csv", name: "campaigns-template.csv" }),

    "POST /api/check": ({ body }) => {
      const { start, end, category = "Other", id = null } = body;
      const districts = (Array.isArray(body.districts) ? body.districts : []).filter((d) => districtExists(d));
      if (!isDay(start) || !isDay(end) || end < start || daysBetween(start, end) > 730 || !districts.length) return { overlaps: [], suggestion: null };
      const campaigns = store.campaigns();
      const draft = { id, category: String(category), start, end, districts };
      const overlaps = overlapsWith(draft, campaigns, config.windowDays).map(({ other, type, reason, districts }) => ({ type, reason, districts, other: { name: other.name, org: other.org, category: other.category, status: other.status, start: other.start, end: other.end } }));
      const warning = alertWarning(openEmergencies(null), districts, districtName);
      return { ...(warning ? { warning } : {}), overlaps, suggestion: overlaps.length ? suggestClearDates(draft, campaigns, config.windowDays, addDays(today(), 1)) : null };
    },

    /** The AI turns the question into a form. Only the question, earlier questions and district names go to it. */
    "POST /api/ask": async ({ body, ip, org }) => {
      if (!readQuestion) throw new HttpError(503, "Questions are not set up on this server");
      const question = text(body.question);
      if (question.length < 2) throw new HttpError(400, "Type a question");
      if (String(body.question).trim().length > MAX_QUESTION) throw new HttpError(400, `Keep the question under ${MAX_QUESTION} characters`);
      limitAsk(ip); limitAskAll("all");
      const context = askContext(body, org);
      const history = listOf(body.history).map((h) => ({ question: text(h?.question), form: readForm(h?.form, context) }));
      const orgWord = (v) => packed(listOfValues(v).map((x) => (x === context.me ? "me" : x)));
      const named = ({ ids, district, state, organisation, with_organisation, ...c }) => ({ ...c, ...(district || state ? { district: packed([...listOfValues(district).map(districtName), ...listOfValues(state)]) } : {}), ...(organisation ? { organisation: orgWord(organisation) } : {}), ...(with_organisation ? { with_organisation: orgWord(with_organisation) } : {}) });
      const open = openDraft(history.map((h) => h.form)), { districts: codes, kept, ...said } = open || {};
      const adding = open && { ...said, ...(codes ? { districts: codes.map(districtName) } : {}), waiting_for: stepOf(open, context) };
      const asked = { question, today: context.today, districts: context.districts, here: context.here && districtName(context.here), earlier: history.slice(-5).map((h) => ({ question: h.question, form: h.form.checks ? { kind: h.form.kind, checks: h.form.checks.map(named) } : ["add", "created"].includes(h.form.kind) ? { kind: h.form.kind } : h.form.kind === "search" ? { kind: "search", title: h.form.meaning, sql: h.form.sql } : h.form })) };
      let raw, form, found;
      try {
        raw = await readQuestion({ ...asked, adding });
        const unused = (Array.isArray(raw?.not_used) ? raw.not_used : []).filter((x) => isIn(x, question));
        form = readForm({ ...raw, draft: undefined, unused }, { ...context, question, open });
        // No step fits: Claude writes a query instead, and our server runs it
        if (form.kind === "search" || (raw?.kind === "checks" && form.kind === "unclear" && form.missing === "question"))
          ({ form, found } = writeQuery ? await search({ ...asked, isSignedIn: Boolean(org), tables: searchCopy(context), write: (x) => { if (x.tries.length) limitAskAll("all"); return writeQuery(x); } }) : { form: { kind: "unsupported" } });
      } catch (e) {
        if (e instanceof HttpError) throw e;
        console.error("Question could not be read:", e.status || e.name, e.type || ""); // never the question itself
        throw new HttpError(502, "I could not read your question just now. Try again, or use the filters.");
      }
      store.log("question_asked");
      return replyTo(form, { ...context, found }, history.map((h) => h.form));
    },
    /** Answers forms that are already filled in: a suggested question, or a conversation opened again. No AI. */
    "POST /api/ask/run": async ({ body, ip, org }) => {
      const context = askContext(body, org);
      const asked = listOf(body.asked).map((f) => readForm(f, context));
      const forms = listOf(body.forms).map((f) => readForm(f, context)), searches = [...new Set(forms.filter((f) => f.sql).map((f) => f.sql))], results = new Map(), tables = searches.length ? searchCopy(context) : null;
      for (const sql of searches) { limitSearch(ip); results.set(sql, await runQuery(sql, tables)); } // one at a time
      return { replies: forms.map((form, i, all) => {
        // Opened again: a campaign created later in this conversation must not clash with its own draft
        const made = new Set(all.slice(i).filter((f) => f.kind === "created").map((f) => f.id));
        return replyTo(form, { ...context, made, found: results.get(form.sql) }, [...asked, ...all.slice(0, i)]);
      }) };
    },
    /** The Create button in the chat. A typed message never comes here. */
    "POST /api/ask/create": ({ body, org }) => {
      requireOrg(org);
      const context = askContext(body, org), form = readForm(body.form, context);
      if (form.kind !== "add") throw new HttpError(400, "There is no campaign to create");
      const { kept, ...draft } = form.draft;
      if (context.campaigns.some((c) => c.orgId === org.id && c.status !== "cancelled" && c.name === draft.name && c.start === draft.start && c.end === draft.end && [...c.districts].sort().join() === [...(draft.districts || [])].sort().join())) throw new HttpError(409, "You already have this campaign in the calendar.");
      // Something else may have been planned there since the summary was shown
      if (form.change || stepOf(form.draft, context) !== "ready") return replyTo(form, context);
      const { id } = saveOne(org, draft);
      return replyTo({ kind: "created", id }, askContext(body, org));
    },

    "POST /api/join": ({ body, ip }) => {
      limitJoin(ip);
      const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
      if (name.length < 2 || name.includes("@")) throw new HttpError(400, "Enter your organisation's name");
      const email = readEmail(body.email), password = readPassword(body.password, { name, email });
      if (store.one("SELECT 1 FROM orgs WHERE name = ?", name)) throw new HttpError(409, "This organisation has already joined. Sign in, or ask your colleagues for the password.");
      if (store.accountByEmail(email)) throw new HttpError(409, "An organisation already uses this email. Sign in with it instead.");
      const org = store.createOrg(name, "partner", { email, password });
      store.log("org_joined", org.id);
      laterMail(askToConfirm(store.account(org.id)));
      return signIn(email, password);
    },
    "POST /api/login": ({ body, ip }) => {
      // Only wrong codes count, so that an office behind one address is not locked out
      limitSignIn(ip, false);
      const login = String(body.email ?? body.name ?? "").trim(), password = String(body.password ?? body.code ?? "");
      try { return signIn(login, password); } catch (e) { limitSignIn(ip); throw e; }
    },
    /** Says the same whether or not the address is known. It need not be confirmed: using the link proves whose it is. */
    "POST /api/forgot": ({ body, ip }) => {
      if (!notifier.enabled) throw new HttpError(503, "Email is not set up on this server. Ask your state coordinator for a new password.");
      const email = readEmail(body.email);
      limitMail(ip); limitMail(email);
      const account = store.accountByEmail(email);
      if (account) laterMail(notifier.sendReset(account, store.createReset(account.id)));
      return { ok: true };
    },
    "POST /api/account": async ({ org, body, ip, token }) => {
      const account = requireAccount(org);
      limitSignIn(ip, false);
      if (!store.passwordFits(account.id, String(body.password ?? ""))) { limitSignIn(ip); throw new HttpError(403, "The current password is not right"); }
      const email = body.email ? readEmail(body.email) : account.email, moved = email !== account.email;
      const next = body.next ? readPassword(body.next, { name: account.name, email: email || "" }) : null;
      if (moved && ![undefined, account.id].includes(store.accountByEmail(email)?.id)) throw new HttpError(409, "Another organisation already uses this email");
      if (moved) {
        // Alerts that went to the old address follow to the new one, once it is confirmed
        const before = store.one("SELECT shared FROM subscribers WHERE district = ? AND email = ?", orgTopic(account.id), account.email ?? "");
        store.setEmail(account.id, email);
        if (before) store.run("DELETE FROM subscribers WHERE district = ? AND email = ?", orgTopic(account.id), account.email);
        laterMail(askToConfirm(store.account(account.id), before?.shared));
      }
      if (next) store.setPassword(account.id, next, token);
      return { ok: true };
    },
    "POST /api/account/confirm": async ({ org, ip }) => {
      const account = requireAccount(org);
      if (!notifier.enabled) throw new HttpError(503, "Email is not set up on this server");
      limitMail(ip);
      try { await askToConfirm(account); } catch (e) { console.error("Confirmation email failed:", e.code || e.message); throw new HttpError(502, "The email could not be sent. Try again later."); }
      return { ok: true };
    },
    "GET /api/partners": ({ org }) => { requireCoordinator(org); return { partners: store.partners().map((p) => ({ ...p, confirmed: Boolean(p.confirmed), verified: Boolean(p.verified) })) }; },
    /** For whoever cannot get an email: a new password, shown once to the coordinator. `free` gives up an address that nobody confirmed. */
    "POST /api/partners": ({ org, body }) => {
      requireCoordinator(org);
      const partner = store.partners().find((p) => p.id === body.id);
      if (!partner) throw new HttpError(404, "Organisation not found");
      if (body.action === "free") {
        if (partner.confirmed || !partner.email) throw new HttpError(409, "Only an email that is not confirmed can be removed");
        store.run("DELETE FROM subscribers WHERE district = ? AND email = ?", orgTopic(partner.id), partner.email);
        store.setEmail(partner.id, null);
        store.log("email_freed", org.id, { partner: partner.id });
        return { ok: true };
      }
      if (body.action === "verify" || body.action === "unverify") {
        store.setVerified(partner.id, body.action === "verify");
        store.log(`org_${body.action === "verify" ? "verified" : "unverified"}`, org.id, { partner: partner.id });
        return { ok: true };
      }
      if (body.action !== "reset") throw new HttpError(400, "Choose what to do");
      const password = store.setPassword(partner.id);
      store.log("password_reset", org.id, { partner: partner.id });
      return { password };
    },
    "POST /api/logout": ({ token }) => { if (token) store.signOut(token); return { cookie: "" }; },

    "POST /api/campaigns": ({ org, body }) => saveOne(requireOrg(org), body),
    /** Reads a pasted plan or a file, and saves nothing. Our own template needs no AI. */
    "POST /api/import/read": async ({ org, body, ip }) => {
      let plan;
      try { plan = readUpload(Buffer.from(String(body.file ?? ""), "base64")); } catch (e) { if (e instanceof UnreadableFile) throw new HttpError(400, e.message); throw e; }
      if (!plan.pdf && !plan.sheets && !plan.text.trim()) throw new HttpError(400, "There is no text in this file. If it is a scan, save it as a PDF.");
      const sheets = plan.sheets ?? (plan.text && !plan.isWord ? [{ name: "", rows: tableOf(plan.text) }] : []), table = sheets.map((s) => s.rows).find(isTemplate);
      if (table) {
        const { fatal, entries } = readTable(table, districtFinder(store.districts()));
        if (fatal) throw new HttpError(400, fatal);
        return { by: "template", ...planReport(org, entries) };
      }
      // Another table: we guess what its columns are, and the person checks that. Only Word, PDF and plain text need the AI
      if (body.columns && typeof body.columns === "object") {
        const { fatal, entries } = readChosen(sheets, body.columns, districtFinder(store.districts()));
        if (fatal) throw new HttpError(400, fatal);
        return { by: "columns", ...planReport(org, entries) };
      }
      const described = describeTables(sheets);
      if (described.length) return { by: "table", tables: described.slice(0, 20) };
      if (plan.sheets) throw new HttpError(400, "We found no table in this file. Put one campaign on each row, with a heading above each column, or use our template.");
      if (!readPlan) throw new HttpError(503, "This server reads Excel and CSV files. Copy your campaigns into our template, and try again.");
      const { text } = plan;
      if (text?.length > MAX_PLAN) throw new HttpError(413, "This plan is too long. Send only the part that lists your campaigns.");
      limitPlan(ip); limitPlanAll("all");
      let raw;
      try { raw = await readPlan({ text, pdf: plan.pdf, today: today(), districts: store.districts() }); } catch (e) {
        if (e instanceof PlanTooLong) throw new HttpError(413, e.message);
        console.error("Plan could not be read:", e.status || e.name, e.type || ""); // never the plan itself
        throw new HttpError(502, "Your plan could not be read just now. Try again, or use the template.");
      }
      store.log("plan_read", org?.id);
      const flat = (v) => String(v).replace(/[\s|]+/g, " ").toLowerCase();
      const whole = text && flat(text);
      const entries = raw.campaigns.slice(0, MAX_ROWS).map((c, i) => ({
        line: i + 1, name: c.name, category: c.category, start: c.start, end: c.end, districts: c.districts, status: c.status, source: "Imported plan", organiser: c.organiser, worked: c.worked_out,
        quote: !whole || whole.includes(flat(c.quote).trim()) ? c.quote : null, // shown as the plan's own words, so they must be in it
      }));
      return { by: "ai", more: raw.more, ...planReport(org, entries) };
    },
    /** Checks rows, as CSV in our template or as entries the person has edited. Saves the good ones when asked. */
    "POST /api/import": ({ org, body }) => {
      if (body.save) requireOrg(org);
      let entries = body.rows;
      if (Array.isArray(entries)) {
        if (entries.length > MAX_ROWS || entries.some((r) => !r || typeof r !== "object")) throw new HttpError(400, `At most ${MAX_ROWS} rows at a time`);
      } else {
        const table = readTable(parseCsv(String(body.csv ?? "")), districtFinder(store.districts()));
        if (table.fatal) throw new HttpError(400, table.fatal);
        entries = table.entries;
      }
      if (!body.save) return planReport(org, entries);
      const { report, counts } = store.transaction(() => { const plan = checkPlan(org, entries); return { report: summary(plan), counts: savePlan(org, plan).counts }; });
      store.log("import_saved", org.id, { ...counts, errors: report.errors.length });
      changed();
      return { ...report, ...counts };
    },
    "POST /api/overlaps/decision": ({ org, body }) => {
      requireOrg(org);
      if (!["clash", "dismissed"].includes(body.decision)) throw new HttpError(400, "Unknown decision");
      const overlap = withRounds(store.overlaps(config.windowDays), store.rounds(today())).find((o) => o.key === body.key);
      if (!overlap) throw new HttpError(404, "These campaigns no longer overlap");
      if (org.role !== "coordinator" && ![overlap.a.orgId, overlap.b.orgId].includes(org.id)) throw new HttpError(403, "Only the two organisations or a coordinator can decide this");
      if (!overlap.open && !overlap.decision) throw new HttpError(409, "There is a joint round for these campaigns. Answer or leave it first.");
      store.run("UPDATE overlaps SET decision = ?, note = ?, decided_by = ?, decided_at = ? WHERE key = ?", body.decision, String(body.note ?? "").trim().slice(0, 300), org.name, now(), overlap.key);
      store.log("overlap_decided", org.id, { decision: body.decision });
      alertSoon();
      return { ok: true };
    },
    // An organisation that has confirmed its email follows a district at once. Anyone else gets an email to confirm
    "POST /api/subscriptions": async ({ org, body, ip }) => {
      if (!districtExists(body.district)) throw new HttpError(400, "Choose a district");
      if (org && body.email === undefined) {
        const email = notifier.enabled && store.alertEmail(org.id);
        if (!email) throw new HttpError(409, "Confirm your email first");
        if (!store.follows(email).includes(body.district)) { store.follow(email, body.district); store.log("subscription_confirmed", org.id); alertSoon(); }
        return { ok: true, email };
      }
      await requestAlerts(body.email, body.district, ip);
      return { ok: true };
    },
    /** One contact for each organisation. An empty address removes it. */
    "POST /api/contact": async ({ org, body, ip }) => {
      const topic = orgTopic(requireOrg(org).id);
      const email = body.email ? await requestAlerts(body.email, topic, ip) : "";
      store.run("DELETE FROM subscribers WHERE district = ? AND email <> ?", topic, email);
      store.run("UPDATE subscribers SET shared = ? WHERE district = ?", Number(body.shared === true), topic);
      return { ok: true };
    },
    "POST /api/sync": async ({ org }) => {
      requireOrg(org);
      if (!sync) throw new HttpError(409, "This server is not connected to HCM");
      const counts = await sync();
      if (!counts) throw new HttpError(502, "HCM could not be read. The last good copy is still shown.");
      return counts;
    },
  };

  const signIn = (name, code) => {
    const result = store.signIn(name, code);
    if (!result) throw new HttpError(401, "The email, organisation name or password is not right");
    return { org: result.org, cookie: result.token };
  };

  const calendarFeed = (query) => {
    const district = query.get("district"), category = query.get("category");
    if (district && !districtExists(district)) throw new HttpError(404, "Unknown district");
    // An organisation's own campaigns, and those that meet them
    const name = query.get("org"), owner = name && store.one("SELECT id, name FROM orgs WHERE name = ?", name);
    if (name && !owner) throw new HttpError(404, "Unknown organisation");
    const near = owner && new Set(store.campaigns().filter((c) => c.orgId === owner.id).map((c) => c.id)), own = (o) => o.a.orgId === owner?.id || o.b.orgId === owner?.id;
    if (owner) store.overlaps(config.windowDays).filter(own).forEach((o) => { near.add(o.a.id); near.add(o.b.id); });
    const wanted = (c) => (!near || near.has(c.id)) && (!district || c.districts.includes(district)) && (!category || c.category === category);
    store.log("ics_fetched", null, { district: Boolean(district) });
    return {
      raw: buildIcs({
        title: owner ? `${owner.name} and campaigns nearby` : district ? `Campaigns in ${districtName(district)}` : "Health campaigns", districtName, campaigns: store.campaigns().filter(wanted),
        rounds: store.rounds(today()).filter((r) => r.status === "agreed" && (!district || r.districts.includes(district)) && (!owner || r.accepted.some((m) => m.campaign.orgId === owner.id))),
        // Overlaps only in the feed of a district or an organisation: across everything they would bury the campaigns
        overlaps: district || owner ? withRounds(store.overlaps(config.windowDays), store.rounds(today())).filter((o) => (district ? o.districts.includes(district) && !o.joint.includes(district) : !o.settled) && (!owner || own(o)) && o.decision !== "dismissed" && (wanted(o.a) || wanted(o.b))) : [],
      }),
      type: "text/calendar", name: "campaigns.ics",
    };
  };

  const htmlPage = (title, inner, status = 200, back = "") => ({ raw: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${html(title)}</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><body class="mail"><header class="top"><div class="brand"><a href="/" tabindex="-1" aria-hidden="true"><img src="/icon.svg" alt=""></a><strong><a href="/">Shared campaign calendar</a></strong></div></header><main class="narrow">${back}<h1>${html(title)}</h1>${inner}<p><a href="/">Open the campaign calendar</a></p></main><footer class="powered"><img src="/powered-by-digit.png" alt="Powered by DIGIT" width="589" height="68"></footer></body></html>`, type: "text/html", status });
  const deadLink = () => htmlPage("Link not found", "<p>This link has expired or was already used.</p>", 404);
  const said = (message, kind = "clear") => (message ? `<p class="${kind}" role="status">${html(message)}</p>` : "");
  const answered = (work) => { try { return said(work()); } catch (e) { if (!(e instanceof HttpError)) throw e; return said(e.message, "error"); } };

  /** From the reminder email: an organisation confirms or changes its dates without signing in. */
  const plansPage = (method, token, input) => {
    const s = store.subscriberForLink(token), org = s?.district.startsWith("org:") ? store.one("SELECT id, name, role FROM orgs WHERE id = ?", s.district.slice(4)) : null;
    if (!org) return deadLink();
    const mine = () => store.campaigns().filter((c) => c.orgId === org.id && ["planned", "confirmed"].includes(c.status) && c.end >= today());
    const message = method === "POST" ? answered(() => {
      const c = mine().find((x) => x.id === input.get("campaign"));
      if (!c) throw new HttpError(404, "This campaign can no longer be changed here");
      const start = input.get("start"), end = input.get("end");
      if (input.get("action") !== "move" || (start === c.start && end === c.end)) { confirmOne(org, c.id); store.log("updated_by_email", org.id); return `Thank you. ${c.name} is marked as checked today.`; }
      saveOne(org, { ...c, start, end, moveReason: input.get("reason") }, c.id);
      store.log("updated_by_email", org.id);
      const met = overlapsWith({ ...c, start, end }, store.campaigns(), config.windowDays).filter((o) => o.other.end >= today());
      return `Saved. ${c.name} now runs ${readableRange(start, end)}. ${met.length ? `It meets ${met.slice(0, 3).map((o) => `${o.other.name} (${o.other.org}), ${readableRange(o.other.start, o.other.end)}: ${o.type === "clash" ? "a clash" : "a chance to combine"}`).join("; ")}${met.length > 3 ? `; and ${met.length - 3} more` : ""}.` : "It overlaps nothing."}`;
    }) : "";
    const rows = mine().map((c) => `<li class="card t-${typeOf(c.category)}"><strong>${html(c.name)}</strong><p class="muted">${html(readableRange(c.start, c.end))} · ${html(c.category)} · ${html(c.districts.map(districtName).join(", "))}</p>
      <div class="answers"><form method="post" action="/plans?token=${encodeURIComponent(token)}"><input type="hidden" name="campaign" value="${html(c.id)}"><button class="primary" name="action" value="keep">Still correct</button></form>
      <details><summary>The dates changed</summary><form method="post" action="/plans?token=${encodeURIComponent(token)}"><input type="hidden" name="campaign" value="${html(c.id)}"><div class="two"><label class="field"><span>Start date</span><input type="date" name="start" value="${c.start}" required></label><label class="field"><span>End date</span><input type="date" name="end" value="${c.end}" required></label></div><label class="field"><span>Why? (optional)</span><small class="muted">Only you and coordinators see this.</small><input name="reason" maxlength="200"></label><button name="action" value="move">Save new dates</button></form></details></div></li>`).join("");
    return htmlPage(`Plans of ${org.name}`, `${message}<p>Are these dates still correct? Everyone sees your answer straight away.</p>${rows ? `<ul class="cards">${rows}</ul>` : "<p>There are no plans to check.</p>"}`);
  };

  /** From an alert: a district follower says that dates will not work there. */
  const replyPage = (method, token, input) => {
    const s = token && store.one("SELECT * FROM subscribers WHERE token = ? AND confirmed = 1", token);
    if (!s || !districtExists(s.district)) return deadLink();
    const place = districtName(s.district), who = `sub:${s.id}`;
    const message = method === "POST" ? answered(() => {
      if (input.get("action") === "remove") { store.dropReply(input.get("id") || "", who); return "Taken back."; }
      const c = saveReply(who, null, { campaign: input.get("campaign"), reason: input.get("reason"), note: input.get("note") }, s.district);
      return `Thank you. The planners of ${c.name} are told, and it is shown on the calendar.`;
    }) : "";
    const action = `/reply?token=${encodeURIComponent(token)}`, before = store.replies(today()).filter((r) => r.who === who);
    const ahead = store.campaigns().filter((c) => c.districts.includes(s.district) && c.status !== "cancelled" && c.start > today());
    const options = (list, first) => [`<option value="">${first}</option>`, ...list.map(([v, label]) => `<option value="${html(v)}">${html(label)}</option>`)].join("");
    return htmlPage(`Dates that will not work in ${place}`, `${message}${before.length ? `<h2>What you told us</h2><ul class="cards">${before.map((r) => `<li class="card t-${typeOf(r.campaign.category)}"><strong>${html(r.campaign.name)}</strong><p>${html(REASONS[r.reason])}${r.note ? `. “${html(r.note)}”` : ""}</p>${r.answer ? `<p>${html(r.answeredBy)}: “${html(r.answer)}”</p>` : ""}<form method="post" action="${action}"><input type="hidden" name="id" value="${html(r.id)}"><button name="action" value="remove">Take it back</button></form></li>`).join("")}</ul>` : ""}
      ${ahead.length ? `<form method="post" action="${action}"><label class="field"><span>Campaign</span><select name="campaign" required>${options(ahead.map((c) => [c.id, `${c.name} (${c.org}), ${readableRange(c.start, c.end)}`]), "Choose a campaign")}</select></label><label class="field"><span>Why will the dates not work?</span><select name="reason" required>${options(Object.entries(REASONS), "Choose a reason")}</select></label><label class="field"><span>Note (optional)</span><input name="note" maxlength="300" placeholder="For example: exams until 20 March"><small class="muted">Everyone can see the reason and the note, but not your email address. Leave out names and health details.</small></label><button class="primary">Tell the planners</button></form>` : `<p>No campaign is planned in ${html(place)} after today.</p>`}`);
  };

  /** From "Forgot password?". The link works once, for an hour. */
  const passwordPage = (method, token, input) => {
    const org = store.orgForReset(token);
    if (!org) return deadLink();
    let problem = "";
    if (method === "POST") {
      const password = input.get("password") || "";
      problem = passwordProblem(password, org);
      if (!problem) { store.setPassword(org.id, password); store.confirmEmail(org.id, org.email); alertSoon(); return htmlPage("Password changed", `<p>Sign in to ${html(org.name)} with the new password.</p>`); }
    }
    return htmlPage("Choose a new password", `${said(problem, "error")}<p>For ${html(org.name)}.</p><form method="post" action="/password?token=${encodeURIComponent(token)}"><label class="field"><span>New password</span><small class="muted">At least ${MIN_PASSWORD} characters</small><input type="password" name="password" autocomplete="new-password" minlength="${MIN_PASSWORD}" required></label><button class="primary">Save password</button></form>`);
  };

  /** Links in emails open a page with a button, because mail scanners follow links on their own. */
  const subscriptionPage = (method, token, action) => {
    const s = token && store.one("SELECT * FROM subscribers WHERE token = ?", token);
    const page = htmlPage;
    if (!s) return deadLink();
    const place = html(notifier.topicName(s.district)), account = s.district.startsWith("org:") ? store.account(s.district.slice(4)) : null, own = account?.email === s.email && !s.confirmed;
    if (method === "GET" && own) return page("Confirm your email", `<p>${html(s.email)} for ${place}.</p><form method="post" action="/subscription?token=${encodeURIComponent(token)}&amp;action=confirm"><button class="primary">Confirm</button></form>`);
    if (method === "GET") return page(s.confirmed ? "Stop alerts" : "Confirm alerts", `<p>Campaign alerts for ${place}.</p><form method="post" action="/subscription?token=${encodeURIComponent(token)}&amp;action=${s.confirmed ? "stop" : "confirm"}"><button class="primary">${s.confirmed ? "Stop these emails" : "Send me alerts"}</button></form>`);
    if (action === "stop") { store.run("DELETE FROM subscribers WHERE id = ?", s.id); return page("Alerts stopped", `<p>You will get no more emails about ${place}.</p>`); }
    if (!s.confirmed) { // repeating the request, for example by refreshing, changes nothing
      store.run("UPDATE subscribers SET confirmed = 1 WHERE id = ?", s.id);
      if (own) store.confirmEmail(account.id, s.email);
      store.log("subscription_confirmed");
    }
    const other = own && !store.one("SELECT 1 FROM subscribers WHERE id = ?", s.id);
    alertSoon();
    if (own) return page("Email confirmed", `<p>You can now reset a forgotten password. ${other ? "Alerts still go to the other address you gave." : `We will tell you when a campaign overlaps one of ${place}.`}</p>`);
    return page("Alerts are on", `<p>You will hear about overlaps and upcoming campaigns in ${place}.</p>${districtExists(s.district) ? `<p><a href="/reply?token=${encodeURIComponent(token)}">Will some dates not work there? Tell the planners</a></p>` : ""}`);
  };

  const server = http.createServer(async (req, res) => {
    const reply = (status, body, type = "application/json", headers = {}) => {
      res.writeHead(status, { ...HEADERS, "content-type": `${type}; charset=utf-8`, "cache-control": "no-store", ...headers });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    try {
      const url = new URL(req.url, "http://localhost");
      const method = req.method === "HEAD" ? "GET" : req.method;
      if (method === "GET" && FILES[url.pathname]) {
        const [file, type] = FILES[url.pathname];
        return reply(200, readFileSync(new URL(`./public/${file}`, import.meta.url)), type);
      }
      if (method === "GET" && url.pathname === "/health") return reply(200, '{"ok":true}');
      const token = /(?:^|;\s*)session=([\w-]+)/.exec(req.headers.cookie || "")?.[1];
      const context = { query: url.searchParams, token, org: store.orgForToken(token), ip: (config.trustProxy && req.headers["x-forwarded-for"]?.split(",").pop().trim()) || req.socket.remoteAddress };
      let result;
      if (method === "GET" && url.pathname === "/calendar.ics") result = calendarFeed(url.searchParams);
      else if (method === "GET" && url.pathname === "/about") result = htmlPage("About this calendar", aboutPage({ coordinators: store.coordinators(), contact: config.contact, ai: Boolean(readQuestion || readPlan || advise), email: notifier.enabled, hcm: Boolean(sync) || store.campaigns().some((c) => c.source === "HCM") }));
      else if (method === "GET" && url.pathname === "/connect") result = htmlPage("Connect your system to the calendar", guidePage(config.publicUrl), 200, `<p class="back"><a href="/#tab=import">← Back to Import</a></p>`);
      else if (url.pathname === "/subscription" && ["GET", "POST"].includes(method)) result = subscriptionPage(method, url.searchParams.get("token"), url.searchParams.get("action"));
      else if (["/plans", "/reply", "/password"].includes(url.pathname) && ["GET", "POST"].includes(method)) {
        const input = method === "POST" ? new URLSearchParams(await readBody(req, MAX_BODY)) : null;
        result = ({ "/plans": plansPage, "/reply": replyPage, "/password": passwordPage })[url.pathname](method, url.searchParams.get("token"), input);
      } else {
        const edit = method === "PUT" && /^\/api\/campaigns\/([\w-]+)$/.exec(url.pathname);
        const confirm = method === "POST" && /^\/api\/campaigns\/([\w-]+)\/confirm$/.exec(url.pathname);
        const request = method === "POST" && /^\/api\/campaigns\/([\w-]+)\/request(?:\/(reply|close))?$/.exec(url.pathname);
        const cover = method === "POST" && /^\/api\/gaps\/([\w-]+)\/cover$/.exec(url.pathname);
        const results = method === "POST" && /^\/api\/campaigns\/([\w-]+)\/results$/.exec(url.pathname);
        const report = method === "GET" && /^\/api\/campaigns\/([\w-]+)\/report$/.exec(url.pathname);
        const alarm = method === "POST" && /^\/api\/emergencies\/([\w-]+)\/(end|change|close)$/.exec(url.pathname);
        const onRound = method === "POST" && /^\/api\/rounds\/([\w-]+)\/(answer|invite)$/.exec(url.pathname);
        const route = report ? ({ org }) => reportOn(requireOrg(org), report[1]) : alarm ? ({ org, body }) => EMERGENCY[alarm[2]](requireOrg(org), alarm[1], body) : cover ? ({ org, body }) => coverGap(requireOrg(org), cover[1], body) : results ? ({ org, body }) => saveResultsOf(requireOrg(org), results[1], body) : onRound ? ({ org, body }) => (onRound[2] === "answer" ? answerRound : inviteToRound)(requireOrg(org), onRound[1], body) : request ? ({ org, body }) => onRequest(requireOrg(org), request[1], request[2] || "ask", body) : confirm ? ({ org, body }) => confirmOne(requireOrg(org), confirm[1], body) : edit ? ({ org, body }) => saveOne(requireOrg(org), body, edit[1]) : routes[`${method} ${url.pathname}`];
        if (!route) throw new HttpError(404, "Not found");
        if (method !== "GET") {
          // A JSON content type cannot be sent by another site's form, and the cookie is SameSite=Strict
          if (!/^application\/json/.test(req.headers["content-type"] || "")) throw new HttpError(415, "Send JSON");
          try { context.body = JSON.parse((await readBody(req, url.pathname === "/api/import/read" ? MAX_FILE * 1.4 : MAX_BODY)) || "{}"); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, "The request is not valid JSON"); }
          if (!context.body || typeof context.body !== "object") throw new HttpError(400, "The request is not valid JSON");
        }
        result = await route(context);
      }
      if (result.raw !== undefined) return reply(result.status || 200, result.raw, result.type, result.name ? { "content-disposition": `attachment; filename="${result.name}"` } : {});
      const { cookie, ...body } = result;
      const headers = cookie === undefined ? {} : { "set-cookie": `session=${cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${cookie ? 604800 : 0}${config.publicUrl.startsWith("https:") ? "; Secure" : ""}` };
      return reply(200, JSON.stringify(body), "application/json", headers);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      return reply(e.status || 500, JSON.stringify({ message: e instanceof HttpError ? e.message : "Something went wrong", ...e.extra }));
    }
  });
  server.readSheets = readSheets;
  return server;
};

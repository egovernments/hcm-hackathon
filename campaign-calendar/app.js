import http from "node:http";
import { readFileSync } from "node:fs";
import { MAX_ENTRIES, MAX_QUESTION, readForm, replyTo } from "./lib/ask.js";
import { CATEGORIES, hcmTypeOf } from "./lib/categories.js";
import { COLUMNS, STATUSES, districtFinder, readCampaignCsv, readLink, validateCampaign } from "./lib/csv.js";
import { addDays, dayInZone, daysBetween, isDay } from "./lib/dates.js";
import { HcmRefused } from "./lib/hcm.js";
import { buildIcs } from "./lib/ics.js";
import { orgTopic } from "./lib/notify.js";
import { SHARED, activeRoundOf, actsFor, termsOf, withRounds } from "./lib/rounds.js";
import { findOverlaps, overlapsWith, suggestClearDates } from "./lib/overlaps.js";

const FILES = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/layout.js": ["layout.js", "text/javascript"], "/style.css": ["style.css", "text/css"], "/icon.svg": ["icon.svg", "image/svg+xml"] };
const MAX_BODY = 1024 * 1024;
const FRESH_DAYS = 14;
const MAX_IN_ROUND = 8;
const MAX_CAMPAIGNS = 300; // for each organisation, so one cannot slow the calendar for everyone
const HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
};

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const html = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const readBody = async (req) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "The file is larger than 1 MB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** Slows down guessing and mail flooding. In memory, so it is per server process. */
const createLimiter = (limit, windowMs, message = "Too many attempts. Try again in a few minutes.") => {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (hits.size > 5000) hits.clear();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) throw new HttpError(429, message);
    hits.set(key, [...recent, now]);
  };
};

export const createApp = ({ store, notifier, config, sync = null, syncState = {}, readQuestion = null, createDraft = null, now = () => Date.now() }) => {
  const today = () => dayInZone(now(), config.timeZone);
  const limitSignIn = createLimiter(10, 600000), limitMail = createLimiter(5, 600000), limitJoin = createLimiter(5, 600000);
  // Each question costs money: a limit for one person, and one for everybody together
  const limitAsk = createLimiter(20, 600000, "That is a lot of questions. Try again in a few minutes."), limitAskAll = createLimiter(config.askDailyLimit ?? 300, 86400000, "The calendar has answered its limit of questions for today. Everything else still works.");
  const alertSoon = () => notifier.run().catch((e) => console.error("Alerts failed:", e.message));
  const changed = () => { store.overlaps(config.windowDays); alertSoon(); };
  const districtName = (code) => store.one("SELECT name FROM districts WHERE code = ?", code)?.name || code;
  const requireOrg = (org) => { if (!org) throw new HttpError(401, "Sign in first"); return org; };
  const districtExists = (code) => Boolean(store.one("SELECT 1 FROM districts WHERE code = ?", code));
  const openOverlap = (o) => ({ key: o.key, type: o.type, reason: o.reason, gap: o.gap, start: o.start, end: o.end, districts: o.districts, a: o.a.id, b: o.b.id, decision: o.decision, note: o.note, decidedBy: o.decidedBy, joint: o.joint, talking: o.talking, settled: o.settled, open: o.open });
  const orgName = (id) => store.one("SELECT name FROM orgs WHERE id = ?", id)?.name;

  /** Asks an address to confirm before it gets any alert. */
  const requestAlerts = async (address, topic, ip) => {
    if (!notifier.enabled) throw new HttpError(503, "Email is not set up on this server. Use the calendar feed instead.");
    limitMail(ip);
    const email = String(address ?? "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) throw new HttpError(400, "Enter a valid email address");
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
    // Acted on: a decision, a joint round, or a campaign moved or cancelled, before the second one began
    const acted = flagged.filter((r) => [r.decided_at, r.resolved_at, ...agreedAt(r.key)].some((t) => t && dayInZone(t, config.timeZone) < r.start));
    const count = (type) => store.one("SELECT count(*) n FROM events WHERE type = ?", type).n;
    const share = (n, d) => (d ? Math.round((100 * n) / d) : 0);
    return {
      partnersActive: new Set(partner.map((c) => c.orgId)).size, campaigns: campaigns.length,
      outsideHcmPercent: share(partner.length, campaigns.length),
      freshPercent: share(partner.filter((c) => c.inHcm || now() - c.updated < FRESH_DAYS * 86400000).length, partner.length), freshDays: FRESH_DAYS,
      overlapsFlagged: flagged.length, overlapsActedBeforeStart: acted.length, jointRounds: rounds.filter((r) => ["agreed", "done"].includes(r.status)).length,
      emailSubscribers: store.one("SELECT count(*) n FROM subscribers WHERE confirmed = 1").n, alertsSent: count("alert_sent"), icsDownloads: count("ics_fetched"), imports: count("import_saved"), questions: count("question_asked"),
    };
  };

  const checkRoom = (org) => {
    if (store.one("SELECT count(*) n FROM campaigns WHERE org_id = ?", org.id).n > MAX_CAMPAIGNS) throw new HttpError(400, `An organisation can have at most ${MAX_CAMPAIGNS} campaigns`);
  };

  const saveOne = (org, input, id = null) => {
    if (id) {
      const existing = store.one("SELECT org_id FROM campaigns WHERE id = ?", id);
      if (!existing) throw new HttpError(404, "Campaign not found");
      if (existing.org_id !== org.id) throw new HttpError(403, "Only the organisation that owns a campaign can change it");
      if (sending.has(id)) throw new HttpError(409, "This campaign is being sent to HCM. Try again in a minute.");
      if (store.hcmRequests().get(id)?.reference) {
        // HCM does not hold the microplan link, so the owner can still change that and nothing else
        if (Object.keys(input).join() !== "microplan") throw new HttpError(409, "This campaign is now in HCM. Change it there.");
        const typed = String(input.microplan ?? "").trim(), link = typed && readLink(typed);
        if (link === null) throw new HttpError(400, "Microplan link must be a full address that starts with https://");
        store.run("UPDATE campaigns SET microplan = ? WHERE id = ?", link, id);
        return { id, result: "updated" };
      }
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

  const confirmOne = (org, id) => {
    if (!store.confirmCampaign(org.id, id)) throw new HttpError(403, "Only the organisation that owns a campaign can confirm it");
    store.log("campaign_confirmed", org.id);
    return { ok: true };
  };

  /* A draft in HCM: the owner asks, a coordinator creates it. */
  const sending = new Set(); // so that pressing twice makes one draft
  const hcmProblem = (c) => (!hcmTypeOf(c.category) ? `HCM has no campaign type for ${c.category}.` : c.name.length < 2 ? "HCM needs a longer name." : c.start <= today() ? "HCM needs a start date after today." : c.end <= c.start ? "HCM needs an end date after the start date." : null);
  const canRun = (c) => ["planned", "confirmed"].includes(c.status) && c.end >= today();
  /** What the owner and coordinators see about it. Everyone else sees only the number of a finished one. */
  const hcmState = (org, c, request) => {
    if (!createDraft || !org || c.source === "HCM" || c.inHcm || !canRun(c) || (org.id !== c.orgId && org.role !== "coordinator") || (!request && !hcmTypeOf(c.category))) return {};
    return { hcm: { status: request?.status ?? null, by: request?.by, reason: request?.reason, at: request?.at, problem: hcmProblem(c) } };
  };
  const onHcm = async (org, id, body) => {
    if (!createDraft) throw new HttpError(503, "This server is not connected to HCM");
    const campaign = store.campaigns().find((c) => c.id === id);
    if (!campaign) throw new HttpError(404, "Campaign not found");
    const asked = store.hcmRequests().get(id)?.status === "asked";
    if (campaign.inHcm) throw new HttpError(409, `This campaign is already in HCM: ${campaign.inHcm}`);
    if (sending.has(id)) throw new HttpError(409, "The draft is already being created");
    if (["ask", "withdraw"].includes(body.action)) {
      if (campaign.orgId !== org.id || campaign.source === "HCM") throw new HttpError(403, "Only the organisation that owns a campaign can ask for this");
      if (body.action === "withdraw") { if (asked) store.dropHcmRequest(id); return { ok: true }; }
      if (asked) return { ok: true };
    } else if (["create", "decline"].includes(body.action)) {
      if (org.role !== "coordinator") throw new HttpError(403, "Only a coordinator can answer this");
      if (!asked) throw new HttpError(409, "No one is asking for this any more");
    } else throw new HttpError(400, "Unknown action");
    if (body.action === "decline") {
      if (!text(body.reason)) throw new HttpError(400, "Say why, so the owner knows what to do next");
      store.setHcmRequest(id, "declined", org.name, text(body.reason));
      store.log("hcm_draft_declined", org.id);
      alertSoon();
      return { ok: true };
    }
    const problem = canRun(campaign) ? hcmProblem(campaign) : "This campaign is over or cancelled.";
    if (problem) throw new HttpError(400, problem);
    if (body.action === "ask") {
      store.setHcmRequest(id, "asked", org.name);
      store.log("hcm_draft_asked", org.id);
      alertSoon();
      return { ok: true };
    }
    sending.add(id);
    try {
      const reference = await createDraft(campaign);
      store.joinHcm(id, reference, org.name);
      store.log("hcm_draft_created", org.id);
      changed();
      return { reference };
    } catch (e) {
      if (e instanceof HcmRefused) throw new HttpError(409, e.message);
      console.error("HCM draft failed:", e.message, (e.codes || []).join());
      throw new HttpError(502, "HCM did not answer as expected, so nothing has changed here. Try again in a few minutes. It will not be created twice.");
    } finally { sending.delete(id); }
  };

  const text = (v) => String(v ?? "").trim().slice(0, 300);

  /** What the chat needs to check a form and to answer it. */
  const askContext = (body) => ({
    campaigns: store.campaigns(), overlaps: withRounds(store.overlaps(config.windowDays), store.rounds(today())), today: today(), windowDays: config.windowDays,
    find: districtFinder(store.districts()), nameOf: districtName, here: districtExists(String(body.here ?? "")) ? body.here : null, shown: Array.isArray(body.shown) ? body.shown : [],
  });
  const listOf = (v) => (Array.isArray(v) ? v.slice(-MAX_ENTRIES) : []);

  /** What anyone may see of a joint round. */
  const openRound = (r) => ({
    id: r.id, status: r.status, districts: r.districts, shared: r.shared, start: r.start, end: r.end, replyBy: r.replyBy, late: r.late, note: r.note, lead: orgName(r.lead), createdBy: orgName(r.createdBy), changes: r.changes.map((x) => x.text), blocked: r.blocked, started: r.started,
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

  const answerRound = (org, id, body) => changeRound(org, id, (r) => {
    const mine = r.live.filter((m) => actsFor(org, m.campaign));
    if (!mine.length) throw new HttpError(403, "Only the organisations in this joint round can answer. A coordinator answers for HCM campaigns.");
    if (body.answer === "no") {
      if (!text(body.reason)) throw new HttpError(400, "Say why, so the others know what to do next");
      // Once it is running, a side can still refuse a change, but not walk away from what it agreed
      if (r.started && !r.blocked && mine.every((m) => m.answer === "yes" && !r.look.includes(m.campaignId))) throw new HttpError(409, "This joint round has started. If your campaign cannot go on, change its dates or cancel it. The others are told.");
      mine.forEach((m) => store.answerRound(id, m.campaignId, { answer: "no", reason: text(body.reason), by: org.name, terms: m.terms }));
    } else if (body.answer === "yes") {
      if (r.blocked) throw new HttpError(409, `${r.changes.map((x) => x.text).join(" ")} Leave this joint round and plan a new one.`);
      agree(org, r, mine.map((m) => m.campaign));
    } else throw new HttpError(400, "Answer yes or no");
    store.log("round_answered", org.id, { answer: body.answer });
  });

  const inviteToRound = (org, id, body) => changeRound(org, id, (r) => {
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
      org: org && { ...org, contact: store.one("SELECT email, confirmed FROM subscribers WHERE district = ? ORDER BY confirmed DESC", orgTopic(org.id)) ?? null }, today: today(), windowDays: config.windowDays, categories: CATEGORIES, statuses: STATUSES, districts: store.districts(),
      emailEnabled: notifier.enabled, askEnabled: Boolean(readQuestion), publicUrl: config.publicUrl, hcm: { live: Boolean(sync), lastSync: syncState.at || null, error: syncState.error || null, hidden: syncState.hidden || 0 },
    }),
    /** The microplan link goes only to its owner, coordinators, and the sides of a joint round that accepted. */
    "GET /api/campaigns": ({ org }) => {
      const links = org ? store.microplans() : new Map();
      const partners = new Set(org ? store.rounds(today()).filter((r) => r.agreedAt && r.status !== "ended" && r.accepted.some((m) => m.campaign.orgId === org.id)).flatMap((r) => r.accepted.map((m) => m.campaignId)) : []);
      const requests = store.hcmRequests();
      return { campaigns: store.campaigns().map((c) => ({ ...c, ...hcmState(org, c, requests.get(c.id)), ...(links.has(c.id) && (org.role === "coordinator" || c.orgId === org.id || partners.has(c.id)) ? { microplan: links.get(c.id) } : {}) })) };
    },
    "GET /api/rounds": () => ({ rounds: store.rounds(today()).filter((r) => r.members.length > 1).map(openRound) }),
    "POST /api/rounds": ({ org, body }) => proposeRound(requireOrg(org), body),
    "GET /api/overlaps": ({ query }) => {
      const asked = query.get("window");
      const days = asked === null ? config.windowDays : Number(asked);
      if (!Number.isInteger(days) || days < 0 || days > 60) throw new HttpError(400, "window must be 0 to 60 days");
      const saved = new Map(store.all("SELECT * FROM overlaps").map((r) => [r.key, r]));
      return { windowDays: days, overlaps: withRounds(findOverlaps(store.campaigns(), days).map((o) => { const s = saved.get(o.key); return { ...o, decision: s?.decision ?? null, note: s?.note ?? null, decidedBy: s?.decided_by ?? null }; }), store.rounds(today())).map(openOverlap) };
    },
    "GET /api/metrics": () => metrics(),
    "GET /api/template.csv": () => ({ raw: `${COLUMNS.join(",")}\r\nVITA-01,Vitamin A round 1,Vitamin A,${(store.districts().slice(0, 2).map((d) => d.name).join(";") || "District A;District B").replace(/"/g, "")},${addDays(today(), 30)},${addDays(today(), 34)},planned,DHIS2,\r\n`, type: "text/csv", name: "campaigns-template.csv" }),

    "POST /api/check": ({ body }) => {
      const { start, end, category = "Other", id = null } = body;
      const districts = (Array.isArray(body.districts) ? body.districts : []).filter((d) => districtExists(d));
      if (!isDay(start) || !isDay(end) || end < start || daysBetween(start, end) > 730 || !districts.length) return { overlaps: [], suggestion: null };
      const campaigns = store.campaigns();
      const draft = { id, category: String(category), start, end, districts };
      const overlaps = overlapsWith(draft, campaigns, config.windowDays).map(({ other, type, reason, districts }) => ({ type, reason, districts, other: { name: other.name, org: other.org, start: other.start, end: other.end } }));
      return { overlaps, suggestion: overlaps.length ? suggestClearDates(draft, campaigns, config.windowDays, addDays(today(), 1)) : null };
    },

    /** The AI turns the question into a form. Only the question, earlier questions and district names go to it. */
    "POST /api/ask": async ({ body, ip }) => {
      if (!readQuestion) throw new HttpError(503, "Questions are not set up on this server");
      const question = text(body.question);
      if (question.length < 2) throw new HttpError(400, "Type a question");
      if (String(body.question).trim().length > MAX_QUESTION) throw new HttpError(400, `Keep the question under ${MAX_QUESTION} characters`);
      limitAsk(ip); limitAskAll("all");
      const context = askContext(body);
      const history = listOf(body.history).map((h) => ({ question: text(h?.question), form: readForm(h?.form, context) }));
      const named = ({ ids, district, ...c }) => ({ ...c, ...(district ? { district: districtName(district) } : {}) });
      let raw;
      try {
        raw = await readQuestion({ question, today: context.today, districts: store.districts(), here: context.here && districtName(context.here), earlier: history.slice(-5).map((h) => ({ question: h.question, form: h.form.checks ? { ...h.form, checks: h.form.checks.map(named) } : h.form })) });
      } catch (e) {
        console.error("Question could not be read:", e.status || e.name, e.type || ""); // never the question itself
        throw new HttpError(502, "I could not read your question just now. Try again, or use the filters.");
      }
      store.log("question_asked");
      return replyTo(readForm(raw, context), context, history.map((h) => h.form));
    },
    /** Answers forms that are already filled in: a suggested question, or a conversation opened again. No AI. */
    "POST /api/ask/run": ({ body }) => {
      const context = askContext(body);
      const asked = listOf(body.asked).map((f) => readForm(f, context));
      return { replies: listOf(body.forms).map((f) => readForm(f, context)).map((form, i, all) => replyTo(form, context, [...asked, ...all.slice(0, i)])) };
    },

    "POST /api/join": ({ body, ip }) => {
      limitJoin(ip);
      const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
      if (name.length < 2) throw new HttpError(400, "Enter your organisation's name");
      if (store.one("SELECT 1 FROM orgs WHERE name = ?", name)) throw new HttpError(409, "This organisation has already joined. Sign in with its access code.");
      const org = store.createOrg(name);
      store.log("org_joined", org.id);
      return { code: org.code, ...signIn(name, org.code) };
    },
    "POST /api/login": ({ body, ip }) => { limitSignIn(ip); return signIn(String(body.name ?? "").trim(), String(body.code ?? "").trim()); },
    "POST /api/logout": ({ token }) => { if (token) store.signOut(token); return { cookie: "" }; },

    "POST /api/campaigns": ({ org, body }) => saveOne(requireOrg(org), body),
    "POST /api/import": ({ org, body }) => {
      requireOrg(org);
      const parsed = readCampaignCsv(String(body.csv ?? ""), districtFinder(store.districts()), today());
      if (parsed.fatal) throw new HttpError(400, parsed.fatal);
      const good = parsed.rows.filter((r) => r.value);
      const report = { total: parsed.rows.length, valid: good.length, errors: parsed.rows.filter((r) => r.errors).map(({ line, name, errors }) => ({ line, name, errors })) };
      if (!body.save) return report;
      const counts = { created: 0, updated: 0, unchanged: 0 };
      store.transaction(() => { good.forEach((r) => {
        const { id, result } = store.saveCampaign(org.id, r.value);
        counts[result]++;
        if (result === "unchanged") store.confirmCampaign(org.id, id); // sending the same row again says it still holds
      }); checkRoom(org); });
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
    "POST /api/subscriptions": async ({ body, ip }) => {
      if (!districtExists(body.district)) throw new HttpError(400, "Choose a district");
      await requestAlerts(body.email, body.district, ip);
      return { ok: true };
    },
    /** One contact for each organisation. An empty address removes it. */
    "POST /api/contact": async ({ org, body, ip }) => {
      const topic = orgTopic(requireOrg(org).id);
      const email = body.email ? await requestAlerts(body.email, topic, ip) : "";
      store.run("DELETE FROM subscribers WHERE district = ? AND email <> ?", topic, email);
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
    if (!result) throw new HttpError(401, "The organisation name or access code is not right");
    return { org: result.org, cookie: result.token };
  };

  const calendarFeed = (query) => {
    const district = query.get("district"), category = query.get("category");
    if (district && !districtExists(district)) throw new HttpError(404, "Unknown district");
    const wanted = (c) => (!district || c.districts.includes(district)) && (!category || c.category === category);
    store.log("ics_fetched", null, { district: Boolean(district) });
    return {
      raw: buildIcs({
        title: district ? `Campaigns in ${districtName(district)}` : "Health campaigns", districtName, campaigns: store.campaigns().filter(wanted),
        rounds: store.rounds(today()).filter((r) => r.status === "agreed" && (!district || r.districts.includes(district))),
        // Overlaps only in a district feed: across every district they would bury the campaigns
        overlaps: district ? withRounds(store.overlaps(config.windowDays), store.rounds(today())).filter((o) => o.districts.includes(district) && !o.joint.includes(district) && o.decision !== "dismissed" && (wanted(o.a) || wanted(o.b))) : [],
      }),
      type: "text/calendar", name: "campaigns.ics",
    };
  };

  /** Links in emails open a page with a button, because mail scanners follow links on their own. */
  const subscriptionPage = (method, token, action) => {
    const s = token && store.one("SELECT * FROM subscribers WHERE token = ?", token);
    const page = (title, inner) => ({ raw: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="stylesheet" href="/style.css"><main class="narrow"><h1>${title}</h1>${inner}<p><a href="/">Open the campaign calendar</a></p></main></html>`, type: "text/html" });
    if (!s) return { ...page("Link not found", "<p>This link has expired or was already used.</p>"), status: 404 };
    const place = html(notifier.topicName(s.district));
    if (method === "GET") return page(s.confirmed ? "Stop alerts" : "Confirm alerts", `<p>Campaign alerts for ${place}.</p><form method="post" action="/subscription?token=${encodeURIComponent(token)}&amp;action=${s.confirmed ? "stop" : "confirm"}"><button class="primary">${s.confirmed ? "Stop these emails" : "Send me alerts"}</button></form>`);
    if (action === "stop") { store.run("DELETE FROM subscribers WHERE id = ?", s.id); return page("Alerts stopped", `<p>You will get no more emails about ${place}.</p>`); }
    if (!s.confirmed) { // repeating the request, for example by refreshing, changes nothing
      store.run("UPDATE subscribers SET confirmed = 1 WHERE id = ?", s.id);
      store.log("subscription_confirmed");
    }
    alertSoon();
    return page("Alerts are on", `<p>You will hear about overlaps and upcoming campaigns in ${place}.</p>`);
  };

  return http.createServer(async (req, res) => {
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
      else if (url.pathname === "/subscription" && ["GET", "POST"].includes(method)) result = subscriptionPage(method, url.searchParams.get("token"), url.searchParams.get("action"));
      else {
        const edit = method === "PUT" && /^\/api\/campaigns\/([\w-]+)$/.exec(url.pathname);
        const confirm = method === "POST" && /^\/api\/campaigns\/([\w-]+)\/confirm$/.exec(url.pathname);
        const hcm = method === "POST" && /^\/api\/campaigns\/([\w-]+)\/hcm$/.exec(url.pathname);
        const onRound = method === "POST" && /^\/api\/rounds\/([\w-]+)\/(answer|invite)$/.exec(url.pathname);
        const route = onRound ? ({ org, body }) => (onRound[2] === "answer" ? answerRound : inviteToRound)(requireOrg(org), onRound[1], body) : hcm ? ({ org, body }) => onHcm(requireOrg(org), hcm[1], body) : confirm ? ({ org }) => confirmOne(requireOrg(org), confirm[1]) : edit ? ({ org, body }) => saveOne(requireOrg(org), body, edit[1]) : routes[`${method} ${url.pathname}`];
        if (!route) throw new HttpError(404, "Not found");
        if (method !== "GET") {
          // A JSON content type cannot be sent by another site's form, and the cookie is SameSite=Strict
          if (!/^application\/json/.test(req.headers["content-type"] || "")) throw new HttpError(415, "Send JSON");
          try { context.body = JSON.parse((await readBody(req)) || "{}"); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, "The request is not valid JSON"); }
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
};

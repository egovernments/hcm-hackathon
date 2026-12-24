// In-browser mock of the FieldWatch engine API: the HCM-style calls under
// /fieldwatch (always POST, RequestInfo in, ResponseInfo out, Errors with
// a code), as the API reference in the engine design site defines them.
// It keeps the rules the engine sets: allowed moves, required fields, the
// error codes and their order, rowVersion conflicts, timers, escalation,
// rule versions. State lives in memory, so a page reload starts the demo
// day again; the chosen demo user stays for the browser tab.
//
// Two profiles (VITE_MOCK_PROFILE):
//   full   the engine's calls with extra fields the dashboard proposes
//          (names, read-only reasons, the comment check), plus calls only
//          the mock has: areas, replay clock, brief, demo users, rule
//          drafts from a sentence. Emails and suggested rule drafts too, and
//          groups of flags (groups.js), which the engine has on a branch.
//   engine only the engine's calls, with exactly the contract's fields,
//          and the whole day already processed. The mock-only calls get
//          Spring's 404 without a code, which the dashboard reads as "not
//          built yet" (demo users stay, for the sign-in cards).

import { ApiError } from "../services/errors.js";
import {
  AREAS, AREA_NAMES, CAMPAIGN, CAMPAIGNS, DAY, DAYS_BACK, DAY_END, DAY_PLUS_2, DAY_START, DEMO_START, FLAG_SCRIPT, MORNING_AFTER, OFFSET_MIN,
  ROLE_LABEL, RULES, SIGNALS, USERS, at, supervisorOf, workerName,
} from "./seed.js";
import { GROUP_FLAGS } from "./groupFlags.js";
import { decideGroup, formGroups, searchGroups } from "./groups.js";
import { newAnalyses, searchAnalyses, startAnalysis } from "./analysis.js";
import { daysMoved } from "./days.js";
import { dayAdvice, decideLearned, newLearning, searchLearning, startLearning } from "./learning.js";
import { ACTORS, METRIC_LABELS, ROLES, RULE_INFO } from "../utils/constants.js";
import { plural } from "../utils/format.js";
import { REPORTED_TEXT } from "../utils/rights.js";

const ENGINE = import.meta.env.VITE_MOCK_PROFILE === "engine";
const TENANT = "demo";

const MIN = 60_000;
const HOUR = 60 * MIN;
const LATENCY_MS = 120;
const SESSION_KEY = "fw_mock_session";
const WAIT = { high: 30 * MIN, medium: 4 * HOUR, low: null };
const MAX_LEVEL = { high: 2, medium: 2, low: 1 }; // reported once, to both levels above the field
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
const mostUrgent = (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (a.ackDue ?? Infinity) - (b.ackDue ?? Infinity) || a.id - b.id;
const isOverdue = (f) => !FINAL.has(f.status) && Boolean((f.ackDue && db.now > f.ackDue) || (f.closeDue && db.now > f.closeDue));
const FINAL = new Set(["CLOSED", "DISMISSED"]);
const CONFIRMED = new Set(["VALIDATED", "ACTION", "CLOSED"]);
const STATUSES = ["NEW", "IN_REVIEW", "VALIDATED", "ACTION", "CLOSED", "DISMISSED"];
const REASONS = ["BULK_ENTRY", "GPS_ERROR", "APPROVED_HOURS", "SHARED_DEVICE", "AREA_CHANGED", "THRESHOLD_TOO_STRICT", "OTHER"];
const THRESHOLD_REASONS = new Set(["THRESHOLD_TOO_STRICT", "BULK_ENTRY", "GPS_ERROR"]);
const VERDICTS = new Set(["reused", "doesnt_fit", "too_vague"]);
// A person is marked on the scoreboard when at least MIN_WARNED of their
// dismissals got a comment warning and they saved FLAG_SHARE or more anyway.
const MIN_WARNED = 5;
const FLAG_SHARE = 0.5;
// The engine design asks for 5 dismissals before a suggestion. The demo day is
// short, so the mock asks for 2; the real engine should keep 5.
const SUGGESTION_MIN_DISMISSALS = 2;
const RULE_ACTIONS = { ACTIVATE: ["DRAFT", "PAUSED"], PAUSE: ["ACTIVE"], REJECT: ["DRAFT"] };

const MOVES = {
  START_REVIEW: { from: ["NEW"], to: "IN_REVIEW", requires: [] },
  CONFIRM: { from: ["IN_REVIEW"], to: "VALIDATED", requires: ["context.finding"] },
  RECORD_ACTION: { from: ["VALIDATED"], to: "ACTION", requires: ["context.action_type"] },
  CLOSE: { from: ["ACTION"], to: "CLOSED", requires: ["context.outcome"] },
  DISMISS: { from: ["NEW", "IN_REVIEW", "VALIDATED"], to: "DISMISSED", requires: ["workflow.reasonCode"] },
};
const CONTEXT_RULES = {
  contact_made: { enum: ["NONE", "CALL", "VISIT"] },
  finding: { maxLength: 500 },
  action_type: { enum: ["CALL", "VISIT", "RETRAIN", "STOCK_RECOUNT", "DATA_FIX", "OTHER"] },
  action_due: { date: true },
  outcome: { maxLength: 500 },
  linked_flag_ids: { ids: true },
};

// ---------------------------------------------------------------- helpers

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const INVALID = "Check the marked fields.";
const MISSING = "Fill in the missing fields first.";
const fail = (status, code, message, extra = {}) => {
  throw new ApiError(status, { code, message, fields: [], ...extra });
};
/** Spring's answer for a path the engine does not have: 404 with no `code`. */
const springNotFound = (path) => {
  throw new ApiError(404, { timestamp: new Date().toISOString(), status: 404, error: "Not Found", path });
};
const notFound = (what = "Flag") => fail(400, "NON_EXISTENT_ENTITY", `${what} not found.`);
/** Epoch ms to a UTC instant, for evidence (its keys and values keep the engine's old form). */
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z"));
/** "10:38" in campaign time, for sentences. */
const localTime = (ms) => new Date(ms + OFFSET_MIN * MIN).toISOString().slice(11, 16);
const hourOf = (ms) => new Date(ms + OFFSET_MIN * MIN).getUTCHours();
const hashOf = (text) => [...text].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
/** One condition: { metric, op: GT | GTE, limit }. */
const fires = (measured, cond) => (cond.op === "GTE" ? measured >= cond.limit : measured > cond.limit);
/** A flag's measured value is its rule's first condition; the mock treats the others as met. */
const firesRule = (measured, rule) => Boolean(rule?.when?.length) && fires(measured, rule.when[0]);
const median = (values) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return +(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2).toFixed(1);
};
const ratio = (a, b) => (b ? +(a / b).toFixed(3) : null);
// As in the engine: dismissalRate is dismissed / (confirmed + dismissed).
// Flags not yet confirmed or dismissed are left out, so the rate is null
// until one is decided. A confirmed flag that is not closed is also open.
function decided(flags) {
  const confirmed = flags.filter((f) => CONFIRMED.has(f.status)).length;
  const dismissed = flags.filter((f) => f.status === "DISMISSED").length;
  return { confirmed, dismissed, dismissalRate: ratio(dismissed, confirmed + dismissed) };
}
const blank = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

// ------------------------------------------------------------------ state

let db; // the day of the campaign this tab has open: see openDay
const days = new Map(); // campaign ID: its db
const listeners = new Set();

function buildRules() {
  return new Map(
    RULES.map((r) => {
      // eslint-disable-next-line no-unused-vars
      const { enabled, check, unit, nearMisses, ...body } = clone(r);
      const version = {
        ...body, tenantId: TENANT, status: enabled ? "ACTIVE" : "PAUSED", proposedBy: "PERSON", basedOnVersion: null,
        decidedBy: null, decidedAt: Date.parse("2026-06-11T12:00:00Z"), createdAt: Date.parse("2026-06-11T12:00:00Z"),
        decisionComments: null, nearMisses,
      };
      return [r.id, { id: r.id, versions: [version] }];
    }),
  );
}

/** The version of a rule that runs now, or that is switched off. */
const currentOf = (ruleId) => db.rules.get(ruleId)?.versions.find((v) => v.status === "ACTIVE" || v.status === "PAUSED");
const newestOf = (ruleId) => Math.max(...db.rules.get(ruleId).versions.map((v) => v.version));

function newFlag(def) {
  return {
    id: def.id, def, ruleId: def.rule, workerRef: def.worker, areaPath: def.area, day: DAY, measured: def.measured,
    eventAt: at(def.event), detectedAt: at(def.detected),
    released: false, suppressed: false, status: "NEW", level: 1, rowVersion: 1, context: {}, trail: [],
    ackDue: null, closeDue: null, escNext: null, closeEscalated: false, closedAt: null, reviewedAt: null,
    emailAt: null, emailed: false, applied: new Set(), commentChecks: [], group: null, takenOut: false,
    aiSample: def.id === 1004 && !ENGINE,
  };
}

/** An earlier round has fewer flags, and no groups. */
const flagsOf = (campaignId) => (campaignId === CAMPAIGN.id ? [...FLAG_SCRIPT, ...(ENGINE ? [] : GROUP_FLAGS)] : FLAG_SCRIPT.filter((def) => def.id % 3));

function createDb(startAt) {
  const { id } = campaign();
  db = {
    now: DAY_START,
    replay: { state: startAt >= DAY_END ? "FINISHED" : "PAUSED", speed: 60 },
    rules: buildRules(),
    flags: new Map(flagsOf(id).map((def) => [def.id, newFlag(def)])),
    groups: new Map(),
    changed: new Map(),
    learning: newLearning(),
    analyses: newAnalyses(),
  };
  days.set(id, db);
  advanceTo(startAt);
  db.changed.clear();
}

/** Each campaign has a day of its own. The full profile starts mid-morning so the replay has something to release. */
function openDay() {
  const { id } = campaign();
  if (days.has(id)) db = days.get(id);
  else if (id !== CAMPAIGN.id) createDb(MORNING_AFTER);
  else createDb(ENGINE ? DAY_END : DEMO_START);
}

// ------------------------------------------------------- campaign clock

function advanceTo(target) {
  while (db.now + MIN <= target) {
    db.now += MIN;
    processMinute(db.now);
  }
  db.now = Math.max(db.now, target);
}

function markChanged(f, change) {
  const prev = db.changed.get(f.id);
  if (!prev || change === "created") db.changed.set(f.id, change);
}

function processMinute(m) {
  let raised = false;
  for (const f of db.flags.values()) {
    if (f.released || f.suppressed || f.detectedAt > m) continue;
    release(f);
    raised ||= f.released;
  }
  if (raised && !ENGINE) formGroups(db, m);
  for (const f of db.flags.values()) {
    if (!f.released) continue;
    // Digest emails for medium and low flags (not built in the engine yet).
    if (!ENGINE && f.emailAt && !f.emailed && m >= f.emailAt) {
      f.emailed = true;
      if (!FINAL.has(f.status)) {
        const digest = f.severity === "low" ? "end-of-day digest" : "hourly digest";
        const action = f.def.email_fails ? "EMAIL_FAILED" : "EMAIL_SENT";
        const comments = f.def.email_fails
          ? `The ${digest} to the field supervisor failed after retries at 1, 5 and 15 minutes.`
          : `Included in the ${digest} to the field supervisor.`;
        f.trail.push({ at: f.emailAt, actor: "dispatcher", action, comments });
        markChanged(f, "updated");
      }
    }
    // Simulated supervisor steps.
    f.def.actions.forEach((step, index) => {
      if (f.applied.has(index) || at(step.at) > m) return;
      f.applied.add(index);
      const user = USERS.find((u) => u.userId === step.by);
      try {
        doTransition(f, user, { action: step.action, comments: step.note, reasonCode: step.reason_code, context: step.context, commentCheck: step.comment_check }, at(step.at), true);
      } catch {
        // A real user moved the flag first; the simulated step no longer applies.
      }
    });
    // Escalation as the engine's FindingStore.escalate does it.
    if (FINAL.has(f.status)) continue;
    const max = MAX_LEVEL[f.severity];
    if (f.status === "NEW" && f.escNext && m >= f.escNext && f.level < max) {
      const due = f.escNext;
      escalate(f, due, `Nobody started review within ${f.severity === "high" ? "30 minutes" : "4 hours"}`);
      // The engine restarts the review timer at each level, also at the last one.
      f.ackDue = due + WAIT[f.severity];
      f.escNext = f.level < max ? f.ackDue : null;
    }
    // A missed close deadline raises a flag under review only to the district supervisor, never higher.
    if (!f.closeEscalated && f.status !== "NEW" && f.closeDue && m >= f.closeDue && f.level < 2) {
      f.closeEscalated = true;
      escalate(f, f.closeDue, "Not closed by its deadline");
    }
  }
}

function release(f) {
  const rule = currentOf(f.ruleId);
  if (!rule || rule.status !== "ACTIVE" || !firesRule(f.measured, rule)) {
    f.suppressed = true; // the rule that runs now does not raise it
    return;
  }
  f.released = true;
  f.ruleVersion = rule.version;
  f.ruleParams = clone(rule.params);
  f.title = rule.title;
  f.threshold = rule.when[0].limit;
  f.severity = rule.severity;
  const t = f.detectedAt;
  f.ackDue = WAIT[f.severity] ? t + WAIT[f.severity] : null;
  f.closeDue = f.severity === "high" ? t + 4 * HOUR : f.severity === "medium" ? DAY_PLUS_2 : null;
  f.escNext = f.ackDue;
  f.trail.push({ at: t, actor: "engine", action: "CREATED", toStatus: "NEW" });
  if (ENGINE) {
    // The engine writes an outbox row; no dispatcher sends it yet.
  } else if (f.severity === "high") {
    f.trail.push({ at: t, actor: "dispatcher", action: "EMAIL_SENT", comments: "Emailed the field supervisor at once." });
  } else {
    // Hourly digest on the next full hour of campaign time; low flags at 20:00.
    const offset = OFFSET_MIN * MIN;
    f.emailAt = f.severity === "medium" ? Math.ceil((t + offset + 1) / HOUR) * HOUR - offset : at("20:00");
  }
  markChanged(f, "created");
}

function escalate(f, time, why) {
  f.level += 1;
  f.trail.push({ at: time, actor: "engine", action: "ESCALATED", comments: `${why}. Reported to the district supervisor and the campaign manager.` });
  if (!ENGINE) f.trail.push({ at: time, actor: "dispatcher", action: "EMAIL_SENT", comments: "Emailed the district supervisor and the campaign manager." });
  markChanged(f, "escalated");
}

function tick() {
  openDay();
  if (ENGINE || db.replay.state !== "RUNNING") return;
  const target = Math.min(db.now + db.replay.speed * 1000, DAY_END);
  advanceTo(target);
  if (db.now >= DAY_END) db.replay.state = "FINISHED";
  flush();
}

function flush() {
  const user = currentUser();
  for (const [id, change] of db.changed) {
    const f = db.flags.get(id);
    if (user && canSee(user, f)) emit({ type: "flag", data: { id, change, status: f.status, rowVersion: f.rowVersion } });
  }
  db.changed.clear();
  if (!ENGINE) emit({ type: "clock", data: replayState() });
}

function emit(message) {
  const event = daysMoved(message, -daysBack());
  for (const fn of listeners) {
    try {
      fn(event);
    } catch (e) {
      console.error(e);
    }
  }
}

/** Live updates, the mock's stand-in for POST /fieldwatch/flag/v1/_stream. Returns an unsubscribe function. */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------------------------------------------------------------- access

// The engine reads the user from the token. The mock keeps the chosen demo
// user for the browser tab instead, so a reload keeps the session; it does
// not check the token. A login belongs to one campaign: "cm-samuel@CMP-SEED-6",
// or the first one without the "@", as in the engine.
const sessionParts = () => ((typeof sessionStorage !== "undefined" && sessionStorage.getItem(SESSION_KEY)) || "").split("@");
function currentUser() {
  return USERS.find((u) => u.userId === sessionParts()[0]) || null;
}
/** The campaign of this login. Every day of data is made for the first campaign's day, and moved back for an earlier one: see mockRequest. */
function campaign() {
  const { campaignNumber: id, campaignName: name, startDate, endDate } = CAMPAIGNS.find((c) => c.running && c.campaignNumber === sessionParts()[1]) || CAMPAIGNS[0];
  return { ...CAMPAIGN, id, name, ...daysMoved({ startDate, endDate }, DAYS_BACK[id]) };
}
const daysBack = () => DAYS_BACK[campaign().id] ?? 0;
function requireUser() {
  const user = currentUser();
  if (!user) fail(401, "InvalidAccessTokenException", "Log in first.");
  return user;
}
function requireManager(user) {
  if (user.role !== "CAMPAIGN_MANAGER") fail(403, "NOT_AUTHORIZED", "Only a campaign manager can do this.");
}
/** From the campaign's first day to its last nobody changes a rule. The engine sends no dates yet, so its mock has no such days. */
function requireRulesOpen() {
  const { startDate, endDate } = campaign();
  if (!ENGINE && db.now >= startDate && db.now <= endDate) fail(400, "CAMPAIGN_RUNNING", "The rules cannot change while the campaign runs.");
}
const inAreas = (user, areaPath) => user.areas.some((p) => areaPath.startsWith(p));
const canSee = (user, f) => f.released && inAreas(user, f.areaPath);
const canAct = (user, f) => canSee(user, f) && user.level === 1 && f.level === 1; // stricter than the engine: see utils/rights.js
function visibleFlag(user, id) {
  const f = db.flags.get(Number(id));
  if (!f || !canSee(user, f)) notFound();
  return f;
}
const visibleFlags = (user) => [...db.flags.values()].filter((f) => canSee(user, f));
const actorOf = (user) => user.userId;

// -------------------------------------------------------------- workflow

// Like the engine's ContextRules: every unknown or wrong field is marked in
// one INVALID_ENTITY; then linked flags must exist.
function validateContext(user, context) {
  if (context == null) return {};
  if (typeof context !== "object" || Array.isArray(context)) fail(400, "INVALID_ENTITY", INVALID, { fields: ["Flag.context"] });
  const wrong = [];
  for (const [key, value] of Object.entries(context)) {
    const rule = CONTEXT_RULES[key];
    if (!rule) {
      wrong.push(`context.${key}`);
      continue;
    }
    if (value === null) continue;
    const ok =
      (!rule.enum || rule.enum.includes(value)) &&
      (!rule.maxLength || (typeof value === "string" && value.length <= rule.maxLength)) &&
      (!rule.date || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value))) &&
      (!rule.ids || (Array.isArray(value) && value.length <= 50 && value.every(Number.isInteger)));
    if (!ok) wrong.push(`context.${key}`);
  }
  if (wrong.length) fail(400, "INVALID_ENTITY", INVALID, { fields: wrong });
  for (const id of context.linked_flag_ids || []) {
    const linked = db.flags.get(Number(id));
    if (!linked || !canSee(user, linked)) fail(400, "INVALID_ENTITY", "A linked flag was not found.", { fields: ["context.linked_flag_ids"] });
  }
  return context;
}

/** Save the context fields that changed. Returns them with their new values (null = cleared), or null. */
function applyContext(f, patch) {
  const changes = {};
  for (const [key, value] of Object.entries(patch)) {
    const old = f.context[key] ?? null;
    if (JSON.stringify(old) === JSON.stringify(value)) continue;
    changes[key] = value;
    if (value === null) delete f.context[key];
    else f.context[key] = value;
  }
  return Object.keys(changes).length ? changes : null;
}

/** Flag.id, tenantId and rowVersion of an _update. */
function checkKey(flag, f) {
  const missing = ["id", "tenantId", "rowVersion"].filter((k) => flag[k] == null).map((k) => `Flag.${k}`);
  if (missing.length) fail(400, "MISSING_FIELD", MISSING, { fields: missing });
  if (flag.tenantId !== TENANT) fail(400, "TENANT_ID_INVALID", "This flag is not in your state.");
  if (flag.rowVersion !== f.rowVersion) fail(400, "MISMATCHED_ROW_VERSION", "Someone else changed this flag. Load it again.");
}

// Checks run in the engine's order: NON_EXISTENT_ENTITY, NOT_ESCALATED,
// MISMATCHED_ROW_VERSION, FINAL, MOVE_NOT_ALLOWED, INVALID_ENTITY, then
// MISSING_FIELD on the merged context. `step` is { action, reasonCode,
// comments, context, commentCheck }.
function doTransition(f, user, step, time, simulated = false, key = null) {
  if (!canSee(user, f)) notFound();
  if (!canAct(user, f)) fail(403, "NOT_ESCALATED", readOnlyReason(user, f));
  if (!simulated) checkKey(key, f);
  if (FINAL.has(f.status)) fail(400, "FINAL", "This flag is already finished.");
  const move = MOVES[step.action];
  if (!move) fail(400, "INVALID_ENTITY", INVALID, { fields: ["workflow.action"] });
  if (!move.from.includes(f.status)) fail(400, "MOVE_NOT_ALLOWED", `${step.action} is not possible from ${f.status}.`);
  const patch = validateContext(user, step.context);
  if (step.reasonCode != null && !REASONS.includes(step.reasonCode)) fail(400, "INVALID_ENTITY", INVALID, { fields: ["workflow.reasonCode"] });
  if (step.comments != null && String(step.comments).length > 500) fail(400, "INVALID_ENTITY", INVALID, { fields: ["workflow.comments"] });
  if (step.commentCheck != null && !validCommentCheck(step.commentCheck, step.action)) fail(400, "INVALID_ENTITY", INVALID, { fields: ["workflow.commentCheck"] });
  const merged = { ...f.context };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete merged[k];
    else merged[k] = v;
  }
  const missing = move.requires.filter((field) => (field.startsWith("context.") ? blank(merged[field.slice(8)]) : blank(step[field.slice(9)])));
  if (missing.length) fail(400, "MISSING_FIELD", MISSING, { fields: missing });

  const from = f.status;
  const changes = applyContext(f, patch);
  f.status = move.to;
  f.rowVersion += 1;
  // Any move stops the start-review timer; a final move stops the close timer.
  f.ackDue = null;
  f.escNext = null;
  if (FINAL.has(move.to)) {
    f.closeDue = null;
    f.closedAt = time;
  }
  if (step.action === "START_REVIEW") f.reviewedAt = time;
  f.trail.push({
    at: time, actor: actorOf(user), action: step.action, fromStatus: from, toStatus: move.to,
    reasonCode: step.action === "DISMISS" ? step.reasonCode : null, comments: blank(step.comments) ? null : step.comments, changes,
  });
  // Kept apart from the trail, which everyone who can see the flag reads.
  if (step.commentCheck?.warned) {
    f.commentChecks.push({ at: time, actor: actorOf(user), overridden: step.commentCheck.overridden, verdicts: [...step.commentCheck.verdicts] });
  }
  if (step.action === "DISMISS") suggestDrafts();
  markChanged(f, "updated");
}

/** Notes only: Flag.context without workflow. */
function saveContext(f, user, key) {
  if (!canAct(user, f)) fail(403, "NOT_ESCALATED", readOnlyReason(user, f));
  checkKey(key, f);
  if (FINAL.has(f.status)) fail(400, "FINAL", "This flag is already finished.");
  const changes = applyContext(f, validateContext(user, key.context));
  if (changes) {
    f.rowVersion += 1;
    f.trail.push({ at: db.now, actor: actorOf(user), action: "CONTEXT_UPDATED", changes });
    markChanged(f, "updated");
  }
}

/** A penalty for the field supervisor who did not handle the flag in time. The flag itself stays as it is. */
function penalize(user, body) {
  if (user.level === 1) fail(403, "NOT_AUTHORIZED", "Only a district supervisor or campaign manager can give a penalty.");
  if (body?.flagId == null) fail(400, "MISSING_FIELD", MISSING, { fields: ["Penalty.flagId"] });
  const f = visibleFlag(user, body.flagId);
  if (f.level < 2) fail(400, "NOT_REPORTED", "This flag was not reported, so there is no penalty to give.");
  if (f.penalty) fail(400, "DUPLICATE_PENALTY", "This flag already has a penalty.");
  const comments = body.comments?.trim() || null;
  if (comments?.length > 500) fail(400, "INVALID_ENTITY", "Use at most 500 characters.", { fields: ["Penalty.comments"] });
  const supervisor = supervisorOf(f.areaPath) || fail(400, "NO_SUPERVISOR", "This area has no field supervisor.");
  f.penalty = {
    flagId: f.id, tenantId: TENANT, supervisorId: supervisor.userId, supervisorName: supervisor.displayName,
    givenBy: user.userId, givenByName: user.displayName, givenAt: db.now, comments,
  };
  f.trail.push({ at: db.now, actor: actorOf(user), action: "PENALIZED", comments });
  markChanged(f, "updated");
  return { Penalty: clone(f.penalty) };
}

/** A dismissal's comment check: which warnings were shown, and whether it was saved anyway. The full mock only. */
function validCommentCheck(c, action) {
  return (
    !ENGINE && action === "DISMISS" && typeof c === "object" && !Array.isArray(c) &&
    typeof c.warned === "boolean" && typeof c.overridden === "boolean" && (c.warned || !c.overridden) &&
    Array.isArray(c.verdicts) && c.verdicts.length <= VERDICTS.size && c.verdicts.every((v) => VERDICTS.has(v))
  );
}

function readOnlyReason(user, f) {
  if (f && f.level > 1) return REPORTED_TEXT;
  return f && FINAL.has(f.status) ? "This flag is final." : "You can read this flag but not change it.";
}

// ------------------------------------------------------- serialisation

const infoOf = (f) => RULE_INFO[f.ruleId] || {};
const versionOf = (f) => db.rules.get(f.ruleId).versions.find((v) => v.version === f.ruleVersion);

/**
 * Made-up sample of the AI design's "Why this flag" text, for flag 1004
 * (R-LOAD-01), in the shape of its planned explanation/v1 answer. It comes
 * beside the rule's own sentence and never replaces it.
 */
function aiExplanation(f) {
  if (!f.aiSample) return null;
  return {
    text: "The most likely cause is a shipment that reached this worker but was not yet accepted in the app, so the stock they hold looks smaller than it is.",
    nextStep: "Before calling, check whether a shipment to them is still waiting to be accepted.",
  };
}

/** The rule's explanation template filled in, as the engine does. */
function explanation(f) {
  const values = { ...f.ruleParams, measured: f.measured, threshold: f.threshold };
  return versionOf(f).explanation.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
}

// Evidence keys, as the engine's checks send them (team branch `unknown`,
// 23 Dec 2026). Keys and values inside evidence keep their old form, as the
// API reference says. EVIDENCE_LABELS in utils/constants.js labels them all.
const DAYS = 24 * HOUR;
function evidence(f) {
  const m = f.measured;
  const p = f.ruleParams;
  const h = hashOf(f.workerRef || f.areaPath);
  const product = `PVAR-SEED-00${1 + (h % 3)}`; // made up, shaped like an HCM product variant id
  switch (infoOf(f).check) {
    case "delivery_rate":
      return { deliveries: m, window_start: iso(f.eventAt - p.window_minutes * MIN), window_end: iso(f.eventAt) };
    case "load_mismatch": {
      const stock = { product, received_accepted: 0, in_transit: 0, rejected: 0, given_out: 0, returned: 0, return_unconfirmed: 0, gap_units: 0, products_over_limit: 1 };
      if (f.ruleId === "R-LOAD-02") {
        stock.received_accepted = 300 + (h % 5) * 20;
        stock.gap_units = Math.round((stock.received_accepted * m) / 100);
        stock.returned = 10 + (h % 10);
        stock.given_out = stock.received_accepted - stock.gap_units - stock.returned;
        return { ...stock, round: 1, round_closed_at: iso(f.eventAt), round_closed_by: "next_round_started", last_given_at: iso(f.eventAt - 2 * DAYS), block_flagged_median_pct: m };
      }
      if (f.def.never_issued) {
        stock.given_out = 12 + (h % 8);
        stock.gap_units = stock.given_out;
      } else {
        stock.received_accepted = 200 + (h % 5) * 10;
        stock.gap_units = Math.round((stock.received_accepted * m) / 100);
        stock.returned = 4 + (h % 6);
        stock.given_out = stock.received_accepted + stock.gap_units - stock.returned;
      }
      return {
        ...stock, never_issued: Boolean(f.def.never_issued), in_transit_covers_gap: false,
        last_issue_at: f.def.never_issued ? null : iso(f.eventAt - (2 + (h % 3)) * DAYS), last_given_at: iso(f.eventAt), block_flagged_median_pct: m,
      };
    }
    case "unconfirmed_shipment":
      return {
        open_to_worker: 1, open_returns: 0, open_between_stores: 0, open_units: 40 + (h % 20), products: 1,
        oldest_sent_at: iso(f.eventAt - m * DAYS), days_open: m, later_accepted_same_product: false, gave_out_same_product_after: false, block_flagged_median_days: m,
      };
    case "outside_hours":
      return { outside_hours: m, earliest: iso(f.eventAt - (m - 1) * 7 * MIN), latest: iso(f.eventAt), working_hours: `${String(p.start_hour).padStart(2, "0")}:00 to ${p.end_hour}:00` };
    case "late_sync":
      return {
        record_saved_at: iso(f.eventAt - m * HOUR), record_arrived_at: iso(f.eventAt), wait_hours: m,
        late_records: 3 + (h % 5), records_that_day: 30 + (h % 20), area_p90_wait_hours: 6 + (h % 6),
      };
    case "coverage_gap": {
      const target = 90 + (h % 40);
      const roundDay = 3;
      const expected = Math.floor((target * Math.min(roundDay, p.round_days)) / p.round_days);
      const visited = Math.round(expected * (1 - m / 100));
      return { children_target: target, children_expected: expected, children_visited: visited, round_day: roundDay, uncovered_pct: m };
    }
    case "one_spot":
      return {
        homes_at_the_spot: m, homes_that_day: m + (h % 8), deliveries_at_the_spot: m * 2, first_at: iso(f.eventAt - m * 2 * MIN), last_at: iso(f.eventAt),
        usual_share_in_block_pct: 22, minutes_between_homes: 2, homes_same_worker_registered_there: 0,
      };
    case "age_change":
      return { changed_to_younger: m - 1, changed_to_older: 1, usual_seconds_from_change_to_dose: 40 + (h % 30), deliveries_today: 40 + (h % 20), first_at: iso(f.eventAt - 2 * HOUR) };
    case "store_count":
      return { packs_in_the_records: 240, packs_counted: 240 - m, fewer_than_recorded: true, records_below_zero: false, counts_that_day: 1 };
    case "duplicate_beneficiary":
      return { same_dose_again: m, repeats_of_own_record: m, repeats_of_another_worker: 0, possible_double_registrations: 0, beneficiaries_affected: m };
    case "two_strengths":
      return { two_strengths_same_cycle: m, repeats_of_own_record: m, repeats_of_another_worker: 0, possible_double_registrations: 0, beneficiaries_affected: m };
    default:
      return {};
  }
}

/** What is usual for the other workers nearby. The engine compares only where it reads every worker. */
function compared(f) {
  const kind = infoOf(f).check;
  if (!f.workerRef || !["delivery_rate", "outside_hours"].includes(kind)) return {};
  const h = hashOf(f.areaPath);
  return { others_usual: kind === "delivery_rate" ? 4 + (h % 4) : h % 2, others_compared: 6 + (h % 5) };
}

const actorLabel = (actor) => {
  if (ACTORS[actor]) return ACTORS[actor];
  const u = USERS.find((x) => x.userId === actor);
  return u ? `${u.displayName} (${ROLE_LABEL[u.role]})` : actor;
};

function allowedActions(user, f) {
  if (!canAct(user, f) || FINAL.has(f.status)) return [];
  return Object.keys(MOVES).filter((a) => MOVES[a].from.includes(f.status));
}

// The contract's fields first; the full profile adds the proposed ones.
function listItem(f, user) {
  const item = {
    id: f.id, tenantId: TENANT, campaignNumber: campaign().id, ruleId: f.ruleId, title: f.title, severity: f.severity,
    status: f.status, level: f.level, workerRef: f.workerRef, workerName: workerName(f.workerRef), areaPath: f.areaPath, eventAt: f.eventAt, ackDueAt: f.ackDue,
    rowVersion: f.rowVersion,
  };
  if (ENGINE) return item;
  return {
    ...item, measured: f.measured, threshold: f.threshold, unit: infoOf(f).unit,
    closeDueAt: f.closeDue, areaName: AREA_NAMES[f.areaPath], canAct: canAct(user, f), penalty: clone(f.penalty) ?? null,
  };
}

function detail(f, user) {
  const last = f.trail[f.trail.length - 1];
  const flag = {
    ...listItem(f, user),
    day: f.day, ruleVersion: f.ruleVersion, explanation: explanation(f), innocentReason: versionOf(f).innocentReason,
    measured: f.measured, threshold: f.threshold, evidence: { ...evidence(f), ...compared(f) }, context: clone(f.context),
    detectedAt: f.detectedAt, closeDueAt: f.closeDue, allowedActions: allowedActions(user, f),
    trail: f.trail.map((e) => {
      const entry = {
        at: e.at, actor: e.actor, action: e.action, fromStatus: e.fromStatus ?? null, toStatus: e.toStatus ?? null,
        reasonCode: e.reasonCode ?? null, comments: e.comments ?? null,
      };
      return ENGINE ? entry : { ...entry, actorLabel: actorLabel(e.actor), changes: clone(e.changes) ?? null };
    }),
    auditDetails: { createdBy: "engine", createdTime: f.detectedAt, lastModifiedBy: last?.actor ?? "engine", lastModifiedTime: last?.at ?? f.detectedAt },
  };
  if (ENGINE) return flag;
  return {
    ...flag, aiExplanation: aiExplanation(f), readOnlyReason: canAct(user, f) ? null : readOnlyReason(user, f),
  };
}

// Deliveries per hour on the flag's day: the worker's, or the whole area's
// for an area flag (workerRef null).
function activity(f, user) {
  const h = hashOf(f.workerRef || f.areaPath);
  const scale = f.workerRef ? 1 : 6;
  const now = Math.min(db.now, DAY_END); // the clock of an earlier campaign stands after its day
  const nowHour = hourOf(now);
  const hours = [];
  for (let hour = 4; hour <= Math.min(23, nowHour); hour += 1) {
    let n = hour < 6 || hour > 19 ? (h + hour) % 3 : 5 + ((h * 7 + hour * 13) % 8);
    if (hour === 13) n = Math.floor(n / 2);
    if (hour < 5 || hour >= 22) n = 0;
    hours.push({ hour, deliveries: n * scale });
  }
  // Make the worker's own flags visible in the shape of their day.
  for (const other of db.flags.values()) {
    if (!f.workerRef || !other.released || other.workerRef !== f.workerRef) continue;
    const slot = hours.find((x) => x.hour === hourOf(other.eventAt));
    const kind = infoOf(other).check;
    if (!slot) continue;
    if (kind === "delivery_rate") slot.deliveries += other.measured;
    if (kind === "outside_hours") slot.deliveries = Math.max(slot.deliveries, other.measured);
  }
  const area = hashOf(f.areaPath);
  const usualHours = f.workerRef ? hours.filter((x) => x.hour >= 7 && x.hour <= 18).map((x) => ({ hour: x.hour, deliveries: x.hour === 13 ? 3 : 6 + ((area + x.hour) % 3) })) : null;
  const others = f.workerRef ? visibleFlags(user).filter((x) => x.workerRef === f.workerRef && x.id !== f.id).sort((a, b) => b.eventAt - a.eventAt) : [];
  const lastSync = infoOf(f).check === "late_sync" ? f.eventAt : now - ((h % 25) + 3) * MIN;
  return {
    workerRef: f.workerRef,
    areaPath: f.areaPath,
    day: f.day,
    hours: hours.filter((x) => x.hour >= 5 || x.deliveries > 0),
    lastSyncAt: Math.min(lastSync, now),
    usualHours,
    otherFlagIds: others.map((x) => x.id),
    otherFlags: others.map((x) => ({ id: x.id, title: x.title, status: x.status, reasonCode: x.trail.findLast((e) => e.reasonCode)?.reasonCode ?? null, eventAt: x.eventAt })),
  };
}

// Areas come sorted as the engine sorts them: most high flags, then most open.
const byUrgency = (a, b) => b.high - a.high || b.open - a.open || a.areaPath.localeCompare(b.areaPath);

function summary(user) {
  const flags = visibleFlags(user);
  const open = flags.filter((f) => !FINAL.has(f.status));
  const counts = {
    open: open.length,
    high: open.filter((f) => f.severity === "high").length,
    escalated: open.filter((f) => f.level > 1).length,
  };
  if (ENGINE) {
    // The engine groups open flags, so only areas with an open flag appear.
    const paths = [...new Set(open.map((f) => f.areaPath))];
    const areas = paths.map((path) => {
      const here = open.filter((f) => f.areaPath === path);
      return { areaPath: path, open: here.length, high: here.filter((f) => f.severity === "high").length };
    });
    return { ...counts, areas: areas.sort(byUrgency) };
  }
  const overdue = open.filter(isOverdue);
  return {
    ...counts,
    overdue: overdue.length,
    byStatus: Object.fromEntries(STATUSES.map((s) => [s, flags.filter((f) => f.status === s).length])),
    areas: AREAS.filter((a) => inAreas(user, a.areaPath)).map((a) => {
      const here = open.filter((f) => f.areaPath === a.areaPath);
      return { areaPath: a.areaPath, name: a.name, open: here.length, high: here.filter((f) => f.severity === "high").length, escalated: here.filter((f) => f.level > 1).length };
    }).sort(byUrgency),
  };
}

const LIST_CRITERIA = ["id", "ruleId", "status", "severity"];

// /flag/v1/_search: id, ruleId, status and severity are lists (any value
// matches), areaPath a path ending in "/", fromDay and toDay compare with the
// flag's day; limit and offset (and lastChangedSince) come in the address.
// Sorted by severity, then ackDueAt (empty last), then id.
function searchFlags(user, criteria = {}, q) {
  const wrong = LIST_CRITERIA.filter((k) => criteria[k] != null && !Array.isArray(criteria[k])).map((k) => `Flag.${k}`);
  if (criteria.areaPath != null && !String(criteria.areaPath).endsWith("/")) wrong.push("Flag.areaPath");
  if (criteria.escalated != null && typeof criteria.escalated !== "boolean") wrong.push("Flag.escalated");
  const limit = q.limit === undefined ? 50 : Number(q.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) wrong.push("limit");
  const offset = q.offset === undefined ? 0 : Number(q.offset);
  if (!Number.isInteger(offset) || offset < 0) wrong.push("offset");
  if (wrong.length) fail(400, "INVALID_ENTITY", INVALID, { fields: wrong });
  const has = (k, v) => !criteria[k]?.length || criteria[k].includes(v);
  const since = q.lastChangedSince === undefined ? null : Number(q.lastChangedSince);
  let items = visibleFlags(user).filter((f) =>
    has("id", f.id) && has("ruleId", f.ruleId) && has("status", f.status) && has("severity", f.severity) &&
    (!criteria.areaPath || f.areaPath.startsWith(criteria.areaPath)) &&
    (criteria.escalated == null || criteria.escalated === f.level > 1) &&
    (!criteria.fromDay || f.day >= criteria.fromDay) &&
    (!criteria.toDay || f.day <= criteria.toDay) &&
    (since == null || Math.max(...f.trail.map((e) => e.at)) > since),
  );
  items.sort(mostUrgent);
  const total = items.length;
  items = items.slice(offset, offset + limit);
  // Searching by id answers the whole flag, as the flag card needs it.
  const out = criteria.id?.length ? items.map((f) => detail(f, user)) : items.map((f) => listItem(f, user));
  return { TotalCount: total, Flags: out };
}

function updateFlag(user, body) {
  const key = body.Flag || fail(400, "MISSING_FIELD", MISSING, { fields: ["Flag"] });
  const f = visibleFlag(user, key.id);
  if (body.workflow) {
    const w = body.workflow;
    doTransition(f, user, { action: w.action, reasonCode: w.reasonCode, comments: w.comments, commentCheck: w.commentCheck, context: key.context }, db.now, false, key);
  } else {
    saveContext(f, user, key);
  }
  return { Flag: detail(f, user) };
}

/** What groups.js needs to know about this user and their flags. */
const groupContext = (user) => ({
  db, fail, tenantId: TENANT, flags: visibleFlags(user), canAct: (f) => canAct(user, f),
  allowedFrom: (status) => Object.keys(MOVES).filter((a) => MOVES[a].from.includes(status)),
  innocentReason: (f) => versionOf(f).innocentReason,
  transition: (f, step) => doTransition(f, user, step, db.now, false, { id: f.id, tenantId: TENANT, rowVersion: f.rowVersion }),
});

function areaCollection(user) {
  return {
    type: "FeatureCollection",
    features: AREAS.filter((a) => inAreas(user, a.areaPath)).map((a) => ({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: clone(a.polygon) },
      properties: {
        areaPath: a.areaPath, name: a.name, parentPath: a.parentPath, parentName: AREA_NAMES[a.parentPath] || null,
        householdsTarget: a.householdsTarget,
      },
    })),
  };
}

function supervisor(user) {
  const s = {
    userName: user.userId,
    tenantId: TENANT,
    roles: [user.role],
    assignments: user.areas.map((p) => ({ areaPath: p, level: user.level, role: user.role })),
  };
  if (ENGINE) return s;
  return {
    ...s,
    displayName: user.displayName,
    assignments: s.assignments.map((a) => ({ ...a, areaName: AREA_NAMES[a.areaPath] || a.areaPath })),
    permissions: clone(user.permissions),
    campaign: clone(campaign()),
  };
}

/** Records replayed until a moment of the campaign day. */
const recordsUntil = (ms) => Math.round(6240 * Math.max(0, Math.min(1, (ms - DAY_START) / (DAY_END - DAY_START))));

/** What analysis.js needs to know. It covers the whole campaign, not only the user's areas. */
const analysisContext = (user) => ({
  fail, tenantId: TENANT, campaignNumber: campaign().id, userId: user.userId, isManager: user.role === "CAMPAIGN_MANAGER",
  now: db.now, dayStart: DAY_START, rules: [...db.rules.keys()].map(currentOf).filter((r) => r?.status === "ACTIVE"),
  records: (from, until) => recordsUntil(until) - recordsUntil(from),
  raised: (ruleId, from, until) => [...db.flags.values()].filter((f) => f.released && f.ruleId === ruleId && f.detectedAt > from && f.detectedAt <= until).length,
});

function replayState() {
  return {
    state: db.replay.state, speed: db.replay.speed, now: db.now, dayStart: DAY_START, dayEnd: DAY_END,
    eventsReleased: recordsUntil(db.now), eventsTotal: 6240,
  };
}

// ------------------------------------------------------------------ rules

/** A rule version as /rule/v1/_search answers it. */
function ruleOut(v) {
  // eslint-disable-next-line no-unused-vars
  const { nearMisses, decisionComments, ...body } = v;
  const out = clone(body);
  if (ENGINE) return out;
  return { ...out, decidedByLabel: v.decidedBy ? actorLabel(v.decidedBy) : null, decisionComments };
}

function searchRules(criteria = {}) {
  const wrong = ["id", "status"].filter((k) => criteria[k] != null && !Array.isArray(criteria[k])).map((k) => `Rule.${k}`);
  if (wrong.length) fail(400, "INVALID_ENTITY", INVALID, { fields: wrong });
  const out = [];
  for (const store of db.rules.values()) {
    if (criteria.id?.length && !criteria.id.includes(store.id)) continue;
    const newestFirst = [...store.versions].sort((a, b) => b.version - a.version);
    let pick;
    if (criteria.includeHistory) pick = newestFirst;
    else if (criteria.status?.length) pick = newestFirst.filter((v) => criteria.status.includes(v.status));
    else pick = newestFirst.filter((v) => v.status === "ACTIVE" || v.status === "PAUSED");
    if (criteria.includeHistory && criteria.status?.length) pick = pick.filter((v) => criteria.status.includes(v.status));
    out.push(...pick.map(ruleOut));
  }
  return { TotalCount: out.length, Rules: out };
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** The checks a draft must pass (rule design: "A draft is refused when"). Returns the signal. */
function checkRule(r, { needReason }) {
  if (!r || typeof r !== "object") fail(400, "MISSING_FIELD", MISSING, { fields: ["Rule"] });
  const missing = ["id", "signal", "severity", "title", "explanation", "innocentReason", ...(needReason ? ["reason"] : [])]
    .filter((k) => blank(r[k])).map((k) => `Rule.${k}`);
  if (!Array.isArray(r.when) || !r.when.length) missing.push("Rule.when");
  if (missing.length) fail(400, "MISSING_FIELD", MISSING, { fields: missing });
  const signal = SIGNALS.find((s) => s.code === r.signal);
  if (!signal) fail(400, "INVALID_ENTITY", "This signal does not exist.", { fields: ["Rule.signal"] });
  const wrong = [];
  for (const [name, value] of Object.entries(r.params || {})) {
    const spec = signal.params.find((p) => p.name === name);
    const ok = spec && (spec.type === "BOOLEAN"
      ? typeof value === "boolean"
      : Number.isFinite(value) && value >= spec.min && value <= spec.max && (spec.type !== "INTEGER" || Number.isInteger(value)));
    if (!ok) wrong.push(`Rule.params.${name}`);
  }
  const checkConditions = (list, path) => list.forEach((c, i) => {
    const spec = signal.metrics.find((m) => m.name === c?.metric);
    if (!spec) wrong.push(`${path}[${i}].metric`);
    else if (!spec.ops.includes(c.op)) wrong.push(`${path}[${i}].op`);
    else if (!Number.isFinite(c.limit) || c.limit < spec.min || c.limit > spec.max) wrong.push(`${path}[${i}].limit`);
  });
  checkConditions(r.when, "Rule.when");
  (r.skipWhen || []).forEach((group, g) => checkConditions(Array.isArray(group) ? group : [null], `Rule.skipWhen[${g}]`));
  if (!(r.severity in SEVERITY_RANK)) wrong.push("Rule.severity");
  const known = new Set(["measured", "threshold", ...signal.params.map((p) => p.name)]);
  for (const k of ["explanation", "title", "innocentReason"]) {
    if ([...String(r[k]).matchAll(PLACEHOLDER)].some((m) => !known.has(m[1]))) wrong.push(`Rule.${k}`);
  }
  if (wrong.length) fail(400, "INVALID_ENTITY", INVALID, { fields: wrong });
  return signal;
}

const RULE_BODY = ["id", "signal", "params", "when", "skipWhen", "severity", "title", "explanation", "innocentReason", "reason", "basedOnVersion"];
const pickRule = (r) => Object.fromEntries(RULE_BODY.filter((k) => r[k] !== undefined).map((k) => [k, clone(r[k])]));

function addVersion(r, proposedBy) {
  let store = db.rules.get(r.id);
  if (!store) {
    store = { id: r.id, versions: [] };
    db.rules.set(r.id, store);
  }
  const version = {
    skipWhen: [], params: {}, ...pickRule(r), version: store.versions.length ? newestOf(r.id) + 1 : 1, tenantId: TENANT, status: "DRAFT",
    proposedBy, basedOnVersion: r.basedOnVersion ?? null, decidedBy: null, decidedAt: null, createdAt: db.now, decisionComments: null,
    nearMisses: currentOf(r.id)?.nearMisses || [],
  };
  store.versions.push(version);
  return version;
}

function createRule(user, r) {
  requireManager(user);
  requireRulesOpen();
  checkRule(r, { needReason: true });
  const current = currentOf(r.id);
  if (db.rules.has(r.id)) {
    // Based on the version that runs (or is switched off) now, so nobody overwrites a colleague.
    if (r.basedOnVersion == null) fail(400, "MISSING_FIELD", MISSING, { fields: ["Rule.basedOnVersion"] });
    if (current && r.basedOnVersion !== current.version) {
      fail(400, "MISMATCHED_ROW_VERSION", "Someone else changed this rule first. Review it before saving.");
    }
  } else if (r.basedOnVersion != null) {
    notFound("Rule");
  }
  return { Rule: ruleOut(addVersion(r, "PERSON")) };
}

/** Run a rule on the loaded campaign day and compare it with the version that runs now. Saves nothing. */
function preview(user, r) {
  const current = currentOf(r.id);
  const flags = [...db.flags.values()].filter((f) => f.ruleId === r.id && inAreas(user, f.areaPath));
  const values = [...flags.map((f) => f.measured), ...(current?.nearMisses || [])];
  const now = (m) => current?.status === "ACTIVE" && firesRule(m, current);
  const next = (m) => firesRule(m, r);
  const count = (test) => values.filter(test).length;
  const raised = flags.filter((f) => f.released);
  return {
    flagsNow: count(now),
    flagsWithThisRule: count(next),
    noLongerFlagged: count((m) => now(m) && !next(m)),
    newlyFlagged: count((m) => !now(m) && next(m)),
    confirmedThatWouldBeLost: raised.filter((f) => CONFIRMED.has(f.status) && !next(f.measured)).length,
    dismissedThatWouldGo: raised.filter((f) => f.status === "DISMISSED" && !next(f.measured)).length,
  };
}

function decideRule(user, body) {
  requireManager(user);
  requireRulesOpen();
  const key = body.Rule || {};
  const w = body.workflow || {};
  const missing = [];
  if (key.id == null) missing.push("Rule.id");
  if (key.version == null) missing.push("Rule.version");
  if (blank(w.action)) missing.push("workflow.action");
  if (blank(w.comments)) missing.push("workflow.comments");
  if (missing.length) fail(400, "MISSING_FIELD", MISSING, { fields: missing });
  if (!RULE_ACTIONS[w.action]) fail(400, "INVALID_ENTITY", INVALID, { fields: ["workflow.action"] });
  const v = db.rules.get(key.id)?.versions.find((x) => x.version === key.version) || notFound("Rule");
  if (!RULE_ACTIONS[w.action].includes(v.status)) fail(400, "MOVE_NOT_ALLOWED", `${w.action} is not possible from ${v.status}.`);
  const current = currentOf(v.id);
  if (w.action === "ACTIVATE" && v.status === "DRAFT") {
    if (current && v.basedOnVersion !== current.version) {
      fail(400, "MISMATCHED_ROW_VERSION", "The rule has changed since this draft was made. Make a new draft.");
    }
    // Only one version of a rule is ACTIVE or PAUSED at a time.
    if (current) current.status = "REPLACED";
  }
  v.status = { ACTIVATE: "ACTIVE", PAUSE: "PAUSED", REJECT: "REJECTED" }[w.action];
  Object.assign(v, { decidedBy: user.userId, decidedAt: db.now, decisionComments: w.comments.trim() });
  suggestDrafts();
  return { Rule: ruleOut(v) };
}

const lastDismissReason = (f) => [...f.trail].reverse().find((e) => e.action === "DISMISS")?.reasonCode;

/**
 * The full mock's stand-in for AI drafts: after enough dismissals with a
 * threshold-related reason, a DRAFT version with a higher limit, based on
 * the version that runs. The number comes from the data; a campaign
 * manager decides. Off in the engine profile: the switch for sending flag
 * data to the AI service stays off there.
 */
function suggestDrafts() {
  if (ENGINE) return;
  for (const store of db.rules.values()) {
    const current = currentOf(store.id);
    if (current?.status !== "ACTIVE" || !current.when.length) continue;
    const cond = current.when[0];
    const flags = [...db.flags.values()].filter((f) => f.released && f.ruleId === store.id);
    const dismissed = flags.filter((f) => f.status === "DISMISSED" && THRESHOLD_REASONS.has(lastDismissReason(f)));
    if (dismissed.length < SUGGESTION_MIN_DISMISSALS) continue;
    const confirmed = flags.filter((f) => CONFIRMED.has(f.status));
    const maxDismissed = Math.max(...dismissed.map((f) => f.measured));
    const minConfirmed = confirmed.length ? Math.min(...confirmed.map((f) => f.measured)) : null;
    const limit = Math.ceil(maxDismissed * 1.1);
    const proposed = { ...cond, limit };
    // False alarms and real issues overlap: no safe value, so no draft.
    if (limit <= cond.limit || (minConfirmed != null && !fires(minConfirmed, proposed))) continue;
    const pending = store.versions.find((v) => v.status === "DRAFT" && v.proposedBy === "AI");
    const decidedBefore = store.versions.some((v) => v !== pending && v.proposedBy === "AI" && v.when[0]?.limit === limit && v.basedOnVersion === current.version);
    if (decidedBefore) continue;
    const reasons = {};
    for (const f of dismissed) reasons[lastDismissReason(f)] = (reasons[lastDismissReason(f)] || 0) + 1;
    const gone = dismissed.filter((f) => !fires(f.measured, proposed)).length;
    const kept = confirmed.filter((f) => fires(f.measured, proposed)).length;
    const label = (METRIC_LABELS[cond.metric] || cond.metric).toLowerCase();
    const reason =
      `${dismissed.length} flags were dismissed with a threshold-related reason. With ${label} over ${limit} instead of ${cond.limit}, ` +
      `${gone} of those ${dismissed.length} false alarms would go and ${kept} of ${confirmed.length} confirmed flags would stay.`;
    const fields = { when: [proposed, ...clone(current.when.slice(1))], params: clone(current.params), reason, basedOnVersion: current.version };
    if (pending) Object.assign(pending, fields, { createdAt: db.now });
    else addVersion({ ...pickRule(current), ...fields }, "AI");
  }
}

/** A rule from one sentence, for the full mock's "Draft a rule" box. Saves nothing. */
function draftRule(user, text) {
  requireManager(user);
  const s = String(text || "").toLowerCase();
  if (!s.trim()) fail(400, "MISSING_FIELD", "Describe the rule in a sentence.", { fields: ["text"] });
  let id;
  let change;
  let m;
  if ((m = s.match(/(\d+)\s*(?:or more\s*)?deliver\w*\s*(?:in|within)\s*(\d+)\s*min/))) {
    id = "R-RATE-01";
    change = { params: { window_minutes: Number(m[2]) }, limit: Number(m[1]) };
  } else if ((m = s.match(/(\d+)\s*hours?/)) && /sync/.test(s)) {
    id = "R-SYNC-01";
    change = { limit: Number(m[1]) };
  } else if ((m = s.match(/(\d+)\s*days?/)) && /(confirm|arriv|shipment|sent)/.test(s)) {
    id = "R-LOAD-03";
    change = { limit: Number(m[1]) };
  } else if ((m = s.match(/(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/)) && /(return|left ?over|kept)/.test(s)) {
    id = "R-LOAD-02";
    change = { limit: Number(m[1]) };
  } else if ((m = s.match(/(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/)) && /(pack|load|stock|issued)/.test(s)) {
    id = "R-LOAD-01";
    change = { limit: Number(m[1]) };
  } else if ((m = s.match(/(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/)) && /(household|skip|reach|visit)/.test(s)) {
    id = "R-SKIP-01";
    change = { limit: Number(m[1]) };
  } else {
    fail(400, "INVALID_ENTITY", "Could not turn that into one of the rules. Try: \"Flag more than 25 deliveries in 10 minutes\".", { fields: ["text"] });
  }
  const current = currentOf(id);
  const rule = {
    ...pickRule(current),
    params: { ...current.params, ...(change.params || {}) },
    when: [{ ...current.when[0], limit: change.limit }, ...clone(current.when.slice(1))],
    reason: `Drafted from: "${String(text).trim()}"`,
    basedOnVersion: current.version,
  };
  return { rule, preview: preview(user, rule), source: "ai" };
}

// --------------------------------------------------------------- metrics

// Response numbers only. Real data has no confirmed anomalies, so there is
// no recall or precision; SMEs review a sample of flags instead.
const closeTimes = (flags) => flags.filter((f) => f.status === "CLOSED").map((f) => (f.closedAt - f.detectedAt) / MIN);

function metricsBlock(flags) {
  const reviewed = flags.filter((f) => f.reviewedAt);
  return {
    flagsRaised: flags.length,
    open: flags.filter((f) => !FINAL.has(f.status)).length,
    closed: flags.filter((f) => f.status === "CLOSED").length,
    ...decided(flags),
    escalated: flags.filter((f) => f.level > 1).length,
    medianEventToFlagMin: median(flags.map((f) => (f.detectedAt - f.eventAt) / MIN)),
    medianFlagToReviewMin: median(reviewed.map((f) => (f.reviewedAt - f.detectedAt) / MIN)),
    medianFlagToCloseMin: median(closeTimes(flags)),
  };
}

function dismissReasons(flags) {
  const reasons = {};
  for (const f of flags) {
    const code = f.status === "DISMISSED" && lastDismissReason(f);
    if (code) reasons[code] = (reasons[code] || 0) + 1;
  }
  return reasons;
}

// byRule and byArea: the contract leaves their fields open ("..."), so they
// are today's fields in camelCase. Names, supervisors, open counts per rule
// and dismissal reasons are the full mock's proposals.
function metrics(user, criteria = {}) {
  // The engine refuses a field it does not know.
  const unknown = Object.keys(criteria).filter((k) => !["fromDay", "toDay"].includes(k));
  if (unknown.length) fail(400, "INVALID_ENTITY", INVALID, { fields: unknown.map((k) => `Metrics.${k}`) });
  const flags = visibleFlags(user).filter((f) => (!criteria.fromDay || f.day >= criteria.fromDay) && (!criteria.toDay || f.day <= criteria.toDay));
  const byRule = [...db.rules.values()].map((store) => {
    const mine = flags.filter((f) => f.ruleId === store.id);
    const row = {
      ruleId: store.id, title: (currentOf(store.id) || store.versions[0]).title, flags: mine.length,
      closed: mine.filter((f) => f.status === "CLOSED").length, ...decided(mine), medianFlagToCloseMin: median(closeTimes(mine)),
    };
    return ENGINE ? row : { ...row, open: mine.filter((f) => !FINAL.has(f.status)).length, dismissReasons: dismissReasons(mine) };
  });
  const byArea = AREAS.filter((a) => inAreas(user, a.areaPath)).map((a) => {
    const here = flags.filter((f) => f.areaPath === a.areaPath);
    const open = here.filter((f) => !FINAL.has(f.status));
    const row = {
      areaPath: a.areaPath, open: open.length, closed: here.filter((f) => f.status === "CLOSED").length, ...decided(here),
      escalated: open.filter((f) => f.level > 1).length, coverageGaps: open.filter((f) => infoOf(f).check === "coverage_gap").length,
      medianFlagToCloseMin: median(closeTimes(here)),
    };
    return ENGINE ? row : { ...row, name: a.name, supervisorLabel: supervisorOf(a.areaPath)?.displayName || "Unassigned" };
  });
  return {
    Metrics: {
      asOf: db.now, current: metricsBlock(flags), byRule, byArea,
      // Per person, so only for district supervisors and up, and only about people below them.
      ...(!ENGINE && user.level >= 2 ? { commentOverrides: commentOverrides(user, flags) } : {}),
    },
  };
}

/** Dismissals saved after a comment warning, per person, over the campaign day the mock holds. */
function commentOverrides(user, flags) {
  const people = new Map();
  for (const f of flags) {
    for (const c of f.commentChecks) {
      const actor = USERS.find((u) => u.userId === c.actor);
      if (!actor || actor.level >= user.level) continue;
      const p = people.get(actor.userId) || { userId: actor.userId, name: actor.displayName, role: actor.role, warned: 0, overridden: 0 };
      p.warned += 1;
      if (c.overridden) p.overridden += 1;
      people.set(actor.userId, p);
    }
  }
  const rows = [...people.values()].map((p) => ({ ...p, share: ratio(p.overridden, p.warned), flagged: p.warned >= MIN_WARNED && p.overridden / p.warned >= FLAG_SHARE }));
  rows.sort((a, b) => b.flagged - a.flagged || b.share - a.share || a.name.localeCompare(b.name));
  return { minWarned: MIN_WARNED, flagShare: FLAG_SHARE, people: rows };
}

function brief(user) {
  const s = summary(user);
  const flags = visibleFlags(user);
  const closed = flags.filter((f) => f.status === "CLOSED").length;
  const dismissed = flags.filter((f) => f.status === "DISMISSED").length;
  const busiest = [...s.areas].sort((a, b) => b.open - a.open)[0];
  const parts = [
    `By ${localTime(db.now)}, ${s.open} flag${s.open === 1 ? " is" : "s are"} open in your areas, ${s.high} of them high.`,
    `${closed} closed and ${dismissed} dismissed today.`,
    s.overdue ? `${s.overdue} ${s.overdue === 1 ? "is" : "are"} past a deadline: start with those.` : "None is past its deadline.",
  ];
  if (busiest?.open) parts.push(`${busiest.name} has the most open flags (${busiest.open}).`);
  return { day: CAMPAIGN.day, text: parts.join(" "), source: "template", open: s.open, highOpen: s.high, closed, dismissed, overdue: s.overdue };
}

// ---------------------------------------------------------- Ask FieldWatch
// The mock has no AI, so it answers only the ready-made questions, by counting.
// Like the engine's, they fit the user's own flags, and an id such as
// "WORKER:W-1" says what the question is about.

const isOpen = (f) => !FINAL.has(f.status);
const nextLevel = (f, user) => USERS.find((u) => u.level === user.level - 1 && u.areas.some((p) => f.areaPath.startsWith(p)))?.userId;
const READY_MADE = {
  FIRST: { text: () => "What should I check first?", show: "FLAGS", what: "Open flags", keep: isOpen },
  OVERDUE: { text: () => "Which flags are overdue?", show: "FLAGS", what: "Open flags", by: "Overdue only", keep: isOverdue },
  SUPERVISORS: { text: () => "Which supervisors below me are falling behind?", show: "SUPERVISORS", what: "Open flags", by: "By supervisor below you", noun: "supervisor", keep: isOpen, key: nextLevel },
  WORKER: { text: (w) => `What happened with ${workerName(w) ?? w}?`, show: "FLAGS", what: "All flags", keep: (f, w) => f.workerRef === w },
  PROBLEM: { text: (r) => `Who has the most flags for "${currentOf(r)?.title ?? r}"?`, show: "WORKERS", what: "All flags", by: "By worker", noun: "worker", keep: (f, r) => f.ruleId === r, key: (f) => f.workerRef },
  AREA: { text: (a) => `What is open in ${a}?`, show: "FLAGS", what: "Open flags", keep: (f, a) => isOpen(f) && f.areaPath.startsWith(a) },
  DAYS: { text: () => "How many flags came up each day?", show: "DAYS", what: "All flags", by: "By day", noun: "day", keep: () => true, key: (f) => f.day },
  REASONS: { text: () => "Why are flags dismissed?", show: "DISMISSAL_REASONS", what: "Dismissed flags", by: "By reason for dismissing", noun: "reason", keep: (f) => f.status === "DISMISSED", key: lastDismissReason },
  WORKERS: { text: () => "Which workers have the most open flags?", show: "WORKERS", what: "Open flags", by: "By worker", noun: "worker", keep: isOpen, key: (f) => f.workerRef },
  AREAS: { text: () => "Which areas have the most open flags?", show: "AREAS", what: "Open flags", by: "By smallest area", noun: "area", keep: isOpen, key: (f) => f.areaPath },
  PROBLEMS: { text: () => "Which problems come up most?", show: "PROBLEMS", what: "All flags", by: "By problem", noun: "problem", keep: () => true, key: (f) => f.title },
};
const question = (kind, about) => ({ id: about ? `${kind}:${about}` : kind, text: READY_MADE[kind].text(about) });

function groupBy(flags, key) {
  const by = new Map();
  for (const f of flags) if (key(f)) by.set(key(f), [...(by.get(key(f)) || []), f]);
  return [...by].map(([name, list]) => ({
    name, flags: list.length, open: list.filter(isOpen).length, high: list.filter((f) => f.severity === "high").length, overdue: list.filter(isOverdue).length,
    problems: [...new Set(list.map((f) => f.title))], flagIds: list.map((f) => f.id).slice(0, 12),
  })).sort((a, b) => b.flags - a.flags || b.high - a.high);
}

function readyMadeFor(user) {
  const all = visibleFlags(user), open = all.filter(isOpen);
  const most = (key) => groupBy(open, key)[0]?.name;
  const about = [["WORKER", most((f) => f.workerRef)], ["PROBLEM", most((f) => f.ruleId)], ["AREA", most((f) => f.areaPath)]].filter(([, value]) => value);
  return [
    question("FIRST"), all.some(isOverdue) && question("OVERDUE"), user.level > 1 && question("SUPERVISORS"), ...about.map(([kind, value]) => question(kind, value)),
    new Set(all.map((f) => f.day)).size > 1 && question("DAYS"), all.some((f) => f.status === "DISMISSED") && question("REASONS"),
  ].filter(Boolean);
}

function answerReadyMade(user, asked) {
  if (asked.readyMade == null) {
    if (blank(asked.text)) fail(400, "MISSING_FIELD", MISSING, { fields: ["Question.text"] });
    fail(503, "AI_OFF", "Typed questions are switched off. Please choose a ready-made question.");
  }
  const [kind, ...rest] = asked.readyMade.split(":");
  const about = rest.join(":");
  const q = READY_MADE[kind] || fail(400, "INVALID_ENTITY", INVALID, { fields: ["Question.readyMade"] });
  const flags = visibleFlags(user).filter((f) => q.keep(f, about)).sort(mostUrgent).map((f) => ({ ...f, ...detail(f, user) }));
  const answer = { sentToAi: null, hidden: [], show: q.show, understood: [q.what, q.by].filter(Boolean), first: q.show === "DAYS" ? 10 : 3, flags: [], groups: [], next: [] };
  if (!q.key) {
    const rows = flags.slice(0, 10).map((f) => ({
      id: f.id, title: f.title, severity: f.severity, status: f.status, level: f.level, workerRef: f.workerRef, workerName: workerName(f.workerRef), areaPath: f.areaPath, day: f.day,
      measured: f.measured, threshold: f.threshold, innocentReason: f.innocentReason,
    }));
    const workers = kind === "WORKER" ? [] : [...new Set(rows.map((f) => f.workerRef).filter(Boolean))].slice(0, 3);
    return {
      ...answer, total: flags.length, text: flags.length ? `${plural(flags.length, { "Open flags": "open flag" }[q.what] ?? "flag")}.` : "Nothing matches in your areas.", flags: rows,
      next: workers.map((w) => question("WORKER", w)),
    };
  }
  const groups = groupBy(flags, (f) => q.key(f, user));
  const text = groups.length ? `${plural(groups.length, q.noun)}${q.show === "SUPERVISORS" ? " below you" : ""}.` : "Nothing matches in your areas.";
  const closer = { WORKERS: "WORKER", AREAS: "AREA" }[q.show];
  return { ...answer, total: groups.length, text, groups: groups.slice(0, 10).map((g) => ({ ...g, name: workerName(g.name) ?? g.name })), next: closer ? groups.slice(0, 3).map((g) => question(closer, g.name)) : [] };
}

// ---------------------------------------------------------------- router

const routes = [];
/**
 * `scope`: "engine" for the engine's own calls (both profiles), "always"
 * for mock conveniences both profiles keep (demo users), "mock" for calls
 * only the full mock answers.
 */
const route = (method, pattern, handler, scope = "mock") => routes.push({ method, pattern, handler, scope });
/** One of the engine's HCM-style calls: POST /fieldwatch<path>. */
const call = (path, handler) => route("POST", new RegExp(`^/fieldwatch${path.replace(/\//g, "\\/")}$`), handler, "engine");

const runs = (campaignId) => CAMPAIGNS.some((c) => c.running && c.campaignNumber === campaignId);
function newSession(user, campaignId) {
  sessionStorage.setItem(SESSION_KEY, [user.userId, campaignId].filter(Boolean).join("@"));
  return {
    access_token: `mock-${Math.random().toString(16).slice(2, 12)}`, token_type: "bearer", expires_in: 43199, scope: "read",
    UserRequest: {
      uuid: user.userId, userName: user.userId, type: "EMPLOYEE", tenantId: TENANT,
      roles: [{ code: user.role, name: ROLES[user.role], tenantId: TENANT }],
    },
  };
}
call("/user/oauth/token", (_, __, form) => {
  const missing = ["username", "grant_type", "scope", "userType"].filter((k) => blank(form?.[k]));
  if (missing.length) fail(400, "MISSING_FIELD", MISSING, { fields: missing });
  const [userId, campaignId] = form.username.split("@");
  const user = USERS.find((u) => u.userId === userId);
  // The demo users have no password. HCM's answer for a wrong one: 400 { error, error_description }.
  if (!user || (campaignId !== undefined && !runs(campaignId))) fail(400, "invalid_request", "The user ID or password is wrong.");
  return newSession(user, campaignId);
});
call("/user/_logout", () => {
  sessionStorage.removeItem(SESSION_KEY);
  return {};
});
call("/supervisor/v1/_search", () => ({ Supervisor: supervisor(requireUser()) }));
call("/flag/v1/_search", (_, q, body) => searchFlags(requireUser(), body.Flag, q));
call("/flag/v1/_update", (_, __, body) => updateFlag(requireUser(), body));
if (!ENGINE) {
  call("/penalty/v1/_create", (_, __, body) => penalize(requireUser(), body.Penalty));
  call("/case/v1/_search", (_, q, body) => searchGroups(groupContext(requireUser()), body.Case, q));
  call("/case/v1/_update", (_, __, body) => decideGroup(groupContext(requireUser()), body));
  const manager = () => {
    const user = requireUser();
    requireManager(user);
    return user;
  };
  call("/campaign/v1/_search", () => manager() && { TotalCount: CAMPAIGNS.length, Campaigns: clone(CAMPAIGNS) });
  call("/campaign/v1/_open", (_, __, body) => {
    const user = manager();
    const asked = body.Campaign?.campaignNumber;
    if (blank(asked)) fail(400, "MISSING_FIELD", MISSING, { fields: ["Campaign.campaignNumber"] });
    if (!runs(asked)) fail(400, "NON_EXISTENT_ENTITY", "FieldWatch does not run this campaign, or it is not one of yours.");
    return newSession(user, asked);
  });
  call("/analysis/v1/_create", (_, __, body) => startAnalysis(db.analyses, body.Analysis, analysisContext(requireUser())));
  call("/analysis/v1/_search", (_, q, body) => searchAnalyses(db.analyses, body.Analysis, q, analysisContext(requireUser())));
  call("/suggestion/v1/_search", () => manager() && searchLearning(db.learning, { campaign: campaign().id }));
  call("/suggestion/v1/_create", () => manager() && startLearning(db.learning, { campaign: campaign().id }));
  call("/suggestion/v1/_update", (_, __, body) => decideLearned(db.learning, body, { fail, userId: manager().userId, now: db.now }));
  call("/advice/v1/_search", () => {
    const user = requireUser();
    return dayAdvice({ day: CAMPAIGN.day, inAreas: (path) => inAreas(user, path) });
  });
}
call("/flag/summary/v1/_search", () => ({ Summary: summary(requireUser()) }));
call("/flag/activity/v1/_search", (_, __, body) => {
  const user = requireUser();
  if (body.Activity?.flagId == null) fail(400, "MISSING_FIELD", MISSING, { fields: ["Activity.flagId"] });
  return { Activity: activity(visibleFlag(user, body.Activity.flagId), user) };
});
call("/question/v1/_search", () => ({ typed: false, Questions: readyMadeFor(requireUser()) }));
call("/question/v1/_answer", (_, __, body) => ({ Answer: answerReadyMade(requireUser(), body.Question || {}) }));
call("/metrics/v1/_search", (_, __, body) => metrics(requireUser(), body.Metrics || {}));
call("/rule/v1/_search", (_, __, body) => {
  requireUser();
  return searchRules(body.Rule || {});
});
call("/signal/v1/_search", () => {
  requireUser();
  return { Signals: clone(SIGNALS) };
});
call("/rule/v1/_create", (_, __, body) => createRule(requireUser(), body.Rule));
call("/rule/v1/_preview", (_, __, body) => {
  const user = requireUser();
  requireManager(user);
  checkRule(body.Rule, { needReason: false });
  return { Preview: preview(user, body.Rule) };
});
call("/rule/v1/_update", (_, __, body) => decideRule(requireUser(), body));
route("GET", /^\/health$/, () => ({ status: "UP", data: "ready" }), "engine");

route("GET", /^\/api\/demo-users$/, () =>
  USERS.map((u) => ({ userId: u.userId, displayName: u.displayName, role: u.role, level: u.level, areasLabel: u.areasLabel })),
"always");
route("GET", /^\/api\/areas$/, () => areaCollection(requireUser()));
route("GET", /^\/api\/replay$/, () => {
  requireUser();
  return replayState();
});
route("POST", /^\/api\/replay$/, (_, __, body) => {
  const user = requireUser();
  if (!user.permissions.replay) fail(403, "NOT_AUTHORIZED", "Only the demo admin can control the replay.");
  const speeds = [1, 10, 60, 300, 900];
  if (body?.speed !== undefined && !speeds.includes(body.speed)) fail(400, "INVALID_ENTITY", "Unknown speed.", { fields: ["speed"] });
  switch (body?.command) {
    case "START":
      if (db.replay.state === "FINISHED") fail(400, "MOVE_NOT_ALLOWED", "The day is over. Reset to play it again.");
      db.replay.state = "RUNNING";
      if (body.speed) db.replay.speed = body.speed;
      break;
    case "PAUSE":
      if (db.replay.state === "RUNNING") db.replay.state = "PAUSED";
      break;
    case "SPEED":
      if (!body.speed) fail(400, "MISSING_FIELD", "Choose a speed.", { fields: ["speed"] });
      db.replay.speed = body.speed;
      break;
    case "RESET":
      createDb(DAY_START);
      emit({ type: "reset", data: null });
      break;
    default:
      fail(400, "INVALID_ENTITY", "Unknown command.", { fields: ["command"] });
  }
  flush();
  return replayState();
});
route("POST", /^\/api\/rules\/draft$/, (_, __, body) => draftRule(requireUser(), body?.text));
route("GET", /^\/api\/brief$/, () => brief(requireUser()));

const responseInfo = (requestInfo) => ({
  apiId: "fieldwatch", ver: "1.0", ts: Date.now(), resMsgId: requestInfo?.msgId ?? null, msgId: requestInfo?.msgId ?? null, status: "successful",
});

const CAMPAIGN_LIST = "/fieldwatch/campaign/v1/_search";

/** Answer one API call the way the engine would. Throws ApiError on an error answer. */
export async function mockRequest(method, url, body) {
  await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
  const parsed = new URL(url, "http://mock.local");
  const query = Object.fromEntries(parsed.searchParams);
  const path = parsed.pathname;
  for (const r of routes) {
    if (r.method !== method || (ENGINE && r.scope === "mock")) continue;
    const match = path.match(r.pattern);
    if (!match) continue;
    const hcm = path.startsWith("/fieldwatch/") && path !== "/fieldwatch/user/oauth/token";
    if (hcm) {
      if (!body?.RequestInfo) fail(400, "INVALID_ENTITY", "RequestInfo is missing.", { fields: ["RequestInfo"] });
      // The tenant comes from the sign-in answer; the first "who am I" after a reload may not have it yet.
      const tenantFree = path === "/fieldwatch/supervisor/v1/_search" || path === "/fieldwatch/user/_logout";
      if (query.tenantId !== TENANT && !(tenantFree && query.tenantId === undefined)) {
        fail(400, "TENANT_ID_INVALID", "tenantId is missing, or is not your state.");
      }
    }
    openDay();
    // The list of campaigns has their real dates; everything else is of the day that is open.
    const back = path === CAMPAIGN_LIST ? 0 : daysBack();
    const result = daysMoved(r.handler(match.slice(1), query, daysMoved(clone(body), back) ?? {}), -back);
    flush();
    return clone(hcm ? { ResponseInfo: responseInfo(body.RequestInfo), ...result } : result ?? null);
  }
  springNotFound(path);
}

openDay();
if (typeof window !== "undefined" && !ENGINE) setInterval(tick, 1000);

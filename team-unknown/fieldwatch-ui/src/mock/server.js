// In-browser mock of the FieldWatch engine API.
// It keeps the rules the engine sets: allowed moves, required fields, the
// engine's error codes and their order, row_version conflicts, timers. State
// lives in memory, so a page reload starts the demo day again.
//
// Two profiles (VITE_MOCK_PROFILE):
//   full   every call the dashboard uses, with access by area and level, a
//          replay clock, escalation, emails, rules, suggestions and metrics.
//   engine only the flag calls, with the engine's exact fields, no sign-in
//          (every step is demo-supervisor, every area is visible), the
//          whole day already processed. Anything else is Spring's 404
//          without a code, which the dashboard reads as "not built yet".
// Both profiles switch rules on and off as the engine's rules.yaml does.

import { ApiError } from "../services/errors.js";
import {
  AREAS, AREA_NAMES, CAMPAIGN, DAY, DAY_END, DAY_PLUS_2, DAY_START, DEMO_START, FLAG_SCRIPT, OFFSET_MIN,
  ROLE_LABEL, RULES, USERS, at, supervisorOf,
} from "./seed.js";
import { ACTORS } from "../utils/constants.js";

const ENGINE = import.meta.env.VITE_MOCK_PROFILE === "engine";
// The engine has one shared access token and records every step as this actor.
const ENGINE_ACTOR = "demo-supervisor";
const ENGINE_USER = { user_id: ENGINE_ACTOR, level: 1, areas: [""], permissions: {} };

const MIN = 60_000;
const HOUR = 60 * MIN;
const LATENCY_MS = 120;
const SESSION_KEY = "fw_mock_session";
const WAIT = { high: 30 * MIN, medium: 4 * HOUR, low: null };
const MAX_LEVEL = { high: 3, medium: 2, low: 1 };
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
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
const LEVEL_ROLE = { 1: "field supervisor", 2: "district supervisor", 3: "campaign manager" };

const MOVES = {
  START_REVIEW: { from: ["NEW"], to: "IN_REVIEW", requires: [] },
  CONFIRM: { from: ["IN_REVIEW"], to: "VALIDATED", requires: ["context.finding"] },
  RECORD_ACTION: { from: ["VALIDATED"], to: "ACTION", requires: ["context.action_type"] },
  CLOSE: { from: ["ACTION"], to: "CLOSED", requires: ["context.outcome"] },
  DISMISS: { from: ["NEW", "IN_REVIEW", "VALIDATED"], to: "DISMISSED", requires: ["reason_code", "note"] },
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
const fail = (status, code, message, extra = {}) => {
  throw new ApiError(status, { code, message, fields: [], ...extra });
};
/** Spring's answer for a path the engine does not have: 404 with no `code`. */
const springNotFound = (path) => {
  throw new ApiError(404, { timestamp: new Date().toISOString(), status: 404, error: "Not Found", path });
};
/** Epoch ms to a UTC instant as the engine writes it, e.g. 2026-06-12T05:08:00Z. */
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z"));
/** "10:38" in campaign time, for sentences. */
const localTime = (ms) => new Date(ms + OFFSET_MIN * MIN).toISOString().slice(11, 16);
const hourOf = (ms) => new Date(ms + OFFSET_MIN * MIN).getUTCHours();
const hashOf = (text) => [...text].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
const fires = (measured, threshold, op) => (op === ">=" ? measured >= threshold : measured > threshold);
const median = (values) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return +(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2).toFixed(1);
};
const ratio = (a, b) => (b ? +(a / b).toFixed(3) : null);
// As in the engine: dismissal_rate is dismissed / (confirmed + dismissed).
// Flags not yet confirmed or dismissed are left out, so the rate is null
// until one is decided. A confirmed flag that is not closed is also open.
function decided(flags) {
  const confirmed = flags.filter((f) => CONFIRMED.has(f.status)).length;
  const dismissed = flags.filter((f) => f.status === "DISMISSED").length;
  return { confirmed, dismissed, dismissal_rate: ratio(dismissed, confirmed + dismissed) };
}
const blank = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

// ------------------------------------------------------------------ state

let db;
const listeners = new Set();

function buildRules() {
  return new Map(
    RULES.map((r) => {
      const versions = r.history.map((h) => ({
        version: h.version, params: clone(h.params), severity: r.severity, enabled: r.enabled, active: false,
        approved_by: h.approved_by, approved_at: h.approved_at, note: h.note, suggestion_id: null,
      }));
      const latest = versions[versions.length - 1];
      latest.active = true;
      return [r.rule_id, { ...clone(r), version: latest.version, params: clone(latest.params), enabled: latest.enabled, approved_by: latest.approved_by, approved_at: latest.approved_at, versions }];
    }),
  );
}

function newFlag(def) {
  return {
    id: def.id, def, rule_id: def.rule, worker_ref: def.worker, area_path: def.area, day: DAY, measured: def.measured,
    event_at: at(def.event), detected_at: at(def.detected),
    released: false, suppressed: false, status: "NEW", level: 1, row_version: 1, context: {}, trail: [],
    ack_due: null, close_due: null, esc_next: null, close_escalated: false, closed_at: null,
    email_at: null, emailed: false, applied: new Set(), comment_checks: [],
    explanation_source: def.id === 1004 && !ENGINE ? "ai" : "template",
  };
}

function createDb(startAt) {
  db = {
    now: DAY_START,
    replay: { state: "PAUSED", speed: 60 },
    rules: buildRules(),
    flags: new Map(FLAG_SCRIPT.map((def) => [def.id, newFlag(def)])),
    suggestions: [],
    nextSuggestionId: 1,
    changed: new Map(),
  };
  advanceTo(startAt);
  db.changed.clear();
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
  for (const f of db.flags.values()) {
    if (!f.released && !f.suppressed && f.detected_at <= m) release(f);
  }
  for (const f of db.flags.values()) {
    if (!f.released) continue;
    // Digest emails for medium and low flags (not built in the engine yet).
    if (!ENGINE && f.email_at && !f.emailed && m >= f.email_at) {
      f.emailed = true;
      if (!FINAL.has(f.status)) {
        const digest = f.def.rule && db.rules.get(f.rule_id).severity === "low" ? "end-of-day digest" : "hourly digest";
        if (f.def.email_fails) {
          f.trail.push({ at: f.email_at, actor: "dispatcher", action: "EMAIL_FAILED", note: `The ${digest} to the field supervisor failed after retries at 1, 5 and 15 minutes.` });
        } else {
          f.trail.push({ at: f.email_at, actor: "dispatcher", action: "EMAIL_SENT", note: `Included in the ${digest} to the field supervisor.` });
        }
        markChanged(f, "updated");
      }
    }
    // Simulated supervisor steps.
    f.def.actions.forEach((step, index) => {
      if (f.applied.has(index) || at(step.at) > m) return;
      f.applied.add(index);
      const user = USERS.find((u) => u.user_id === step.by);
      try {
        doTransition(f, user, { action: step.action, note: step.note, reason_code: step.reason_code, context: step.context, comment_check: step.comment_check }, at(step.at), true);
      } catch {
        // A real user moved the flag first; the simulated step no longer applies.
      }
    });
    // Escalation as the engine's FindingStore.escalate does it. The engine-today profile is an older engine without it.
    if (ENGINE || FINAL.has(f.status)) continue;
    const max = MAX_LEVEL[f.severity];
    if (f.status === "NEW" && f.esc_next && m >= f.esc_next && f.level < max) {
      const due = f.esc_next;
      escalate(f, due, `Nobody started review within ${f.severity === "high" ? "30 minutes" : "4 hours"}`);
      // The engine restarts the review timer at each level, also at the last one.
      f.ack_due = due + WAIT[f.severity];
      f.esc_next = f.level < max ? f.ack_due : null;
    }
    // A missed close deadline raises a flag under review only to the district supervisor, never higher.
    if (!f.close_escalated && f.status !== "NEW" && f.close_due && m >= f.close_due && f.level < 2) {
      f.close_escalated = true;
      escalate(f, f.close_due, "Not closed by its deadline");
    }
  }
}

function release(f) {
  const rule = db.rules.get(f.rule_id);
  if (!rule.enabled || !fires(f.measured, rule.params[rule.key], rule.op)) {
    f.suppressed = true; // the active rule no longer raises it
    return;
  }
  f.released = true;
  f.rule_version = rule.version;
  f.rule_params = clone(rule.params);
  f.threshold = rule.params[rule.key];
  f.severity = rule.severity;
  const t = f.detected_at;
  f.ack_due = WAIT[f.severity] ? t + WAIT[f.severity] : null;
  f.close_due = f.severity === "high" ? t + 4 * HOUR : f.severity === "medium" ? DAY_PLUS_2 : null;
  f.esc_next = f.ack_due;
  f.trail.push({ at: t, actor: "engine", action: "RAISED", to_status: "NEW", note: `Raised by ${rule.rule_id} version ${rule.version}.` });
  if (ENGINE) {
    // The engine writes an outbox row; no dispatcher sends it yet.
  } else if (f.severity === "high") {
    f.trail.push({ at: t, actor: "dispatcher", action: "EMAIL_SENT", note: "Emailed the field supervisor at once." });
  } else {
    // Hourly digest on the next full hour of campaign time; low flags at 20:00.
    const offset = OFFSET_MIN * MIN;
    f.email_at = f.severity === "medium" ? Math.ceil((t + offset + 1) / HOUR) * HOUR - offset : at("20:00");
  }
  markChanged(f, "created");
}

function escalate(f, time, why) {
  f.level += 1;
  const role = LEVEL_ROLE[f.level];
  f.trail.push({ at: time, actor: "engine", action: "ESCALATED", note: `${why}. Sent to the ${role} as well; the field supervisor keeps access.` });
  f.trail.push({ at: time, actor: "dispatcher", action: "EMAIL_SENT", note: `Emailed the ${role}.` });
  markChanged(f, "escalated");
}

function tick() {
  if (ENGINE || !db || db.replay.state !== "RUNNING") return;
  const target = Math.min(db.now + db.replay.speed * 1000, DAY_END);
  advanceTo(target);
  if (db.now >= DAY_END) db.replay.state = "FINISHED";
  flush();
}

function flush() {
  const user = currentUser();
  for (const [id, change] of db.changed) {
    const f = db.flags.get(id);
    if (user && canSee(user, f)) emit({ type: "flag", data: { id, change, status: f.status, row_version: f.row_version } });
  }
  db.changed.clear();
  emit({ type: "clock", data: replayState() });
}

function emit(event) {
  for (const fn of listeners) {
    try {
      fn(event);
    } catch (e) {
      console.error(e);
    }
  }
}

/** Live updates, the mock's stand-in for GET /api/stream. Returns an unsubscribe function. */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------------------------------------------------------------- access

function currentUser() {
  if (ENGINE) return ENGINE_USER;
  const id = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(SESSION_KEY) : null;
  return USERS.find((u) => u.user_id === id) || null;
}
function requireUser() {
  const user = currentUser();
  if (!user) fail(401, "SIGN_IN", "Sign in first.");
  return user;
}
const inAreas = (user, areaPath) => user.areas.some((p) => areaPath.startsWith(p));
const canSee = (user, f) => f.released && inAreas(user, f.area_path);
const canAct = (user, f) => canSee(user, f) && f.level >= user.level;
function visibleFlag(user, id) {
  const f = db.flags.get(Number(id));
  if (!f || !canSee(user, f)) fail(404, "NOT_FOUND", "Flag not found.");
  return f;
}
const visibleFlags = (user) => [...db.flags.values()].filter((f) => canSee(user, f));

// -------------------------------------------------------------- workflow

const INVALID = "Check the marked fields.";

// Like the engine's ContextRules: every unknown or wrong field is marked in
// one 422 INVALID; then linked flags must exist.
function validateContext(user, context) {
  if (context == null) return {};
  if (typeof context !== "object" || Array.isArray(context)) fail(422, "INVALID", INVALID, { fields: ["context"] });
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
  if (wrong.length) fail(422, "INVALID", INVALID, { fields: wrong });
  for (const id of context.linked_flag_ids || []) {
    const linked = db.flags.get(Number(id));
    if (!linked || !canSee(user, linked)) fail(422, "INVALID", "A linked flag was not found.", { fields: ["context.linked_flag_ids"] });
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

const actorOf = (user) => (ENGINE ? ENGINE_ACTOR : user.user_id);

// Checks run in the engine's order: 404, 409 CHANGED, 422 FINAL,
// MOVE_NOT_ALLOWED, INVALID context, then MISSING_FIELD on the merged context.
// READ_ONLY (403) is proposed, so only the full profile has it.
function doTransition(f, user, body, time, simulated = false) {
  if (!canSee(user, f)) fail(404, "NOT_FOUND", "Flag not found.");
  if (!canAct(user, f)) fail(403, "READ_ONLY", readOnlyReason(user, f));
  if (!simulated && body.row_version !== f.row_version) fail(409, "CHANGED", "Someone else changed this flag. Reload it.");
  if (FINAL.has(f.status)) fail(422, "FINAL", "This flag is already finished.");
  const move = MOVES[body.action];
  if (!move) fail(422, "INVALID", INVALID, { fields: ["action"] });
  if (!move.from.includes(f.status)) fail(422, "MOVE_NOT_ALLOWED", `${body.action} is not possible from ${f.status}.`);
  const patch = validateContext(user, body.context);
  if (body.reason_code != null && !REASONS.includes(body.reason_code)) fail(422, "INVALID", INVALID, { fields: ["reason_code"] });
  if (body.note != null && String(body.note).length > 500) fail(422, "INVALID", INVALID, { fields: ["note"] });
  if (body.comment_check != null && !validCommentCheck(body.comment_check, body.action)) fail(422, "INVALID", INVALID, { fields: ["comment_check"] });
  const merged = { ...f.context };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete merged[k];
    else merged[k] = v;
  }
  const missing = move.requires.filter((field) => (field.startsWith("context.") ? blank(merged[field.slice(8)]) : blank(body[field])));
  if (missing.length) fail(422, "MISSING_FIELD", "Fill in the missing fields first.", { fields: missing });

  const from = f.status;
  const changes = applyContext(f, patch);
  f.status = move.to;
  f.row_version += 1;
  // Any move stops the start-review timer; a final move stops the close timer.
  f.ack_due = null;
  f.esc_next = null;
  if (FINAL.has(move.to)) {
    f.close_due = null;
    f.closed_at = time;
  }
  if (body.action === "START_REVIEW") f.reviewed_at = time;
  f.trail.push({
    at: time, actor: actorOf(user), action: body.action, from_status: from, to_status: move.to,
    reason_code: body.action === "DISMISS" ? body.reason_code : null, note: blank(body.note) ? null : body.note, changes,
  });
  // Kept apart from the trail, which everyone who can see the flag reads.
  if (body.comment_check?.warned) {
    f.comment_checks.push({ at: time, actor: actorOf(user), overridden: body.comment_check.overridden, verdicts: [...body.comment_check.verdicts] });
  }
  if (body.action === "DISMISS") recomputeSuggestions();
  markChanged(f, "updated");
}

/** A dismissal's comment check: which warnings were shown, and whether it was saved anyway. Not in the engine yet. */
function validCommentCheck(c, action) {
  return (
    !ENGINE && action === "DISMISS" && typeof c === "object" && !Array.isArray(c) &&
    typeof c.warned === "boolean" && typeof c.overridden === "boolean" && (c.warned || !c.overridden) &&
    Array.isArray(c.verdicts) && c.verdicts.length <= VERDICTS.size && c.verdicts.every((v) => VERDICTS.has(v))
  );
}

function readOnlyReason(user, f) {
  if (user.level === 2) return "Not escalated to you yet. The field supervisor is responsible for this flag; you can act once it is escalated.";
  if (user.level === 3) return "Not escalated to the campaign manager yet. You can read it; the supervisors are responsible.";
  return f && FINAL.has(f.status) ? "This flag is final." : "You can read this flag but not change it.";
}

// ------------------------------------------------------- serialisation

const ruleOf = (f) => db.rules.get(f.rule_id);

/** The rule's explanation template filled in, as the engine does. */
function explanation(f) {
  const rule = ruleOf(f);
  if (f.explanation_source === "ai") {
    // Sample of an AI-written explanation, for flag 1004 (R-LOAD-01).
    return `${f.worker_ref} has given out or returned ${f.measured}% more of one product than they received, against a limit of ${f.threshold}%. Before calling, check whether a shipment to them is still waiting to be accepted in the app.`;
  }
  const values = { ...f.rule_params, measured: f.measured, threshold: f.threshold };
  return rule.explanation.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
}

// Evidence keys, as the engine's checks send them (team branch `unknown`,
// 23 Dec 2026). outside_area is not built in the engine; its keys are what the
// dashboard proposes. EVIDENCE_LABELS in utils/constants.js labels them all.
const DAYS = 24 * HOUR;
function evidence(f) {
  const m = f.measured;
  const p = f.rule_params;
  const h = hashOf(f.worker_ref || f.area_path);
  const product = `PVAR-SEED-00${1 + (h % 3)}`; // made up, shaped like an HCM product variant id
  switch (ruleOf(f).check) {
    case "delivery_rate":
      return { deliveries: m, window_start: iso(f.event_at - p.window_minutes * MIN), window_end: iso(f.event_at) };
    case "outside_area": {
      const total = 30 + (h % 20);
      return { deliveries_today: total, deliveries_far: Math.round((total * m) / 100), share_far_pct: m, distance_limit_m: p.max_distance_m, median_distance_far_m: 1200 + (h % 900) };
    }
    case "load_mismatch": {
      const stock = { product, received_accepted: 0, in_transit: 0, rejected: 0, given_out: 0, returned: 0, return_unconfirmed: 0, gap_units: 0, products_over_limit: 1 };
      if (p.mode === "not_returned") {
        stock.received_accepted = 300 + (h % 5) * 20;
        stock.gap_units = Math.round((stock.received_accepted * m) / 100);
        stock.returned = 10 + (h % 10);
        stock.given_out = stock.received_accepted - stock.gap_units - stock.returned;
        return { ...stock, round: 1, round_closed_at: iso(f.event_at), round_closed_by: "next_round_started", last_given_at: iso(f.event_at - 2 * DAYS), block_flagged_median_pct: m };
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
        last_issue_at: f.def.never_issued ? null : iso(f.event_at - (2 + (h % 3)) * DAYS), last_given_at: iso(f.event_at), block_flagged_median_pct: m,
      };
    }
    case "unconfirmed_shipment":
      return {
        open_to_worker: 1, open_returns: 0, open_between_stores: 0, open_units: 40 + (h % 20), products: 1,
        oldest_sent_at: iso(f.event_at - m * DAYS), days_open: m, later_accepted_same_product: false, gave_out_same_product_after: false, block_flagged_median_days: m,
      };
    case "outside_hours":
      return { outside_hours: m, earliest: iso(f.event_at - (m - 1) * 7 * MIN), latest: iso(f.event_at), working_hours: `${String(p.start_hour).padStart(2, "0")}:00 to ${p.end_hour}:00` };
    case "late_sync":
      return {
        record_saved_at: iso(f.event_at - m * HOUR), record_arrived_at: iso(f.event_at), wait_hours: m,
        late_records: 3 + (h % 5), records_that_day: 30 + (h % 20), area_p90_wait_hours: 6 + (h % 6),
      };
    case "coverage_gap": {
      const target = 90 + (h % 40);
      const roundDay = 3;
      const expected = Math.floor((target * Math.min(roundDay, p.round_days)) / p.round_days);
      const visited = Math.round(expected * (1 - m / 100));
      return { children_target: target, children_expected: expected, children_visited: visited, round_day: roundDay, uncovered_pct: m };
    }
    case "duplicate_beneficiary":
      return { same_dose_again: m, repeats_of_own_record: m, repeats_of_another_worker: 0, possible_double_registrations: 0, beneficiaries_affected: m };
    default:
      return {};
  }
}

const actorLabel = (actor) => {
  if (ACTORS[actor]) return ACTORS[actor];
  const u = USERS.find((x) => x.user_id === actor);
  return u ? `${u.display_name} (${ROLE_LABEL[u.role]})` : actor;
};

function allowedActions(user, f) {
  if (!canAct(user, f) || FINAL.has(f.status)) return [];
  return Object.keys(MOVES).filter((a) => MOVES[a].from.includes(f.status));
}

// The engine's fields first; the full profile adds the proposed ones.
function listItem(f, user) {
  const rule = ruleOf(f);
  const item = {
    id: f.id, title: rule.title, severity: f.severity, status: f.status, level: f.level,
    worker_ref: f.worker_ref, area_path: f.area_path, event_at: iso(f.event_at), ack_due_at: iso(f.ack_due),
  };
  if (ENGINE) return item;
  return {
    ...item, rule_id: f.rule_id, measured: f.measured, threshold: f.threshold, unit: rule.unit,
    close_due_at: iso(f.close_due), area_name: AREA_NAMES[f.area_path], can_act: canAct(user, f),
  };
}

function detail(f, user) {
  const rule = ruleOf(f);
  const flag = {
    id: f.id, status: f.status, severity: f.severity, level: f.level, row_version: f.row_version,
    title: rule.title, explanation: explanation(f), innocent_reason: rule.innocent_reason,
    worker_ref: f.worker_ref, area_path: f.area_path, day: f.day,
    rule: { id: rule.rule_id, version: f.rule_version, params: clone(f.rule_params) },
    measured: f.measured, threshold: f.threshold, evidence: evidence(f), context: clone(f.context),
    event_at: iso(f.event_at), detected_at: iso(f.detected_at), ack_due_at: iso(f.ack_due), close_due_at: iso(f.close_due),
    allowed_actions: allowedActions(user, f),
    trail: f.trail.map((e) => {
      const entry = {
        at: iso(e.at), actor: e.actor, action: e.action, from_status: e.from_status ?? null, to_status: e.to_status ?? null,
        reason_code: e.reason_code ?? null, note: e.note ?? null,
      };
      return ENGINE ? entry : { ...entry, actor_label: actorLabel(e.actor), changes: clone(e.changes) ?? null };
    }),
  };
  if (ENGINE) return flag;
  return {
    ...flag, explanation_source: f.explanation_source, area_name: AREA_NAMES[f.area_path], unit: rule.unit,
    read_only_reason: canAct(user, f) ? null : readOnlyReason(user, f),
  };
}

// Deliveries per hour on the flag's day: the worker's, or the whole area's
// for an area flag (worker_ref null).
function activity(f, user) {
  const h = hashOf(f.worker_ref || f.area_path);
  const scale = f.worker_ref ? 1 : 6;
  const nowHour = hourOf(db.now);
  const check = ruleOf(f).check;
  const hours = [];
  for (let hour = 4; hour <= Math.min(23, nowHour); hour += 1) {
    let n = hour < 6 || hour > 19 ? (h + hour) % 3 : 5 + ((h * 7 + hour * 13) % 8);
    if (hour === 13) n = Math.floor(n / 2);
    if (hour < 5 || hour >= 22) n = 0;
    hours.push({ hour, deliveries: n * scale });
  }
  // Make the worker's own flags visible in the shape of their day.
  for (const other of db.flags.values()) {
    if (!f.worker_ref || !other.released || other.worker_ref !== f.worker_ref) continue;
    const slot = hours.find((x) => x.hour === hourOf(other.event_at));
    const kind = ruleOf(other).check;
    if (!slot) continue;
    if (kind === "delivery_rate") slot.deliveries += other.measured;
    if (kind === "outside_hours") slot.deliveries = Math.max(slot.deliveries, other.measured);
  }
  const syncFlag = check === "late_sync";
  const lastSync = syncFlag ? f.event_at : db.now - ((h % 25) + 3) * MIN;
  return {
    worker_ref: f.worker_ref,
    area_path: f.area_path,
    date: f.day,
    hours: hours.filter((x) => x.hour >= 5 || x.deliveries > 0),
    last_sync_at: iso(Math.min(lastSync, db.now)),
    other_flags: f.worker_ref ? visibleFlags(user).filter((x) => x.worker_ref === f.worker_ref && x.id !== f.id).map((x) => x.id) : [],
  };
}

// Areas come sorted as the engine sorts them: most high flags, then most open.
const byUrgency = (a, b) => b.high - a.high || b.open - a.open || a.area_path.localeCompare(b.area_path);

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
    const paths = [...new Set(open.map((f) => f.area_path))];
    const areas = paths.map((path) => {
      const here = open.filter((f) => f.area_path === path);
      return { area_path: path, open: here.length, high: here.filter((f) => f.severity === "high").length };
    });
    return { ...counts, areas: areas.sort(byUrgency) };
  }
  const overdue = open.filter((f) => (f.ack_due && db.now > f.ack_due) || (f.close_due && db.now > f.close_due));
  return {
    ...counts,
    overdue: overdue.length,
    by_status: Object.fromEntries(STATUSES.map((s) => [s, flags.filter((f) => f.status === s).length])),
    areas: AREAS.filter((a) => inAreas(user, a.area_path)).map((a) => {
      const here = open.filter((f) => f.area_path === a.area_path);
      return { area_path: a.area_path, name: a.name, open: here.length, high: here.filter((f) => f.severity === "high").length, escalated: here.filter((f) => f.level > 1).length };
    }).sort(byUrgency),
  };
}

// GET /api/flags as the engine answers it: status and severity take comma
// lists, rule_id one id, area a path ending in "/", from/to compare with the
// flag's day; sorted by severity, then ack_due_at (empty last), then id; the
// cursor is the offset as a string.
function listFlags(user, q) {
  const split = (v) => (v ? String(v).split(",").map((s) => s.trim()).filter(Boolean) : null);
  const statuses = split(q.status);
  const severities = split(q.severity);
  if (q.area && !q.area.endsWith("/")) fail(422, "INVALID", INVALID, { fields: ["area"] });
  const limit = q.limit === undefined ? 50 : Number(q.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) fail(422, "INVALID", INVALID, { fields: ["limit"] });
  const offset = q.cursor === undefined ? 0 : Number(q.cursor);
  if (!Number.isInteger(offset) || offset < 0) fail(422, "INVALID", INVALID, { fields: ["cursor"] });
  let items = visibleFlags(user).filter((f) =>
    (!statuses || statuses.includes(f.status)) &&
    (!severities || severities.includes(f.severity)) &&
    (!q.rule_id || f.rule_id === q.rule_id) &&
    (!q.area || f.area_path.startsWith(q.area)) &&
    (q.escalated === undefined || q.escalated === "" || (q.escalated === "true") === f.level > 1) &&
    (!q.from || f.day >= q.from) &&
    (!q.to || f.day <= q.to),
  );
  items.sort((a, b) =>
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (a.ack_due ?? Infinity) - (b.ack_due ?? Infinity) || a.id - b.id,
  );
  const total = items.length;
  items = items.slice(offset, offset + limit);
  const next = offset + limit < total ? String(offset + limit) : null;
  return { items: items.map((f) => listItem(f, user)), total, next_cursor: next };
}

function areaCollection(user) {
  return {
    type: "FeatureCollection",
    features: AREAS.filter((a) => inAreas(user, a.area_path)).map((a) => ({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: clone(a.polygon) },
      properties: { area_path: a.area_path, name: a.name, parent_path: a.parent_path, households_target: a.households_target },
    })),
  };
}

function me(user) {
  return {
    user_id: user.user_id, display_name: user.display_name, role: user.role, level: user.level,
    areas: user.areas.map((p) => ({ area_path: p, name: AREA_NAMES[p] || p })),
    permissions: clone(user.permissions), campaign: clone(CAMPAIGN),
  };
}

function replayState() {
  const span = DAY_END - DAY_START;
  const done = Math.max(0, Math.min(1, (db.now - DAY_START) / span));
  return {
    state: db.replay.state, speed: db.replay.speed, now: iso(db.now), day_start: iso(DAY_START), day_end: iso(DAY_END),
    events_released: Math.round(6240 * done), events_total: 6240,
  };
}

// ------------------------------------------------------ rules and tuning

function ruleStats(user, rule) {
  const flags = visibleFlags(user).filter((f) => f.rule_id === rule.rule_id);
  const dismissed = flags.filter((f) => f.status === "DISMISSED");
  const reasons = {};
  for (const f of dismissed) {
    const step = [...f.trail].reverse().find((e) => e.action === "DISMISS");
    if (step?.reason_code) reasons[step.reason_code] = (reasons[step.reason_code] || 0) + 1;
  }
  return {
    flags: flags.length,
    open: flags.filter((f) => !FINAL.has(f.status)).length,
    closed: flags.filter((f) => f.status === "CLOSED").length,
    ...decided(flags),
    dismiss_reasons: reasons,
  };
}

function ruleOut(user, rule) {
  return {
    rule_id: rule.rule_id, version: rule.version, check: rule.check, title: rule.title, severity: rule.severity,
    enabled: rule.enabled, explanation: rule.explanation, params: clone(rule.params), threshold_param: rule.key,
    tunable: clone(rule.tunable), unit: rule.unit, innocent_reason: rule.innocent_reason,
    approved_by: rule.approved_by, approved_by_label: rule.approved_by && actorLabel(rule.approved_by),
    approved_at: rule.approved_at, stats: ruleStats(user, rule),
    pending_suggestions: db.suggestions.filter((s) => s.rule_id === rule.rule_id && !s.decision).length,
  };
}

function lastDismissReason(f) {
  return [...f.trail].reverse().find((e) => e.action === "DISMISS")?.reason_code;
}

function recomputeSuggestions() {
  for (const rule of db.rules.values()) {
    if (!rule.tunable.length) continue;
    const step = rule.tunable.find((t) => t.param === rule.key)?.step || 1;
    const flags = [...db.flags.values()].filter((f) => f.released && f.rule_id === rule.rule_id);
    const dismissed = flags.filter((f) => f.status === "DISMISSED" && THRESHOLD_REASONS.has(lastDismissReason(f)));
    if (dismissed.length < SUGGESTION_MIN_DISMISSALS) continue;
    const confirmed = flags.filter((f) => ["VALIDATED", "ACTION", "CLOSED"].includes(f.status));
    const maxDismissed = Math.max(...dismissed.map((f) => f.measured));
    const minConfirmed = confirmed.length ? Math.min(...confirmed.map((f) => f.measured)) : null;
    let proposed = Math.ceil((maxDismissed * 1.1) / step) * step;
    proposed = +proposed.toFixed(2);
    const current = rule.params[rule.key];
    if (proposed <= current) continue;
    const overlap = minConfirmed != null && !fires(minConfirmed, proposed, rule.op);
    const reasons = {};
    for (const f of dismissed) reasons[lastDismissReason(f)] = (reasons[lastDismissReason(f)] || 0) + 1;
    const wouldRemove = overlap ? 0 : dismissed.filter((f) => !fires(f.measured, proposed, rule.op)).length;
    const kept = overlap ? confirmed.length : confirmed.filter((f) => fires(f.measured, proposed, rule.op)).length;
    const label = rule.tunable.find((t) => t.param === rule.key)?.label.toLowerCase() || rule.key;
    const value = overlap ? null : proposed;
    if (db.suggestions.some((s) => s.rule_id === rule.rule_id && s.decision && s.proposed_value === value)) continue;
    const fields = {
      rule_id: rule.rule_id, rule_title: rule.title, param: rule.key, current_value: current, proposed_value: value,
      evidence: {
        dismissals: dismissed.length, reasons, largest_dismissed_measured: maxDismissed, smallest_confirmed_measured: minConfirmed,
        would_remove: wouldRemove, confirmed_kept: kept, confirmed_total: confirmed.length,
      },
      note: overlap
        ? `No safe value: a dismissed flag measured ${maxDismissed} but a confirmed one measured ${minConfirmed}. False alarms and real issues overlap, so no change is suggested.`
        : `Changing the ${label} from ${current} to ${proposed} would have removed ${wouldRemove} of ${dismissed.length} false alarms and kept ${kept} of ${confirmed.length} confirmed flags.`,
      note_source: "template",
    };
    const pending = db.suggestions.find((s) => s.rule_id === rule.rule_id && !s.decision);
    if (pending) Object.assign(pending, fields);
    else db.suggestions.push({ id: db.nextSuggestionId++, ...fields, decision: null, decided_by: null, decided_at: null, created_at: iso(db.now) });
  }
}

function createVersion(user, rule, change, extra = {}) {
  if (!user.permissions.edit_rules) fail(403, "READ_ONLY", "Only a rules owner can change a rule.");
  if (change.base_version !== rule.version) fail(409, "CHANGED", `Version ${rule.version} is now active. Review it before saving.`);
  const params = { ...rule.params };
  for (const [key, value] of Object.entries(change.params || {})) {
    const spec = rule.tunable.find((t) => t.param === key);
    if (!spec) fail(422, "INVALID", `${key} cannot be tuned.`, { fields: [`params.${key}`] });
    const n = Number(value);
    if (!Number.isFinite(n) || n < spec.min || n > spec.max) fail(422, "INVALID", `${spec.label} must be between ${spec.min} and ${spec.max}.`, { fields: [`params.${key}`] });
    params[key] = n;
  }
  if (change.severity && !(change.severity in SEVERITY_RANK)) fail(422, "INVALID", INVALID, { fields: ["severity"] });
  rule.versions.forEach((v) => (v.active = false));
  const version = {
    version: rule.version + 1, params, severity: change.severity || rule.severity,
    enabled: change.enabled ?? rule.enabled, active: true, approved_by: user.user_id, approved_at: iso(db.now),
    note: change.note || null, suggestion_id: extra.suggestion_id ?? null,
  };
  rule.versions.push(version);
  Object.assign(rule, { version: version.version, params: clone(params), severity: version.severity, enabled: version.enabled, approved_by: user.user_id, approved_at: version.approved_at });
  recomputeSuggestions();
  return rule;
}

function preview(user, rule, params) {
  const merged = { ...rule.params };
  for (const [key, value] of Object.entries(params || {})) {
    if (!rule.tunable.some((t) => t.param === key)) fail(422, "INVALID", `${key} cannot be tuned.`, { fields: [`params.${key}`] });
    if (!Number.isFinite(Number(value))) fail(422, "INVALID", "Enter a number.", { fields: [`params.${key}`] });
    merged[key] = Number(value);
  }
  const threshold = merged[rule.key];
  const day = [...db.flags.values()].filter((f) => f.rule_id === rule.rule_id && inAreas(user, f.area_path));
  const candidates = [...day.map((f) => f.measured), ...rule.near_misses];
  const confirmed = day.filter((f) => f.released && ["VALIDATED", "ACTION", "CLOSED"].includes(f.status));
  const dismissed = day.filter((f) => f.status === "DISMISSED");
  return {
    date: CAMPAIGN.day, params: merged,
    would_flag: candidates.filter((m) => fires(m, threshold, rule.op)).length,
    currently_flagged: candidates.filter((m) => fires(m, rule.params[rule.key], rule.op)).length,
    confirmed_kept: confirmed.filter((f) => fires(f.measured, threshold, rule.op)).length,
    confirmed_total: confirmed.length,
    dismissed_avoided: dismissed.filter((f) => !fires(f.measured, threshold, rule.op)).length,
    dismissed_total: dismissed.length,
  };
}

function draftRule(user, text) {
  const s = String(text || "").toLowerCase();
  if (!s.trim()) fail(422, "MISSING_FIELD", "Describe the rule in a sentence.", { fields: ["text"] });
  let ruleId;
  let params;
  let m;
  if ((m = s.match(/(\d+)\s*(?:or more\s*)?deliver\w*\s*(?:in|within)\s*(\d+)\s*min/))) {
    ruleId = "R-RATE-01";
    params = { max_events: Number(m[1]), window_minutes: Number(m[2]) };
  } else if ((m = s.match(/(\d+(?:\.\d+)?)\s*(km|kilomet\w*|m|met\w*)\b/)) && /(outside|far|from|away)/.test(s)) {
    ruleId = "R-AREA-01";
    params = { max_distance_m: m[2].startsWith("k") ? Number(m[1]) * 1000 : Number(m[1]) };
  } else if ((m = s.match(/(\d+)\s*hours?/)) && /sync/.test(s)) {
    ruleId = "R-SYNC-01";
    params = { max_wait_hours: Number(m[1]) };
  } else if ((m = s.match(/(\d+)\s*days?/)) && /(confirm|arriv|shipment|sent)/.test(s)) {
    ruleId = "R-LOAD-03";
    params = { worker_days: Number(m[1]) };
  } else if ((m = s.match(/(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/)) && /(return|left ?over|kept)/.test(s)) {
    ruleId = "R-LOAD-02";
    params = { max_unaccounted_pct: Number(m[1]) };
  } else if ((m = s.match(/(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/)) && /(pack|load|stock|issued)/.test(s)) {
    ruleId = "R-LOAD-01";
    params = { max_unaccounted_pct: Number(m[1]) };
  } else if ((m = s.match(/(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/)) && /(household|skip|reach|visit)/.test(s)) {
    ruleId = "R-SKIP-01";
    params = { max_uncovered_pct: Number(m[1]) };
  } else {
    fail(422, "INVALID", "Could not turn that into one of the nine checks. Try: \"Flag more than 25 deliveries in 10 minutes\".", { fields: ["text"] });
  }
  const rule = db.rules.get(ruleId);
  return {
    rule_id: ruleId, check: rule.check,
    draft: { base_version: rule.version, params: { ...rule.params, ...params }, severity: rule.severity, enabled: true, note: `Drafted from: "${String(text).trim()}"` },
    preview: preview(user, rule, params),
    source: "ai",
  };
}

// --------------------------------------------------------------- metrics

// Response numbers only. Real data has no confirmed anomalies, so there is
// no recall or precision; SMEs review a sample of flags instead.
function metricsBlock(flags) {
  const closed = flags.filter((f) => f.status === "CLOSED");
  const reviewed = flags.filter((f) => f.reviewed_at);
  return {
    flags_raised: flags.length,
    open: flags.filter((f) => !FINAL.has(f.status)).length,
    closed: closed.length,
    ...decided(flags),
    escalated: flags.filter((f) => f.level > 1).length,
    median_event_to_flag_min: median(flags.map((f) => (f.detected_at - f.event_at) / MIN)),
    median_flag_to_review_min: median(reviewed.map((f) => (f.reviewed_at - f.detected_at) / MIN)),
    median_flag_to_close_min: median(closed.map((f) => (f.closed_at - f.detected_at) / MIN)),
  };
}

function metrics(user) {
  const flags = visibleFlags(user);
  const byRule = [...db.rules.values()].map((rule) => {
    const mine = flags.filter((f) => f.rule_id === rule.rule_id);
    const closed = mine.filter((f) => f.status === "CLOSED");
    return {
      rule_id: rule.rule_id, title: rule.title, flags: mine.length, closed: closed.length, ...decided(mine),
      median_flag_to_close_min: median(closed.map((f) => (f.closed_at - f.detected_at) / MIN)),
    };
  });
  const byArea = AREAS.filter((a) => inAreas(user, a.area_path)).map((a) => {
    const here = flags.filter((f) => f.area_path === a.area_path);
    const open = here.filter((f) => !FINAL.has(f.status));
    const closed = here.filter((f) => f.status === "CLOSED");
    return {
      area_path: a.area_path, name: a.name, supervisor_label: supervisorOf(a.area_path)?.display_name || "Unassigned",
      open: open.length, closed: closed.length, ...decided(here), escalated: open.filter((f) => f.level > 1).length,
      coverage_gaps: open.filter((f) => ruleOf(f).check === "coverage_gap").length,
      median_flag_to_close_min: median(closed.map((f) => (f.closed_at - f.detected_at) / MIN)),
    };
  });
  return {
    as_of: iso(db.now), rules_version: Math.max(...[...db.rules.values()].map((r) => r.version)),
    current: metricsBlock(flags), by_rule: byRule, by_area: byArea,
    // Per person, so only for district supervisors and up, and only about people below them.
    ...(user.level >= 2 ? { comment_overrides: commentOverrides(user, flags) } : {}),
  };
}

/** Dismissals saved after a comment warning, per person, over the campaign day the mock holds. */
function commentOverrides(user, flags) {
  const people = new Map();
  for (const f of flags) {
    for (const c of f.comment_checks) {
      const actor = USERS.find((u) => u.user_id === c.actor);
      if (!actor || actor.level >= user.level) continue;
      const p = people.get(actor.user_id) || { user_id: actor.user_id, name: actor.display_name, role: actor.role, warned: 0, overridden: 0 };
      p.warned += 1;
      if (c.overridden) p.overridden += 1;
      people.set(actor.user_id, p);
    }
  }
  const rows = [...people.values()].map((p) => ({ ...p, share: ratio(p.overridden, p.warned), flagged: p.warned >= MIN_WARNED && p.overridden / p.warned >= FLAG_SHARE }));
  rows.sort((a, b) => b.flagged - a.flagged || b.share - a.share || a.name.localeCompare(b.name));
  return { min_warned: MIN_WARNED, flag_share: FLAG_SHARE, people: rows };
}

function brief(user) {
  const s = summary(user);
  const flags = visibleFlags(user);
  const closed = flags.filter((f) => f.status === "CLOSED").length;
  const dismissed = flags.filter((f) => f.status === "DISMISSED").length;
  const time = localTime(db.now);
  const busiest = [...s.areas].sort((a, b) => b.open - a.open)[0];
  const overdue = s.overdue;
  const parts = [
    `By ${time}, ${s.open} flag${s.open === 1 ? " is" : "s are"} open in your areas, ${s.high} of them high.`,
    `${closed} closed and ${dismissed} dismissed today.`,
    overdue ? `${overdue} ${overdue === 1 ? "is" : "are"} past a deadline: start with those.` : "None is past its deadline.",
  ];
  if (busiest?.open) parts.push(`${busiest.name} has the most open flags (${busiest.open}).`);
  return { date: CAMPAIGN.day, text: parts.join(" "), source: "template", open: s.open, high_open: s.high, closed, dismissed, overdue };
}

// ---------------------------------------------------------------- router

const routes = [];
/** `built`: the engine answers this call today, so the engine profile keeps it. */
const route = (method, pattern, handler, built = false) => routes.push({ method, pattern, handler, built });

route("GET", /^\/api\/demo-users$/, () =>
  USERS.map((u) => ({ user_id: u.user_id, display_name: u.display_name, role: u.role, level: u.level, areas_label: u.areas_label })),
);
route("POST", /^\/api\/login$/, (_, __, body) => {
  const user = USERS.find((u) => u.user_id === body?.user_id);
  if (!user) fail(422, "INVALID", "Choose one of the demo users.", { fields: ["user_id"] });
  sessionStorage.setItem(SESSION_KEY, user.user_id);
  return me(user);
});
route("POST", /^\/api\/logout$/, () => {
  sessionStorage.removeItem(SESSION_KEY);
  return null;
});
route("GET", /^\/api\/me$/, () => me(requireUser()));
route("GET", /^\/api\/flags$/, (_, q) => listFlags(requireUser(), q), true);
route("GET", /^\/api\/flags\/summary$/, () => summary(requireUser()), true);
route("GET", /^\/api\/flags\/(\d+)$/, ([id]) => {
  const user = requireUser();
  return detail(visibleFlag(user, id), user);
}, true);
route("GET", /^\/api\/flags\/(\d+)\/activity$/, ([id]) => {
  const user = requireUser();
  return activity(visibleFlag(user, id), user);
}, true);
route("POST", /^\/api\/flags\/(\d+)\/transition$/, ([id], _, body) => {
  const user = requireUser();
  const f = visibleFlag(user, id);
  doTransition(f, user, body || {}, db.now);
  return detail(f, user);
}, true);
route("PATCH", /^\/api\/flags\/(\d+)\/context$/, ([id], _, body) => {
  const user = requireUser();
  const f = visibleFlag(user, id);
  if (!canAct(user, f)) fail(403, "READ_ONLY", readOnlyReason(user, f));
  if (body?.row_version !== f.row_version) fail(409, "CHANGED", "Someone else changed this flag. Reload it.");
  if (FINAL.has(f.status)) fail(422, "FINAL", "This flag is already finished.");
  const patch = validateContext(user, body.context);
  const changes = applyContext(f, patch);
  if (changes) {
    f.row_version += 1;
    f.trail.push({ at: db.now, actor: actorOf(user), action: "CONTEXT_UPDATED", changes });
    markChanged(f, "updated");
  }
  return detail(f, user);
}, true);
route("GET", /^\/health$/, () => ({ status: "UP", data: "ready" }), true);
route("GET", /^\/api\/areas$/, () => areaCollection(requireUser()));
route("GET", /^\/api\/replay$/, () => {
  requireUser();
  return replayState();
});
route("POST", /^\/api\/replay$/, (_, __, body) => {
  const user = requireUser();
  if (!user.permissions.replay) fail(403, "READ_ONLY", "Only the demo admin can control the replay.");
  const speeds = [1, 10, 60, 300, 900];
  if (body?.speed !== undefined && !speeds.includes(body.speed)) fail(422, "INVALID", "Unknown speed.", { fields: ["speed"] });
  switch (body?.command) {
    case "START":
      if (db.replay.state === "FINISHED") fail(422, "MOVE_NOT_ALLOWED", "The day is over. Reset to play it again.");
      db.replay.state = "RUNNING";
      if (body.speed) db.replay.speed = body.speed;
      break;
    case "PAUSE":
      if (db.replay.state === "RUNNING") db.replay.state = "PAUSED";
      break;
    case "SPEED":
      if (!body.speed) fail(422, "MISSING_FIELD", "Choose a speed.", { fields: ["speed"] });
      db.replay.speed = body.speed;
      break;
    case "RESET":
      createDb(DAY_START);
      emit({ type: "reset", data: null });
      break;
    default:
      fail(422, "INVALID", "Unknown command.", { fields: ["command"] });
  }
  flush();
  return replayState();
});
route("GET", /^\/api\/rules$/, () => {
  const user = requireUser();
  const items = [...db.rules.values()].map((r) => ruleOut(user, r));
  return { rules_version: Math.max(...items.map((r) => r.version)), items };
});
route("GET", /^\/api\/rules\/([\w-]+)\/versions$/, ([ruleId]) => {
  requireUser();
  const rule = db.rules.get(ruleId) || fail(404, "NOT_FOUND", "Rule not found.");
  return clone([...rule.versions].reverse()).map((v) => ({ ...v, approved_by_label: v.approved_by && actorLabel(v.approved_by) }));
});
route("POST", /^\/api\/rules\/([\w-]+)\/versions$/, ([ruleId], _, body) => {
  const user = requireUser();
  const rule = db.rules.get(ruleId) || fail(404, "NOT_FOUND", "Rule not found.");
  createVersion(user, rule, body || {});
  return { status: 201, body: ruleOut(user, rule) };
});
route("POST", /^\/api\/rules\/([\w-]+)\/preview$/, ([ruleId], _, body) => {
  const user = requireUser();
  const rule = db.rules.get(ruleId) || fail(404, "NOT_FOUND", "Rule not found.");
  return preview(user, rule, body?.params);
});
route("POST", /^\/api\/rules\/draft$/, (_, __, body) => draftRule(requireUser(), body?.text));
route("GET", /^\/api\/suggestions$/, (_, q) => {
  requireUser();
  const all = q.decision === "ALL";
  return clone(db.suggestions.filter((s) => all || !s.decision)).map((s) => ({ ...s, decided_by_label: s.decided_by && actorLabel(s.decided_by) }));
});
route("POST", /^\/api\/suggestions\/(\d+)\/decision$/, ([id], _, body) => {
  const user = requireUser();
  const s = db.suggestions.find((x) => x.id === Number(id)) || fail(404, "NOT_FOUND", "Suggestion not found.");
  if (!user.permissions.edit_rules) fail(403, "READ_ONLY", "Only a rules owner can decide on a suggestion.");
  if (s.decision) fail(409, "CHANGED", "This suggestion has already been decided.");
  if (!["APPROVE", "REJECT"].includes(body?.decision)) fail(422, "INVALID", "Choose approve or reject.", { fields: ["decision"] });
  if (body.decision === "REJECT" && blank(body.note)) fail(422, "MISSING_FIELD", "Say why you reject this suggestion.", { fields: ["note"] });
  let rule = null;
  if (body.decision === "APPROVE") {
    if (s.proposed_value == null) fail(422, "MOVE_NOT_ALLOWED", "There is no safe value to approve.");
    const target = db.rules.get(s.rule_id);
    createVersion(user, target, { base_version: target.version, params: { [s.param]: s.proposed_value }, note: body.note || `Approved suggestion ${s.id}.` }, { suggestion_id: s.id });
    rule = ruleOut(user, target);
  }
  Object.assign(s, { decision: body.decision, decided_by: user.user_id, decided_at: iso(db.now), decision_note: blank(body.note) ? null : body.note.trim() });
  return { suggestion: clone(s), rule };
});
route("GET", /^\/api\/metrics$/, () => metrics(requireUser()));
route("GET", /^\/api\/brief$/, () => brief(requireUser()));

/** Answer one API call the way the engine would. Throws ApiError on 4xx. */
export async function mockRequest(method, url, body) {
  await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
  const parsed = new URL(url, "http://mock.local");
  const query = Object.fromEntries(parsed.searchParams);
  for (const r of routes) {
    if (r.method !== method || (ENGINE && !r.built)) continue;
    const match = parsed.pathname.match(r.pattern);
    if (!match) continue;
    const result = r.handler(match.slice(1), query, clone(body));
    const out = result && result.status && result.body ? result.body : result;
    flush();
    return clone(out ?? null);
  }
  if (ENGINE) springNotFound(parsed.pathname);
  fail(404, "NOT_FOUND", `No mock for ${method} ${parsed.pathname}.`);
}

// The engine (replay speed 0) has the whole day processed; the full profile
// starts mid-morning so the replay has something to release.
createDb(ENGINE ? DAY_END : DEMO_START);
if (typeof window !== "undefined" && !ENGINE) setInterval(tick, 1000);

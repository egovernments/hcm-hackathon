// Synthetic demo data for the mock API. Every person here is fictional.
// Workers appear only as pseudonyms shaped like the engine's (W- and 10 hex
// digits of a salted hash; made up here). No names, GPS points or child data
// reach any response, as the engine design requires.

import { RULE_INFO } from "../utils/constants.js";

export const TZ = "Asia/Kolkata";
export const OFFSET_MIN = 330;
export const DAY = "2026-06-12";
/** Close-by time for medium flags: the start of the day two days on (engine). */
export const DAY_PLUS_2 = Date.parse("2026-06-14T00:00:00+05:30");

/** Campaign-day time "HH:MM" to epoch ms. */
export const at = (hhmm) => Date.parse(`${DAY}T${hhmm}:00+05:30`);

export const DAY_START = at("05:00");
export const DAY_END = at("23:00");
export const DEMO_START = at("11:00");

export const CAMPAIGN = {
  id: "CMP-SEED-7",
  name: "Seed campaign, round 2 (synthetic)",
  day: DAY,
  tz: TZ,
  synthetic: true,
};

/** The campaign manager's campaigns, as /campaign/v1/_search lists them. All made up. */
export const CAMPAIGNS = [
  { campaignNumber: CAMPAIGN.id, campaignName: CAMPAIGN.name, projectType: "SMC", from: "2026-06-10", to: "2026-06-14", running: true },
  { campaignNumber: "CMP-SEED-6", campaignName: "Seed campaign, round 1 (synthetic)", projectType: "SMC", from: "2026-05-09", to: "2026-05-13", running: true },
  { campaignNumber: "CMP-SEED-5", campaignName: "Seed bednet campaign (synthetic)", projectType: "LLIN", from: "2026-02-02", to: "2026-02-20", running: false },
].map(({ from, to, ...c }) => ({ ...c, tenantId: "demo", timezone: TZ, startDate: Date.parse(`${from}T00:00:00+05:30`), endDate: Date.parse(`${to}T23:59:59+05:30`) }));

/** An earlier campaign is over: its clock stands on the morning after its last day. */
export const MORNING_AFTER = DAY_END + 9 * 3_600_000;

/** Days between the sample day above and the last day of an earlier campaign: 13 May 2026 for round 1. */
export const DAYS_BACK = { "CMP-SEED-6": 30 };

// A 4 x 3 grid of shared vertices, nudged so the wards look hand-drawn.
// GeoJSON order: [longitude, latitude].
const LON0 = 78.36;
const LAT0 = 17.44;
const DLON = 0.013;
const DLAT = 0.012;
const NUDGE = [
  [[0, 0], [0.0012, -0.0006], [-0.0008, 0.0004], [0, 0]],
  [[0.0007, 0.0005], [-0.001, 0.0009], [0.0011, -0.0007], [-0.0004, 0.0006]],
  [[0, 0], [0.0009, -0.0004], [-0.0006, 0.0008], [0, 0]],
];
const vertex = (c, r) => [
  +(LON0 + c * DLON + NUDGE[r][c][0]).toFixed(5),
  +(LAT0 - r * DLAT + NUDGE[r][c][1]).toFixed(5),
];
const cell = (c, r) => [[vertex(c, r), vertex(c + 1, r), vertex(c + 1, r + 1), vertex(c, r + 1), vertex(c, r)]];

export const AREAS = [
  { areaPath: "d1/b1/a1/", name: "Ward 1 north", parentPath: "d1/b1/", householdsTarget: 420, polygon: cell(0, 0) },
  { areaPath: "d1/b1/a2/", name: "Ward 2 market", parentPath: "d1/b1/", householdsTarget: 515, polygon: cell(1, 0) },
  { areaPath: "d1/b1/a3/", name: "Ward 3 river", parentPath: "d1/b1/", householdsTarget: 380, polygon: cell(2, 0) },
  { areaPath: "d1/b2/a4/", name: "Ward 4 hills", parentPath: "d1/b2/", householdsTarget: 290, polygon: cell(0, 1) },
  { areaPath: "d1/b2/a5/", name: "Ward 5 station", parentPath: "d1/b2/", householdsTarget: 460, polygon: cell(1, 1) },
];

export const AREA_NAMES = {
  "d1/": "District 1",
  "d1/b1/": "Block 1",
  "d1/b2/": "Block 2",
  ...Object.fromEntries(AREAS.map((a) => [a.areaPath, a.name])),
};

export const USERS = [
  {
    userId: "sup-aisha",
    displayName: "Aisha Bello",
    role: "FIELD_SUPERVISOR",
    level: 1,
    areas: ["d1/b1/a1/", "d1/b1/a2/", "d1/b1/a3/"],
    areasLabel: "Block 1: wards 1 to 3",
    permissions: { replay: true },
  },
  {
    userId: "sup-ravi",
    displayName: "Ravi Teja",
    role: "FIELD_SUPERVISOR",
    level: 1,
    areas: ["d1/b2/a4/", "d1/b2/a5/"],
    areasLabel: "Block 2: wards 4 and 5",
    permissions: { replay: true },
  },
  {
    userId: "dist-meera",
    displayName: "Meera Nair",
    role: "DISTRICT_SUPERVISOR",
    level: 2,
    areas: ["d1/"],
    areasLabel: "District 1: all wards",
    permissions: { replay: true },
  },
  {
    userId: "cm-samuel",
    displayName: "Samuel Mensah",
    role: "CAMPAIGN_MANAGER",
    level: 3,
    areas: ["d1/"],
    areasLabel: "Whole campaign",
    permissions: { replay: true },
  },
];

export const ROLE_LABEL = {
  FIELD_SUPERVISOR: "field supervisor",
  DISTRICT_SUPERVISOR: "district supervisor",
  CAMPAIGN_MANAGER: "campaign manager",
};

/** Field supervisor responsible for an area (level 1). */
export const supervisorOf = (areaPath) => USERS.find((u) => u.level === 1 && u.areas.some((p) => areaPath.startsWith(p)));

const NAMES = new Map();
/** The name the engine shows for a worker of its demo team: an account name, not a person. Null when there is none. */
export const workerName = (ref) => NAMES.get(ref) ?? null;

/** A made-up worker pseudonym in the engine's shape, e.g. W-3F09A1C27B. */
export function wref(n) {
  let h = (2166136261 ^ (n * 2654435761)) >>> 0;
  let out = "";
  for (let i = 0; i < 10; i += 1) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    h = (h ^ (h >>> 12)) >>> 0;
    out += (h & 15).toString(16);
  }
  const ref = `W-${out.toUpperCase()}`;
  NAMES.set(ref, `distributor_${String(n).padStart(2, "0")}`);
  return ref;
}

// Rules in the engine's new form (rule design: one runner, rules as data):
// a signal that measures, its params, and `when` conditions that must all
// hold. Limits, explanations and innocent reasons are those of the engine's
// rules.yaml on the team branch `unknown` (23 Dec 2026); titles, severities,
// units and `enabled` come from RULE_INFO. A flag's measured value is its
// rule's first condition; the mock treats the other conditions as met.
// Near misses are values that did not fire, so a preview with a lower limit
// has something to show.
const SME_NOTE = "Starting value from the engine's rules.yaml, still to be agreed with the programme SMEs.";
const rule = (id, fields) => ({ id, ...RULE_INFO[id], skipWhen: [], reason: SME_NOTE, ...fields });
const gt = (metric, limit) => ({ metric, op: "GT", limit });
const gte = (metric, limit) => ({ metric, op: "GTE", limit });

export const RULES = [
  rule("R-RATE-01", {
    version: 1,
    signal: "worker_deliveries",
    params: { window_minutes: 10 },
    when: [gt("deliveries_in_window", 20)],
    explanation: "{measured} deliveries were recorded in {window_minutes} minutes. The limit is {threshold}.",
    innocentReason: "Records may have been entered together after the visits.",
    nearMisses: [19, 18, 18, 17, 16, 15, 15, 14],
  }),
  rule("R-LOAD-01", {
    version: 6,
    signal: "worker_stock",
    params: {},
    when: [gt("given_over_received_pct", 5), gte("packs", 10)],
    explanation: "This worker gave out or returned {measured}% more of a product than they received. The limit is {threshold}%.",
    innocentReason: "The worker may not have accepted an issue in the app yet, or it was recorded on another phone.",
    nearMisses: [4.5, 3.8, 2.5],
  }),
  rule("R-LOAD-02", {
    version: 2,
    signal: "worker_stock",
    params: { close_after_days: 7 },
    when: [gt("not_returned_pct", 20), gte("packs", 30)],
    explanation: "After the round closed, {measured}% of the stock this worker received was neither given out nor returned. The limit is {threshold}%.",
    innocentReason: "The return may not be recorded yet, or the worker kept the stock for the next round as agreed.",
    nearMisses: [18, 15, 12],
  }),
  rule("R-LOAD-03", {
    version: 1,
    signal: "open_shipments",
    params: {},
    when: [{ ...gte("days_open", 3), subject: "WORKER" }, { ...gte("days_open", 7), subject: "AREA" }],
    explanation: "Stock was sent {measured} days ago and nobody confirmed that it arrived. The limit is {threshold} days.",
    innocentReason: "It arrived, but nobody confirmed it in the app.",
    nearMisses: [2.5, 2, 1.5],
  }),
  rule("R-HOURS-01", {
    version: 7,
    signal: "worker_deliveries",
    params: { start_hour: 9, end_hour: 17 },
    when: [gt("deliveries_outside_hours", 0)],
    explanation: "{measured} deliveries were recorded before {start_hour}:00 or after {end_hour}:00. The limit is {threshold}.",
    innocentReason: "Extra hours may have been approved.",
    nearMisses: [],
  }),
  rule("R-SYNC-01", {
    version: 2,
    signal: "worker_syncs",
    params: { flag_no_sync: true },
    when: [gt("hours_without_sync", 24)],
    explanation: "This worker's records were off the server for {measured} hours. The limit is {threshold}.",
    innocentReason: "The area may have had no network, or the worker may have had a day off.",
    nearMisses: [20, 18, 12],
  }),
  rule("R-SKIP-01", {
    version: 3,
    signal: "area_coverage",
    params: { round_days: 5, household_round_days: 10 },
    when: [gt("uncovered_pct", 20)],
    explanation: "{measured}% of the children or households expected by this day of the round have no recorded visit. The limit is {threshold}%.",
    innocentReason: "The target may be out of date, or another team may be covering the area.",
    nearMisses: [18, 15, 12],
  }),
  rule("R-DUP-01", {
    version: 8,
    signal: "child_results",
    params: {},
    when: [gt("repeats", 0)],
    explanation: "{measured} repeat(s) in one day: children with more than one result in the same cycle. Only one redose is allowed.",
    innocentReason: "The earlier record may not have been on this worker's phone yet, or the other worker's record may be the wrong one.",
    nearMisses: [],
  }),
  rule("R-STRENGTH-01", {
    version: 2,
    signal: "child_results",
    params: {},
    when: [gt("two_strengths", 0)],
    explanation: "{measured} record(s) in one day leave a child with two different doses of the medicine in the same cycle, such as SPAQ 1 and SPAQ 2. A child may get only one of them.",
    innocentReason: "The wrong dose may have been picked in the app, or two children of one home were mixed up.",
    nearMisses: [],
  }),
  rule("R-SPOT-01", {
    version: 2,
    signal: "worker_spots",
    params: {},
    when: [gt("homes_at_spot", 20), gt("spot_share_pct", 50)],
    explanation: "{measured} homes were recorded at one spot, more than half of this worker's day. The limit is {threshold}.",
    innocentReason: "The medicine may have been given at a fixed point such as a school, or families came together there.",
    nearMisses: [19, 17, 15],
  }),
  rule("R-AGE-01", {
    version: 3,
    signal: "age_changes",
    params: { minutes_before: 10, tolerance_months: 1 },
    when: [gt("children_changed", 4)],
    explanation: "This worker changed the age of {measured} children up to {minutes_before} minutes before giving them the medicine. The limit is {threshold}.",
    innocentReason: "The ages may have been wrong in an earlier round, and the worker corrected them.",
    nearMisses: [4, 3, 2],
  }),
  rule("R-COUNT-01", {
    version: 2,
    signal: "store_counts",
    params: {},
    when: [gt("difference_packs", 10), gt("difference_pct", 5)],
    explanation: "The count in this warehouse differs by {measured} packs from the records. Up to {threshold} packs are allowed.",
    innocentReason: "A delivery or a return may not be recorded yet, or boxes were counted instead of packs.",
    nearMisses: [9, 6, 4],
  }),
];

/**
 * What each signal measures, as /fieldwatch/signal/v1/_search answers it.
 * The ranges are the mock's; the engine sets its own.
 */
const int = (name, min, max, dflt) => ({ name, type: "INTEGER", min, max, default: dflt });
const metric = (name, unit, min, max) => ({ name, unit, ops: ["GT", "GTE"], min, max });
export const SIGNALS = [
  {
    code: "worker_deliveries", subject: "WORKER",
    params: [int("window_minutes", 1, 120, 10), int("start_hour", 0, 12, 9), int("end_hour", 12, 24, 17)],
    metrics: [metric("deliveries_in_window", "deliveries", 1, 500), metric("deliveries_outside_hours", "deliveries", 0, 200)],
  },
  {
    code: "worker_stock", subject: "WORKER",
    params: [int("close_after_days", 1, 30, 7)],
    metrics: [metric("given_over_received_pct", "%", 1, 100), metric("not_returned_pct", "%", 1, 100), metric("packs", "packs", 1, 1000)],
  },
  { code: "open_shipments", subject: "WORKER", params: [], metrics: [metric("days_open", "days", 1, 30)] },
  {
    code: "worker_syncs", subject: "WORKER",
    params: [{ name: "flag_no_sync", type: "BOOLEAN", min: null, max: null, default: true }],
    metrics: [metric("hours_without_sync", "hours", 1, 168)],
  },
  {
    code: "area_coverage", subject: "AREA",
    params: [int("round_days", 1, 15, 5), int("household_round_days", 1, 30, 10)],
    metrics: [metric("uncovered_pct", "%", 1, 100)],
  },
  { code: "child_results", subject: "WORKER", params: [], metrics: [metric("repeats", "repeats", 0, 50), metric("two_strengths", "records with a different dose", 0, 50)] },
  { code: "worker_spots", subject: "WORKER", params: [], metrics: [metric("homes_at_spot", "homes", 1, 1000), metric("spot_share_pct", "%", 0, 100)] },
  {
    code: "age_changes", subject: "WORKER",
    params: [int("minutes_before", 1, 120, 10), int("tolerance_months", 0, 12, 1)],
    metrics: [metric("children_changed", "children", 0, 500)],
  },
  { code: "store_counts", subject: "AREA", params: [], metrics: [metric("difference_packs", "packs", 0, 100000), metric("difference_pct", "%", 0, 100)] },
];

export const RULE_BY_ID = Object.fromEntries(RULES.map((r) => [r.id, r]));

// The campaign day. `actions` are simulated supervisor steps; they apply when
// the clock passes them, and are skipped if a real user has moved the flag
// first. Coverage gaps (R-SKIP-01) are about an area, so they have no worker.
// Real data has no confirmed anomalies, so nothing here is marked as one.
export const FLAG_SCRIPT = [
  {
    id: 1001, rule: "R-SYNC-01", worker: wref(11), area: "d1/b1/a1/", measured: 26.5, event: "06:40", detected: "06:41",
    actions: [
      { at: "07:30", by: "sup-aisha", action: "START_REVIEW" },
      { at: "08:10", by: "sup-aisha", action: "CONFIRM", note: "Called the worker.", context: { contact_made: "CALL", finding: "Phone battery failed overnight; records from yesterday were stuck." } },
      { at: "08:20", by: "sup-aisha", action: "RECORD_ACTION", context: { action_type: "DATA_FIX", action_due: "2026-06-12" } },
      { at: "09:35", by: "sup-aisha", action: "CLOSE", context: { outcome: "Spare phone issued; all stuck records synced at 09:20." } },
    ],
  },
  {
    id: 1002, rule: "R-HOURS-01", worker: wref(203), area: "d1/b1/a2/", measured: 6, event: "07:50", detected: "08:50",
    actions: [{ at: "09:05", by: "sup-aisha", action: "START_REVIEW", note: "Asking the team lead whether an early round was approved." }],
  },
  { id: 1003, rule: "R-RATE-01", worker: wref(142), area: "d1/b1/a1/", measured: 28, event: "10:38", detected: "10:42", actions: [] },
  { id: 1004, rule: "R-LOAD-01", worker: wref(77), area: "d1/b1/a3/", measured: 18.5, event: "09:58", detected: "10:05", actions: [] },
  {
    id: 1005, rule: "R-RATE-01", worker: wref(150), area: "d1/b1/a2/", measured: 22, event: "09:10", detected: "09:15",
    actions: [
      // The first note ("ok") got "Too vague" and was rewritten before saving.
      { at: "09:40", by: "sup-aisha", action: "DISMISS", reason_code: "BULK_ENTRY", note: "Entered at the health post after the round.", comment_check: { warned: true, overridden: false, verdicts: ["too_vague"] } },
    ],
  },
  {
    id: 1006, rule: "R-RATE-01", worker: wref(161), area: "d1/b1/a3/", measured: 21, event: "08:15", detected: "08:20",
    actions: [{ at: "08:50", by: "sup-aisha", action: "DISMISS", reason_code: "THRESHOLD_TOO_STRICT", note: "Dense market street; 21 in 10 minutes is normal here." }],
  },
  {
    id: 1007, rule: "R-SPOT-01", worker: wref(90), area: "d1/b1/a2/", measured: 23, event: "07:40", detected: "07:50",
    actions: [
      { at: "08:05", by: "sup-aisha", action: "START_REVIEW" },
      { at: "08:30", by: "sup-aisha", action: "DISMISS", reason_code: "OTHER", note: "The medicine was given at the primary school this morning." },
    ],
  },
  {
    id: 1008, rule: "R-LOAD-01", worker: wref(64), area: "d1/b1/a1/", measured: 12, event: "10:02", detected: "10:10",
    actions: [
      { at: "10:20", by: "sup-aisha", action: "START_REVIEW" },
      { at: "10:35", by: "sup-aisha", action: "CONFIRM", context: { contact_made: "CALL", finding: "Borrowed packs from the next team; the transfer was never recorded." } },
    ],
  },
  {
    id: 1009, rule: "R-RATE-01", worker: wref(188), area: "d1/b2/a4/", measured: 31, event: "09:44", detected: "09:48",
    actions: [{ at: "10:05", by: "sup-ravi", action: "START_REVIEW" }],
  },
  {
    id: 1010, rule: "R-SPOT-01", worker: wref(221), area: "d1/b2/a5/", measured: 25, event: "06:25", detected: "06:30",
    actions: [
      { at: "07:00", by: "sup-ravi", action: "START_REVIEW" },
      { at: "07:40", by: "sup-ravi", action: "CONFIRM", context: { contact_made: "VISIT", finding: "Homes were visited, but all entered afterwards from the health post." } },
      { at: "07:55", by: "sup-ravi", action: "RECORD_ACTION", note: "Will go over recording at each home at tomorrow's briefing.", context: { action_type: "RETRAIN", action_due: "2026-06-13" } },
    ],
  },
  { id: 1011, rule: "R-SYNC-01", worker: wref(230), area: "d1/b2/a4/", measured: 30, event: "07:10", detected: "07:12", email_fails: true, actions: [] },
  { id: 1012, rule: "R-RATE-01", worker: wref(101), area: "d1/b1/a2/", measured: 23, event: "10:51", detected: "10:55", actions: [] },
  // Ravi dismissed five flags this morning. Four were saved with "Dismiss anyway"
  // after a comment warning and one was rewritten, so the scoreboard marks Ravi
  // for the district supervisor. Reasons that feed threshold suggestions are avoided.
  {
    id: 1023, rule: "R-RATE-01", worker: wref(240), area: "d1/b2/a4/", measured: 21, event: "08:02", detected: "08:06",
    actions: [{ at: "08:20", by: "sup-ravi", action: "DISMISS", reason_code: "OTHER", note: "Checked, fine.", comment_check: { warned: true, overridden: true, verdicts: ["too_vague"] } }],
  },
  {
    id: 1024, rule: "R-SPOT-01", worker: wref(244), area: "d1/b2/a5/", measured: 23, event: "08:10", detected: "08:15",
    actions: [{ at: "08:45", by: "sup-ravi", action: "DISMISS", reason_code: "OTHER", note: "Checked, fine.", comment_check: { warned: true, overridden: true, verdicts: ["reused", "too_vague"] } }],
  },
  {
    id: 1025, rule: "R-SYNC-01", worker: wref(251), area: "d1/b2/a4/", measured: 25, event: "08:30", detected: "08:32",
    actions: [{ at: "09:15", by: "sup-ravi", action: "DISMISS", reason_code: "OTHER", note: "Network issue.", comment_check: { warned: true, overridden: true, verdicts: ["too_vague"] } }],
  },
  {
    id: 1026, rule: "R-RATE-01", worker: wref(260), area: "d1/b2/a5/", measured: 22, event: "09:30", detected: "09:34",
    actions: [{ at: "09:50", by: "sup-ravi", action: "DISMISS", reason_code: "SHARED_DEVICE", note: "Checked, fine.", comment_check: { warned: true, overridden: true, verdicts: ["reused", "doesnt_fit"] } }],
  },
  {
    id: 1027, rule: "R-SPOT-01", worker: wref(188), area: "d1/b2/a4/", measured: 24, event: "08:15", detected: "08:20",
    actions: [
      {
        at: "09:40", by: "sup-ravi", action: "DISMISS", reason_code: "OTHER", note: "Families came together at the market for the medicine; the worker confirmed by phone.",
        comment_check: { warned: true, overridden: false, verdicts: ["doesnt_fit"] },
      },
    ],
  },
  // Released while the replay runs.
  { id: 1013, rule: "R-LOAD-01", worker: wref(55), area: "d1/b1/a1/", measured: 100, event: "11:32", detected: "11:40", never_issued: true, actions: [] },
  { id: 1014, rule: "R-RATE-01", worker: wref(199), area: "d1/b2/a5/", measured: 27, event: "12:16", detected: "12:20", actions: [] },
  { id: 1015, rule: "R-LOAD-03", worker: wref(203), area: "d1/b1/a2/", measured: 4.5, event: "12:58", detected: "13:05", actions: [] },
  { id: 1016, rule: "R-SYNC-01", worker: wref(120), area: "d1/b1/a3/", measured: 25, event: "14:08", detected: "14:10", actions: [] },
  { id: 1022, rule: "R-RATE-01", worker: wref(177), area: "d1/b1/a3/", measured: 22, event: "15:26", detected: "15:30", actions: [] },
  { id: 1017, rule: "R-LOAD-01", worker: wref(142), area: "d1/b1/a1/", measured: 9.4, event: "19:00", detected: "19:45", actions: [] },
  { id: 1018, rule: "R-SKIP-01", worker: null, area: "d1/b1/a3/", measured: 34, event: "19:00", detected: "19:45", actions: [] },
  { id: 1019, rule: "R-LOAD-02", worker: wref(221), area: "d1/b2/a5/", measured: 26, event: "19:00", detected: "19:45", actions: [] },
  { id: 1020, rule: "R-SKIP-01", worker: null, area: "d1/b1/a2/", measured: 22, event: "19:00", detected: "19:45", actions: [] },
  { id: 1021, rule: "R-HOURS-01", worker: wref(188), area: "d1/b2/a4/", measured: 5, event: "22:20", detected: "22:30", actions: [] },
];

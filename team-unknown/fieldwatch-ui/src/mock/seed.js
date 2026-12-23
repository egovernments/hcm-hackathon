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
  { area_path: "d1/b1/a1/", name: "Ward 1 north", parent_path: "d1/b1/", households_target: 420, polygon: cell(0, 0) },
  { area_path: "d1/b1/a2/", name: "Ward 2 market", parent_path: "d1/b1/", households_target: 515, polygon: cell(1, 0) },
  { area_path: "d1/b1/a3/", name: "Ward 3 river", parent_path: "d1/b1/", households_target: 380, polygon: cell(2, 0) },
  { area_path: "d1/b2/a4/", name: "Ward 4 hills", parent_path: "d1/b2/", households_target: 290, polygon: cell(0, 1) },
  { area_path: "d1/b2/a5/", name: "Ward 5 station", parent_path: "d1/b2/", households_target: 460, polygon: cell(1, 1) },
];

export const AREA_NAMES = {
  "d1/": "District 1",
  "d1/b1/": "Block 1",
  "d1/b2/": "Block 2",
  ...Object.fromEntries(AREAS.map((a) => [a.area_path, a.name])),
};

export const USERS = [
  {
    user_id: "sup-aisha",
    display_name: "Aisha Bello",
    role: "FIELD_SUPERVISOR",
    level: 1,
    areas: ["d1/b1/a1/", "d1/b1/a2/", "d1/b1/a3/"],
    areas_label: "Block 1: wards 1 to 3",
    permissions: { replay: true, edit_rules: false },
  },
  {
    user_id: "sup-ravi",
    display_name: "Ravi Teja",
    role: "FIELD_SUPERVISOR",
    level: 1,
    areas: ["d1/b2/a4/", "d1/b2/a5/"],
    areas_label: "Block 2: wards 4 and 5",
    permissions: { replay: true, edit_rules: false },
  },
  {
    user_id: "dist-meera",
    display_name: "Meera Nair",
    role: "DISTRICT_SUPERVISOR",
    level: 2,
    areas: ["d1/"],
    areas_label: "District 1: all wards",
    permissions: { replay: true, edit_rules: true },
  },
  {
    user_id: "cm-samuel",
    display_name: "Samuel Mensah",
    role: "CAMPAIGN_MANAGER",
    level: 3,
    areas: ["d1/"],
    areas_label: "Whole campaign",
    permissions: { replay: true, edit_rules: true },
  },
];

export const ROLE_LABEL = {
  FIELD_SUPERVISOR: "field supervisor",
  DISTRICT_SUPERVISOR: "district supervisor",
  CAMPAIGN_MANAGER: "campaign manager",
};

/** Field supervisor responsible for an area (level 1). */
export const supervisorOf = (areaPath) => USERS.find((u) => u.level === 1 && u.areas.some((p) => areaPath.startsWith(p)));

/** A made-up worker pseudonym in the engine's shape, e.g. W-3F09A1C27B. */
export function wref(n) {
  let h = (2166136261 ^ (n * 2654435761)) >>> 0;
  let out = "";
  for (let i = 0; i < 10; i += 1) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    h = (h ^ (h >>> 12)) >>> 0;
    out += (h & 15).toString(16);
  }
  return `W-${out.toUpperCase()}`;
}

// Rules, with the ids, versions, params, explanations, innocent reasons and
// `enabled` of the engine's rules.yaml on the team branch `unknown` (23 Dec
// 2026; titles, severities and units come from RULE_INFO). `key` is the param
// that holds the threshold; a flag is raised when measured > threshold. Near
// misses are values that did not fire, so a preview with a lower threshold has
// something to show. R-AREA-01 and R-DUP-01 are switched off there, so the
// sample day has no flags from them.
const SME_NOTE = "Starting value from the engine's rules.yaml, still to be agreed with the programme SMEs.";
const current = (version, params) => [{ version, params, approved_by: null, approved_at: "2026-06-11T12:00:00Z", note: SME_NOTE }];
const rule = (id, { version, ...fields }) => ({ rule_id: id, ...RULE_INFO[id], op: ">", ...fields, history: current(version, fields.params) });

export const RULES = [
  rule("R-RATE-01", {
    version: 1,
    key: "max_events",
    params: { window_minutes: 10, max_events: 20 },
    explanation: "{measured} deliveries were recorded in {window_minutes} minutes. The limit is {threshold}.",
    innocent_reason: "Records may have been entered together after the visits.",
    tunable: [
      { param: "max_events", label: "Most deliveries allowed in the window", unit: "deliveries", min: 1, max: 100, step: 1 },
      { param: "window_minutes", label: "Window length", unit: "minutes", min: 1, max: 60, step: 1 },
    ],
    near_misses: [19, 18, 18, 17, 16, 15, 15, 14],
  }),
  rule("R-AREA-01", {
    version: 1,
    key: "max_share_pct",
    params: { max_distance_m: 1000, max_share_pct: 50, accuracy_multiplier: 2 },
    explanation: "{measured}% of deliveries were far from the area centre. The limit is {threshold}%.",
    innocent_reason: "The phone may have had a poor GPS signal.",
    tunable: [
      { param: "max_share_pct", label: "Share of deliveries far away that raises a flag", unit: "%", min: 5, max: 100, step: 5 },
      { param: "max_distance_m", label: "Distance from the area centre", unit: "m", min: 100, max: 5000, step: 100 },
    ],
    near_misses: [45, 40, 35, 30],
  }),
  rule("R-LOAD-01", {
    version: 3,
    key: "max_unaccounted_pct",
    params: { mode: "gave_out_more", max_unaccounted_pct: 5, min_units: 10 },
    explanation: "This worker gave out or returned {measured}% more of a product than they received. The limit is {threshold}%.",
    innocent_reason: "The worker may not have accepted an issue in the app yet, or it was recorded on another phone.",
    tunable: [
      { param: "max_unaccounted_pct", label: "Largest share more than received", unit: "%", min: 1, max: 50, step: 1 },
      { param: "min_units", label: "Smallest gap that counts", unit: "units", min: 1, max: 100, step: 1 },
    ],
    near_misses: [4.5, 3.8, 2.5],
  }),
  rule("R-LOAD-02", {
    version: 2,
    key: "max_unaccounted_pct",
    params: { mode: "not_returned", max_unaccounted_pct: 20, min_units: 30, close_after_days: 7 },
    explanation: "After the round closed, {measured}% of the stock this worker received was neither given out nor returned. The limit is {threshold}%.",
    innocent_reason: "The return may not be recorded yet, or the worker kept the stock for the next round as agreed.",
    tunable: [
      { param: "max_unaccounted_pct", label: "Largest share neither given out nor returned", unit: "%", min: 5, max: 80, step: 1 },
      { param: "min_units", label: "Smallest gap that counts", unit: "units", min: 1, max: 200, step: 1 },
      { param: "close_after_days", label: "Days without a delivery before a round counts as over", unit: "days", min: 1, max: 30, step: 1 },
    ],
    near_misses: [18, 15, 12],
  }),
  rule("R-LOAD-03", {
    version: 1,
    key: "worker_days",
    params: { worker_days: 3, store_days: 7, min_units: 1 },
    explanation: "Stock was sent {measured} days ago and nobody confirmed that it arrived. The limit is {threshold} days.",
    innocent_reason: "It arrived, but nobody confirmed it in the app.",
    tunable: [
      { param: "worker_days", label: "Wait for a shipment to or from a worker", unit: "days", min: 1, max: 14, step: 1 },
      { param: "store_days", label: "Wait for a store-to-store shipment", unit: "days", min: 1, max: 30, step: 1 },
    ],
    near_misses: [3, 2.5, 2],
  }),
  rule("R-HOURS-01", {
    version: 1,
    key: "max_events",
    params: { start_hour: 5, end_hour: 22, max_events: 4 },
    explanation: "{measured} deliveries were recorded before {start_hour}:00 or after {end_hour}:00. The limit is {threshold}.",
    innocent_reason: "Extra hours may have been approved.",
    tunable: [
      { param: "max_events", label: "Most deliveries allowed outside the hours", unit: "deliveries", min: 0, max: 50, step: 1 },
      { param: "start_hour", label: "Working day starts", unit: "hour", min: 0, max: 12, step: 1 },
      { param: "end_hour", label: "Working day ends", unit: "hour", min: 12, max: 24, step: 1 },
    ],
    near_misses: [4, 3, 3, 2],
  }),
  rule("R-SYNC-01", {
    version: 2,
    key: "max_wait_hours",
    params: { max_wait_hours: 24, flag_no_sync: true },
    explanation: "This worker's records were off the server for {measured} hours. The limit is {threshold}.",
    innocent_reason: "The area may have had no network, or the worker may have had a day off.",
    tunable: [{ param: "max_wait_hours", label: "Longest a record may wait to reach the server", unit: "hours", min: 1, max: 72, step: 1 }],
    near_misses: [20, 18, 12],
  }),
  rule("R-SKIP-01", {
    version: 3,
    key: "max_uncovered_pct",
    params: { max_uncovered_pct: 20, round_days: 5, household_round_days: 10 },
    explanation: "{measured}% of the children or households expected by this day of the round have no recorded visit. The limit is {threshold}%.",
    innocent_reason: "The target may be out of date, or another team may be covering the area.",
    tunable: [
      { param: "max_uncovered_pct", label: "Largest share of the expected visits with no record", unit: "%", min: 5, max: 80, step: 1 },
      { param: "round_days", label: "Days in a round", unit: "days", min: 1, max: 15, step: 1 },
    ],
    near_misses: [18, 15, 12],
  }),
  rule("R-DUP-01", {
    version: 2,
    key: "max_repeats",
    params: { max_repeats: 0 },
    explanation: "{measured} repeat(s) in one day: records for children who already had one. No repeat is allowed.",
    innocent_reason: "The phone may have saved a record twice, or the family may have moved between two workers.",
    tunable: [{ param: "max_repeats", label: "Repeats allowed in a day", unit: "repeats", min: 0, max: 10, step: 1 }],
    near_misses: [],
  }),
];

export const RULE_BY_ID = Object.fromEntries(RULES.map((r) => [r.rule_id, r]));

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
    id: 1002, rule: "R-HOURS-01", worker: wref(203), area: "d1/b1/a2/", measured: 6, event: "04:50", detected: "06:05", email_fails: true,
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
    id: 1007, rule: "R-HOURS-01", worker: wref(90), area: "d1/b1/a2/", measured: 5, event: "04:55", detected: "05:20",
    actions: [
      { at: "08:05", by: "sup-aisha", action: "START_REVIEW" },
      { at: "08:30", by: "sup-aisha", action: "DISMISS", reason_code: "APPROVED_HOURS", note: "The team lead approved an early start for the market day." },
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
    id: 1010, rule: "R-HOURS-01", worker: wref(221), area: "d1/b2/a5/", measured: 7, event: "04:30", detected: "06:30",
    actions: [
      { at: "07:00", by: "sup-ravi", action: "START_REVIEW" },
      { at: "07:40", by: "sup-ravi", action: "CONFIRM", context: { contact_made: "VISIT", finding: "Worker started before dawn to avoid the heat; not approved." } },
      { at: "07:55", by: "sup-ravi", action: "RECORD_ACTION", note: "Will go over working hours at tomorrow's briefing.", context: { action_type: "RETRAIN", action_due: "2026-06-13" } },
    ],
  },
  { id: 1011, rule: "R-SYNC-01", worker: wref(230), area: "d1/b2/a4/", measured: 30, event: "07:10", detected: "07:12", actions: [] },
  { id: 1012, rule: "R-RATE-01", worker: wref(101), area: "d1/b1/a2/", measured: 23, event: "10:51", detected: "10:55", actions: [] },
  // Ravi dismissed five flags this morning. Four were saved with "Dismiss anyway"
  // after a comment warning and one was rewritten, so the scoreboard marks Ravi
  // for the district supervisor. Reasons that feed threshold suggestions are avoided.
  {
    id: 1023, rule: "R-RATE-01", worker: wref(240), area: "d1/b2/a4/", measured: 21, event: "08:02", detected: "08:06",
    actions: [{ at: "08:20", by: "sup-ravi", action: "DISMISS", reason_code: "OTHER", note: "Checked, fine.", comment_check: { warned: true, overridden: true, verdicts: ["too_vague"] } }],
  },
  {
    id: 1024, rule: "R-HOURS-01", worker: wref(244), area: "d1/b2/a5/", measured: 5, event: "04:40", detected: "06:15",
    actions: [{ at: "08:45", by: "sup-ravi", action: "DISMISS", reason_code: "APPROVED_HOURS", note: "Checked, fine.", comment_check: { warned: true, overridden: true, verdicts: ["reused", "too_vague"] } }],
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
    id: 1027, rule: "R-HOURS-01", worker: wref(266), area: "d1/b2/a4/", measured: 6, event: "04:45", detected: "06:20",
    actions: [
      {
        at: "10:05", by: "sup-ravi", action: "DISMISS", reason_code: "APPROVED_HOURS", note: "The team lead moved the round earlier for the market; the worker confirmed by phone.",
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

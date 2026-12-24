// Synthetic API answers for the tests. No real data.
import type { AppState, FlagDetail, FlagRow, Investigation, Metrics, Rule, Worker } from "../api/types";

export const NOW = 1797930000;

export const worker = (id: string, over: Partial<Worker> = {}): Worker => ({
  id,
  team_id: "T-1",
  area: `Area of ${id}`,
  lat: 12.97,
  lon: 77.6,
  radius_m: 1500,
  deliveries: 40,
  first_delivery: NOW - 7200,
  last_delivery: NOW - 60,
  per_hour: 5.5,
  households_visited: 30,
  households_assigned: 50,
  coverage_pct: 60,
  route_km: 7.3,
  last_gps: { lat: 12.97, lon: 77.6, ts: NOW - 30 },
  last_sync: NOW - 600,
  open_flags: 1,
  ...over,
});

export const flag = (id: number, over: Partial<FlagRow> = {}): FlagRow => ({
  id,
  rule_id: "GEOFENCE",
  worker_id: "W-01",
  team_id: "T-1",
  severity: "MEDIUM",
  status: "OPEN",
  title: `5 deliveries up to 3.6 km from the assigned area (${id})`,
  event_ts: NOW - 3600,
  flagged_sim: NOW - 3000,
  closed_sim: null,
  lat: 12.97,
  lon: 77.6,
  ...over,
});

export const state = (over: Partial<AppState> = {}): AppState => ({
  user: { id: "S-1", name: "Supervisor A", role: "supervisor" },
  campaign: "SMC 2026 - Cycle 1",
  sim_now: NOW,
  sim_start: NOW - 36000,
  sim_end: NOW + 20000,
  shift: [NOW - 30000, NOW - 5000],
  speed: 150,
  finished: false,
  demo_reset: true,
  data_class: "synthetic",
  timezone: "Asia/Kolkata",
  workers: [worker("W-01"), worker("W-02", { coverage_pct: 20, open_flags: 0 })],
  flags: [
    flag(1, { severity: "HIGH", rule_id: "LOAD_MISMATCH", title: "45 units unaccounted for (40% of load)" }),
    flag(2),
    flag(3, { status: "CLOSED", severity: "LOW", title: "Closed one" }),
  ],
  counts: { OPEN: 2, CLOSED: 1 },
  events_received: 424,
  ...over,
});

export const detail = (over: Partial<FlagDetail> = {}): FlagDetail => ({
  flag: {
    ...flag(2),
    message: "Signal to check",
    supervisor_id: "S-1",
    rule_version: 1,
    evidence: {
      count: 5,
      max_distance_m: 3600,
      allowed_radius_m: 1500,
      points: [{ lat: 12.98, lon: 77.61, ts: NOW - 3500 }],
    },
  },
  rule: {
    id: "GEOFENCE",
    name: "Out of area",
    description: "Deliveries far from the assigned area.",
    severity: "MEDIUM",
    params: { radius_factor: 1 },
    version: 1,
  },
  worker: { ...worker("W-01") },
  recent: [
    {
      ts: NOW - 100,
      kind: "DELIVERY",
      lat: 12.97,
      lon: 77.6,
      household_id: "H-01-001",
      beneficiary_id: "B1",
      qty: 1,
      status: "ADMINISTRATION_SUCCESS",
    },
  ],
  route: [
    { lat: 12.97, lon: 77.6 },
    { lat: 12.971, lon: 77.601 },
  ],
  hourly: [
    { h: 9, n: 4 },
    { h: 10, n: 6 },
  ],
  other_flags_for_worker: [],
  audit: [
    {
      ts_sim: NOW - 3000,
      ts_wall: NOW,
      actor: "system",
      actor_role: "system",
      action: "CREATED",
      from_status: null,
      to_status: "OPEN",
      note: "Rule matched",
    },
  ],
  alerts: [
    {
      channel: "whatsapp",
      recipient_id: "S-1",
      status: "simulated",
      detail: "no gateway configured",
      ts_sim: NOW - 3000,
    },
  ],
  next_statuses: ["IN_REVIEW", "DISMISSED"],
  dismiss_reasons: { DEVICE_OR_NETWORK: "Device or network problem", OTHER: "Other (explain in note)" },
  households: [{ lat: 12.97, lon: 77.6 }],
  ...over,
});

export const investigation = (over: Partial<Investigation> = {}): Investigation => ({
  flag_id: 2,
  enabled: true,
  state: "ready",
  investigation: {
    version: 1,
    status: "DONE",
    source: "rules",
    fallback_reason: null,
    created_sim: NOW - 2900,
    result: {
      summary: { text: "Five deliveries were recorded far from the area.", cites: ["F1"] },
      hypotheses: [
        {
          id: "H1",
          label: "Border community",
          text: "The households may be on the border.",
          likelihood: "MEDIUM",
          category: "benign",
          supports: ["F1"],
          contradicts: ["F2"],
        },
      ],
      next_checks: [
        {
          check: "Call the worker",
          how: "Ask where the deliveries were made.",
          who: "Supervisor",
          related_hypotheses: ["H1"],
        },
      ],
      missing_data: [{ id: "M1", text: "The phone's clock setting is not recorded." }],
      caveats: ["This is a signal to check."],
    },
    facts: [
      {
        id: "F1",
        kind: "summary",
        statement: "5 deliveries are outside the area.",
        source: { table: "events", row_count: 5 },
      },
      { id: "F2", kind: "gps", statement: "No GPS pings were near.", source: { table: "events" } },
    ],
  },
  last_attempt_status: "DONE",
  versions: [{ version: 1, status: "DONE", source: "rules", created_sim: NOW - 2900 }],
  regenerate: { allowed: true, reason: null, retry_after_seconds: null },
  ...over,
});

export const rule = (id: string, over: Partial<Rule> = {}): Rule => ({
  id,
  name: "Out of area",
  description: "Deliveries far from the assigned area.",
  enabled: true,
  severity: "MEDIUM",
  params: { radius_factor: 1, min_events: 2 },
  notify: ["whatsapp"],
  acts_role: "supervisor",
  version: 1,
  updated_at: null,
  updated_by: null,
  defaults: { radius_factor: 1, min_events: 2 },
  ...over,
});

export const metrics = (over: Partial<Metrics> = {}): Metrics => ({
  flags_raised: 13,
  median_event_to_flag_min: 4.5,
  median_flag_to_closure_min_sim: 30,
  median_flag_to_closure_sec_wall: 12,
  finished_flags: 2,
  closed: 1,
  dismissed: 1,
  dismissal_rate_pct: 50,
  per_rule: { GEOFENCE: { raised: 2, closed: 1, dismissed: 0, open: 1, dismissal_rate: 0 } },
  accuracy: {
    planted: 12,
    caught: 11,
    recall_pct: 91.7,
    precision_pct: 90,
    flags_not_matching_a_planted_anomaly: 1,
    decoy_false_alarms_raised: 0,
    decoys: 2,
    detail: [],
  },
  coverage_gaps: { flagged_during_shift: 1, flagged_after_shift: 0 },
  notes: "Event to flag is measured from the device time.",
  data_class: "synthetic",
  timezone: "Asia/Kolkata",
  ...over,
});

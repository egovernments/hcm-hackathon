// The shapes the engine returns (docs/api-reference.md). Only fields the screens use are listed; extra fields are ignored.

export type Role = "manager" | "supervisor";
export interface User {
  id: string;
  name: string;
  role: Role;
}
export interface Login {
  token: string;
  expires_in: number;
  user: User;
}
export interface LoginOption {
  id: string;
  name: string;
  role: Role;
}

export type Status = "OPEN" | "IN_REVIEW" | "VALIDATED" | "ACTION_TAKEN" | "CLOSED" | "DISMISSED" | "SUPERSEDED";
export type Severity = "LOW" | "MEDIUM" | "HIGH";

export interface FlagRow {
  id: number;
  rule_id: string;
  worker_id: string;
  team_id: string;
  severity: Severity;
  status: Status;
  title: string;
  event_ts: number;
  flagged_sim: number;
  closed_sim: number | null;
  lat: number | null;
  lon: number | null;
}

export interface Worker {
  id: string;
  team_id: string;
  area: string;
  lat: number;
  lon: number;
  radius_m: number;
  deliveries: number;
  first_delivery: number | null;
  last_delivery: number | null;
  per_hour: number;
  households_visited: number;
  households_assigned: number;
  coverage_pct: number;
  route_km: number;
  last_gps: { lat: number; lon: number; ts: number } | null;
  last_sync: number | null;
  open_flags: number;
}

export interface AppState {
  user: User;
  campaign: string;
  sim_now: number;
  sim_start: number;
  sim_end: number;
  shift: [number, number];
  speed: number;
  finished: boolean;
  demo_reset: boolean;
  data_class: string | null;
  timezone: string;
  workers: Worker[];
  flags: FlagRow[];
  counts: Record<string, number>;
  events_received: number;
}

export interface GeoPoint {
  lat: number;
  lon: number;
  ts?: number;
}
export type Evidence = Record<string, unknown>;

export interface FlagFull extends FlagRow {
  message: string;
  supervisor_id: string;
  evidence: Evidence;
  rule_version: number;
}
export interface RuleInfo {
  id: string;
  name: string;
  description: string;
  severity: Severity;
  params: Record<string, unknown>;
  version: number;
}
export interface AuditEntry {
  ts_sim: number;
  ts_wall: number;
  actor: string;
  actor_role: string;
  action: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
}
export interface AlertSent {
  channel: string;
  recipient_id: string;
  status: string;
  detail: string;
  ts_sim: number;
}
export interface RecentEvent {
  ts: number;
  kind: string;
  lat: number | null;
  lon: number | null;
  household_id: string | null;
  beneficiary_id: string | null;
  qty: number | null;
  status: string | null;
}
export interface FlagDetail {
  flag: FlagFull;
  rule: RuleInfo;
  worker: Worker & { area_name?: string; area_lat?: number; area_lon?: number; area_radius_m?: number };
  recent: RecentEvent[];
  route: GeoPoint[];
  hourly: { h: number; n: number }[];
  other_flags_for_worker: { id: number; rule_id: string; status: Status; title: string }[];
  audit: AuditEntry[];
  alerts: AlertSent[];
  next_statuses: Status[];
  dismiss_reasons: Record<string, string>;
  households: (GeoPoint & { visited?: boolean })[];
}

export interface Fact {
  id: string;
  kind: string;
  statement: string;
  source?: { table?: string; row_count?: number; filter?: string; ids?: (string | number)[] };
}
export interface Hypothesis {
  id: string;
  label: string;
  text: string;
  likelihood: "HIGH" | "MEDIUM" | "LOW";
  category: "benign" | "data_quality" | "concerning";
  supports?: string[];
  contradicts?: string[];
}
export interface NextCheck {
  check: string;
  how: string;
  who: string;
  related_hypotheses?: string[];
  cites?: string[];
}
export interface InvestigationResult {
  summary?: { text: string; cites?: string[] };
  hypotheses?: Hypothesis[];
  next_checks?: NextCheck[];
  missing_data?: { id: string; text: string }[];
  caveats?: string[];
  fallback_reason?: string | null;
}
export interface InvestigationVersion {
  version: number;
  status: "DONE" | "FALLBACK" | "FAILED";
  source: string | null;
  fallback_reason?: string | null;
  created_sim: number;
}
export interface Investigation {
  flag_id: number;
  enabled: boolean;
  state: "pending" | "ready" | "failed" | "disabled" | "none";
  investigation: (InvestigationVersion & { result: InvestigationResult; facts: Fact[] }) | null;
  last_attempt_status: string | null;
  ai_available?: boolean;
  versions: InvestigationVersion[];
  regenerate: {
    allowed: boolean;
    reason: "not_owner" | "disabled" | "pending" | "cooldown" | null;
    retry_after_seconds: number | null;
  };
}

/** Who is responsible for the new flags of a rule. */
export type ActsRole = "supervisor" | "manager";
export interface Rule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  severity: Severity;
  params: Record<string, unknown>;
  notify: string[];
  acts_role: ActsRole | null;
  version: number;
  updated_at: number | null;
  updated_by: string | null;
  defaults: Record<string, unknown>;
}
export interface RulePatch {
  enabled?: boolean;
  severity?: Severity;
  params?: Record<string, unknown>;
  notify?: string[];
  acts_role?: ActsRole;
}
export interface RuleChange {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  effect: { created: number; updated: number; superseded: number };
}
export interface ConfigLogEntry {
  id: number;
  rule_id: string;
  ts_sim: number;
  ts_wall: number;
  actor: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  effect: { created: number; updated: number; superseded: number } | null;
}

export interface FeedbackRule {
  rule_id: string;
  name: string;
  severity: Severity;
  raised: number;
  reviewed: number;
  dismissed: number;
  dismissal_rate: number | null;
  reasons: Record<string, number>;
  recent: { reason_code: string; note: string | null; ts_sim: number; actor: string }[];
  suggestion: string | null;
}

export interface Metrics {
  flags_raised: number;
  median_event_to_flag_min: number | null;
  median_flag_to_closure_min_sim: number | null;
  median_flag_to_closure_sec_wall: number | null;
  finished_flags: number;
  closed: number;
  dismissed: number;
  dismissal_rate_pct: number | null;
  per_rule: Record<
    string,
    { raised: number; closed: number; dismissed: number; open: number; dismissal_rate: number | null }
  >;
  accuracy: {
    planted: number;
    caught: number;
    recall_pct: number | null;
    precision_pct: number | null;
    flags_not_matching_a_planted_anomaly: number;
    decoy_false_alarms_raised: number;
    decoys: number;
    detail: {
      rule: string;
      worker: string;
      label: string;
      caught: boolean;
      flag_id: number | null;
      during_shift: boolean;
      event_to_flag_min: number | null;
    }[];
  };
  coverage_gaps: { flagged_during_shift: number; flagged_after_shift: number };
  notes: string;
  data_class: string | null;
  timezone: string;
}

export interface OutboxRow {
  id: number;
  flag_id: number;
  channel: string;
  recipient: string | null;
  body: string;
  status: string;
  detail: string | null;
  ts_sim: number;
}

/** A count from HCM. null means 1 to 4: it is not shown, so that no figure points at one person. */
export type Count = number | null;
export interface Problem {
  rule_id: string;
  count: Count;
  workers: Count;
  workers_pct: Count;
  per_1000: number | null;
}
interface Totals {
  workers: number;
  flagged_workers: Count;
  deliveries: number;
  flags: number;
  problems: Problem[];
}
export interface CampaignSummary extends Totals {
  id: string;
  name: string;
  type: string;
  start: string;
  end: string;
  source: "demo" | "hcm";
  teams: number;
  not_checked: string[];
}
export interface CampaignTeam extends Totals {
  id: string;
  name: string;
  area: string;
}
export interface CampaignList {
  campaigns: CampaignSummary[];
  hcm_taken: string | null;
  hcm_error: string | null;
}
export type Pattern = "few_workers" | "most_workers" | "few_areas" | "spread" | "too_few";
export interface Group {
  id: string;
  name: string;
  count: Count;
  deliveries: number;
  per_1000: number | null;
}
export interface Spread {
  pattern: Pattern;
  half_from: Count;
  areas: (Group & { high: boolean })[];
}
export type CampaignDetail = Omit<CampaignSummary, "problems"> & {
  problems: (Problem & Spread)[];
  team_list: CampaignTeam[];
  teams_hidden: number;
};
export interface ProblemDetail extends Spread {
  campaign: Pick<CampaignSummary, "id" | "name" | "type" | "source">;
  rule_id: string;
  count: Count;
  workers: number;
  flagged_workers: Count;
  deliveries: number;
  per_1000: number | null;
  top_teams: Group[];
  teams_hit: number;
  top_workers: { id: string; count: number; deliveries: number }[];
  rounds: { id: string; name: string; start: string; count: Count; per_1000: number | null }[];
}
export interface TeamWorker {
  id: string;
  deliveries: number;
  counts: Record<string, number>;
  total: number;
  flags: { id: number; rule_id: string }[];
}
export type CampaignTeamDetail = CampaignTeam & {
  campaign: Pick<CampaignSummary, "id" | "name" | "source">;
  not_checked: string[];
  worker_list: TeamWorker[];
};

export interface CampaignReview {
  attention: "LOW" | "MEDIUM" | "HIGH";
  summary: { text: string; cites: string[] };
  actions: {
    kind: "Training" | "Equipment" | "Supervision" | "Planning";
    title: string;
    how: string;
    why: string;
    cites: string[];
  }[];
  checks: { text: string; cites: string[] }[];
  facts: { id: string; statement: string }[];
  not_known: string[];
}
export interface ReviewState {
  available: boolean;
  reason: string | null;
  review: CampaignReview | null;
}

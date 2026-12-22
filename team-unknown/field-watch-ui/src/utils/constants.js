// Labels for every code the API returns. Kept in one place so the wording
// stays neutral ("worth checking", never an accusation) across screens.

export const STATUS = {
  NEW: { label: "New", hint: "raised by a rule" },
  IN_REVIEW: { label: "In review", hint: "picked up" },
  VALIDATED: { label: "Validated", hint: "data checked" },
  ACTION: { label: "Action", hint: "check-in under way" },
  CLOSED: { label: "Closed", hint: "resolved" },
  DISMISSED: { label: "Dismissed", hint: "false alarm, with a reason" },
};
export const STATUS_ORDER = ["NEW", "IN_REVIEW", "VALIDATED", "ACTION", "CLOSED"];
export const OPEN_STATUSES = ["NEW", "IN_REVIEW", "VALIDATED", "ACTION"];
export const FINAL_STATUSES = ["CLOSED", "DISMISSED"];

export const SEVERITY = {
  high: { label: "High", icon: "▲" },
  medium: { label: "Medium", icon: "◆" },
  low: { label: "Low", icon: "●" },
};

export const ACTIONS = {
  START_REVIEW: { label: "Start review", title: "Start review", primary: true, help: "You are looking into this flag. This stops the start-review timer." },
  CONFIRM: { label: "Confirm", title: "Confirm what you found", primary: true, help: "The data checks out and something needs following up." },
  RECORD_ACTION: { label: "Record action", title: "Record the action you are taking", primary: true, help: "Say what you are doing about it and by when." },
  CLOSE: { label: "Close", title: "Close the flag", primary: true, help: "Say what changed. A closed flag is final." },
  DISMISS: { label: "Dismiss", title: "Dismiss as a false alarm", primary: false, help: "Dismissals feed threshold suggestions, so pick the reason that fits best. A dismissed flag is final." },
};
export const ACTION_ORDER = ["START_REVIEW", "CONFIRM", "RECORD_ACTION", "CLOSE", "DISMISS"];

export const TRAIL_ACTION = {
  RAISED: "Raised",
  EVIDENCE_UPDATED: "Evidence updated",
  CONTEXT_UPDATED: "Notes updated",
  EMAIL_SENT: "Email sent",
  EMAIL_FAILED: "Email failed",
  ESCALATED: "Escalated",
  START_REVIEW: "Review started",
  CONFIRM: "Confirmed",
  RECORD_ACTION: "Action recorded",
  CLOSE: "Closed",
  DISMISS: "Dismissed",
};

export const REASONS = {
  BULK_ENTRY: "Recorded later in bulk",
  GPS_ERROR: "GPS error",
  APPROVED_HOURS: "Approved extra hours",
  SHARED_DEVICE: "Shared device",
  AREA_CHANGED: "Area recently changed",
  THRESHOLD_TOO_STRICT: "Threshold too strict",
  OTHER: "Other",
};
/** Reasons that feed threshold suggestions (engine design, section 3). */
export const THRESHOLD_REASONS = ["THRESHOLD_TOO_STRICT", "BULK_ENTRY", "GPS_ERROR"];

export const CONTACT = { NONE: "No contact yet", CALL: "Phone call", VISIT: "Visit" };
export const ACTION_TYPES = {
  CALL: "Call",
  VISIT: "Visit",
  RETRAIN: "Retrain",
  STOCK_RECOUNT: "Stock recount",
  DATA_FIX: "Data fix",
  OTHER: "Other",
};

export const CONTEXT_FIELDS = {
  contact_made: "Contact made",
  finding: "What you found",
  action_type: "Action",
  action_due: "Action due",
  outcome: "Outcome",
  linked_flag_ids: "Related flags",
};

export const CHECKS = {
  delivery_rate: "Too many, too fast",
  outside_area: "Outside assigned area",
  load_mismatch: "Stock mismatch",
  outside_hours: "Outside working hours",
  late_sync: "Late sync",
  coverage_gap: "Coverage gap",
  duplicate_beneficiary: "Duplicate beneficiary",
};

/**
 * The seven rules as the engine's rules.yaml names them. Screens use this
 * while GET /api/rules is not built (filter options, a flag's check and
 * unit), and the mock builds its rules from it.
 */
export const RULE_INFO = {
  "R-RATE-01": { check: "delivery_rate", title: "Unusually many deliveries in a short time", severity: "high", unit: "deliveries in 10 min" },
  "R-AREA-01": { check: "outside_area", title: "Deliveries far from the assigned area", severity: "high", unit: "% of deliveries far from the area centre" },
  "R-LOAD-01": { check: "load_mismatch", title: "Issued stock does not match deliveries", severity: "high", unit: "% of issued stock unaccounted for" },
  "R-HOURS-01": { check: "outside_hours", title: "Deliveries at unusual hours", severity: "medium", unit: "deliveries outside 05:00 to 22:00" },
  "R-SYNC-01": { check: "late_sync", title: "Records waited a long time to sync", severity: "medium", unit: "hours a record waited to sync" },
  "R-SKIP-01": { check: "coverage_gap", title: "Part of the area may not have been reached", severity: "medium", unit: "% of the target with no recorded visit" },
  "R-DUP-01": { check: "duplicate_beneficiary", title: "Same beneficiary recorded more than once", severity: "low", unit: "records for one beneficiary in a day" },
};
/** Filter options when the rules list is not available. */
export const RULE_OPTIONS = Object.entries(RULE_INFO).map(([rule_id, r]) => ({ rule_id, title: r.title }));

/** Names for the actors that are not people in the audit trail. */
export const ACTORS = {
  engine: "FieldWatch engine",
  dispatcher: "Alert sender",
  "demo-supervisor": "Demo supervisor (shared engine sign-in)",
};

export const ROLES = {
  FIELD_SUPERVISOR: "Field supervisor",
  DISTRICT_SUPERVISOR: "District supervisor",
  CAMPAIGN_MANAGER: "Campaign manager",
};

/** One line per role for the sign-in screen. */
export const ROLE_SUMMARY = {
  FIELD_SUPERVISOR: "Reviews the flags in their wards and follows each one to closure.",
  DISTRICT_SUPERVISOR: "Sees every ward in the district, gets flags nobody picked up in time, and approves rule changes.",
  CAMPAIGN_MANAGER: "Sees the whole campaign, gets the last escalation level, and approves rule changes.",
};

export const LEVELS = { 1: "Field supervisor", 2: "District supervisor", 3: "Campaign manager" };

/**
 * Names for rule parameters, for when a rule's own `tunable` list does not
 * cover a key (the flag card, version history, drafts, the engine's rules.yaml).
 */
export const PARAM_LABELS = {
  window_minutes: { label: "Window length", unit: "minutes" },
  max_events: { label: "Most deliveries allowed", unit: "deliveries" },
  max_distance_m: { label: "Distance from the area centre", unit: "m" },
  max_share_pct: { label: "Share far away that raises a flag", unit: "%" },
  accuracy_multiplier: { label: "GPS accuracy multiplier", unit: "×" },
  max_unaccounted_pct: { label: "Largest share of stock unaccounted for", unit: "%" },
  start_hour: { label: "Working day starts", unit: "hour" },
  end_hour: { label: "Working day ends", unit: "hour" },
  max_wait_hours: { label: "Longest wait to sync", unit: "hours" },
  max_uncovered_pct: { label: "Largest share with no recorded visit", unit: "%" },
  max_records_per_day: { label: "Most records for one beneficiary a day", unit: "records" },
};

export const SPEEDS = [
  { value: 1, label: "Real time" },
  { value: 10, label: "10×" },
  { value: 60, label: "1 min/s" },
  { value: 300, label: "5 min/s" },
  { value: 900, label: "15 min/s" },
];

export const EVIDENCE_LABELS = {
  window_start: "Window start",
  window_end: "Window end",
  deliveries: "Deliveries in the window",
  deliveries_today: "Deliveries today",
  deliveries_far: "Deliveries far from the area",
  share_far_pct: "Share far from the area",
  distance_limit_m: "Distance limit",
  median_distance_far_m: "Typical distance of the far ones",
  stock_issued: "Stock issued",
  stock_delivered: "Stock delivered",
  stock_returned: "Stock returned",
  stock_unaccounted: "Stock unaccounted for",
  unaccounted_pct: "Share unaccounted for",
  outside_hours: "Deliveries outside working hours",
  earliest: "Earliest",
  latest: "Latest",
  working_hours: "Working hours",
  record_saved_at: "Record saved on the phone",
  record_arrived_at: "Record reached the server",
  wait_hours: "Wait (hours)",
  households_target: "Target households",
  households_visited: "Households with a recorded visit",
  households_not_visited: "Households with no recorded visit",
  uncovered_pct: "Share with no recorded visit",
  records_for_beneficiary: "Records for the same beneficiary",
  beneficiaries_affected: "Beneficiaries affected",
  same_product_each_time: "Same product each time",
};

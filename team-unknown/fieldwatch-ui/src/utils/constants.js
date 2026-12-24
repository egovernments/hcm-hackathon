// Labels for every code the API returns. Kept in one place so the wording
// stays neutral ("worth checking", never an accusation) across screens.

export const STATUS = {
  NEW: { label: "Raised" },
  IN_REVIEW: { label: "In review" },
  VALIDATED: { label: "Validated" },
  ACTION: { label: "Action Done" },
  CLOSED: { label: "Closed" },
  DISMISSED: { label: "Dismissed" },
};
export const STATUS_ORDER = ["NEW", "IN_REVIEW", "VALIDATED", "ACTION", "CLOSED"];
export const OPEN_STATUSES = ["NEW", "IN_REVIEW", "VALIDATED", "ACTION"];
export const FINAL_STATUSES = ["CLOSED", "DISMISSED"];

export const SEVERITY = {
  high: { label: "High", icon: "▲" },
  medium: { label: "Medium", icon: "◆" },
  low: { label: "Low", icon: "●" },
};

/** Flags per page of the list. */
export const PAGE_SIZE = 20;

/** `title` and `help` head the dialog of a step; `ask` and `askHelp` head the card that offers it. */
export const ACTIONS = {
  START_REVIEW: {
    label: "Start review", // saves at once, without a dialog
    ask: "Look at this flag", askHelp: "Compare the numbers with the possible innocent reason. If it still looks unusual, start the review.",
  },
  CONFIRM: {
    label: "Validate", title: "Validate what you found", help: "The data checks out and something needs following up.",
    ask: "What did you find?", askHelp: "Validate when the data checks out and something needs following up.",
  },
  RECORD_ACTION: {
    label: "Record action", title: "Record the action you are taking", help: "Say what you are doing about it and by when.",
    ask: "What will you do about it?", askHelp: "Record what you are doing about it and by when.",
  },
  CLOSE: {
    label: "Close", title: "Close the flag", help: "Say what changed. A closed flag is final.",
    ask: "What changed?", askHelp: "Close the flag when you know how it turned out.",
  },
  DISMISS: {
    label: "Dismiss", title: "Dismiss as a false alarm", help: "Dismissals feed threshold suggestions, so pick the reason that fits best. A dismissed flag is final.",
    ask: "Is it a false alarm?", askHelp: "You can dismiss this flag with a reason.",
  },
};
/** The statuses each step starts from, as in the engine. */
export const ACTION_FROM = {
  START_REVIEW: ["NEW"], CONFIRM: ["IN_REVIEW"], RECORD_ACTION: ["VALIDATED"], CLOSE: ["ACTION"], DISMISS: ["NEW", "IN_REVIEW", "VALIDATED"],
};
export const ACTION_ORDER = ["START_REVIEW", "CONFIRM", "RECORD_ACTION", "CLOSE", "DISMISS"];
/** A list row's button: Start review on a new flag the user may review, View on a finished or penalized one, Open on every other. */
export const rowLabel = ({ status, penalty }, canAct) => {
  if (penalty || FINAL_STATUSES.includes(status)) return "View";
  return status === "NEW" && canAct !== false ? ACTIONS.START_REVIEW.label : "Open";
};

export const TRAIL_ACTION = {
  CREATED: "Raised",
  RAISED: "Raised",
  EVIDENCE_UPDATED: "Evidence updated",
  CONTEXT_UPDATED: "Notes updated",
  EMAIL_SENT: "Email sent",
  EMAIL_FAILED: "Email failed",
  ESCALATED: "Reported",
  PENALIZED: "Penalty given",
  START_REVIEW: "Review started",
  CONFIRM: "Validated",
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
/** What each reason means. Shown when it is chosen, until Claude's text for the flag is there; Claude is told these too. */
export const REASON_DETAILS = {
  BULK_ENTRY: "The work was done earlier and typed in together afterwards.",
  GPS_ERROR: "The phone's position was wrong or poor.",
  APPROVED_HOURS: "Working early or late was agreed.",
  SHARED_DEVICE: "More than one person recorded on the same phone.",
  AREA_CHANGED: "The assignment or target in the system is out of date.",
  THRESHOLD_TOO_STRICT: "Normal work goes over the rule's limit.",
  OTHER: "A harmless cause that no other reason covers, such as no network or stock not yet accepted in the app.",
};
/** The reasons that stay when Claude has written some for the flag: common on any flag, or used to tune limits. */
export const BASE_REASONS = ["BULK_ENTRY", "GPS_ERROR", "THRESHOLD_TOO_STRICT", "OTHER"];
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

/** Hint under every free-text box of a flag: notes are kept and read by others (AI design, privacy). */
export const NO_PERSONAL_DETAILS = "Do not type names or phone numbers.";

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
  unconfirmed_shipment: "Stock not confirmed",
  outside_hours: "Outside working hours",
  late_sync: "Late sync",
  coverage_gap: "Coverage gap",
  duplicate_beneficiary: "Duplicate beneficiary",
  two_strengths: "Two different doses",
  one_spot: "Recorded at one spot",
  age_change: "Age changed before the dose",
  store_count: "Store count differs",
};

/**
 * The rules as the engine's rules.yaml names them (team branch `unknown`,
 * 23 Dec 2026), with its `enabled`. Screens use this while /rule/v1/_search
 * is not built (filter options, a flag's check and unit, the rules table),
 * and the mock builds its rules from it.
 */
export const RULE_INFO = {
  "R-RATE-01": { check: "delivery_rate", title: "Visits recorded faster than a person can make them", severity: "high", unit: "deliveries in 10 min", enabled: true },
  "R-LOAD-01": { check: "load_mismatch", title: "Worker gave out more than they received", severity: "low", unit: "% more given out or returned than received", enabled: true },
  "R-LOAD-02": { check: "load_mismatch", title: "Leftover stock never came back", severity: "medium", unit: "% of received stock neither given out nor returned", enabled: true },
  "R-LOAD-03": { check: "unconfirmed_shipment", title: "Stock sent, but nobody confirmed it arrived", severity: "medium", unit: "days since the stock was sent", enabled: true },
  "R-HOURS-01": { check: "outside_hours", title: "Visits recorded outside working hours", severity: "high", unit: "deliveries outside working hours", enabled: true },
  "R-SYNC-01": { check: "late_sync", title: "Worker's records missing for a day or more", severity: "medium", unit: "hours the records were off the server", enabled: true },
  "R-SKIP-01": { check: "coverage_gap", title: "Families in this area may have been missed", severity: "medium", unit: "% of the expected visits with no record", enabled: true },
  "R-DUP-01": { check: "duplicate_beneficiary", title: "Child given the medicine twice in the same round", severity: "high", unit: "repeats in one day", enabled: true },
  "R-STRENGTH-01": { check: "two_strengths", title: "Child given two different doses in the same round", severity: "high", unit: "records with a different dose in one day", enabled: true },
  "R-SPOT-01": { check: "one_spot", title: "Many homes recorded without moving", severity: "medium", unit: "homes recorded at one spot", enabled: true },
  "R-AGE-01": { check: "age_change", title: "Ages changed just before the medicine was given", severity: "low", unit: "children whose age was changed", enabled: true },
  "R-COUNT-01": { check: "store_count", title: "Stock on the shelf does not match the records", severity: "medium", unit: "packs between the count and the records", enabled: true },
};
/** Filter options when the rules list is not available. */
export const RULE_OPTIONS = Object.entries(RULE_INFO).map(([ruleId, r]) => ({ ruleId, title: r.title }));

/** Names for the actors that are not people in the audit trail. */
export const ACTORS = {
  engine: "FieldWatch engine",
  dispatcher: "Alert sender",
  "demo-supervisor": "Demo supervisor (shared engine login)",
};

export const ROLES = {
  FIELD_SUPERVISOR: "Field supervisor",
  DISTRICT_SUPERVISOR: "District supervisor",
  CAMPAIGN_MANAGER: "Campaign manager",
};

/** One line per role for the sign-in screen. */
export const ROLE_SUMMARY = {
  FIELD_SUPERVISOR: "Reviews the flags in their wards and follows each one to closure.",
  DISTRICT_SUPERVISOR: "Reads the flags in the district that nobody handled in time.",
  CAMPAIGN_MANAGER: "Reads the reported flags of the whole campaign, and approves rule changes.",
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
  mode: { label: "Kind of stock check", unit: "" },
  min_units: { label: "Smallest amount that raises a flag", unit: "units" },
  close_after_days: { label: "Days without a delivery before a round counts as over", unit: "days" },
  worker_days: { label: "Wait for a shipment to or from a worker", unit: "days" },
  store_days: { label: "Wait for a store-to-store shipment", unit: "days" },
  start_hour: { label: "Working day starts", unit: "hour" },
  end_hour: { label: "Working day ends", unit: "hour" },
  max_wait_hours: { label: "Longest wait to sync", unit: "hours" },
  flag_no_sync: { label: "Also flag a worker who synced nothing all day", unit: "" },
  max_uncovered_pct: { label: "Largest share with no recorded visit", unit: "%" },
  round_days: { label: "Days in a round", unit: "days" },
  household_round_days: { label: "Days in a household round", unit: "days" },
  max_repeats: { label: "Repeats allowed in a day", unit: "repeats" },
  minutes_before: { label: "Longest time from the change to the dose", unit: "minutes" },
  tolerance_months: { label: "Months an age may differ from an earlier round", unit: "months" },
};

/** Names for what a rule's conditions measure (a signal's metrics). */
export const METRIC_LABELS = {
  deliveries_in_window: "Deliveries in the window",
  deliveries_outside_hours: "Deliveries outside working hours",
  given_over_received_pct: "Share given out above what was received",
  not_returned_pct: "Share neither given out nor returned",
  packs: "Packs involved",
  days_open: "Days without confirmation",
  hours_without_sync: "Hours without a sync",
  uncovered_pct: "Share with no recorded visit",
  repeats: "Repeats in one day",
  two_strengths: "Records with a different dose in one day",
  share_outside_pct: "Share of deliveries far from the area",
  homes_at_spot: "Homes recorded at one spot",
  spot_share_pct: "Share of the day's homes at that spot",
  children_changed: "Children whose age was changed",
  given_over_received_packs: "Packs given out above what was received",
  not_returned_packs: "Packs neither given out nor returned",
  difference_packs: "Packs between the count and the records",
  difference_pct: "Share of the packs in the records",
};

/** "over" or "at least", for a condition's op. */
export const OPS = { GT: "over", GTE: "at least" };

/** A rule version's status. */
export const RULE_STATUS = {
  DRAFT: { label: "Draft", hint: "suggested, runs only in a preview" },
  ACTIVE: { label: "Active", hint: "runs now" },
  PAUSED: { label: "Paused", hint: "switched off, kept" },
  REPLACED: { label: "Replaced", hint: "kept for history and old flags" },
  REJECTED: { label: "Rejected", hint: "kept for history" },
};

/** Words for rule settings that are codes, such as the stock rules' `mode`. */
export const PARAM_VALUES = {
  gave_out_more: "More given out than received",
  not_returned: "Not given out or returned",
};

/** The engine's codes for why a stock round counts as over (R-LOAD-02 evidence). */
export const ROUND_CLOSED_BY = {
  next_round_started: "The next round started",
  no_delivery_since: "No delivery for the days the rule allows",
  nothing_given_since_issue: "Nothing given out since the stock was sent",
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
  product: "Product id",
  received_accepted: "Received and accepted",
  in_transit: "Sent, not yet accepted",
  rejected: "Refused by the worker",
  given_out: "Given out",
  returned: "Returned and confirmed by the store",
  return_unconfirmed: "Returned, not yet confirmed",
  gap_units: "Units unaccounted for",
  products_over_limit: "Products over the limit",
  never_issued: "Never issued this product",
  in_transit_covers_gap: "Stock on its way covers the gap",
  last_issue_at: "Last stock sent to the worker",
  last_given_at: "Last given out",
  round: "Round",
  round_closed_at: "Round over",
  round_closed_by: "Why the round counts as over",
  block_flagged_median_pct: "Typical gap of flagged workers in the block",
  open_to_worker: "Shipments to the worker not confirmed",
  open_returns: "Returns to the store not confirmed",
  open_between_stores: "Shipments between stores not confirmed",
  open_units: "Units not confirmed",
  products: "Products",
  oldest_sent_at: "Oldest shipment sent",
  days_open: "Days without confirmation",
  later_accepted_same_product: "Later accepted the same product",
  gave_out_same_product_after: "Gave out the same product since",
  block_flagged_median_days: "Typical days open in the block",
  outside_hours: "Deliveries outside working hours",
  earliest: "Earliest",
  latest: "Latest",
  working_hours: "Working hours",
  record_saved_at: "Record saved on the phone",
  record_arrived_at: "Record reached the server",
  wait_hours: "Wait (hours)",
  late_records: "Late records",
  records_that_day: "Records that day",
  area_p90_wait_hours: "Hours within which 90% of the area's records synced",
  no_sync_on_day: "Synced nothing that day",
  hours_without_sync: "Hours without a sync",
  last_sync_before_day: "Last sync before the day",
  came_back_at: "Next sync",
  others_usual: "Usual for other workers nearby",
  others_compared: "Other workers compared",
  others_working_in_block: "Others working in the block",
  children_target: "Target children",
  children_expected: "Children expected by this day",
  children_visited: "Children with a recorded visit",
  households_target: "Target households",
  households_expected: "Households expected by this day",
  households_visited: "Households with a recorded visit",
  round_day: "Day of the round",
  uncovered_pct: "Share with no recorded visit",
  same_dose_again: "Same dose given again",
  two_strengths_same_day: "Two different doses on the same day",
  two_strengths_same_cycle: "Two different doses in the same round",
  other_dose_same_cycle: "Another dose number in the same round",
  other_medicine_same_cycle: "Another medicine in the same round",
  given_after_not_given: "Given after being refused, absent or not eligible",
  redose_not_allowed: "Redose that is not allowed",
  different_result: "Two different results, none of them given",
  given_after_referral: "Given after a referral",
  same_result_twice: "Same result recorded twice",
  not_given_after_given: "Not given after being given",
  repeats_of_own_record: "Repeats of the worker's own record",
  repeats_of_another_worker: "Repeats of another worker's record",
  other_workers_involved: "Other workers who recorded the same children",
  other_worker_codes: "Codes of those workers",
  possible_double_registrations: "Possible double registrations",
  beneficiaries_affected: "Beneficiaries affected",
  first_at: "First one",
  last_at: "Last one",
  homes_at_the_spot: "Homes at the spot",
  homes_that_day: "Homes that day",
  deliveries_at_the_spot: "Deliveries at the spot",
  usual_share_in_block_pct: "Usual share at one spot in the block",
  minutes_between_homes: "Minutes between homes",
  homes_same_worker_registered_there: "Homes the same worker registered there",
  changed_to_younger: "Changed to a younger age",
  changed_to_older: "Changed to an older age",
  usual_seconds_from_change_to_dose: "Usual seconds from the change to the dose",
  packs_in_the_records: "Packs in the records",
  packs_counted: "Packs counted",
  fewer_than_recorded: "Fewer than the records say",
  records_below_zero: "Records are below zero",
  counts_that_day: "Counts in the area that day",
};

/** Why the AI agent suggests to look at a flag first or later. The engine has checked that each reason is true. */
export const BECAUSE = {
  FAR_ABOVE_LIMIT: "far above the limit",
  JUST_ABOVE_LIMIT: "just above the limit",
  OFTEN_CONFIRMED: "flags like this were often confirmed",
  OFTEN_DISMISSED: "flags like this were often dismissed",
  LITTLE_HISTORY: "few decisions about flags like this yet",
  SEVERAL_RULES: "other rules flagged the same work",
  MANY_NEARBY: "many flags of this kind in the area",
  HIGH_SEVERITY: "high severity",
};

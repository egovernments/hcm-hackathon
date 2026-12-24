// What Claude may know when it suggests a dismiss reason: which rule, how
// severe, and counts from the evidence. Nothing about a person or a place.
//
// This is an allow-list. The worker, area, flag id, product, exact times,
// notes, audit trail and every free-text field (title and explanation too,
// which can name a worker) are left out, and so is any key added later.
// The browser applies it before sending and the AI helper applies it again.

export const DISMISS_RULES = {
  "R-RATE-01": { check: "Visits recorded faster than a person can make them", measured: "deliveries in the time window", innocent: "Records may have been entered together after the visits." },
  "R-SPOT-01": { check: "Many homes recorded without moving", measured: "% of the day's homes recorded at one spot", innocent: "The medicine may have been given at a fixed point such as a school, or families came together there." },
  "R-AGE-01": { check: "Ages changed just before the medicine was given", measured: "age changes", innocent: "The ages may have been wrong in an earlier round, and were corrected." },
  "R-LOAD-01": { check: "More stock given out than received", measured: "% more given out or returned than received", innocent: "A stock issue may not have been accepted in the app yet, or it was recorded on another phone." },
  "R-LOAD-02": { check: "Leftover stock not returned after the round", measured: "% of received stock neither given out nor returned", innocent: "The return may not be recorded yet, or the stock was kept for the next round as agreed." },
  "R-LOAD-03": { check: "Stock sent, but nobody confirmed it arrived", measured: "days since the stock was sent", innocent: "It arrived, but nobody confirmed it in the app." },
  "R-COUNT-01": { check: "Stock on the shelf does not match the records", measured: "difference between count and records", innocent: "A delivery or a return may not be recorded yet, or boxes were counted instead of packs." },
  "R-HOURS-01": { check: "Visits recorded outside working hours", measured: "deliveries outside working hours", innocent: "Extra hours may have been approved." },
  "R-SYNC-01": { check: "Records reached the server late, or not at all", measured: "hours the records were off the server", innocent: "The area may have had no network, or it was a day off." },
  "R-SKIP-01": { check: "Families in this area may have been missed", measured: "% of the expected visits with no record", innocent: "The target may be out of date, or another team may be covering the area." },
  "R-DUP-01": { check: "The same medicine recorded twice for one beneficiary", measured: "repeats", innocent: "The earlier record may not have been on this phone yet, or a record was saved twice." },
  "R-STRENGTH-01": { check: "Child given two different strengths in the same round", measured: "records with another strength", innocent: "The wrong strength may have been picked in the app, or two children of one home were mixed up." },
};

/** Counts and yes/no facts only. No text value passes, whatever its key. */
const EVIDENCE = [
  "deliveries", "outside_hours",
  "homes_at_the_spot", "homes_that_day", "deliveries_at_the_spot", "usual_share_in_block_pct", "minutes_between_homes",
  "received_accepted", "in_transit", "rejected", "given_out", "returned", "return_unconfirmed", "gap_units", "products_over_limit",
  "never_issued", "in_transit_covers_gap", "block_flagged_median_pct",
  "open_to_worker", "open_returns", "open_between_stores", "open_units", "days_open", "later_accepted_same_product", "gave_out_same_product_after", "block_flagged_median_days",
  "packs_in_the_records", "packs_counted", "fewer_than_recorded", "records_below_zero",
  "wait_hours", "late_records", "records_that_day", "area_p90_wait_hours", "no_sync_on_day", "hours_without_sync",
  "uncovered_pct", "round_day",
  "same_dose_again", "two_strengths_same_cycle", "repeats_of_own_record", "repeats_of_another_worker", "possible_double_registrations",
];

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** The facts to send for a flag, or null when its rule is not in the list. */
export function dismissFacts(flag) {
  const ruleId = flag?.ruleId;
  if (typeof ruleId !== "string" || !Object.hasOwn(DISMISS_RULES, ruleId)) return null;
  const evidence = {};
  for (const key of EVIDENCE) {
    const v = flag.evidence?.[key];
    if (typeof v === "boolean" || num(v) !== undefined) evidence[key] = v;
  }
  return {
    ruleId,
    severity: ["high", "medium", "low"].includes(flag.severity) ? flag.severity : undefined,
    measured: num(flag.measured),
    threshold: num(flag.threshold),
    evidence,
  };
}

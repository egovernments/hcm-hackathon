// sql/facts.sql: every figure in the reports comes from it. The expected values were worked out by hand from the campaign in small.mjs.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { smallCampaign } from "./small.mjs";

const db = await smallCampaign();
after(() => db.close());
const is = async (sql, expected) => assert.deepEqual(await db.list(sql), expected);
const perDay = (columns, where) => `SELECT localitycode, daynumber, ${columns} FROM fact_performance WHERE ${where} ORDER BY localitycode, date`;
const C1 = "cycleid = 'SMC-T-C1' AND lga = 'Hill'", NETS = "campaign_type = 'ITN' AND daynumber <= 2";

test("each visit gets its result, its day and the child's age group on that day", () => is(
  "SELECT id, outcome, cycle, campaign_day, child_age, distributor FROM fact_task WHERE lga = 'Hill' AND facility = 'North' ORDER BY id", [
    "T1 | Treated | Cycle 1 | Day 01 | 12-59 months | CDD-N1", "T2 | Treated | Cycle 1 | Day 01 | 03-11 months | CDD-N1", "T3 | Refused | Cycle 1 | Day 01 | 12-59 months | CDD-N1", "T4 | Treated | Cycle 1 | Day 02 | 12-59 months | CDD-N1",
    "T6 | Treated | Cycle 3 | Day 01 | 12-59 months | CDD-N2", "T7 | Treated | Cycle 3 | Day 01 | Not known | CDD-N2", "T8 | Treated | Cycle 3 | Day 01 | Age zero | CDD-N2", "T9 | Ineligible | Cycle 3 | Day 01 | Over 59 months | CDD-N2"]));

test("a record after a treatment in the same cycle is a duplicate, not the same child in a later cycle", () => is("SELECT id FROM fact_task WHERE duplicate ORDER BY id", ["N3", "T4"]));

test("a record with two problems is in the list of problems twice, and one without any is not there", () => is("SELECT id, severity FROM fact_quality_issue ORDER BY id", [
  "T3/Missing household head | Medium", "T4/Duplicate record | High", "T4/Missing GPS | Low", "T6/Missing gender | Medium", "T6/Missing household link | High", "T7/Missing child record | High", "T8/Age zero | Medium", "T9/Age over 59 months | High", "N3/Duplicate record | High"].sort()));

test("each day has its share of the target beside what was done, also where nobody worked", () => is(perDay("target, records, treated, not_treated, refused, households_visited, spaq1, spaq2", C1), [
  "N1 | 1 | 2 | 3 | 2 | 1 | 1 | 2 | 1 | 1", "N1 | 2 | 2 | 1 | 1 | 0 | 0 | 1 | 0 | 1",
  "N2 | 1 | 2 | - | - | - | - | - | - | -", "N2 | 2 | 2 | - | - | - | - | - | - | -",
  "S1 | 1 | - | 1 | 1 | 0 | 0 | 1 | 0 | 1", "S1 | 2 | - | - | - | - | - | - | - | -"]));

test("the second visit counts as treated, but not in treated without duplicates", () => is(perDay("treated, treated_once, duplicates, missing_gps, records_with_issue", `${C1} AND localitycode = 'N1'`), ["N1 | 1 | 2 | 2 | 0 | 0 | 1", "N1 | 2 | 1 | 0 | 1 | 1 | 1"]));

test("where there is no target, visits stay out of the percentage and are shown beside it", () => is(perDay("cov_records, cov_treated, cov_treated_once, records_without_target, treated_without_target", `${C1} AND daynumber = 1`), ["N1 | 1 | 3 | 2 | 2 | 0 | 0", "N2 | 1 | 0 | 0 | 0 | 0 | 0", "S1 | 1 | 0 | 0 | 0 | 1 | 1"]));

test("the target of a place without records is counted, for the whole cycle and not for a quiet day", () => is(perDay("target_without_records", `${C1} OR localitycode = 'E1' AND cycle = 'Cycle 1'`), ["E1 | 1 | 0", "E1 | 2 | 0", "N1 | 1 | 0", "N1 | 2 | 0", "N2 | 1 | 2", "N2 | 2 | 2", "S1 | 1 | 0", "S1 | 2 | 0"]));

test("so far adds up the days of one cycle, beside the whole target", () => is(perDay("cycle, target_whole, treated_to_date, cov_treated_to_date", "localitycode IN ('E1', 'S1') AND cycle <> 'Cycle 2'"), [
  "E1 | 1 | Cycle 1 | 20 | 19 | 19", "E1 | 2 | Cycle 1 | 20 | 19 | 19", "E1 | 1 | Cycle 3 | 10 | 6 | 6", "E1 | 2 | Cycle 3 | 10 | 6 | 6",
  "S1 | 1 | Cycle 1 | - | 1 | 0", "S1 | 2 | Cycle 1 | - | 1 | 0", "S1 | 1 | Cycle 3 | - | 10 | 0", "S1 | 2 | Cycle 3 | - | 10 | 0"]));

test("bed nets: nets given, how their codes were entered, and people covered once per household", () => is(perDay("target_households, target_people, target_nets, nets, nets_scanned, nets_manual, nets_no_code, people_covered, cov_nets, nets_to_date, target_nets_without_records", NETS), [
  "W1 | 1 | 2 | 10.8 | 6 | 3 | 2 | 1 | 0 | 5 | 3 | 3 | 0", "W1 | 2 | 2 | 10.8 | 6 | 4 | 3 | 0 | 1 | 2 | 4 | 7 | 0",
  "W2 | 1 | 1 | 5.4 | 3 | - | - | - | - | - | 0 | 0 | 3", "W2 | 2 | 1 | 5.4 | 3 | - | - | - | - | - | 0 | 0 | 3"]));

test("bed nets: a household that refused is visited but not covered", () => is(perDay("households_visited, cov_households, treated_once, cov_people", `${NETS} AND localitycode = 'W1'`), ["W1 | 1 | 2 | 2 | 1 | 5", "W1 | 2 | 2 | 2 | 1 | 2"]));

test("a facility's status: Low under 70%, Moderate from exactly 70%, High from exactly 95%, and the three reasons for no percentage", () => is(
  "SELECT facility, cycle, records, treated, campaign_target, round(coverage, 3), performance_status FROM fact_facility_cycle ORDER BY facility, cycle", [
    "East | Cycle 1 | 20 | 19 | 20 | 0.95 | High", "East | Cycle 2 | 10 | 7 | 10 | 0.7 | Moderate", "East | Cycle 3 | 10 | 6 | 10 | 0.6 | Low",
    "North | Cycle 1 | 4 | 3 | 8 | 0.375 | Low activity", "North | Cycle 2 | 0 | 0 | 8 | 0 | Not reported", "North | Cycle 3 | 4 | 3 | 8 | 0.375 | Low activity",
    "South | Cycle 1 | 1 | 1 | - | - | Low activity", "South | Cycle 2 | 0 | 0 | - | - | Not reported", "South | Cycle 3 | 10 | 10 | - | - | No target", "West | Single round | 4 | 3 | 15 | 0.156 | Low activity"]));

test("one day alone is judged by that day's target", () => is(perDay("cycle, day_status", "localitycode = 'E1'"), ["E1 | 1 | Cycle 1 | High", "E1 | 2 | Cycle 1 | Not reported", "E1 | 1 | Cycle 2 | High", "E1 | 2 | Cycle 2 | Not reported", "E1 | 1 | Cycle 3 | High", "E1 | 2 | Cycle 3 | Not reported"]));

test("a district's percentage leaves out facilities without a target, for the day and so far", () => is(
  "SELECT lga, cycle, daynumber, records, band_target, band_done, lga_without_target, day_percent, to_date_percent, lga_day_status, lga_status_to_date FROM fact_lga_day WHERE lga <> 'Plain' AND cycle <> 'Cycle 2' ORDER BY lga, date", [
    "Hill | Cycle 1 | 1 | 4 | 4 | 2 | 1 | 50 | 50 | Low activity | Low activity", "Hill | Cycle 1 | 2 | 1 | 4 | 1 | 0 | 25 | 37.5 | Low activity | Low activity",
    "Hill | Cycle 3 | 1 | 14 | 4 | 3 | 10 | 75 | 75 | Moderate | Moderate", "Hill | Cycle 3 | 2 | 0 | 4 | 0 | 0 | 0 | 37.5 | Not reported | Low",
    "Lake | Cycle 1 | 1 | 20 | 10 | 19 | 0 | 190 | 190 | High | High", "Lake | Cycle 1 | 2 | 0 | 10 | 0 | 0 | 0 | 95 | Not reported | High",
    "Lake | Cycle 3 | 1 | 10 | 5 | 6 | 0 | 120 | 120 | High | High", "Lake | Cycle 3 | 2 | 0 | 5 | 0 | 0 | 0 | 60 | Not reported | Low"]));

test("a district's status for the cycle is the one of its last day", () => is("SELECT DISTINCT lga, cycle, lga_status FROM fact_performance WHERE cycle = 'Cycle 3' ORDER BY 1", ["Hill | Cycle 3 | Low", "Lake | Cycle 3 | Low"]));

test("syncs: before 17:00 counts as by 17:00, and a visit that came a day later is late", () => is("SELECT distributor, daynumber, synced_yn, synced_by_17, records, late_records FROM fact_sync_day WHERE distributor IN ('CDD-N1', 'CDD-S1', 'CDD-W1') AND daynumber <= 2 ORDER BY 1, 2", [
  "CDD-N1 | 1 | Y | true | 3 | 0", "CDD-N1 | 2 | Y | false | 1 | 1", "CDD-S1 | 1 | Y | true | 1 | 0", "CDD-S1 | 2 | N | - | 0 | 0", "CDD-W1 | 1 | Y | false | 2 | 0", "CDD-W1 | 2 | Y | true | 2 | 0"].map((l) => l.replace("N | - |", "N | false |"))));

test("a phone's status over the cycle: every day, some missed, under half, stopped for three days, never", () => is("SELECT distributor, days_due, days_synced, days_silent, last_sync, sync_status FROM fact_sync_cycle ORDER BY 1", [
  "CDD-E1 | 2 | 2 | 0 | 2026-07-03 | Every day", "CDD-N1 | 2 | 2 | 0 | 2026-07-03 | Every day", "CDD-N2 | 2 | 0 | 2 | Never | Never synced", "CDD-S1 | 2 | 1 | 1 | 2026-07-02 | Some days missed",
  "CDD-W1 | 5 | 2 | 3 | 2026-08-11 | Stopped syncing", "CDD-W2 | 5 | 1 | 1 | 2026-08-13 | Low (under half the days)"]));

test("only a health facility at zero on a campaign day is out of stock", () => is("SELECT stock_place, campaign_day, closing, stocked_out FROM fact_stock_day ORDER BY 1, date", ["FAC-North | Before the campaign | 0 | 0", "FAC-North | Day 01 | 5 | 0", "FAC-North | Day 02 | 0 | 1", "N1 | Day 01 | 0 | 0"]));

test("a count adds up when it is at most 5% of the stock away, and unsynced records explain a larger gap", () => is("SELECT stock_place, product, difference, stock_check FROM fact_stock_balance ORDER BY 1, 2", [
  "FAC-North | SPAQ 12-59 months | -5 | Adds up", "FAC-North | SPAQ 3-11 months | -6 | Does not add up", "N1 | SPAQ 12-59 months | -6 | Does not add up", "N2 | SPAQ 12-59 months | -6 | Records not synced"]));

test("stock on the way is not received yet", () => is("SELECT waybill, received, lost, in_transit, movement_status, campaign_day FROM fact_stock_movement ORDER BY 1", ["WB1 | 99 | 1 | 0 | Received | Before the campaign", "WB2 | 0 | 0 | 10 | On the way | Day 02"]));

// East: children 1 to 6 were treated in all cycles, 7 in two, 8 to 19 in the first only, 20 never. North: 1 and 2 once (the second visit adds nothing), 3 refused, 6 to 8 once, 9 too old. South: child 1 twice, 2 to 10 once.
test("in how many cycles each child was treated", () => is("SELECT facility, doses, count(*) FROM fact_child GROUP BY ALL ORDER BY 1, 2", ["East | 1 of 3 cycles | 12", "East | 2 of 3 cycles | 1", "East | 3 of 3 cycles | 6", "East | Never treated | 1", "North | 1 of 3 cycles | 5", "North | Never treated | 2", "South | 1 of 3 cycles | 9", "South | 2 of 3 cycles | 1"]));

// Child K3 refused on day 1 (T3). Then: refused again five minutes later, treated the next day, and refused an hour after that. Child E20 was absent on both days.
// Household B refused its nets on day 1 (N2) and took them on day 2; its four people are then covered.
test("a treatment after a refusal counts; only a record after a treatment, or the same result on the same day, is a duplicate", async () => {
  const again = await smallCampaign([["X1", "K3", "2026-07-02", "10:05", "BENEFICIARY_REFUSED", []], ["X2", "K3", "2026-07-03", "09:00", "ADMINISTRATION_SUCCESS", [["PVAR-SPAQ-12-59", 1]]], ["X3", "K3", "2026-07-03", "10:00", "BENEFICIARY_REFUSED", []],
    ["X4", "E20", "2026-07-03", "09:00", "BENEFICIARY_ABSENT", []], ["X5", "B", "2026-08-11", "11:00", "ADMINISTRATION_SUCCESS", [["PVAR-ITN", 1, "SCANNED"]]]]);
  try {
    assert.deepEqual(await again.list("SELECT id FROM fact_task WHERE duplicate ORDER BY id"), ["N3", "T4", "X1", "X3"]);
    // day, records, treated, treated without duplicates, not treated (visits, so the refusals stay there), duplicates
    assert.deepEqual(await again.list("SELECT daynumber, records, treated, treated_once, not_treated, duplicates FROM fact_performance WHERE localitycode = 'N1' AND cycle = 'Cycle 1' ORDER BY 1"), ["1 | 4 | 2 | 2 | 2 | 1", "2 | 3 | 2 | 1 | 1 | 2"]);
    assert.deepEqual(await again.list("SELECT daynumber, treated_once, people_covered FROM fact_performance WHERE localitycode = 'W1' AND daynumber < 3 ORDER BY 1"), ["1 | 1 | 5", "2 | 2 | 6"]);
  } finally { again.close(); }
});

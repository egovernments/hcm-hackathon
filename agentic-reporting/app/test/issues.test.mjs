// sql/issues.sql: the list of problems, found by fixed rules. The expected lines were worked out by hand.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { open, smallCampaign } from "./small.mjs";

const SAME = async (db, sql, expected) => assert.deepEqual((await db.list(sql)).sort(), [...expected].sort());
const WARD = "campaign VARCHAR, lga VARCHAR, ward VARCHAR, check_name VARCHAR, reason VARCHAR, reason_own VARCHAR, flagged INTEGER", CHECKED = "campaign VARCHAR, cycle VARCHAR, lga VARCHAR, facility VARCHAR, distributor VARCHAR, procedure_check VARCHAR, level VARCHAR";

const small = await smallCampaign();
after(() => small.close());
await small.table("fact_area_check", WARD, [["SMC small", "Hill", "Hill ward", "Visits refused", "30% (12 of 40); campaign: 5%", "30% (12 of 40)", 1], ["SMC small", "Lake", "Lake ward", "Visits refused", "6% (2 of 40); campaign: 5%", "6% (2 of 40)", 0]]);
await small.table("fact_procedure_finding", CHECKED, [["SMC small", "Cycle 1", "Lake", "East", "CDD-E1", "Too fast", "Not possible live"], ["SMC small", "Cycle 1", "Lake", "East", "CDD-E1", "Same place", "Worth checking"], ["SMC small", "Cycle 1", "Hill", "North", "CDD-N1", "Too fast", "Worth checking"]]);
await small.script("sql/issues.sql");

test("the small campaign has exactly these problems", () => SAME(small, "SELECT cycle, issue_place, theme, priority, finding FROM fact_issue", [
  // districts under 70% of their target
  "Cycle 1 | Hill | Low coverage | High | Reached 38% of target (3 of 8)", "Cycle 2 | Hill | Not reported | High | No records", "Cycle 3 | Hill | Low coverage | High | Reached 38% of target (3 of 8)",
  "Cycle 3 | Lake | Low coverage | High | Reached 60% of target (6 of 10)", "Single round | Plain | Low coverage | High | Reached 16% of target (7 of 45 nets)",
  "All cycles | Lake | Falling coverage | High | From 95% of target in cycle 1 to 60% in cycle 3",
  "All cycles | Hill ward | Refusals | High | 30% (12 of 40); campaign: 5%",
  // facilities; East is Low in cycle 3 too, but so is its whole district, so it isn't said twice
  "Cycle 2 | North | Not reported | High | No visits reached the server", "Cycle 2 | South | Not reported | High | No visits reached the server",
  "Cycle 1 | North | Low activity | Medium | Only 4 records in the cycle", "Cycle 3 | North | Low activity | Medium | Only 4 records in the cycle", "Cycle 1 | South | Low activity | Medium | Only 1 records in the cycle", "Single round | West | Low activity | Medium | Only 4 records in the cycle",
  "Cycle 3 | South | No target | Low | 10 records but no target, so no coverage",
  "Cycle 1 | North | Out of stock | High | SPAQ 12-59 months at zero at the end of 1 campaign days",
  "Cycle 1 | North | Stock does not add up | High | SPAQ 3-11 months: 50 expected, 44 counted", "Cycle 1 | North | Stock does not add up | High | SPAQ 12-59 months: 50 expected, 44 counted",
  "Cycle 1 | North | Not syncing | High | 1 distributor never synced, or stopped: the visits not synced are missing from every number here", "Single round | West | Not syncing | High | 1 distributor never synced, or stopped: the visits not synced are missing from every number here",
  // "Too fast" alone and only worth checking (North) is not a problem of the facility
  "Cycle 1 | East | Records worth checking | Medium | same place, too fast: 1 distributor. A reason to ask, not proof of a mistake"]));

test("a problem shows only from the day on which it could be seen", () => SAME(small, "SELECT cycle, issue_place, theme, known_day, state_at_end FROM fact_issue WHERE theme IN ('Low coverage', 'Falling coverage', 'Not syncing', 'Out of stock', 'No target')", [
  "Cycle 1 | Hill | Low coverage | Day 02 | Still there at the end", "Cycle 3 | Hill | Low coverage | Day 02 | Still there at the end", "Cycle 3 | Lake | Low coverage | Day 02 | Still there at the end", "Single round | Plain | Low coverage | Day 05 | Still there at the end",
  "All cycles | Lake | Falling coverage | Known after the last cycle | Still there at the end", "Cycle 3 | South | No target | Day 01 | Still there at the end",
  "Cycle 1 | North | Not syncing | Day 02 | Still there at the end", "Single round | West | Not syncing | Day 05 | Still there at the end", "Cycle 1 | North | Out of stock | Day 02 | Still there at the end"]));

test("a reader of one area doesn't see the whole campaign's figure", () => SAME(small, "SELECT finding, finding_own FROM fact_issue WHERE theme = 'Refusals'", ["30% (12 of 40); campaign: 5% | 30% (12 of 40)"]));

/** Only what a rule reads, so that each limit can be tried on both sides. facility: [name, cycle, done, target, records, duplicates, nets, nets without a scanned code, target in nets (as many as given if left out)] */
async function limits(facilities, { stock = [] } = {}) {
  const db = await open(), itn = (f) => f[6] !== undefined, camp = (f) => (itn(f) ? "Nets" : "SMC"), type = (f) => (itn(f) ? "ITN" : "SMC"), lga = (f) => `${f[0]} district`;
  await db.run("CREATE TABLE report_setting AS SELECT 0.7 AS low_under, 0.95 AS high_from, 10 AS low_activity_under");
  await db.table("fact_facility_cycle", "campaign VARCHAR, campaign_type VARCHAR, country VARCHAR, state VARCHAR, lga VARCHAR, ward VARCHAR, facility VARCHAR, cycle VARCHAR, records INTEGER, coverage DOUBLE, performance_status VARCHAR", facilities.map((f) => [camp(f), type(f), "Landia", "State", lga(f), "ward", f[0], f[1], f[4], f[2] / f[3], "High"]));
  await db.table("fact_performance", "campaign VARCHAR, campaign_type VARCHAR, cycle VARCHAR, lga VARCHAR, facility VARCHAR, daynumber INTEGER, date DATE, treated INTEGER, cov_treated INTEGER, target INTEGER, records INTEGER, duplicates INTEGER, nets INTEGER, cov_nets INTEGER, target_nets INTEGER, nets_manual INTEGER, nets_no_code INTEGER",
    facilities.flatMap((f) => [1, 2, 3].map((d) => [camp(f), type(f), f[1], lga(f), f[0], d, `2026-07-0${d}`, ...(d === 1 ? [f[2], f[2], f[3], f[4], f[5], f[6], f[6], f[8] ?? f[6], f[7], 0] : [0, 0, 0, 0, 0, itn(f) ? 0 : undefined, itn(f) ? 0 : undefined, itn(f) ? 0 : undefined, 0, 0])])));
  await db.table("fact_lga_day", "campaign VARCHAR, cycle VARCHAR, lga VARCHAR, daynumber INTEGER, lga_status_to_date VARCHAR", []);
  await db.table("fact_area_check", WARD, []);
  await db.table("fact_stock_day", "campaign VARCHAR, cycle VARCHAR, lga VARCHAR, facility VARCHAR, product VARCHAR, campaign_day VARCHAR, stocked_out INTEGER", stock.map(([f, day]) => ["SMC", "Cycle 1", `${f} district`, f, "SPAQ", `Day 0${day}`, 1]));
  await db.table("fact_stock_balance", "campaign VARCHAR, cycle VARCHAR, lga VARCHAR, facility VARCHAR, product VARCHAR, expected INTEGER, counted INTEGER, stock_check VARCHAR", []);
  await db.table("fact_sync_cycle", "campaign VARCHAR, cycle VARCHAR, lga VARCHAR, facility VARCHAR, sync_status VARCHAR, last_day_synced INTEGER", []);
  await db.table("fact_procedure_finding", CHECKED, []);
  await db.script("sql/issues.sql");
  const out = await db.list("SELECT issue_place, theme, finding, known_day, state_at_end FROM fact_issue"); db.close(); return out.sort();
}
const C1 = "Cycle 1", C3 = "Cycle 3";

test("coverage that fell by exactly 10 points is a problem, by 9.99 points isn't", async () => assert.deepEqual(await limits([["Ten", C1, 9000, 10000, 9000, 0], ["Ten", C3, 8000, 10000, 8000, 0], ["Less", C1, 9000, 10000, 9000, 0], ["Less", C3, 8001, 10000, 8001, 0]]),
  ["Ten district | Falling coverage | From 90% of target in cycle 1 to 80% in cycle 3 | Known after the last cycle | Still there at the end"]));

test("70% of the target isn't low, 69% is", async () => assert.deepEqual(await limits([["Under", C1, 69, 100, 69, 0], ["At", C1, 70, 100, 70, 0]]), ["Under district | Low coverage | Reached 69% of target (69 of 100) | Day 03 | Still there at the end"]));

test("a bed-net district is judged by its nets, not by its households", async () => assert.deepEqual(await limits([["Few nets", "Single round", 90, 100, 90, 0, 207, 0, 300], ["Few homes", "Single round", 60, 100, 60, 0, 210, 0, 300]]),
  ["Few nets district | Low coverage | Reached 69% of target (207 of 300 nets) | Day 03 | Still there at the end"]));

test("a district without a single record in a cycle has no records, not 0%, and its coverage didn't fall", async () => assert.deepEqual(await limits([["Silent", C1, 90, 100, 90, 0], ["Silent", C3, 0, 100, 0, 0], ["Nobody treated", C1, 0, 100, 5, 0]]), [
  "Nobody treated district | Low coverage | Reached 0% of target (0 of 100) | Day 03 | Still there at the end", "Silent district | Not reported | No records | Day 01 | Still there at the end"]));

test("over 105% of the target asks whether the target is right, 105% doesn't", async () => assert.deepEqual(await limits([["Over", C1, 106, 100, 106, 0], ["At", C1, 105, 100, 105, 0]]), ["Over | Over 100% of target | Reached 106% of target: the target may be too low | Day 01 | Still there at the end"]));

test("duplicates: a tenth of a day's records, from 30 records on", async () => assert.deepEqual(await limits([["Tenth", C1, 30, 30, 30, 3], ["Less", C1, 30, 30, 30, 2], ["Few", C1, 29, 29, 29, 9]]), ["Tenth | Duplicate records | 3 duplicates among 30 records on 2026-07-01 | Day 01 | Happened on one day"]));

test("net codes: half of the nets without a scan", async () => assert.deepEqual(await limits([["Half", "Single round", 20, 20, 20, 0, 40, 20], ["Under", "Single round", 20, 20, 20, 0, 40, 19]]), ["Half | Net codes not scanned | 20 of 40 nets typed by hand or without a code | Day 01 | Still there at the end"]));

test("a stock-out that ended before the last day is said to be over", async () => assert.deepEqual(await limits([["Over", C1, 80, 100, 80, 0], ["Last", C1, 80, 100, 80, 0]], { stock: [["Over", 1], ["Over", 2], ["Last", 3]] }), [
  "Last | Out of stock | SPAQ at zero at the end of 1 campaign days | Day 03 | Still there at the end", "Over | Out of stock | SPAQ at zero at the end of 2 campaign days | Day 01 | Over by the last day"]));

// scripts/lib/past.mjs: the made-up earlier campaign, Bed nets 2025. The share of the target reached at the end is fixed per district; the draws only move it a little.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chance } from "./tiny.mjs";
import { open } from "./small.mjs";
const { addPast } = await import("../scripts/lib/past.mjs");

const DAYS = [1, 2, 3, 4, 5];
/** places: [code, district, target nets of 2026, has a target?]. The target is spread over five days, as in fact_performance. */
async function past(draw, places) {
  chance.next = draw; const db = await open();
  await db.table("fact_performance", "localitycode VARCHAR, tenantid VARCHAR, country VARCHAR, state VARCHAR, lga VARCHAR, ward VARCHAR, facility VARCHAR, community VARCHAR, target_nets DOUBLE, campaign VARCHAR, has_target BOOLEAN",
    places.flatMap(([code, lga, target, has = true, campaign = "Bed nets 2026"]) => DAYS.map(() => [code, "t", "Landia", "State", lga, "ward", `Facility ${code}`, `Village ${code}`, target / 5, campaign, has])));
  const rows = await addPast(db); db.close(); return (code) => rows.filter((r) => r.community_campaign === `${code}-2025`);
}
const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
const of = await past(0.5, [["P1", "Dreador", 200], ["P2", "Quoirno", 100], ["P3", "Tovaranda", 80], ["P4", "Tovaranda", 80], ["P5", "Dreador", 100, false], ["P6", "Dreador", 100, true, "SMC 2026"]]);

test("ten days, one row each, with the day's share of the target", () => {
  const r = of("P1"); assert.deepEqual(r.map((x) => x.date), ["23", "24", "25", "26", "27", "28", "29", "30", "31"].map((d) => `2025-08-${d}`).concat("2025-09-01"));
  assert.ok(r.every((x) => x.target_nets === 20 && x.target_nets_whole === 200 && x.planned_days === 10 && x.field_users_planned === 1 && x.made_up === true)); assert.equal(r[0].campaign_day, "Day 01");
});

// 90.5% of 200 = 181. The first day's weight is 0.86 of ten that add up to 10: 181 x 0.86 / 10 = 15.6. The last one's is 1.14: 20.6.
test("the days add up to the district's result, slower at first in Dreador", () => {
  const r = of("P1"); assert.equal(sum(r, "nets"), 181); assert.equal(r[0].nets, 16); assert.equal(r[9].nets, 21); assert.equal(r[9].nets_to_date, 181); assert.equal(r[1].nets_to_date, r[0].nets + r[1].nets);
});

test("Quoirno had a smaller target: 88 instead of 100, of which 98.5% was reached", () => { const r = of("P2"); assert.equal(r[0].target_nets_whole, 88); assert.equal(sum(r, "nets"), 87); });

test("Tovaranda was planned for eight days, and every fourth community had no field user of its own", () => {
  assert.equal(of("P3").length, 8); assert.equal(of("P3")[7].date, "2025-08-30"); assert.equal(of("P3")[0].target_nets, 10); assert.equal(sum(of("P3"), "nets"), 70);
  assert.deepEqual([of("P3")[0].field_users_planned, of("P4")[0].field_users_planned], [1, 0]);
});

test("places without a target and other campaigns have no past", () => { assert.deepEqual(of("P5"), []); assert.deepEqual(of("P6"), []); });

// 98.5% and 6 points more would be 104.5%: it stops at 104%, 915 of 880 nets.
test("no community reached more than 104% of its target", async () => assert.equal(sum((await past(1, [["P1", "Quoirno", 1000]]))("P1"), "nets"), 915));

// Messy records in the small campaign of small.mjs, one kind at a time: each is found, and no visit goes missing without a reason.
import assert from "node:assert/strict";
import { test } from "node:test";
import { smallCampaign } from "./small.mjs";
import { analyse } from "../scripts/lib/procedure.mjs";
import { procedureRows, procedureSettings } from "../scripts/lib/db.mjs";

const FIVE = "('T1','T2','T3','T5','T6')";
/** The campaign after some changes to the raw records, with sql/facts.sql run again. */
async function messy(changes, look) {
  const db = await smallCampaign();
  try { for (const c of changes) await db.run(c); await db.script("sql/facts.sql"); await whole(db); await look(db); } finally { db.close(); }
}
/** Visits received = visit records + visits left out, whatever was done to them. */
const whole = async (db) => { const [r] = await db.rows("SELECT (SELECT count(*) FROM project_task WHERE isdeleted IS DISTINCT FROM true) AS received, (SELECT sum(records)::INTEGER FROM fact_performance) AS records, (SELECT count(*) FROM fact_visit_left_out) AS left_out"); assert.equal(Number(r.records) + Number(r.left_out), Number(r.received), JSON.stringify(r)); };
const reasons = (db) => db.list("SELECT left_out_reason, count(*) FROM fact_visit_left_out GROUP BY 1 ORDER BY 1");
const one = async (db, sql) => Number(Object.values((await db.rows(sql))[0])[0]);

test("nothing is left out of clean records", () => messy([], async (db) => { assert.deepEqual(await reasons(db), []); assert.equal(await one(db, "SELECT sum(records)::INTEGER FROM fact_performance"), 63); }));

for (const [what, change] of [["longitude", "longitude = NULL"], ["latitude", "latitude = NULL"], ["both", "latitude = NULL, longitude = NULL"]]) test(`a record without ${what} is missing its location, in every count`, () => messy([`UPDATE project_task SET ${change} WHERE id IN ${FIVE}`], async (db) => {
  assert.equal(await one(db, "SELECT sum(missing_gps)::INTEGER FROM fact_performance"), 6); // T4 had none before
  assert.equal(await one(db, "SELECT count(*) FROM fact_quality_issue WHERE issue = 'Missing GPS'"), 6);
  await db.script("sql/procedure-settings.sql");
  const set = await procedureSettings(db); set.hours = ['SMC-T', 'ITN-T'].map((campaignid) => ({ ...set.hours[0], campaignid }));
  const { records } = analyse(await procedureRows(db), set);
  assert.equal(records.filter((r) => !r.has_location).length, await one(db, "SELECT count(*) FROM fact_task WHERE missing_gps AND NOT duplicate")); // the checks and the count agree
}));

test("a visit whose place we don't know is left out with its reason, not without a word", () => messy([`UPDATE project_task SET localitycode = 'NOWHERE' WHERE id IN ('T1','T2')`, "UPDATE project_task SET localitycode = NULL WHERE id = 'T3'", "UPDATE project_task SET localitycode = '' WHERE id = 'T5'"], async (db) => {
  assert.deepEqual(await reasons(db), ["No place recorded | 2", "Place not in the list of places | 2"]);
  assert.deepEqual(await db.list("SELECT DISTINCT campaign, lga FROM fact_visit_left_out"), ["SMC small | -"]); // its project still says which campaign
}));

test("a visit dated outside the campaign days is left out with its own date and place", () => messy([`UPDATE project_task SET clientcreatedtime = clientcreatedtime - 2592000000 WHERE id IN ${FIVE}`, "UPDATE project_task SET clientcreatedtime = NULL WHERE id = 'T7'"], async (db) => {
  assert.deepEqual(await reasons(db), ["No date recorded | 1", "Outside the campaign days | 5"]);
  assert.deepEqual(await db.list("SELECT community, date::VARCHAR, count(*) FROM fact_visit_left_out WHERE lga = 'Hill' AND community = 'Village N1' GROUP BY ALL"), ["Village N1 | 2026-06-02 | 3"]);
}));

test("other ways a visit could go missing have their own reasons", () => messy(["UPDATE project_task SET isdeleted = NULL WHERE id = 'T1'", "UPDATE project_task SET projectbeneficiaryid = 'NOBODY' WHERE id = 'T2'", "DELETE FROM microplan_target WHERE localitycode = 'S1' AND cycleid = 'SMC-T-C1'", "UPDATE campaign_day SET elapsed = false WHERE id = 'ITN-T-C1-2'"], async (db) => {
  assert.deepEqual(await reasons(db), ["Campaign day still to come | 2", "Child or household not found | 1", "Not known whether deleted | 1", "Place not in the target plan | 1"]);
}));

test("a deleted visit is gone, and is not called left out", () => messy(["UPDATE project_task SET isdeleted = true WHERE id IN ('T1','T2')"], async (db) => { assert.deepEqual(await reasons(db), []); assert.equal(await one(db, "SELECT count(*) FROM fact_task"), 61); }));

test("a test campaign is in no table of figures, and the number left out is known", () => messy(["UPDATE campaign SET istest = true WHERE id = 'ITN-T'"], async (db) => {
  assert.deepEqual(await reasons(db), ["Test campaign | 4"]);
  const tables = (await db.rows("SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE table_name LIKE 'fact_%' AND column_name = 'campaign' AND table_name <> 'fact_visit_left_out' ORDER BY 1")).map((r) => r.t);
  assert.ok(tables.length > 15, tables.join());
  for (const t of tables) assert.equal(await one(db, `SELECT count(*) FROM ${t} WHERE campaign = 'Nets small'`), 0, t);
}));

test("a test project in a place of a real campaign is left out too, and its neighbours stay", () => messy(["INSERT INTO campaign VALUES ('TRY', 'ng.state', 'TEST do not use', 'SMC', true)", "UPDATE project_task SET projectid = 'TRY' WHERE id = 'T1'"], async (db) => {
  assert.deepEqual(await db.list("SELECT left_out_reason, campaign FROM fact_visit_left_out"), ["Test campaign | TEST do not use"]);
  assert.equal(await one(db, "SELECT count(*) FROM fact_task WHERE localitycode = 'N1'"), 3);
}));

test("a campaign is a test only when its flag says so, not by its name or an empty flag", () => messy(["UPDATE campaign SET istest = NULL, name = 'Test of time' WHERE id = 'ITN-T'"], async (db) => { assert.equal(await one(db, "SELECT sum(nets)::INTEGER FROM fact_performance"), 7); }));

test("deleted net rows don't count, in the total, the codes or the coverage", () => messy(["UPDATE task_resource SET isdeleted = true WHERE taskid = 'N1'"], async (db) => {
  assert.deepEqual(await db.list("SELECT sum(nets)::INTEGER, sum(nets_scanned)::INTEGER, sum(nets_manual)::INTEGER, sum(nets_no_code)::INTEGER, sum(cov_nets)::INTEGER FROM fact_performance WHERE campaign_type = 'ITN'"), ["4 | 3 | 0 | 1 | 4"]);
  assert.equal(await one(db, "SELECT sum(quantity)::INTEGER FROM fact_resource WHERE campaign_type = 'ITN'"), 4); // one figure, two tables
}));

test("a household whose head was deleted has no head", async () => {
  await messy([], async (db) => assert.equal(await one(db, "SELECT count(*) FROM fact_task WHERE missing_head AND householdid = 'H1'"), 0));
  await messy(["UPDATE household_member SET isdeleted = true WHERE householdid = 'H1' AND isheadofhousehold"], async (db) => assert.ok(await one(db, "SELECT count(*) FROM fact_task WHERE missing_head AND householdid = 'H1'") > 0));
});

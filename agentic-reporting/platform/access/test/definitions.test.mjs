// The definitions somebody may take along for Superset: nothing their role may not see, and no word that it exists.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import { definitions } from "../data-service/definitions.mjs";
import { loadPolicy, resolve } from "../lib/policy.mjs";

const P = loadPolicy(), NOW = new Date("2026-12-22T09:00:00Z");
const who = (role, area) => resolve(P, { tenant: "HCMDEMO", preferred_username: "x", realm_access: { roles: [role] }, areas: [area], campaigns: ["*"] }, { now: NOW });
const col = (...names) => names.map((name) => ({ name }));
// National may see no single distributors, so "distributor" is a hidden word and fact_procedure_worker a closed table for them.
const COLUMNS = {
  fact_performance: col("tenantid", "campaign", "state", "lga", "ward", "date", "treated", "target", "distributor", "first_login"),
  fact_issue: col("tenantid", "campaign", "state", "lga", "severity"),
  fact_procedure_worker: col("tenantid", "campaign", "state", "lga", "distributor", "rounds"),
  fact_task: col("tenantid", "campaign", "state", "lga", "date", "latitude", "visit_time", "visit_result"),
};
const PACK = {
  pack: "campaign", version: 1, description: "Results of a campaign",
  instructions: "Say the campaign first.\nNever compare one distributor with another.\nRound to one decimal.",
  entities: {
    perf: { source: "fact_performance", grain: "one community and day", time: { field: "date" }, joins: [{ to: "issue", on: "perf.lga = issue.lga" }, { to: "worker", on: "true" }, { to: "issue", on: "perf.first_login = issue.lga" }] },
    issue: { source: "fact_issue", grain: "one issue" },
    worker: { source: "fact_procedure_worker", grain: "one round" },
    task: { source: "fact_task", grain: "one visit", time: { field: "visit_time" }, geo: { lat: "latitude" } },
    unknown: { source: "fact_secret", grain: "?" },
  },
  dimensions: [
    { key: "state", entity: "perf", field: "state" },
    { key: "lga", entity: "perf", field: "lga", also: { issue: { field: "lga" }, worker: { field: "lga" } } },
    { key: "distributor", entity: "perf", field: "distributor" },
    { key: "first_week", entity: "perf", sql: "date_trunc('week', first_login)" },
    { key: "visit_result", entity: "task", sql: "CASE WHEN true THEN 'x' END" },
    { key: "secret_split", entity: "unknown", field: "x" },
  ],
  measures: [
    { key: "treated", entity: "perf", nature: "adds", sql: "sum(treated)", hint: "Everybody treated", synonyms: ["reached"] },
    { key: "target", entity: "perf", nature: "adds", sql: "sum(target)", hint: "Not by distributor" },
    { key: "achievement", entity: "perf", derived: "treated / target" },
    { key: "per_person", entity: "perf", sql: "sum(treated) / count(DISTINCT distributor)" },
    { key: "above_person", entity: "perf", derived: "per_person * 2" },
    { key: "above_that", entity: "perf", derived: "above_person / treated" },
    { key: "rounds", entity: "worker", sql: "sum(rounds)" },
    { key: "side_effects", entity: "perf", sql: "sum(treated)" },
  ],
  hierarchies: { places: ["state", "lga"], people: ["lga", "distributor"] },
};
const forRole = (w, pack = PACK, hide = ["distributor"]) => definitions(P, w, structuredClone(pack), COLUMNS, new Set(hide));
const keys = (l) => l.map((x) => x.key);

test("only for those who may make a file for Superset", () => {
  for (const w of [who("district", "North/Hill"), who("supervisor", "North/Hill/Top"), who("analyst", "North"), who("partner", "North"), who("admin", "*")]) { assert.equal(w.ok, true); assert.equal(forRole(w), null, w.role); }
  assert.ok(forRole(who("state", "North"), PACK, []) && forRole(who("national", "*")));
});

test("a hidden measure or split is gone, and everything worked out from it", () => {
  const d = parse(forRole(who("national", "*"), PACK, ["distributor", "side_effects"]).yaml);
  assert.deepEqual(keys(d.measures), ["treated", "target", "achievement"]);
  assert.deepEqual(keys(d.dimensions), ["state", "lga", "visit_result"]);
  assert.deepEqual(d.hierarchies, { places: ["state", "lga"] });
});

test("a closed table is gone, with every way to it", () => {
  const d = parse(forRole(who("national", "*")).yaml);
  assert.deepEqual(Object.keys(d.entities), ["perf", "issue", "task"]);
  assert.deepEqual(d.entities.perf.joins, [{ to: "issue", on: "perf.lga = issue.lga" }]);
  assert.deepEqual(d.dimensions.find((x) => x.key === "lga").also, { issue: { field: "lga" } });
});

test("no hidden name in a hint, an instruction or anywhere else", () => {
  const { yaml } = forRole(who("national", "*")), d = parse(yaml);
  assert.ok(!/distributor|first_login|latitude|visit_time|fact_secret/.test(yaml));
  assert.equal(d.instructions, "Say the campaign first.\nRound to one decimal.");
  assert.deepEqual(d.measures.find((m) => m.key === "target"), { key: "target", entity: "perf", nature: "adds", sql: "sum(target)" });
  assert.equal(d.measures.find((m) => m.key === "treated").hint, "Everybody treated");
});

test("the exact time and place of a visit are left out of the visits' description", () => {
  const { task, perf } = parse(forRole(who("state", "North"), PACK, []).yaml).entities;
  assert.deepEqual(task, { source: "fact_task", grain: "one visit" });
  assert.deepEqual(perf.time, { field: "date" }, "a whole day may stay");
});

test("the result of a visit is the data's own column, not the formula", () => {
  assert.deepEqual(parse(forRole(who("national", "*")).yaml).dimensions.find((x) => x.key === "visit_result"), { key: "visit_result", entity: "task", field: "visit_result" });
});

test("another role gets what is open to it", () => {
  const d = parse(forRole(who("state", "North"), PACK, []).yaml);
  assert.ok(keys(d.dimensions).includes("distributor") && keys(d.measures).includes("rounds") && d.hierarchies.people);
});

test("it says how many were left out, not which", () => {
  assert.equal(forRole(who("national", "*")).leftOut, 3 + 4);
});

test("if a hidden name would still be in it, nobody gets anything", () => {
  const pack = structuredClone(PACK); pack.entities.issue.label = "Issues by distributor";
  assert.throws(() => forRole(who("national", "*"), pack), /would still name distributor/);
});

test("a personal column that isn't stored is still a secret word", () => {
  const secret = P.data.columns.nobody.find((c) => !Object.values(COLUMNS).flat().some((x) => x.name === c)), pack = structuredClone(PACK);
  pack.measures.push({ key: "with_mobile", entity: "perf", sql: `count(${secret})`, hint: "x" }, { key: "open_one", entity: "perf", sql: "sum(treated)", hint: `Without ${secret}` });
  const text = forRole(who("national", "*"), pack).yaml; assert.ok(!text.includes(secret)); assert.ok(keys(parse(text).measures).includes("open_one"));
});

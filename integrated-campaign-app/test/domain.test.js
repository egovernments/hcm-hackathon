import { test } from "node:test";
import assert from "node:assert/strict";
import { ageInMonths, birthDateFor, DAY, daySummary, evaluateCondition, GIVEN, householdWork, nextStep, phaseOf, tasksOf } from "../src/domain.js";
import { createProjects } from "../mock/server.js";

const NOW = new Date(2027, 0, 20, 10).getTime();
const projects = await createProjects(NOW);
const tasksIn = (village) => tasksOf(projects.find((p) => p.address.boundary === `LAKESIDE_${village}`));
const phases = (village, now = NOW) => Object.fromEntries(tasksIn(village).map((t) => [t.code, phaseOf(t, now)]));
const child = (months, records = []) => ({ dateOfBirth: birthDateFor(months, NOW), gender: "FEMALE", records });

test("each boundary has only its configured tasks, open by its own dates", () => {
  assert.deepEqual(phases("AMANI"), { MALARIA: "open", POLIO: "open" });
  assert.deepEqual(phases("BARAKA"), { POLIO: "ended", VITAMIN_A: "open" });
  assert.deepEqual(phases("CHANZA"), { MALARIA: "open", POLIO: "open", VITAMIN_A: "open" });
  assert.deepEqual(phases("DUNGA"), { MALARIA: "open" });
  assert.deepEqual(phases("ELIMU"), { MALARIA: "open", VITAMIN_A: "upcoming" });
  assert.deepEqual(phases("ELIMU", NOW + 5 * DAY), { MALARIA: "open", VITAMIN_A: "open" });
});

test("the last day counts in full, the next day does not", () => {
  const [malaria] = tasksIn("DUNGA");
  assert.equal(phaseOf(malaria, new Date(malaria.endDate).setHours(23, 0)), "open");
  assert.equal(phaseOf(malaria, malaria.endDate + DAY), "ended");
});

test("ordinary campaigns still work, and project dates limit a task", () => {
  const rule = { code: "MR-DN", name: "SMC" };
  assert.equal(tasksOf({ startDate: 1, endDate: 2, additionalDetails: { projectType: rule } })[0].code, "MR-DN");
  const cut = tasksOf({ startDate: 5, endDate: 8, additionalDetails: { integratedTasks: [{ code: "X", startDate: 1, endDate: 10 }] } })[0];
  assert.deepEqual([cut.startDate, cut.endDate], [5, 8]);
});

test("conditions as the console writes them", () => {
  const check = (condition, age, gender = "MALE") => evaluateCondition(condition, { age, gender }).match;
  assert.deepEqual([2, 3, 11, 12].map((age) => check("3<=ageandage<=11", age)), [false, true, true, false]);
  assert.deepEqual([2, 3, 12].map((age) => check("3<=age<12", age)), [false, true, false]);
  assert.equal(check("age>=3andgender==MALE", 5), true);
  assert.equal(check("age>=3andgender==MALE", 5, "FEMALE"), false);
  assert.deepEqual(evaluateCondition("height>=90", { age: 5 }), { match: false, unknown: ["height"] });
});

test("age survives the round trip through a birth date, also at month ends", () => {
  for (const now of [NOW, new Date(2027, 2, 31).getTime(), new Date(2028, 1, 29).getTime()]) {
    for (let months = 0; months < 72; months += 1) assert.equal(ageInMonths(birthDateFor(months, now), now), months);
  }
});

test("dose follows age", () => {
  const vitaminA = tasksIn("CHANZA")[2];
  assert.equal(nextStep(vitaminA, child(5), [], NOW).state, "ineligible");
  assert.equal(nextStep(vitaminA, child(8), [], NOW).products[0].productVariantId, "PVAR-VITA-100");
  assert.equal(nextStep(vitaminA, child(30), [], NOW).products[0].productVariantId, "PVAR-VITA-200");
  assert.equal(nextStep(vitaminA, child(60), [], NOW).state, "ineligible");
});

test("given is done, not given stays open for follow-up, tasks are independent", () => {
  const tasks = tasksIn("AMANI");
  const record = (code, status) => ({ code, cycle: 1, dose: 1, status, time: NOW });
  const household = { members: [child(8, [record("MALARIA", GIVEN), record("POLIO", "BENEFICIARY_ABSENT")])] };
  const work = householdWork(household, tasks, NOW);
  assert.deepEqual([work.due, work.followUp, work.done, work.status], [0, 1, 1, "followUp"]);
  assert.deepEqual(daySummary([household], tasks, NOW).map(({ given, notGiven, left }) => [given, notGiven, left]), [[1, 0, 0], [0, 1, 0]]);
});

test("a second dose waits for the configured days", () => {
  const criteria = [{ condition: "0<=age", ProductVariants: [] }];
  const task = { code: "X", startDate: NOW - DAY, endDate: NOW + 9 * DAY, projectType: { cycles: [{ id: 1, deliveries: [{ id: 1, doseCriteria: criteria }, { id: 2, mandatoryWaitSinceLastDeliveryInDays: "2", doseCriteria: criteria }] }] } };
  const first = [{ code: "X", cycle: 1, dose: 1, status: GIVEN, time: NOW }];
  assert.equal(nextStep(task, child(8), first, NOW).state, "waiting");
  const later = nextStep(task, child(8), first, NOW + 2 * DAY);
  assert.deepEqual([later.state, later.dose], ["due", 2]);
});

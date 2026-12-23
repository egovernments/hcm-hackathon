// Run from the campaign-manager folder: node --test src/utils/severityRulesets.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { I18N_KEYS } from "./i18nKeyConstants.js";
import { applyForm, errorOf, fieldsOf, SCHEMA_CODE, SEVERITIES, titleOf, toForm, UNITS } from "./severityRulesets.js";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const texts = read("../../severity-rulesets-i18n-en.json");
const ENGINE = "../../../../../../../../../health-campaign-services/insights-engine/mdms/";
const { rules } = read(`${ENGINE}default-ruleset.json`);
const byId = (id, list = rules) => list.find((r) => r.ruleId === id);
const edit = (id, change) => {
  const form = toForm(rules);
  form[id] = { ...form[id], ...change };
  return form;
};

test("the schema code is the engine's", () => assert.equal(SCHEMA_CODE, read(`${ENGINE}ruleset-schema.json`).code));

test("only values shown in the title can be set", () => {
  assert.deepEqual(fieldsOf(byId("R01")), []);
  assert.deepEqual(fieldsOf(byId("R03")), [{ name: "threshold", unit: "COUNT" }]);
  assert.deepEqual(fieldsOf(byId("R10")), [{ name: "entriesPerMinute", unit: "COUNT" }]);
});

test("the engine's default ruleset has no mistakes and comes back unchanged", () => {
  const form = toForm(rules);
  rules.forEach((r) => assert.equal(errorOf(r, form[r.ruleId]), null, r.ruleId));
  assert.deepEqual(applyForm(rules, form), rules);
});

test("a changed rule gets a new version and typed values; the others keep theirs", () => {
  const saved = applyForm(rules, edit("R03", { severity: "CRITICAL", values: { threshold: "8" } }));
  const { condition } = byId("R03");
  assert.deepEqual(byId("R03", saved), { ...byId("R03"), severity: "CRITICAL", version: 2, condition: { ...condition, threshold: 8 } });
  assert.deepEqual(saved.filter((r) => r.ruleId !== "R03"), rules.filter((r) => r.ruleId !== "R03"));
  assert.equal(byId("R09", applyForm(rules, edit("R09", { values: { threshold: "14:30" } }))).condition.threshold, "14:30");
  assert.equal(byId("R10", applyForm(rules, edit("R10", { values: { entriesPerMinute: "6" } }))).params.entriesPerMinute, 6);
  assert.equal(byId("R03").condition.threshold, 10);
});

test("mistakes the engine would reject are found", () => {
  const check = (id, change) => errorOf(byId(id), edit(id, change)[id]);
  for (const threshold of ["", " ", "0", "-1", "2.5", "abc"]) assert.equal(check("R03", { values: { threshold } }), "INVALID_VALUE", threshold);
  assert.equal(check("R06", { values: { threshold: "101" } }), "INVALID_VALUE");
  assert.equal(check("R09", { values: { threshold: "25:00" } }), "INVALID_VALUE");
  assert.equal(check("R03", { action: "  " }), "ACTION_REQUIRED");
  assert.equal(check("R03", { action: "Go to {zoneNames}" }), "UNKNOWN_PLACEHOLDER");
  assert.equal(check("R02", { action: "Go to {zoneNames} now" }), null);
});

test("the title follows the value being typed", () => {
  assert.equal(titleOf(byId("R03"), edit("R03", { values: { threshold: "8" } }).R03), "8 or more refusals today");
});

test("every text of the screen and its card has a key and an English text", () => {
  const K = I18N_KEYS.SEVERITY_RULESETS;
  const names = [...SEVERITIES, ...Object.values(UNITS).map((u) => u.label), "INVALID_VALUE", "ACTION_REQUIRED", "UNKNOWN_PLACEHOLDER"];
  names.forEach((name) => assert.ok(K[name], `no key ${name}`));
  const card = Object.keys(I18N_KEYS.CAMPAIGN_CREATE).filter((k) => k.startsWith("HCM_SEVERITY_RULESETS_"));
  assert.deepEqual(Object.keys(texts).sort(), [...Object.values(K), ...card].sort());
});

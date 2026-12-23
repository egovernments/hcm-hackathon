// Run from the campaign-manager folder: node --test src/utils/severityRulesets.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { I18N_KEYS } from "./i18nKeyConstants.js";
import * as page from "./severityRulesets.js";

const { applyForm, copyForCampaign, errorOf, FACTS, LIMITS, limitsOf, plansOf, SCHEMA_CODE, sentenceOf, SEVERITIES, toForm } = page;

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const texts = read("../../severity-rulesets-i18n-en.json");
const ENGINE = "../../../../../../../../../recommendation-engine/mdms/";
const file = read(`${ENGINE}rules/azt-default.json`);
// The tests need these values. Fixed here, so that new default limits do not break them.
const FIXED = { REFUSALS_TODAY: { min_rate: 0.1 }, TEAMS_NOT_SYNCED: { min_synced_share: 0.75 }, LATE_SYNC: { max_p50_lag_s: 86400 } };
const base = { ...file, rules: file.rules.map((r) => ({ ...r, version: 1, params: { ...r.params, ...FIXED[r.ruleId] } })) };
const byId = (id, data = base) => data.rules.find((r) => r.ruleId === id);
const edit = (id, change) => {
  const form = toForm(base.rules);
  form[id] = { ...form[id], ...change(form[id]) };
  return form;
};
const limit = (name, value) => (f) => ({ limits: { ...f.limits, [name]: value } });
const action = (id, text) => (f) => ({ actions: { ...f.actions, [id]: text } });

test("the schema code is the engine's", () => assert.equal(SCHEMA_CODE, read(`${ENGINE}HCM.NBA_RULES.schema.json`).code));

test("the default rules of every campaign type have no mistakes, every limit is shown, and nothing changes without an edit", () => {
  readdirSync(new URL(`${ENGINE}rules/`, import.meta.url)).forEach((name) => {
    const defaults = read(`${ENGINE}rules/${name}`);
    const form = toForm(defaults.rules);
    defaults.rules.forEach((r) => {
      assert.equal(errorOf(r, form[r.ruleId]), null, `${name} ${r.ruleId}`);
      assert.deepEqual(limitsOf(r), Object.keys(r.params), `${name} ${r.ruleId}`);
    });
    assert.equal(applyForm(defaults, form), defaults, name);
  });
});

test("limits are shown as percent and hours, and saved as the engine reads them", () => {
  const form = toForm(base.rules);
  assert.equal(form.TEAMS_NOT_SYNCED.limits.min_synced_share, "75");
  assert.equal(form.LATE_SYNC.limits.max_p50_lag_s, "24");
  assert.equal(byId("REFUSALS_TODAY", applyForm(base, edit("REFUSALS_TODAY", limit("min_rate", "7")))).params.min_rate, 0.07);
  assert.equal(byId("LATE_SYNC", applyForm(base, edit("LATE_SYNC", limit("max_p50_lag_s", "1.5")))).params.max_p50_lag_s, 5400);
  assert.equal(byId("LATE_FIRST_DELIVERY", applyForm(base, edit("LATE_FIRST_DELIVERY", limit("latest_start", "09:30")))).params.latest_start, "09:30");
});

test("every default rule says in words when it fires, with all its limits, and every condition has a name", () => {
  const K = I18N_KEYS.SEVERITY_RULESETS;
  readdirSync(new URL(`${ENGINE}rules/`, import.meta.url)).forEach((name) =>
    read(`${ENGINE}rules/${name}`).rules.forEach((r) => {
      const used = [...texts[K[`WHEN_${r.ruleId}`]].matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      assert.deepEqual(used.sort(), Object.keys(r.params).sort(), `${name} ${r.ruleId}`);
      [...(r.levels || []), ...(r.plansByCause || [])].flatMap(({ when }) => Object.keys(when)).forEach((key) => assert.equal(texts[K[`IF_${key.toUpperCase()}`]].split("{value}").length, 2, `${r.ruleId} ${key}`));
    })
  );
});

test("a sentence shows the values, leaves out a part that says nothing at 0, and a dash while typing", () => {
  const text = "At least {a} refusals[, and at least {b}% of the visits].";
  assert.equal(sentenceOf(text, { a: "2", b: "5" }), "At least 2 refusals, and at least 5% of the visits.");
  assert.equal(sentenceOf(text, { a: "0", b: "0" }), "At least 0 refusals.");
  assert.equal(sentenceOf(text, { a: "", b: "" }), "At least \u2013 refusals, and at least \u2013% of the visits.");
});

test("the checks and their facts are the engine's", () => {
  const python = readFileSync(new URL("../../../../../../../../../recommendation-engine/engine/ruleset.py", import.meta.url), "utf8");
  const words = (text) => [...text.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
  const engine = Object.fromEntries([...python.match(/^RULES = \{([\s\S]*?)^\}/m)[1].matchAll(/"(\w+)": \(\{[^}]*\},\s*\{([^}]*)\}\)/g)].map(([, id, facts]) => [id, words(facts)]));
  assert.deepEqual(Object.fromEntries(Object.entries(FACTS).map(([id, facts]) => [id, [...facts].sort()])), engine);
  assert.deepEqual([...page.COMMON_FACTS].sort(), words(python.match(/^COMMON = \{(.*?)\}/m)[1]));
  assert.deepEqual([...page.TEXT_FACTS].sort(), words(python.match(/^TEXT = \{(.*?)\}/m)[1]));
});

test("only the changed rule changes, and gets a new version", () => {
  const saved = applyForm(base, edit("REFUSALS_TODAY", () => ({ severity: "high", enabled: false })));
  assert.deepEqual(byId("REFUSALS_TODAY", saved), { ...byId("REFUSALS_TODAY"), severity: "high", enabled: false, version: 2 });
  assert.deepEqual(saved.rules.filter((r) => r.ruleId !== "REFUSALS_TODAY"), base.rules.filter((r) => r.ruleId !== "REFUSALS_TODAY"));
  const { version, ...old } = byId("LATE_SYNC");
  const plain = applyForm({ rules: [old] }, { LATE_SYNC: { ...toForm([old]).LATE_SYNC, severity: "high" } });
  assert.equal("version" in plain.rules[0], false);
});

test("the same number typed in another way is not a change", () => {
  for (const value of ["10.0", "010", "1e1"]) assert.equal(applyForm(base, edit("REFUSALS_TODAY", limit("min_rate", value))), base, value);
});

test("the action for one cause changes without the others", () => {
  const rule = byId("NO_DELIVERIES");
  const [standard, first, second] = plansOf(rule);
  const saved = byId("NO_DELIVERIES", applyForm(base, edit("NO_DELIVERIES", action(second.id, "Go to {places} first."))));
  assert.equal(saved.planOfAction, standard.plan.planOfAction);
  assert.deepEqual(saved.plansByCause, [first.plan, { ...second.plan, planOfAction: "Go to {places} first." }]);
});

test("mistakes the engine would reject are found", () => {
  const check = (id, change) => errorOf(byId(id), edit(id, change)[id]);
  for (const value of ["", " ", "0", "-1", "2.5", "abc"]) assert.equal(check("REFUSALS_TODAY", limit("min_count", value)), "INVALID_VALUE", value);
  assert.equal(check("REFUSALS_TODAY", limit("min_rate", "101")), "INVALID_VALUE");
  assert.equal(check("LATE_FIRST_DELIVERY", limit("latest_start", "25:00")), "INVALID_VALUE");
  assert.equal(check("REFUSALS_TODAY", action("standard", "  ")), "ACTION_REQUIRED");
  for (const text of ["Go to {spare_team}", "Go to {places", "Go to {}"]) assert.equal(check("REFUSALS_TODAY", action("standard", text)), "UNKNOWN_PLACEHOLDER", text);
  assert.equal(check("REFUSALS_TODAY", action("standard", "Go to {places} now")), null);
});

test("a campaign's copy is the one autofill makes", () => {
  const at = (day) => Date.parse(`${day}T00:00:00+05:30`);
  const round = (campaignNumber, startDate, plannedDays, live = true) => ({ campaignNumber, startDate, plannedDays, campaignDates: { live } });
  const campaign = { campaignNumber: "c9", projectType: "AZT", status: "drafted", startDate: at("2026-04-10"), endDate: at("2026-04-14") - 1000 };
  const others = [base, round("c1", "2026-01-01", 4), round("c2", "2026-03-02", 4), round("c3", "2026-04-01", 5), round("draft", "2026-03-20", 2, false), round("later", "2026-04-09", 4)];
  const { code, campaignNumber, startDate, plannedDays, campaignDates, previousRounds, version, copiedFromVersion, ...rest } = copyForCampaign(base, campaign, others);
  assert.deepEqual([code, campaignNumber, startDate, plannedDays, version, copiedFromVersion], ["AZT.c9", "c9", "2026-04-10", 4, 1, base.version]);
  assert.deepEqual(campaignDates, { startDate: "2026-04-10", plannedDays: 4, live: false });
  assert.deepEqual(previousRounds, [["2026-04-01", "2026-04-09"], ["2026-03-02", "2026-03-12"]]);
  assert.deepEqual(rest.rules, base.rules);
});

test("every text of the screen and its card has a key and an English text", () => {
  const K = I18N_KEYS.SEVERITY_RULESETS;
  const names = [...SEVERITIES, ...Object.keys(LIMITS)].map((name) => name.toUpperCase());
  [...names, "INVALID_VALUE", "ACTION_REQUIRED", "UNKNOWN_PLACEHOLDER"].forEach((name) => assert.ok(K[name], `no key ${name}`));
  Object.keys(FACTS).forEach((id) => assert.ok(K[`WHEN_${id}`], `no key WHEN_${id}`));
  const card = Object.keys(I18N_KEYS.CAMPAIGN_CREATE).filter((k) => k.startsWith("HCM_SEVERITY_RULESETS_"));
  assert.deepEqual(Object.keys(texts).sort(), [...Object.values(K), ...card].sort());
});

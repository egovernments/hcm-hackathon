// Run from the campaign-manager folder: node --test src/utils/severityRulesets.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { I18N_KEYS } from "./i18nKeyConstants.js";
import * as page from "./severityRulesets.js";

const { applyForm, CAUSE_CONDITIONS, copyForCampaign, errorOf, FACTS, freeSeverities, LEVEL_CONDITION, LIMITS, limitsOf, newCause, newLevel, partsOf, SCHEMA_CODE, sentenceOf, SEVERITIES, toForm } = page;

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
const action = (text) => () => ({ action: text });
const cause = (i, part) => (f) => ({ causes: f.causes.map((c, j) => (j === i ? { ...c, ...part } : c)) });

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
  const [first, second] = rule.plansByCause;
  const saved = byId("NO_DELIVERIES", applyForm(base, edit("NO_DELIVERIES", cause(1, { action: "Go to {places} first." }))));
  assert.deepEqual(saved, { ...rule, version: 2, plansByCause: [first, { ...second, planOfAction: "Go to {places} first." }] });
});

test("the numbers of a cause and of a severity change alone, and are saved as numbers", () => {
  const rule = byId("NO_DELIVERIES");
  const [first, second] = rule.plansByCause;
  const spare = (value) => applyForm(base, edit("NO_DELIVERIES", (f) => cause(0, { when: { ...f.causes[0].when, spare_min: value } })(f)));
  assert.deepEqual(byId("NO_DELIVERIES", spare("15")), { ...rule, version: 2, plansByCause: [{ ...first, when: { ...first.when, spare_min: 15 } }, second] });
  assert.equal(spare("0.0"), base);
  const level = byId("NO_DELIVERIES", applyForm(base, edit("NO_DELIVERIES", (f) => ({ levels: [{ ...f.levels[0], when: { ...f.levels[0].when, day_min: "5" } }, ...f.levels.slice(1)] }))));
  assert.deepEqual(level, { ...rule, version: 2, levels: [{ ...rule.levels[0], when: { ...rule.levels[0].when, day_min: 5 } }, ...rule.levels.slice(1)] });
});

test("the checks and their facts are the engine's", () => {
  const python = readFileSync(new URL("../../../../../../../../../recommendation-engine/engine/ruleset.py", import.meta.url), "utf8");
  const words = (text) => [...text.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
  const engine = Object.fromEntries([...python.match(/^RULES = \{([\s\S]*?)^\}/m)[1].matchAll(/"(\w+)": \(\{[^}]*\},\s*\{([^}]*)\}\)/g)].map(([, id, facts]) => [id, words(facts)]));
  assert.deepEqual(Object.fromEntries(Object.entries(FACTS).map(([id, facts]) => [id, [...facts].sort()])), engine);
  assert.deepEqual([...page.COMMON_FACTS].sort(), words(python.match(/^COMMON = \{(.*?)\}/m)[1]));
  assert.deepEqual([...page.TEXT_FACTS].sort(), words(python.match(/^TEXT = \{(.*?)\}/m)[1]));
});

test("a rule varies what it already varies, and its severity when it varies nothing", () => {
  const level = [{ severity: "high", when: { day_min: 1 } }];
  assert.deepEqual(partsOf({}), { levels: true, causes: false });
  assert.deepEqual(partsOf({ levels: level }), { levels: true, causes: false });
  assert.deepEqual(partsOf({ plansByCause: level }), { levels: false, causes: true });
  assert.deepEqual(partsOf({ levels: level, plansByCause: level }), { levels: true, causes: true });
});

test("a new action for a cause is saved as the engine reads it, and the last one can be deleted", () => {
  const rule = byId("LATE_SYNC");
  const added = { ...newCause("LATE_SYNC", []), when: { hours_min: "48", day_max: "3" }, action: "Ask {who} to sync at the office." };
  const saved = applyForm(base, edit("LATE_SYNC", () => ({ causes: [added] })));
  assert.deepEqual(byId("LATE_SYNC", saved).plansByCause, [{ id: "cause-1", when: { hours_min: 48, day_max: 3 }, planOfAction: added.action, effect: Number((rule.effect + 0.1).toFixed(6)), teamHours: rule.teamHours }]);
  assert.equal(newCause("LATE_SYNC", [added]).id, "cause-2");
  const form = toForm(saved.rules);
  form.LATE_SYNC.causes = [];
  assert.deepEqual(byId("LATE_SYNC", applyForm(saved, form)), { ...rule, version: rule.version + 2 });
});

test("severities are saved with the most severe first, because the engine takes the first that fits", () => {
  const level = (severity, hours) => ({ severity, when: { hours_min: hours } });
  const saved = byId("LATE_SYNC", applyForm(base, edit("LATE_SYNC", () => ({ levels: [level("medium", "30"), level("critical", "72")] }))));
  assert.deepEqual(saved.levels, [{ severity: "critical", when: { hours_min: 72 } }, { severity: "medium", when: { hours_min: 30 } }]);
});

test("mistakes the engine would reject are found", () => {
  const check = (id, change) => errorOf(byId(id), edit(id, change)[id]);
  for (const value of ["", " ", "0", "-1", "2.5", "abc"]) assert.equal(check("REFUSALS_TODAY", limit("min_count", value)), "INVALID_VALUE", value);
  assert.equal(check("REFUSALS_TODAY", limit("min_rate", "101")), "INVALID_VALUE");
  assert.equal(check("LATE_FIRST_DELIVERY", limit("latest_start", "25:00")), "INVALID_VALUE");
  for (const when of [{}, { given_max: "" }, { given_max: "-1" }, { given_max: "abc" }]) {
    assert.equal(check("NO_DELIVERIES", cause(1, { when })), "INVALID_CONDITION", JSON.stringify(when));
    assert.equal(check("NO_DELIVERIES", () => ({ levels: [{ severity: "high", when }] })), "INVALID_CONDITION", JSON.stringify(when));
  }
  assert.equal(check("REFUSALS_TODAY", () => ({ levels: [{ severity: "", when: { refused_min: "9" } }] })), "SEVERITY_REQUIRED");
  assert.equal(check("REFUSALS_TODAY", action("  ")), "ACTION_REQUIRED");
  assert.equal(check("NO_DELIVERIES", cause(1, { action: "" })), "ACTION_REQUIRED");
  for (const text of ["Go to {spare_team}", "Go to {village}", "Go to {places", "Go to {}", "{{places}}"]) assert.equal(check("NO_DELIVERIES", action(text)), "UNKNOWN_PLACEHOLDER", text);
  assert.equal(check("NO_DELIVERIES", action("Go to {places} with {who}")), null);
  assert.equal(check("NO_DELIVERIES", cause(1, { action: "Ask {spare_team}." })), "UNKNOWN_PLACEHOLDER");
  assert.equal(check("NO_DELIVERIES", cause(1, { action: "Ask {spare_team}.", when: { spare_min: "0" } })), null);
});

test("each severity is used once, and the last free one is filled in", () => {
  const form = { severity: "low", levels: [{ severity: "critical" }, { severity: "" }] };
  assert.deepEqual(freeSeverities(form), ["high", "medium"]);
  const almost = { severity: "low", levels: [{ severity: "critical" }, { severity: "medium" }] };
  assert.equal(newLevel("LATE_SYNC", almost).severity, "high");
  assert.deepEqual(freeSeverities({ ...almost, levels: [...almost.levels, newLevel("LATE_SYNC", almost)] }), []);
});

test("a further severity has the rule's own measure, and a new action a cause, each in one direction only", () => {
  assert.deepEqual(newLevel("LATE_SYNC", { severity: "low", levels: [] }), { severity: "", when: { hours_min: "" } });
  assert.deepEqual(newCause("STOCK_WASTAGE", []).when, { pct_min: "" });
  assert.deepEqual(newCause("COVERAGE_BELOW_PLAN", []).when, {});
  assert.deepEqual(Object.keys(LEVEL_CONDITION).sort(), Object.keys(FACTS).sort());
  const K = I18N_KEYS.SEVERITY_RULESETS;
  Object.keys(FACTS).forEach((id) =>
    [LEVEL_CONDITION[id], ...(CAUSE_CONDITIONS[id] || [])].forEach((key) => {
      assert.ok([...FACTS[id], ...page.COMMON_FACTS].includes(key.replace(/_(min|max)$/, "")), `${id} ${key}`);
      assert.equal(texts[K[`IF_${key.toUpperCase()}`]].split("{value}").length, 2, key);
    })
  );
  const facts = Object.keys(K).filter((key) => key.startsWith("IF_")).map((key) => key.replace(/_(MIN|MAX)$/, ""));
  assert.equal(new Set(facts).size, facts.length);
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
  [...names, "SEVERITY_REQUIRED", "INVALID_VALUE", "INVALID_CONDITION", "ACTION_REQUIRED", "UNKNOWN_PLACEHOLDER"].forEach((name) => assert.ok(K[name], `no key ${name}`));
  Object.keys(FACTS).forEach((id) => [`WHEN_${id}`, `INFO_${id}`].forEach((name) => assert.ok(K[name], `no key ${name}`)));
  const card = Object.keys(I18N_KEYS.CAMPAIGN_CREATE).filter((k) => k.startsWith("HCM_SEVERITY_RULESETS_"));
  assert.deepEqual(Object.keys(texts).sort(), [...Object.values(K), ...card].sort());
});

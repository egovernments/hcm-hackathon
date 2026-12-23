// The campaign's ruleset in MDMS, read by health-campaign-services/insights-engine (mdms/ruleset-schema.json).
// One record per campaign; a campaign without its own record uses the DEFAULT one.
export const SCHEMA_CODE = "HCM-INSIGHTS.Ruleset";
export const DEFAULT_RULESET = "DEFAULT";
export const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

// What a value of each unit may be, and the text key of its label.
export const UNITS = {
  COUNT: { type: "number", min: 1, step: 1, label: "THRESHOLD_COUNT" },
  PERCENT: { type: "number", min: 0, max: 100, step: "any", label: "THRESHOLD_PERCENT" },
  PERCENTAGE_POINTS: { type: "number", min: 0, max: 100, step: "any", label: "THRESHOLD_POINTS" },
  LOCAL_TIME: { type: "time", label: "THRESHOLD_TIME" },
};

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

// The values a manager can set are the ones the rule's title shows: "{threshold} or more refusals today".
// A rule like "No vaccinations recorded" has none.
export const fieldsOf = (rule) =>
  [...new Set(placeholders(rule.title))]
    .filter((name) => name === "threshold" || name in rule.params)
    .map((name) => ({ name, unit: name === "threshold" ? rule.condition.unit : "COUNT" }));

const valueOf = (rule, name) => (name === "threshold" ? rule.condition.threshold : rule.params[name]);

export const toForm = (rules) =>
  Object.fromEntries(
    rules.map((rule) => [
      rule.ruleId,
      {
        severity: rule.severity,
        action: rule.action,
        values: Object.fromEntries(fieldsOf(rule).map(({ name }) => [name, String(valueOf(rule, name))])),
      },
    ])
  );

export const titleOf = (rule, form) => rule.title.replace(/\{(\w+)\}/g, (_, name) => form.values[name] || "…");

const isValid = (value, unit) => {
  if (unit === "LOCAL_TIME") return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const { min, max = Infinity, step } = UNITS[unit];
  const number = Number(value);
  return value.trim() !== "" && number >= min && number <= max && Number.isFinite(number) && (step !== 1 || Number.isInteger(number));
};

// The text key of what is wrong with one rule, or null. The engine drops a rule with any of these mistakes.
export const errorOf = (rule, form) => {
  if (fieldsOf(rule).some(({ name, unit }) => !isValid(form.values[name], unit))) return "INVALID_VALUE";
  if (!form.action.trim()) return "ACTION_REQUIRED";
  const known = [...placeholders(rule.action), ...Object.keys(rule.params), "threshold"];
  return placeholders(form.action).every((name) => known.includes(name)) ? null : "UNKNOWN_PLACEHOLDER";
};

// The rules with the form's values. A changed rule gets the next version: the engine rejects a change without one.
export const applyForm = (rules, form) =>
  rules.map((rule) => {
    const { severity, action, values } = form[rule.ruleId];
    const changed = { ...rule, severity, action, condition: { ...rule.condition }, params: { ...rule.params } };
    fieldsOf(rule).forEach(({ name, unit }) => {
      const value = unit === "LOCAL_TIME" ? values[name] : Number(values[name]);
      if (name === "threshold") changed.condition.threshold = value;
      else changed.params[name] = value;
    });
    return JSON.stringify(changed) === JSON.stringify(rule) ? rule : { ...changed, version: rule.version + 1 };
  });

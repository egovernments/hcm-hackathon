// The campaign's ruleset in MDMS, read by recommendation-engine (engine/ruleset.py checks it, mdms/rules holds the defaults).
// Default rules belong to a campaign type: <type>.DEFAULT. A campaign has its own copy: <type>.<campaign number>.
export const SCHEMA_CODE = "HCM.NBA_RULES";
export const DEFAULT = "DEFAULT";
export const SEVERITIES = ["critical", "high", "medium", "low"];

const PERCENT = { type: "number", min: 0, max: 100, step: "any", scale: 100 };
const COUNT = { type: "number", min: 1, step: 1, scale: 1 };
// The limits a rule can have. The key is also the name of the label's text key.
export const LIMITS = {
  min_synced_share: PERCENT,
  pace_factor: PERCENT,
  min_rate: PERCENT,
  max_rate: PERCENT,
  from_day: COUNT,
  min_target: COUNT,
  min_expected: COUNT,
  min_hf_deliveries: COUNT,
  min_count: COUNT,
  min_records: COUNT,
  min_abs: COUNT,
  min_qty: COUNT,
  entries_in_a_minute: COUNT,
  min_burst_minutes: COUNT,
  max_p50_lag_s: { type: "number", min: 0, step: "any", scale: 1 / 3600 }, // seconds, shown in hours
  latest_start: { type: "time" },
};

// What the engine knows about each check: the numbers a condition may use and the {placeholders} a text may use. The same as RULES in
// recommendation-engine/engine/ruleset.py (a test compares them).
export const FACTS = {
  TEAMS_NOT_SYNCED: ["waiting", "teams", "synced_pct"],
  COVERAGE_BELOW_PLAN: ["given", "target", "plan", "short", "end_short", "team_days", "per_team", "unreached", "unreached_n", "unreached_pct", "missed", "late_teams", "spare", "spare_team"],
  NO_DELIVERIES: ["given", "expected", "missing", "facility_given", "spare", "spare_team"],
  MISSED_CHILDREN: ["missed", "registered", "pct"],
  REFUSALS_TODAY: ["refused", "visits", "pct"],
  REFUSALS_TO_DATE: ["refused", "visits", "pct"],
  REPEAT_DELIVERIES: ["repeats", "children", "pct"],
  MANY_ENTRIES_PER_MINUTE: ["minutes", "most", "visits", "burst_records"],
  OUTSIDE_ASSIGNED_AREA: ["outside", "visits", "pct"],
  LATE_FIRST_DELIVERY: ["first", "limit", "visits"],
  LATE_SYNC: ["hours", "records"],
  STOCK_RECON_GAP: ["gap", "counted", "expected", "product"],
  STOCK_WASTAGE: ["lost", "moved", "pct", "product"],
};
export const COMMON_FACTS = ["day", "days_left", "days_in_a_row", "coverage", "forecast"];
export const TEXT_FACTS = ["n", "total", "places", "who", "today"];

// A limit this screen does not know is not shown and stays as it is.
export const limitsOf = (rule) => Object.keys(rule.params).filter((name) => LIMITS[name]);

// The standard action, then the ones used when a cause is known.
export const plansOf = (rule) => [{ id: "standard", plan: rule }, ...(rule.plansByCause || []).map((plan) => ({ id: plan.id, plan }))];

// "At least {min_count} refusals[, and at least {min_rate}% of the visits]" with the values filled in. A part in [ ] is left out when its value
// is 0, because it then says nothing. A value that is being typed is shown as a dash.
export const sentenceOf = (text, values) => {
  const fill = (part) => part.replace(/\{(\w+)\}/g, (_, name) => (String(values[name] ?? "").trim() === "" ? "\u2013" : values[name]));
  const isZero = (part) => [...part.matchAll(/\{(\w+)\}/g)].some(([, name]) => String(values[name]).trim() !== "" && Number(values[name]) === 0);
  return fill(text.replace(/\[([^\]]*)\]/g, (_, part) => (isZero(part) ? "" : part)));
};

const round = (number) => Number(number.toFixed(6));
const shown = (name, value) => (LIMITS[name].scale ? String(round(value * LIMITS[name].scale)) : value);

const formOf = (rule) => ({
  enabled: rule.enabled !== false,
  severity: rule.severity,
  limits: Object.fromEntries(limitsOf(rule).map((name) => [name, shown(name, rule.params[name])])),
  actions: Object.fromEntries(plansOf(rule).map(({ id, plan }) => [id, plan.planOfAction])),
});

export const toForm = (rules) => Object.fromEntries(rules.map((rule) => [rule.ruleId, formOf(rule)]));

const isValid = (name, value) => {
  const { type, min, max = Infinity, step } = LIMITS[name];
  if (type === "time") return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const number = Number(value);
  return value.trim() !== "" && Number.isFinite(number) && number >= min && number <= max && (step !== 1 || Number.isInteger(number));
};

const placeholders = (text) => text.match(/\{\w+\}/g) || [];

// The text key of what is wrong with one rule, or null. The engine stops on a ruleset with any of these mistakes.
export const errorOf = (rule, form) => {
  if (limitsOf(rule).some((name) => !isValid(name, form.limits[name]))) return "INVALID_VALUE";
  for (const { id, plan } of plansOf(rule)) {
    const text = form.actions[id];
    if (!text.trim()) return "ACTION_REQUIRED";
    // Which placeholders a text may use depends on the rule and its cause, so only those already in this text are safe.
    const known = placeholders(plan.planOfAction);
    if (placeholders(text).some((p) => !known.includes(p)) || /[{}]/.test(text.replace(/\{\w+\}/g, ""))) return "UNKNOWN_PLACEHOLDER";
  }
  return null;
};

// The ruleset with the form's values, or the same object if nothing changed. A changed rule gets the next version:
// supervisors answer each version of a rule once, so without it they are not asked again.
export const applyForm = (data, form) => {
  const rules = data.rules.map((rule) => {
    const before = formOf(rule);
    const { enabled, severity, limits, actions } = form[rule.ruleId];
    const params = { ...rule.params };
    limitsOf(rule).forEach((name) => {
      const { scale } = LIMITS[name];
      if (limits[name] !== before.limits[name]) params[name] = scale ? round(Number(limits[name]) / scale) : limits[name];
    });
    const next = {
      ...rule,
      enabled,
      severity,
      params,
      planOfAction: actions.standard,
      ...(rule.plansByCause && { plansByCause: rule.plansByCause.map((plan) => ({ ...plan, planOfAction: actions[plan.id] })) }),
    };
    // Compares what would be saved, not what was typed: 7.0 instead of 7 is no change.
    if (JSON.stringify(formOf(next)) === JSON.stringify(before)) return rule;
    // An engine from before rules had versions refuses a rule with one.
    return "version" in rule ? { ...next, version: rule.version + 1 } : next;
  });
  return rules.every((rule, i) => rule === data.rules[i]) ? data : { ...data, rules };
};

const DAY = 24 * 60 * 60 * 1000;
const dayIn = (timeZone) => (time) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(time);
const addDays = (day, days) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);

// The campaign's own ruleset made from the default one. The same as fill() in recommendation-engine/engine/autofill.py,
// which does this when a campaign is announced; the screen does it when that has not happened. Keep the two alike.
export const copyForCampaign = (base, campaign, records) => {
  const { campaignNumber, projectType } = campaign;
  const day = dayIn(base.timezone);
  const startDate = day(campaign.startDate);
  const plannedDays = Math.round((Date.parse(day(campaign.endDate)) - Date.parse(startDate)) / DAY) + 1;
  const previousRounds = records
    .filter((r) => ![DEFAULT, campaignNumber].includes(r.campaignNumber) && r.campaignDates?.live !== false)
    .map((r) => [r.startDate, addDays(r.startDate, r.plannedDays - 1)])
    .filter(([, last]) => last < startDate)
    .map(([first, last]) => [first, [addDays(last, 7), addDays(startDate, -1)].sort()[0]])
    .sort()
    .reverse()
    .slice(0, 2);
  return {
    ...base,
    code: `${projectType}.${campaignNumber}`,
    campaignNumber,
    startDate,
    plannedDays,
    campaignDates: { startDate, plannedDays, live: campaign.status === "created" },
    previousRounds,
    version: 1,
    copiedFromVersion: base.version,
  };
};

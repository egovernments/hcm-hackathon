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
// What a further severity of a rule looks at: the rule's own measure, always in the same direction. Only the number and the severity are chosen.
// "missed_min": at least so many missed. A late start is a time, which the engine cannot compare, so there the days in a row count.
export const LEVEL_CONDITION = {
  TEAMS_NOT_SYNCED: "synced_pct_max",
  COVERAGE_BELOW_PLAN: "forecast_max",
  NO_DELIVERIES: "missing_min",
  MISSED_CHILDREN: "missed_min",
  REFUSALS_TODAY: "refused_min",
  REFUSALS_TO_DATE: "refused_min",
  REPEAT_DELIVERIES: "repeats_min",
  MANY_ENTRIES_PER_MINUTE: "minutes_min",
  OUTSIDE_ASSIGNED_AREA: "outside_min",
  LATE_FIRST_DELIVERY: "days_in_a_row_min",
  LATE_SYNC: "hours_min",
  STOCK_RECON_GAP: "gap_min",
  STOCK_WASTAGE: "pct_min",
};
// The causes that can be chosen for an action, for the rules that have actions by cause.
export const CAUSE_CONDITIONS = {
  COVERAGE_BELOW_PLAN: ["unreached_min", "unreached_pct_min", "late_teams_min"],
  NO_DELIVERIES: ["given_max", "missing_min"],
  STOCK_WASTAGE: ["pct_min"],
};

// The words a text can use. A team with time to spare is known only in a plan that asks for one.
export const placeholdersOf = (ruleId, when = {}) =>
  [...(FACTS[ruleId] || []), ...COMMON_FACTS, ...TEXT_FACTS].filter((fact) => "spare_min" in when || !fact.startsWith("spare"));

// A limit this screen does not know is not shown and stays as it is.
export const limitsOf = (rule) => Object.keys(rule.params).filter((name) => LIMITS[name]);

// "At least {min_count} refusals[, and at least {min_rate}% of the visits]" with the values filled in. A part in [ ] is left out when its value
// is 0, because it then says nothing. A value that is being typed is shown as a dash.
export const sentenceOf = (text, values) => {
  const fill = (part) => part.replace(/\{(\w+)\}/g, (_, name) => (String(values[name] ?? "").trim() === "" ? "\u2013" : values[name]));
  const isZero = (part) => [...part.matchAll(/\{(\w+)\}/g)].some(([, name]) => String(values[name]).trim() !== "" && Number(values[name]) === 0);
  return fill(text.replace(/\[([^\]]*)\]/g, (_, part) => (isZero(part) ? "" : part)));
};

const round = (number) => Number(number.toFixed(6));
const shown = (name, value) => (LIMITS[name].scale ? String(round(value * LIMITS[name].scale)) : value);

const textsOf = (when) => Object.fromEntries(Object.entries(when).map(([key, value]) => [key, String(value)]));
const numbersOf = (when) => Object.fromEntries(Object.entries(when).map(([key, value]) => [key, Number(value)]));
// The engine takes the first level that fits, so the most severe one comes first.
const bySeverity = (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity);

const formOf = (rule) => ({
  enabled: rule.enabled !== false,
  severity: rule.severity,
  limits: Object.fromEntries(limitsOf(rule).map((name) => [name, shown(name, rule.params[name])])),
  levels: (rule.levels || []).map(({ severity, when }) => ({ severity, when: textsOf(when) })).sort(bySeverity),
  action: rule.planOfAction,
  causes: (rule.plansByCause || []).map(({ id, when, planOfAction }) => ({ id, when: textsOf(when), action: planOfAction })),
});

export const toForm = (rules) => Object.fromEntries(rules.map((rule) => [rule.ruleId, formOf(rule)]));

const nextId = (used, id) => {
  let n = 1;
  while (used.includes(id(n))) n += 1;
  return id(n);
};

// The severities no line of the rule has yet: each one is used once.
export const freeSeverities = ({ severity, levels }) => SEVERITIES.filter((name) => name !== severity && !levels.some((level) => level.severity === name));
// A further severity. Which one is chosen on the line itself, unless only one is left. It cannot be saved until it has a severity and a number.
export const newLevel = (ruleId, form) => {
  const free = freeSeverities(form);
  return { severity: free.length === 1 ? free[0] : "", when: { [LEVEL_CONDITION[ruleId]]: "" } };
};
// An action for a cause starts without its condition when there is a choice.
export const newCause = (ruleId, causes) => {
  const keys = CAUSE_CONDITIONS[ruleId] || [];
  return { id: nextId(causes.map(({ id }) => id), (n) => `cause-${n}`), when: keys.length === 1 ? { [keys[0]]: "" } : {}, action: "" };
};

// What a rule can vary: its actions by cause, its severity, or both if it already does. A rule with neither can vary its severity.
export const partsOf = ({ levels, plansByCause }) => ({ levels: !!levels?.length || !plansByCause?.length, causes: !!plansByCause?.length });

const isValid = (name, value) => {
  const { type, min, max = Infinity, step } = LIMITS[name];
  if (type === "time") return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const number = Number(value);
  return value.trim() !== "" && Number.isFinite(number) && number >= min && number <= max && (step !== 1 || Number.isInteger(number));
};
const areConditions = (when) => Object.keys(when).length > 0 && Object.values(when).every((value) => value.trim() !== "" && Number(value) >= 0 && Number.isFinite(Number(value)));

// The text key of what is wrong with one rule, or null. The engine stops on a ruleset with any of these mistakes.
export const errorOf = (rule, form) => {
  if (limitsOf(rule).some((name) => !isValid(name, form.limits[name]))) return "INVALID_VALUE";
  if (form.levels.some(({ severity }) => !severity)) return "SEVERITY_REQUIRED";
  if (![...form.levels, ...form.causes].every(({ when }) => areConditions(when))) return "INVALID_CONDITION";
  for (const { when, action } of [form, ...form.causes]) {
    if (!action.trim()) return "ACTION_REQUIRED";
    const known = placeholdersOf(rule.ruleId, when);
    if (/[{}]/.test(action.replace(/\{(\w+)\}/g, (all, word) => (known.includes(word) ? "" : all)))) return "UNKNOWN_PLACEHOLDER";
  }
  return null;
};

const applyRule = (rule, form) => {
  const before = formOf(rule);
  const { levels: _, plansByCause: oldPlans = [], ...rest } = rule;
  const params = { ...rule.params };
  limitsOf(rule).forEach((name) => {
    const { scale } = LIMITS[name];
    if (form.limits[name] !== before.limits[name]) params[name] = scale ? round(Number(form.limits[name]) / scale) : form.limits[name];
  });
  const levels = [...form.levels].sort(bySeverity).map(({ severity, when }) => ({ severity, when: numbersOf(when) }));
  // The engine weighs every action that fits. One written for a cause starts a little above the standard one, else it would never be chosen.
  const start = { effect: round(Math.min(rule.effect + 0.1, 1)), teamHours: rule.teamHours };
  const plans = form.causes.map(({ id, when, action }) => ({ ...start, ...oldPlans.find((plan) => plan.id === id), id, when: numbersOf(when), planOfAction: action }));
  const next = {
    ...rest,
    enabled: form.enabled,
    severity: form.severity,
    params,
    planOfAction: form.action,
    ...(levels.length > 0 && { levels }),
    ...(plans.length > 0 && { plansByCause: plans }),
  };
  // Compares what would be saved, not what was typed: 7.0 instead of 7 is no change.
  return JSON.stringify(formOf(next)) === JSON.stringify(before) ? rule : next;
};

// The ruleset with these rules and the form's values, or the same object if nothing changed. A changed rule gets the next version: supervisors
// answer each version of a rule once, so without it they are not asked again.
export const applyForm = (data, form) => {
  const saved = data.rules.map((rule) => {
    const next = applyRule(rule, form[rule.ruleId]);
    // An engine from before rules had versions refuses a rule with one.
    return next !== rule && "version" in rule ? { ...next, version: rule.version + 1 } : next;
  });
  return saved.every((rule, i) => rule === data.rules[i]) ? data : { ...data, rules: saved };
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

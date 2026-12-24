// Learned rules and the advice for the start of the day in the full mock, in the
// shape of the engine's /suggestion/v1 and /advice/v1 calls. Everything is made up.

const RUN_MS = 4000; // how long the pretend analysis takes, so the page's progress shows
const DAYS = 6;
const WORKER_DAYS = 212;

const option = (limit, wouldFlag) => ({ limit, wouldFlag });
const change = (limit, falseAlarmsAvoided, confirmedKept, allAreas = true) => ({ limit, falseAlarmsAvoided, confirmedKept, allAreas });
const AREA_RULES = { minAnswers: 30, minSupervisors: 2, maxFactor: 1.5, spotCheckEvery: 10 };
/** One area's decisions, and what each offered limit would have done there. */
const area = (path, name, confirmed, dismissed, supervisors, options) => ({
  area: path, name, confirmed, dismissed, unclear: 0, supervisors, enough: confirmed + dismissed >= AREA_RULES.minAnswers && supervisors >= AREA_RULES.minSupervisors,
  options: options.map(([limit, falseAlarmsAvoided, confirmedKept, usable]) => ({ limit, falseAlarmsAvoided, confirmedKept, usable })),
});

const FOUND = [
  {
    id: 1, ruleId: "R-RATE-01", kind: "CHANGE_LIMIT", title: "Visits recorded faster than a person can make them", severity: "high", limitNow: 20, limit: 24, source: "STANDARD",
    condition: 0, metric: "deliveries_in_window", op: "GT", inAreas: [],
    options: [change(22, 12, 9), change(24, 20, 9), change(28, 31, 8, false)],
    evidence: {
      confirmed: 9, dismissed: 38, unclear: 1, supervisors: 5,
      areas: [
        area("d1/b1/", "Area 1", 1, 6, 1, [[22, 2, 1, false], [24, 4, 1, false], [28, 6, 0, false]]),
        area("d1/b2/", "Area 2", 3, 31, 3, [[22, 9, 3, true], [24, 15, 3, true], [28, 24, 3, true]]),
        area("d1/b3/", "Area 3", 5, 1, 1, [[22, 1, 5, false], [24, 1, 5, false], [28, 1, 5, false]]),
      ],
    },
    innocentReason: "Records may have been entered together after the visits.",
    reason: "Most of its flags were dismissed because the records were entered together. A higher limit would leave those out.",
  },
  {
    id: 2, ruleId: "R-MINUTE-01", kind: "NEW_RULE", title: "Many deliveries in the same minute", severity: "medium", limitNow: null, limit: 6, source: "STANDARD",
    options: [option(5, 9), option(6, 5), option(8, 2)],
    innocentReason: "Records may have been entered together after the visits.",
    reason: "A few working days had far more deliveries within one minute than the others.",
  },
  {
    id: 3, ruleId: "R-SPAN-01", kind: "NEW_RULE", title: "Very long working day", severity: "low", limitNow: null, limit: 14, source: "STANDARD",
    options: [option(13, 7), option(14, 4), option(16, 1)],
    innocentReason: "Two workers may have shared one phone, or extra hours were agreed.",
    reason: "On a few days there were many more hours between the first and the last record than usual.",
  },
];
const MEMORY = [
  { campaignNumber: "CMP-SEED-6", ruleId: "R-RATE-01", title: "Visits recorded faster than a person can make them", limit: 20, accepted: true, decidedAt: null },
  { campaignNumber: "CMP-SEED-6", ruleId: "R-AREAS-01", title: "Worked in many areas on one day", limit: 3, accepted: false, decidedAt: null },
];

const ADVICE = [
  {
    id: 1, areaPath: "d1/b1/a1/", title: "Records came in late",
    message: "Many phones sent their records only the next morning, more than in the last campaign.",
    step: "Ask the team to send their records before they leave the area.",
  },
  {
    id: 2, areaPath: "d1/b1/a2/", title: "Early starts",
    message: "More deliveries than usual were recorded before 09:00.",
    step: "Agree on the starting time with the team, and note any extra hours.",
  },
  {
    id: 3, areaPath: "d1/b2/a4/", title: "Shipments not confirmed",
    message: "Several shipments to workers were still not confirmed in the app at the end of the day.",
    step: "Ask the workers to accept what they received before the first visit.",
  },
];

/** `run` and the decisions belong to one demo day; a reset starts again. */
export const newLearning = () => ({ startedAt: null, decided: new Map() });

export function searchLearning(state, { campaign }) {
  const running = state.startedAt != null && Date.now() - state.startedAt < RUN_MS;
  const done = state.startedAt != null && !running;
  const Suggestions = done ? FOUND.map((s) => ({ ...s, status: "PENDING", comments: null, decidedBy: null, decidedAt: null, ...state.decided.get(s.id) })) : [];
  return {
    TotalCount: Suggestions.length, campaignNumber: campaign, campaignType: "MR-DN", ready: true, aiOn: false, Suggestions, Memory: MEMORY, areaRules: AREA_RULES,
    lastRun: state.startedAt == null ? null : {
      status: running ? "RUNNING" : "DONE", startedAt: state.startedAt, finishedAt: running ? null : state.startedAt + RUN_MS,
      days: running ? DAYS / 2 : DAYS, workerDays: running ? WORKER_DAYS / 2 : WORKER_DAYS, suggested: done ? FOUND.length : 0,
      duplicates: done ? [{ rule: "Unusually many deliveries in one day", coveredBy: "Visits recorded faster than a person can make them" }] : [],
      source: "STANDARD", brief: null, problem: null,
    },
  };
}

export function startLearning(state, context) {
  if (searchLearning(state, context).lastRun?.status !== "RUNNING") state.startedAt = Date.now();
  return searchLearning(state, context);
}

export function decideLearned(state, body, { fail, userId, now }) {
  const { id, limit, inAreas } = body.Suggestion || {};
  const { action, comments } = body.workflow || {};
  const found = state.startedAt != null && FOUND.find((s) => s.id === id);
  if (!found) fail(404, "NOT_FOUND", "Suggestion not found.");
  if (!["ACCEPT", "REJECT"].includes(action)) fail(400, "INVALID_ENTITY", "Unknown step.", { fields: ["workflow.action"] });
  if (action === "REJECT" && !comments?.trim()) fail(400, "MISSING_FIELD", "Say why you reject this rule.", { fields: ["workflow.comments"] });
  const chosen = limit ?? found.limit;
  if (!found.options.some((o) => o.limit === chosen)) fail(400, "BAD_LIMIT", "Choose one of the limits that were checked.", { fields: ["Suggestion.limit"] });
  const option = found.options.find((o) => o.limit === chosen);
  const where = [...new Set(inAreas || [])].sort();
  if (!where.length && option.allAreas === false) fail(400, "BAD_AREA", "This limit would hide confirmed problems in some areas. Choose the areas to use it in.", { fields: ["Suggestion.inAreas"] });
  for (const path of where) {
    const a = found.evidence?.areas.find((x) => x.area === path);
    if (!a?.options.find((o) => o.limit === chosen)?.usable) fail(400, "BAD_AREA", `${path} cannot have ${chosen} as its own limit.`, { fields: ["Suggestion.inAreas"] });
  }
  if (state.decided.has(id)) fail(409, "CHANGED", "This suggestion was already decided. Reload the page.");
  state.decided.set(id, { status: action === "ACCEPT" ? "ACCEPTED" : "REJECTED", limit: chosen, inAreas: where, comments: comments ?? null, decidedBy: userId, decidedAt: now });
  return { Suggestion: { ...found, ...state.decided.get(id) } };
}

/** `inAreas` keeps the advice to the user's own areas. */
export function dayAdvice({ day, inAreas }) {
  const fromDay = new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const Advice = ADVICE.filter((a) => inAreas(a.areaPath)).map((a) => ({ ...a, source: "STANDARD" }));
  return { TotalCount: Advice.length, forDay: day, fromDay, comparedWith: "LAST_CAMPAIGN", problem: null, sent: null, Advice };
}

// The Analyse button for the full mock: /analysis/v1/_create and _search with the fields of the API spec. It pretends
// to work for a few seconds of real time; the times it answers are campaign time. The mock raises its flags by
// itself, so an analysis only counts what came in since the one before.

const QUEUED_MS = 800;
const RUN_MS = 6000;
const TEAM = 48; // made-up workers who send records

/** The analyses belong to one demo day; a reset starts again. */
export const newAnalyses = () => [];

const isOver = (a) => Date.now() - a.startedMs >= RUN_MS;

function view(a, ctx) {
  const spent = Date.now() - a.startedMs;
  const status = spent < QUEUED_MS ? "QUEUED" : spent < RUN_MS ? "RUNNING" : "COMPLETED";
  const done = status === "COMPLETED";
  const rulesDone = done ? a.byRule.length : Math.floor((a.byRule.length * Math.max(0, spent - QUEUED_MS)) / (RUN_MS - QUEUED_MS));
  return {
    id: a.id, tenantId: ctx.tenantId, campaignNumber: ctx.campaignNumber, scope: a.scope, status,
    dataFrom: a.dataFrom, dataUntil: a.dataUntil,
    startedAt: status === "QUEUED" ? null : a.dataUntil, finishedAt: done ? a.dataUntil : null,
    progress: { rulesDone, rulesTotal: a.byRule.length },
    found: done && ctx.isManager ? a.found : null,
    byRule: ctx.isManager ? a.byRule.map((r, i) => (i < rulesDone ? r : { ...r, status: "PENDING", flagsRaised: 0, flagsUpdated: 0 })) : [],
    problem: null,
    auditDetails: { createdBy: a.by, createdTime: a.dataUntil, lastModifiedBy: done ? "engine" : a.by, lastModifiedTime: a.dataUntil },
  };
}

/** Both calls name the campaign, and it has to be the one of the sign-in. */
function checkCampaign(asked, ctx) {
  if (!asked.campaignNumber) ctx.fail(400, "MISSING_FIELD", "Fill in the missing fields first.", { fields: ["Analysis.campaignNumber"] });
  if (asked.campaignNumber !== ctx.campaignNumber) ctx.fail(400, "NON_EXISTENT_ENTITY", "This is not the campaign you are logged in to.");
}

/** `ctx`: { fail, tenantId, campaignNumber, userId, isManager, now, dayStart, rules, raised(ruleId, from, until), records(from, until) }. */
export function startAnalysis(list, asked = {}, ctx) {
  if (!ctx.isManager) ctx.fail(403, "NOT_AUTHORIZED", "Only a campaign manager can start an analysis.");
  if (!asked.tenantId) ctx.fail(400, "MISSING_FIELD", "Fill in the missing fields first.", { fields: ["Analysis.tenantId"] });
  if (asked.tenantId !== ctx.tenantId) ctx.fail(400, "TENANT_ID_INVALID", "This campaign is not in your state.");
  checkCampaign(asked, ctx);
  const scope = asked.scope ?? "NEW";
  if (!["NEW", "ALL"].includes(scope)) ctx.fail(400, "INVALID_ENTITY", "Check the marked fields.", { fields: ["Analysis.scope"] });
  const last = list[0];
  if (last && !isOver(last)) ctx.fail(400, "ANALYSIS_RUNNING", "An analysis is running already.", { fields: [String(last.id)] });
  const dataFrom = (scope === "NEW" && last?.dataUntil) || ctx.dayStart;
  const dataUntil = ctx.now;
  const byRule = ctx.rules.map((r) => ({ ruleId: r.id, title: r.title, status: "DONE", flagsRaised: ctx.raised(r.id, last?.dataUntil ?? dataFrom, dataUntil), flagsUpdated: 0 }));
  const newRecords = ctx.records(last?.dataUntil ?? dataFrom, dataUntil);
  list.unshift({
    id: (last?.id ?? 0) + 1, scope, by: ctx.userId, startedMs: Date.now(), dataFrom, dataUntil, byRule,
    found: { newRecords, workers: Math.min(TEAM, Math.ceil(newRecords / 40)), flagsRaised: byRule.reduce((n, r) => n + r.flagsRaised, 0), flagsUpdated: 0 },
  });
  return { Analysis: view(list[0], ctx) };
}

export function searchAnalyses(list, asked = {}, { limit = 10, offset = 0 }, ctx) {
  checkCampaign(asked, ctx);
  const running = list.find((a) => !isOver(a));
  const found = asked.id ? list.filter((a) => asked.id.includes(a.id)) : list;
  return {
    Current: { mode: "ON_DEMAND", mayStart: ctx.isManager && !running, runningId: running?.id ?? null, analysedUntil: list.find(isOver)?.dataUntil ?? null },
    TotalCount: found.length,
    Analyses: found.slice(Number(offset), Number(offset) + Number(limit)).map((a) => view(a, ctx)),
  };
}

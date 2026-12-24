// One function per API call. Screens never call fetch directly, so swapping
// the mock for the engine changes nothing here. The engine's calls are the
// HCM-style /fieldwatch/<thing>/v1/_search|_create|_update|_preview ones
// (see the API reference in the engine design site); the few calls under
// /api are answered only by the mock.

import { api, digit } from "../http.js";
import { ApiError } from "../errors.js";
import * as session from "./session.js";
import { PAGE_SIZE } from "../../utils/constants.js";

const oneFlag = async (id) => {
  const { Flags } = await digit("/flag/v1/_search", { Flag: { id: [Number(id)] } }, { limit: 1, offset: 0 });
  if (!Flags?.length) throw new ApiError(400, { code: "NON_EXISTENT_ENTITY", message: "Flag not found." });
  return Flags[0];
};

/** The part of a flag the engine needs to move it or save its notes. */
const flagKey = (flag) => ({ id: flag.id, tenantId: flag.tenantId, rowVersion: flag.rowVersion });

export const FieldWatchService = {
  // Session
  demoUsers: () => api("GET", "/api/demo-users"), // the mocks' sign-in cards
  login: session.login,
  logout: session.logout,
  openCampaign: session.openCampaign,
  me: session.me,
  health: session.health,

  // Flags. `filters` are Flag search criteria: id, ruleId, status, severity
  // (lists), areaPath, escalated, fromDay, toDay, sortBy. Resolves to { Flags,
  // TotalCount, suggestedOrder, offset }.
  flags: async (filters = {}, offset = 0) => ({
    ...(await digit("/flag/v1/_search", { Flag: filters }, { limit: PAGE_SIZE, offset })),
    offset,
  }),
  /** Every flag that matches, for the search box: the engine cannot search by text. It gives at most 200 at a time. */
  allFlags: async (filters) => {
    const some = (offset) => digit("/flag/v1/_search", { Flag: filters }, { limit: 200, offset });
    const first = await some(0);
    const rest = await Promise.all(Array.from({ length: Math.max(0, Math.ceil(first.TotalCount / 200) - 1) }, (_, i) => some((i + 1) * 200)));
    // A flag raised in between moves the others along, so one can come twice.
    const byId = new Map([first, ...rest].flatMap((page) => page.Flags || []).map((f) => [f.id, f]));
    return { ...first, Flags: [...byId.values()] };
  },
  /** How many flags match: the search's own total, without the rows. */
  countFlags: async (filters) => (await digit("/flag/v1/_search", { Flag: filters }, { limit: 1, offset: 0 })).TotalCount,
  flag: oneFlag,
  /** Flags of one page in full. The engine's list leaves out the numbers and the closing deadline. */
  flagsInFull: async (ids) => (await digit("/flag/v1/_search", { Flag: { id: ids } }, { limit: ids.length, offset: 0 })).Flags,
  summary: async () => {
    const { Summary } = await digit("/flag/summary/v1/_search");
    return { ...Summary, areas: (Summary.areas || []).map((a) => ({ ...a, name: a.name ?? a.areaName })) };
  },
  activity: async (id) => (await digit("/flag/activity/v1/_search", { Activity: { flagId: Number(id) } })).Activity,

  // workflow: { action, reasonCode, comments }; context: only the fields that change (null clears one).
  transition: async (flag, workflow, context) =>
    (await digit("/flag/v1/_update", { Flag: { ...flagKey(flag), ...(context ? { context } : {}) }, workflow })).Flag,
  updateContext: async (flag, context) => (await digit("/flag/v1/_update", { Flag: { ...flagKey(flag), context } })).Flag,

  /** A penalty for the field supervisor who did not handle a reported flag in time. The engine finds who that is. */
  penalize: async (flag, comments) =>
    (await digit("/penalty/v1/_create", { Penalty: { flagId: flag.id, tenantId: flag.tenantId, ...(comments ? { comments } : {}) } })).Penalty,

  // Groups: flags that belong together, decided at once. The engine calls them cases. `areaPath` narrows the list.
  groups: (areaPath) => digit("/case/v1/_search", { Case: areaPath ? { areaPath } : {} }, { limit: 200, offset: 0 }),
  /** One group with its flags and a sample to look at. */
  group: async (id) => (await digit("/case/v1/_search", { Case: { id: [id] } }, { limit: 1, offset: 0 })).Cases[0] ?? null,
  /** `flags` are the ones the user saw and decided about; `takeOut` holds the ids that leave the group. */
  decideGroup: ({ group, flags, takeOut, sampleChecked, context, workflow }) =>
    digit("/case/v1/_update", {
      Case: { id: group.id, tenantId: group.tenantId, flags: flags.map(({ id, rowVersion }) => ({ id, rowVersion })), takeOut, sampleChecked, context },
      workflow,
    }),

  // Map (mock only)
  areas: () => api("GET", "/api/areas"),

  // Replay (mock only)
  replay: () => api("GET", "/api/replay"),
  controlReplay: (command, speed) => api("POST", "/api/replay", speed === undefined ? { command } : { command, speed }),

  // Rules. A rule version is DRAFT, ACTIVE, PAUSED, REPLACED or REJECTED;
  // suggestions are the drafts. Only a campaign manager creates, previews
  // and decides.
  rules: async () => (await digit("/rule/v1/_search", { Rule: {} })).Rules,
  ruleVersions: async (ruleId) => (await digit("/rule/v1/_search", { Rule: { id: [ruleId], includeHistory: true } })).Rules,
  ruleDrafts: async () => (await digit("/rule/v1/_search", { Rule: { status: ["DRAFT"] } })).Rules,
  signals: async () => (await digit("/signal/v1/_search")).Signals,
  createRule: async (rule) => (await digit("/rule/v1/_create", { Rule: rule })).Rule,
  previewRule: async (rule) => (await digit("/rule/v1/_preview", { Rule: rule })).Preview,
  decideRule: async ({ id, version }, action, comments) =>
    (await digit("/rule/v1/_update", { Rule: { id, version }, workflow: { action, comments } })).Rule,
  draftRule: (text) => api("POST", "/api/rules/draft", { text }), // mock only

  /** Every campaign the signed-in campaign manager looks after, also those FieldWatch does not run. */
  campaigns: async () => (await digit("/campaign/v1/_search")).Campaigns,

  /** Start an analysis: the engine checks what HCM received since the last one. Only a campaign manager. */
  analyse: async (tenantId, campaignNumber) => (await digit("/analysis/v1/_create", { Analysis: { tenantId, campaignNumber } })).Analysis,
  /** { Current, TotalCount, Analyses }: whether one may start or is running, and the newest analysis, or the one with this id. */
  analyses: (campaignNumber, id) => digit("/analysis/v1/_search", { Analysis: { campaignNumber, ...(id != null ? { id: [id] } : {}) } }, { limit: 1, offset: 0 }),

  // Rules learned from a campaign, for the next one. Only a campaign manager.
  learning: () => digit("/suggestion/v1/_search"),
  learn: () => digit("/suggestion/v1/_create"),
  decideLearned: ({ id, limit, inAreas, action, comments }) => digit("/suggestion/v1/_update", { Suggestion: { id, limit, inAreas }, workflow: { action, comments } }),

  // Advice for the start of the day
  dayAdvice: () => digit("/advice/v1/_search"),

  // Ask FieldWatch: { text, earlier } for a typed question, or { readyMade }
  questions: () => digit("/question/v1/_search"),
  answer: async (question) => (await digit("/question/v1/_answer", { Question: question })).Answer,

  // Scoreboard
  metrics: async (criteria = {}) => (await digit("/metrics/v1/_search", { Metrics: criteria })).Metrics,
  brief: () => api("GET", "/api/brief"), // mock only
};

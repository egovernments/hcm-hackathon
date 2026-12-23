// One function per engine API call. Screens never call
// fetch directly, so swapping the mock for the engine changes nothing here.

import { LOCAL_SESSION, USE_MOCK, api, digit, query } from "../http.js";
import * as engine from "./engineSession.js";
import * as local from "./localSession.js";

/** Who keeps the session outside the full mock; null when the API's own calls do. */
const session = USE_MOCK ? (LOCAL_SESSION ? local : null) : engine;

export const FieldWatchService = {
  // Session. The engine takes { userId, password }; the mocks take a demo user's id.
  demoUsers: () => (LOCAL_SESSION ? local.demoUsers() : api("GET", "/api/demo-users")),
  login: (who) => (session ? session.login(who) : api("POST", "/api/login", { user_id: who })),
  logout: () => (session ? session.logout() : api("POST", "/api/logout")),
  me: () => (session ? session.me() : api("GET", "/api/me")),
  health: engine.health,

  // API set 2: anomaly details
  flags: (filters = {}, cursor) => api("GET", `/api/flags${query({ ...filters, cursor })}`),
  summary: () => api("GET", "/api/flags/summary"),
  flag: (id) => api("GET", `/api/flags/${id}`),
  activity: (id) => api("GET", `/api/flags/${id}/activity`),

  // API set 1: flag cycle
  transition: (id, body) => api("POST", `/api/flags/${id}/transition`, body),
  updateContext: (id, rowVersion, context) => api("PATCH", `/api/flags/${id}/context`, { row_version: rowVersion, context }),

  // Map
  areas: () => api("GET", "/api/areas"),

  // Replay
  replay: () => api("GET", "/api/replay"),
  controlReplay: (command, speed) => api("POST", "/api/replay", speed === undefined ? { command } : { command, speed }),

  // Rules and tuning
  rules: () => api("GET", "/api/rules"),
  ruleVersions: (ruleId) => api("GET", `/api/rules/${ruleId}/versions`),
  createRuleVersion: (ruleId, change) => api("POST", `/api/rules/${ruleId}/versions`, change),
  previewRule: (ruleId, params) => api("POST", `/api/rules/${ruleId}/preview`, { params }),
  draftRule: (text) => api("POST", "/api/rules/draft", { text }),
  suggestions: (decision = "PENDING") => api("GET", `/api/suggestions${query({ decision })}`),
  decideSuggestion: (id, decision, note) => api("POST", `/api/suggestions/${id}/decision`, { decision, note }),

  // Rules learned from a campaign
  learning: () => digit("/suggestion/v1/_search"),
  learn: () => digit("/suggestion/v1/_create"),
  decideLearned: ({ id, limit, action, comments }) => digit("/suggestion/v1/_update", { Suggestion: { id, limit }, workflow: { action, comments } }),

  // Advice for the start of the day
  dayAdvice: () => digit("/advice/v1/_search"),

  // Scoreboard
  metrics: () => api("GET", "/api/metrics"),
  brief: (date) => api("GET", `/api/brief${query({ date })}`),
};

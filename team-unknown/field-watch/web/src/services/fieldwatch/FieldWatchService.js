// One function per call in api-contract/openapi.yaml. Screens never call
// fetch directly, so swapping the mock for the engine changes nothing here.

import { LOCAL_SESSION, api, query } from "../http.js";
import * as local from "./localSession.js";

export const FieldWatchService = {
  // Session (kept in the tab while the engine has no sign-in)
  demoUsers: () => (LOCAL_SESSION ? local.demoUsers() : api("GET", "/api/demo-users")),
  login: (userId) => (LOCAL_SESSION ? local.login(userId) : api("POST", "/api/login", { user_id: userId })),
  logout: () => (LOCAL_SESSION ? local.logout() : api("POST", "/api/logout")),
  me: () => (LOCAL_SESSION ? local.me() : api("GET", "/api/me")),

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

  // Scoreboard
  metrics: () => api("GET", "/api/metrics"),
  brief: (date) => api("GET", `/api/brief${query({ date })}`),
};

// Sign-in, as HCM's user service does it: POST /fieldwatch/user/oauth/token
// with a form returns an access token and the user's tenant, which http.js
// keeps in memory only (reloading the page signs the user out of the
// engine). Then /fieldwatch/supervisor/v1/_search says who the user is and
// which areas they see. The mocks answer the same calls; their demo users
// have no password, and the full mock keeps the chosen user for the tab.

import { USE_MOCK, api, apiBase, hasToken, logoutCall, oauthToken, setTenant, setToken, digit } from "../http.js";
import { ApiError } from "../errors.js";
import { areaShort } from "../../utils/format.js";

const TZ = import.meta.env.VITE_CAMPAIGN_TIMEZONE || "Asia/Kolkata";
const ENGINE_CAMPAIGN = { id: null, name: "Campaign data from the FieldWatch engine", day: null, tz: TZ, synthetic: false };

/** The highest-level assignment: the one the header and scoreboard describe. Null for a user with no areas. */
const topAssignment = (assignments = []) =>
  assignments.reduce((top, a) => (!top || a.level > top.level ? a : top), null);

/**
 * The engine's Supervisor (userName, tenantId, roles, assignments) as the
 * screens want it: one role and level, area names, permissions and the
 * campaign. The mocks add a display name, area names and the campaign.
 */
export function toMe(s) {
  const assignments = s.assignments || [];
  const top = topAssignment(assignments);
  const roles = s.roles || [];
  const seen = new Set();
  const areas = assignments
    .filter((a) => !seen.has(a.areaPath) && seen.add(a.areaPath))
    .map((a) => ({ areaPath: a.areaPath, name: a.areaName || areaShort(a.areaPath) }));
  const role = top?.role ?? roles[0] ?? null;
  return {
    userId: s.userName,
    assignments: assignments.map(({ areaPath, level }) => ({ areaPath, level })),
    displayName: s.displayName || s.userName,
    role,
    level: top?.level ?? null,
    roles,
    tenantId: s.tenantId,
    areas,
    permissions: {
      // The replay clock is the full mock's; the engine has none.
      replay: Boolean(s.permissions?.replay),
      // Only a campaign manager saves, previews and approves rule versions.
      editRules: role === "CAMPAIGN_MANAGER" || roles.includes("CAMPAIGN_MANAGER"),
    },
    campaign: s.campaign || ENGINE_CAMPAIGN,
  };
}

/** GET /health: { status, data }. Fails when the address answers but is not the engine. */
export async function health() {
  const body = await api("GET", "/health").catch((e) => {
    if (e.code === "NETWORK") throw e;
    return null;
  });
  if (!body?.status || !body?.data) {
    throw new ApiError(0, { code: "NOT_ENGINE", message: "The service at VITE_API_PROXY is not the FieldWatch engine. Check the address and port." });
  }
  return body;
}

/** The engine takes { userId, password }; the mocks take a demo user's id. */
export async function login(who) {
  const username = typeof who === "string" ? who : who.userId;
  // Never send a password to some other service that took the engine's port.
  // The engine allows other origins only on its API calls, so this needs the proxy.
  if (!USE_MOCK && !apiBase()) await health();
  return enter(await oauthToken({ username, password: typeof who === "string" ? undefined : who.password }));
}

/** Go on with the login the engine just answered. */
function enter(session) {
  setToken(session.access_token);
  setTenant(session.UserRequest?.tenantId);
  return me();
}

/**
 * Go to another campaign of the same person: a login belongs to one campaign, so this gives a new one.
 * Without a password it asks the engine to open the campaign; an engine that cannot do that yet (see
 * notBuilt) takes the password again, as `user@campaign`. A refusal leaves the present login as it is.
 */
export async function openCampaign({ userId, campaignNumber, password }) {
  const session = password === undefined
    ? await digit("/campaign/v1/_open", { Campaign: { campaignNumber } })
    : await oauthToken({ username: `${userId}@${campaignNumber}`, password });
  // End the login of the campaign we leave. Not waited for, and the mock has one user for the tab.
  if (!USE_MOCK && hasToken()) logoutCall().catch(() => {});
  return enter(session);
}

export async function logout() {
  try {
    if (USE_MOCK || hasToken()) await logoutCall();
  } finally {
    setToken(null);
    setTenant(null);
  }
  return null;
}

/** Who is signed in, or null. Sets the tenant for the calls that follow. */
export async function me() {
  if (!USE_MOCK && !hasToken()) return null;
  const { Supervisor } = await digit("/supervisor/v1/_search");
  setTenant(Supervisor.tenantId);
  return toMe(Supervisor);
}

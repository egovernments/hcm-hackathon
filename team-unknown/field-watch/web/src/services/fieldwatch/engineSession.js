// Sign-in against the engine: POST /api/login returns a bearer token, which
// http.js keeps in memory only. Reloading the page signs the user out.

import { apiBase, api, hasToken, setToken } from "../http.js";
import { ApiError } from "../errors.js";

const TZ = import.meta.env.VITE_CAMPAIGN_TIMEZONE || "Asia/Kolkata";

/** The engine knows a user id and area paths; the screens also want a name, permissions and the campaign. */
const toMe = ({ user_id, areas }) => ({
  user_id,
  display_name: user_id,
  areas: areas.map((area_path) => ({ area_path, name: area_path })),
  all_areas: false,
  permissions: { replay: true, edit_rules: false },
  campaign: { id: null, name: "Campaign data from the FieldWatch engine", day: null, tz: TZ, synthetic: false },
});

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

export async function login({ userId, password }) {
  // Never send a password to some other service that took the engine's port.
  // The engine allows other origins on /api only, so this needs the proxy.
  if (!apiBase()) await health();
  const session = await api("POST", "/api/login", { user_id: userId, password });
  setToken(session.token);
  return toMe(session);
}

export async function logout() {
  try {
    if (hasToken()) await api("POST", "/api/logout");
  } finally {
    setToken(null);
  }
  return null;
}

export const me = async () => (hasToken() ? toMe(await api("GET", "/api/me")) : null);

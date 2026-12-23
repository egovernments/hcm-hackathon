import { ApiError } from "./errors.js";

/** True when the app answers from the in-browser mock instead of the engine. */
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== "false";

/** "full": the mock answers every call; "engine": only what the engine has built. */
export const MOCK_PROFILE = USE_MOCK ? (import.meta.env.VITE_MOCK_PROFILE === "engine" ? "engine" : "full") : null;

/** The "engine" mock has no sign-in calls: the chosen demo user stays in this tab. */
export const LOCAL_SESSION = MOCK_PROFILE === "engine";

/** What answers: "mock", "mock-engine" or "engine". */
export const API_MODE = !USE_MOCK ? "engine" : MOCK_PROFILE === "engine" ? "mock-engine" : "mock";

const BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/$/, "");

// The engine's sign-in token. In memory only: never in storage, a URL or a log.
let token = null;
let ended = false;
let tenant = "";
/** tenant: the state the user signed in for. The calls under /fieldwatch need it. */
export const setToken = (value, tenantId = "") => { token = value; tenant = tenantId; ended = false; };
/** True when the engine ended the session, rather than the user signing out. */
export const sessionEnded = () => ended;
export const hasToken = () => token !== null;

/** Call the FieldWatch API. Resolves to the JSON body; rejects with ApiError. */
export async function api(method, path, body) {
  if (USE_MOCK) {
    const { mockRequest } = await import("../mock/server.js");
    return mockRequest(method, path, body);
  }
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token && path.startsWith("/api/")) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { code: "NETWORK", message: "Cannot reach the FieldWatch engine. Check that it is running." });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok && !data && res.status >= 500) {
    // The dev proxy answers 500 with no body when the engine is not running.
    throw new ApiError(res.status, { code: "NETWORK", message: `The FieldWatch engine did not answer (HTTP ${res.status}). Check that it is running and that VITE_API_PROXY points at it.` });
  }
  if (res.status === 401 && token) { // expired, or the engine restarted
    token = null;
    ended = true;
  }
  if (!res.ok) throw new ApiError(res.status, data || { message: res.statusText });
  return data;
}

/** Call the FieldWatch API in the style of the HCM services: always a POST, with the token in RequestInfo. */
export const digit = (path, body = {}) =>
  api("POST", `/fieldwatch${path}?tenantId=${encodeURIComponent(tenant)}`,
    { RequestInfo: { apiId: "fieldwatch", ver: "1.0", ts: Date.now(), msgId: `${Date.now()}|en_IN`, authToken: token }, ...body });

/** Build a query string, leaving out empty values; arrays become comma lists. */
export function query(params = {}) {
  const pairs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(Array.isArray(v) ? v.join(",") : String(v))}`);
  return pairs.length ? `?${pairs.join("&")}` : "";
}

export const apiBase = () => BASE;

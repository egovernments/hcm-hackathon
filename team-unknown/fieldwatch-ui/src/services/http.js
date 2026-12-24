import { ApiError } from "./errors.js";

/** True when the app answers from the in-browser mock instead of the engine. */
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== "false";

/** "full": the mock answers every call the dashboard uses; "engine": only the engine's /fieldwatch calls, with their exact fields. */
export const MOCK_PROFILE = USE_MOCK ? (import.meta.env.VITE_MOCK_PROFILE === "engine" ? "engine" : "full") : null;

/** What answers: "mock", "mock-engine" or "engine". */
export const API_MODE = !USE_MOCK ? "engine" : MOCK_PROFILE === "engine" ? "mock-engine" : "mock";

// The engine refuses request fields it does not know, so a dismissal's comment
// check (warned, saved anyway) goes only to the full mock until the engine
// stores it ("Engine change: comment overrides" in the engine design site).
export const RECORDS_COMMENT_CHECK = MOCK_PROFILE === "full";

const BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/$/, "");

// The engine's sign-in token. In memory only: never in storage, a URL or a log.
let token = null;
let ended = false;
// The user's state (tenant), from the sign-in answer. Sent as ?tenantId= on every call.
let tenantId = null;
export const setToken = (value) => { token = value; ended = false; };
export const setTenant = (value) => { tenantId = value || null; };
/** True when the engine ended the session, rather than the user signing out. */
export const sessionEnded = () => ended;
export const hasToken = () => token !== null;
/** For the shared AI helper on this page's own server (services/ai). */
export const signInHeader = () => (token ? { Authorization: `Bearer ${token}` } : {});

const mock = () => import("../mock/server.js");
const NO_ENGINE = (status) =>
  new ApiError(status, { code: "NETWORK", message: `The FieldWatch engine did not answer (HTTP ${status}). Check that it is running and that VITE_API_PROXY points at it.` });

/** Errors[0].params as a list of field names; HCM services also send null or a string. */
const paramsOf = (e) => (Array.isArray(e.params) ? e.params : e.params ? [String(e.params)] : []);

async function send(url, init) {
  try {
    return await fetch(url, init);
  } catch {
    throw new ApiError(0, { code: "NETWORK", message: "Cannot reach the FieldWatch engine. Check that it is running." });
  }
}

/**
 * Call one of the engine's HCM-style calls: always POST /fieldwatch<path>,
 * with RequestInfo in the body and ?tenantId= in the address. Resolves to
 * the whole answer (ResponseInfo and the named parts); rejects with
 * ApiError carrying Errors[0]'s code, message and params.
 */
export async function digit(path, body = {}, params = {}) {
  const ts = Date.now();
  const sent = token;
  const url = `/fieldwatch${path}${query({ tenantId, ...params })}`;
  const full = { RequestInfo: { apiId: "fieldwatch", ver: "1.0", ts, msgId: `${ts}|en_IN`, authToken: token }, ...body };
  if (USE_MOCK) return (await mock()).mockRequest("POST", url, full);
  const res = await send(`${BASE}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(full),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok && !data && res.status >= 500) throw NO_ENGINE(res.status); // the dev proxy, with the engine down
  // Expired, or the engine restarted. A late answer to a login that was replaced meanwhile says nothing about the new one.
  if (res.status === 401 && token && token === sent) {
    token = null;
    ended = true;
  }
  if (!res.ok) {
    const first = data?.Errors?.[0];
    if (first) throw new ApiError(res.status, { code: first.code, message: first.message || res.statusText, fields: paramsOf(first) });
    // No Errors: Spring's own 404 for a call the engine does not have (no code, see notBuilt).
    throw new ApiError(res.status, {
      message: res.status === 404 ? `The engine does not have POST /fieldwatch${path} yet.` : data?.message || res.statusText || `Request failed (${res.status})`,
    });
  }
  return data;
}

/**
 * Sign in as HCM's user service does: a form, not JSON, and no RequestInfo.
 * Resolves to { access_token, token_type, expires_in, scope, UserRequest }.
 */
export async function oauthToken({ username, password }) {
  const form = { username, password: password ?? "", grant_type: "password", scope: "read", userType: "EMPLOYEE" };
  if (USE_MOCK) return (await mock()).mockRequest("POST", "/fieldwatch/user/oauth/token", form);
  const res = await send(`${BASE}/fieldwatch/user/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok && !data && res.status >= 500) throw NO_ENGINE(res.status);
  if (res.ok) return data;
  const first = data?.Errors?.[0];
  if (first) throw new ApiError(res.status, { code: first.code, message: first.message, fields: paramsOf(first) });
  // Spring's own 404 page also has an `error` field ("Not Found"), so this comes before the password check.
  if (res.status === 404) throw new ApiError(404, { message: "The engine does not have the new login call (POST /fieldwatch/user/oauth/token) yet." });
  // A wrong user id or password: 400 { error, error_description }, as in HCM's user service.
  if (data?.error) throw new ApiError(res.status, { code: data.error, message: "The user ID or password is wrong." });
  throw new ApiError(res.status, { message: res.statusText || `Login failed (${res.status})` });
}

/** Sign out at the engine: the token stops working at once. */
export const logoutCall = () => digit("/user/_logout", { access_token: token });

/**
 * Open a call that stays open and sends server-sent events (the flag stream).
 * Resolves to the fetch Response; the caller reads its body. EventSource
 * cannot send a POST, so this uses fetch.
 */
export function openDigitStream(path, signal) {
  const ts = Date.now();
  return send(`${BASE}/fieldwatch${path}${query({ tenantId })}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ RequestInfo: { apiId: "fieldwatch", ver: "1.0", ts, msgId: `${ts}|en_IN`, authToken: token } }),
    signal,
  });
}

/**
 * A call only the mock answers (areas, replay, brief, demo users, rule
 * drafts from a sentence): the engine does not have them. Against the
 * engine it gets Spring's 404, which the screens read as "not built yet".
 */
export async function api(method, path, body) {
  if (USE_MOCK) return (await mock()).mockRequest(method, path, body);
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token && path.startsWith("/api/")) headers.Authorization = `Bearer ${token}`;
  const res = await send(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok && !data && res.status >= 500) throw NO_ENGINE(res.status);
  if (!res.ok) throw new ApiError(res.status, data || { message: res.statusText });
  return data;
}

/** Build a query string, leaving out empty values; arrays become comma lists. */
export function query(params = {}) {
  const pairs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(Array.isArray(v) ? v.join(",") : String(v))}`);
  return pairs.length ? `?${pairs.join("&")}` : "";
}

export const apiBase = () => BASE;

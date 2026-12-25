// Who is asking? Checks Keycloak tokens, and signs people in with a browser (OIDC code flow with PKCE).
//
//   const verify = createVerifier({ issuers, audience: "share" });    // for a service that only receives tokens
//   const signIn = createSignIn({ client: load("share"), baseUrl });  // for an app people open in a browser
//
// Both give the same person: { id, sub, tenant, dataTenant, username, name, email, roles, areas, campaigns, expiresAt }.
// Empty roles, areas or campaigns mean no access. This file says who someone is; platform/access says what they may do.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createRemoteJWKSet, customFetch, decodeJwt, errors, jwtVerify } from "jose";
import * as oidc from "openid-client";
import { CSP, page } from "./page.mjs";

const root = new URL("../../", import.meta.url);
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
/** Trusted sign-ins, without secrets. */
export const trusted = (path = process.env.IDENTITY_ISSUERS ?? new URL("issuers.json", root)) => json(path).issuers;
/** One tool's client and its secret for each tenant. */
export const load = (client, path = process.env.IDENTITY_CLIENT ?? new URL(`state/clients/${client}.json`, root)) => json(path);

export class SignInError extends Error {
  constructor(code, message, status = 401) { super(message); Object.assign(this, { code, status }); }
}

const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter((x) => typeof x === "string" && x);
/** Every name one Keycloak may sign with. `alsoIssuer` is for a change of address: the same realm and the same keys, known by both names until the old one is taken off the list. */
const names = (i) => { if (i.alsoIssuer?.length && !i.privateUrl) throw new Error("alsoIssuer needs privateUrl: one place to fetch the keys, whichever name a sign-in carries"); return [...new Set([i.issuer, ...(i.alsoIssuer ?? [])])]; };
const KEYCLOAK_OWN = /^(offline_access|uma_authorization|default-roles-.*)$/;

/** One realm's public keys, fetched again for an unknown key id. jose pauses only after a good answer, so a try that failed gets its pause here:
 * the usual one while we have keys, five seconds while we have none and nobody can sign in. */
function realmKeys(url, pause) {
  let failed = -Infinity;
  const keys = createRemoteJWKSet(url, { cooldownDuration: pause, cacheMaxAge: 600_000, timeoutDuration: 5000, [customFetch]: async (at, options) => {
    if (performance.now() - failed < (keys.fresh ? pause : Math.min(pause, 5000))) throw new Error("Keycloak did not answer a moment ago");
    try {
      const r = await fetch(at, options), body = await r.text();
      if (r.status !== 200) throw new Error(`Keycloak answered ${r.status}`);
      JSON.parse(body); return new Response(body);
    } catch (e) { failed = performance.now(); throw e; }
  } });
  return keys;
}

export function createVerifier({ issuers, audience, maxAgeSeconds = 600, clockToleranceSeconds = 10, keyCooldownMs = 30_000 }) {
  if (!audience || !issuers?.length) throw new Error("createVerifier needs an audience and at least one trusted issuer");
  // Keys are fetched only for issuers on the list. An unknown key id fetches them again (at most every 30 s), so rotation needs no restart.
  const known = new Map(issuers.flatMap((i) => { const keys = realmKeys(new URL(i.jwksUri ?? `${i.privateUrl ?? i.issuer}/protocol/openid-connect/certs`), keyCooldownMs); return names(i).map((name) => [name, { ...i, issuer: name, keys }]); }));
  return async function verify(token) {
    let iss;
    try { iss = decodeJwt(token).iss; } catch { throw new SignInError("NOT_A_TOKEN", "This is not a sign-in token."); }
    const from = known.get(iss);
    if (!from) throw new SignInError("UNKNOWN_ISSUER", "This sign-in comes from a place we do not trust.");
    let c;
    try {
      ({ payload: c } = await jwtVerify(token, from.keys, { issuer: from.issuer, audience, algorithms: ["RS256"], maxTokenAge: maxAgeSeconds, clockTolerance: clockToleranceSeconds, requiredClaims: ["sub", "exp", "iat"] }));
    } catch (e) {
      if (e instanceof errors.JWTExpired) throw new SignInError("EXPIRED", "This sign-in has expired. Sign in again.");
      if (e instanceof errors.JWTClaimValidationFailed && e.claim === "aud") throw new SignInError("WRONG_AUDIENCE", "This sign-in is for another tool.");
      if (e instanceof errors.JOSEError && !(e instanceof errors.JWKSTimeout)) throw new SignInError("NOT_VALID", "This sign-in could not be verified.");
      throw new SignInError("KEYS_UNAVAILABLE", "Sign-in cannot be checked right now. Try again shortly.", 503);
    }
    // An ID token is signed by the same key but is not permission to call anything.
    if (c.typ !== "Bearer") throw new SignInError("NOT_VALID", "This is not an access token.");
    if (c.tenant !== from.tenant) throw new SignInError("TENANT_MISMATCH", "This sign-in names a tenant its issuer does not serve.");
    if (typeof c.preferred_username !== "string" || !c.preferred_username) throw new SignInError("NOT_VALID", "This sign-in names nobody.");
    return {
      id: `${from.tenant}.${c.preferred_username}`, sub: c.sub, tenant: from.tenant, dataTenant: from.dataTenant,
      username: c.preferred_username, name: c.name ?? c.preferred_username, email: c.email ?? null,
      roles: list(c.realm_access?.roles).filter((r) => !KEYCLOAK_OWN.test(r)), areas: list(c.areas), campaigns: list(c.campaigns), expiresAt: c.exp,
    };
  };
}

export const bearer = (req) => /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
const cookies = (req) => Object.fromEntries((req.headers.cookie ?? "").split(/; */).map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)]));
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MINUTE = 60_000, REMEMBER = 3000, CHECK_TIMEOUT = 3000; // how long an answer of Keycloak counts, and how long we wait for it

/** Keeps values in memory for a while. A restart signs everyone out of this app; Keycloak then signs them straight back in. */
class Shelf {
  #m = new Map(); #ttl; #max;
  constructor(ttl, max) { this.#ttl = ttl; this.#max = max; }
  set(v) { if (this.#m.size >= this.#max) this.#m.delete(this.#m.keys().next().value); const k = randomBytes(32).toString("base64url"); this.#m.set(k, { v, until: Date.now() + this.#ttl }); return k; }
  get(k) { const x = this.#m.get(k); if (x && x.until < Date.now()) { this.#m.delete(k); return; } return x?.v; }
  delete(k) { this.#m.delete(k); }
}

export function createSignIn({ client, baseUrl, path = "/auth", audience = client.client, cookieName, home = "/", ...options }) {
  const base = new URL(baseUrl), secure = base.protocol === "https:", redirectUri = new URL(`${path}/callback`, base).href;
  const verify = createVerifier({ issuers: client.issuers, audience, ...options });
  const byTenant = new Map(client.issuers.map((i) => [i.tenant, i]));
  // Browsers share cookies between ports of one host, so the name carries the tool and the port.
  const name = `${cookieName ?? `hcm_${client.client}`}_${base.port || (secure ? 443 : 80)}`; // two apps of one client on one name: each its own cookieName, or they sign each other out
  const pending = new Shelf(10 * MINUTE, 5000), sessions = new Shelf(600 * MINUTE, 5000);
  const cookie = (n, v, age) => `${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`;

  const configs = new Map();
  const unavailable = () => new SignInError("KEYCLOAK_UNAVAILABLE", "Sign-in is not available right now. Try again shortly.", 503);
  /** The name Keycloak goes by now, asked at most once a minute. It must be one we were told to trust. */
  const current = new Map();
  async function named(i) {
    if (names(i).length === 1) return i.issuer;
    const c = current.get(i.tenant);
    if (c && Date.now() - c.at < MINUTE) return c.name;
    const name = await fetch(`${i.privateUrl}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).then((d) => d.issuer, () => { throw unavailable(); });
    if (!names(i).includes(name)) throw unavailable();
    if (c && c.name !== name) configs.delete(i.tenant);
    current.set(i.tenant, { name, at: Date.now() });
    return name;
  }
  async function config(i) {
    const issuer = await named(i);
    // privateUrl: the same Keycloak, reached without passing the public door. Tokens and browsers keep the public issuer, so that is still what we check.
    const near = i.privateUrl && ((u, o) => fetch(String(u).startsWith(`${issuer}/`) ? i.privateUrl + String(u).slice(issuer.length) : u, o));
    if (!configs.has(i.tenant)) configs.set(i.tenant, oidc.discovery(new URL(issuer), client.client, i.clientSecret, undefined, {
      ...(near ? { [oidc.customFetch]: near } : {}),
      execute: [oidc.enableNonRepudiationChecks, ...((i.privateUrl ?? i.issuer).startsWith("http://") ? [oidc.allowInsecureRequests] : [])], timeout: 10,
    }).catch((e) => { configs.delete(i.tenant); throw unavailable(); }));
    return configs.get(i.tenant);
  }
  const keep = async (tenant, t, before = {}) => ({ tenant, person: await verify(t.access_token), access: t.access_token, refresh: t.refresh_token ?? before.refresh, idToken: t.id_token ?? before.idToken });

  /** Does the sign-in behind this token still stand? Keycloak says no as soon as the person has signed out anywhere, or is closed. It answers within 3 seconds, or counts as away. */
  async function stands(now) {
    const i = byTenant.get(now.tenant), url = `${i.privateUrl ?? i.issuer}/protocol/openid-connect/userinfo`;
    const r = await fetch(url, { headers: { authorization: `Bearer ${now.access}` }, signal: AbortSignal.timeout(CHECK_TIMEOUT) }).catch(() => { throw unavailable(); });
    if (r.status === 401 || r.status === 403) return false;
    if (!r.ok) throw unavailable();
    return (await r.json().catch(() => { throw unavailable(); })).sub === now.person.sub;
  }

  async function session(req) {
    const key = cookies(req)[name], s = key && sessions.get(key);
    if (!s) return null;
    const ending = () => s.now.person.expiresAt * 1000 - Date.now() < 30_000;
    if (!s.asking && !ending() && Date.now() - s.asked < REMEMBER) return { key, ...s.now };
    // Every page and every figure waits for this, so nobody sees the person before them at this browser. Requests that come together share one question.
    s.asking ??= (async () => {
      const at = Date.now();
      if (!ending()) { if (!await stands(s.now)) throw new SignInError("ENDED", "This sign-in has ended."); s.asked = at; return; }
      // Renewing brings a changed role or area.
      const before = s.now.person;
      const next = await keep(s.now.tenant, await oidc.refreshTokenGrant(await config(byTenant.get(s.now.tenant)), s.now.refresh), s.now);
      if (next.person.sub !== before.sub) throw new SignInError("NOT_VALID", "This sign-in changed person.");
      s.now = next; s.asked = at;
    })().finally(() => { s.asking = undefined; });
    try { await s.asking; } catch (e) {
      if (e.status === 503 || !(e instanceof SignInError || e instanceof oidc.ResponseBodyError || e instanceof oidc.ClientError)) throw unavailable();
      sessions.delete(key);
      return null;
    }
    return { key, ...s.now };
  }

  /** The person's token, to call another service for them. A bad token throws; no sign-in at all gives null. */
  async function access(req) {
    const t = bearer(req);
    if (t) return { person: await verify(t), token: t };
    if (req.headers.authorization) throw new SignInError("NOT_A_TOKEN", "Only Bearer sign-in is accepted.");
    const s = await session(req);
    if (!s) return null;
    // The cookie travels with requests made by other pages too, so a change must come from our own page.
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) || req.headers.upgrade) if (req.headers.origin !== base.origin) throw new SignInError("OTHER_SITE", "This change came from another page.", 403);
    return { person: s.person, token: s.access };
  }

  const safeNext = (n) => { try { const u = new URL(n || "/", base); return u.origin === base.origin ? u.pathname + u.search + u.hash : "/"; } catch { return "/"; } };
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": CSP, ...headers }).end(body); return true; };

  async function login(url, req, res) {
    // The organisation chosen last, in any tool on this host, so moving between tools doesn't ask again. Only a hint: Keycloak decides.
    const last = cookies(req).hcm_tenant, next = safeNext(url.searchParams.get("next")), tenant = url.searchParams.get("tenant") ?? (byTenant.has(last) ? last : null) ?? (byTenant.size === 1 ? [...byTenant.keys()][0] : null), i = byTenant.get(tenant);
    if (!i) return send(res, tenant ? 404 : 200, page("Choose your organisation", client.issuers.map((x) => `<a href="${path}/login?${escape(new URLSearchParams({ tenant: x.tenant, next }))}">${escape(x.label)}</a>`).join(""), { madeUp: client.issuers.every((x) => x.madeUpPeople) }));
    const c = await config(i), verifier = oidc.randomPKCECodeVerifier(), nonce = oidc.randomNonce();
    const state = pending.set({ tenant, verifier, nonce, next });
    const to = oidc.buildAuthorizationUrl(c, { redirect_uri: redirectUri, scope: "openid", state, nonce, code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: "S256" });
    return send(res, 302, "", { location: to.href, "set-cookie": cookie(`${name}_login`, state, 600) });
  }

  async function callback(url, req, res) {
    const state = url.searchParams.get("state"), p = state && pending.get(state);
    // The cookie ties the answer to the browser that asked, so nobody can be signed in as someone else by a prepared link.
    if (!p || cookies(req)[`${name}_login`] !== state) throw new SignInError("START_AGAIN", "This sign-in was not started here, or it took too long. Start again.", 400);
    pending.delete(state);
    let tokens;
    try {
      const at = new URL(redirectUri); at.search = url.search;
      tokens = await oidc.authorizationCodeGrant(await config(byTenant.get(p.tenant)), at, { pkceCodeVerifier: p.verifier, expectedNonce: p.nonce, expectedState: state, idTokenExpected: true });
    } catch (e) { if (e instanceof SignInError) throw e; throw new SignInError("REFUSED", "Keycloak did not confirm this sign-in. Start again."); }
    const s = await keep(p.tenant, tokens);
    if (s.person.sub !== tokens.claims().sub || s.person.tenant !== p.tenant) throw new SignInError("NOT_VALID", "This sign-in does not match.");
    const old = cookies(req)[name]; if (old) sessions.delete(old);
    return send(res, 302, "", { location: p.next, "set-cookie": [cookie(name, sessions.set({ now: s, asked: Date.now() }), 36000), cookie(`${name}_login`, "", 0), cookie("hcm_tenant", p.tenant, 36000)] });
  }

  async function logout(req, res) {
    const key = cookies(req)[name], s = key && sessions.get(key);
    sessions.delete(key);
    // After a restart this tool has forgotten them, but Keycloak has not. Then Keycloak ends the sign-in itself, after a question.
    const tenant = s?.now.tenant ?? (byTenant.has(cookies(req).hcm_tenant) ? cookies(req).hcm_tenant : null);
    const to = tenant ? oidc.buildEndSessionUrl(await config(byTenant.get(tenant)), { ...(s ? { id_token_hint: s.now.idToken } : {}), post_logout_redirect_uri: new URL(home, base).href }).href : "/";
    return send(res, 302, "", { location: to, "set-cookie": [cookie(name, "", 0), cookie("hcm_tenant", "", 0)] });
  }

  /** Answers /auth/login, /auth/callback, /auth/logout and /auth/me. Returns false for any other path. */
  async function handle(req, res) {
    const url = new URL(req.url, base), what = url.pathname.startsWith(`${path}/`) ? url.pathname.slice(path.length + 1) : null;
    try {
      if (what === "login" && req.method === "GET") return await login(url, req, res);
      if (what === "callback" && req.method === "GET") return await callback(url, req, res);
      if (what === "logout" && ["GET", "POST"].includes(req.method)) return await logout(req, res);
      if (what === "me") { const a = await access(req); return send(res, a ? 200 : 401, JSON.stringify(a ? { person: a.person } : { error: { code: "SIGN_IN", message: "Sign in first.", login: `${path}/login` } }), { "content-type": "application/json" }); }
    } catch (e) {
      if (!(e instanceof SignInError)) throw e;
      if (what === "me") return send(res, e.status, JSON.stringify({ error: { code: e.code, message: e.message } }), { "content-type": "application/json" });
      return send(res, e.status, page("You are not signed in", `<p>${escape(e.message)}</p><a href="${path}/login">Sign in</a>`));
    }
    return false;
  }
  /** Did this browser sign in here before? Then a missing session means it ended, not that nobody is there. */
  const hasCookie = (req) => !!cookies(req)[name];
  return { handle, access, hasCookie, person: async (req) => (await access(req))?.person ?? null, verify, loginUrl: (next = "/") => `${path}/login?${new URLSearchParams({ next })}` };
}

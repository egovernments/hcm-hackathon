// Who is asking. A verified Keycloak token beats the simulated header; a bad token is refused and never falls back to it.
// Also asks Keycloak for people's rights as they are now, for sharing and for scheduled runs. No token is ever stored.
import { createVerifier, load, SignInError, trusted } from "../../platform/identity/lib/node/index.mjs";
import * as P from "./policy.mjs";
import { SETTINGS } from "./config.mjs";
import { PolicyDown, current, resolveClaims, setupRights } from "./rules.mjs";

const { Refusal } = P;
export const MODES = ["both", "token", "header"];

/** A person as the token or Keycloak describes them -> one of ours, or a Refusal. Whatever is missing means no access. */
export function toPerson(p, now) {
  const w = resolveClaims({ tenant: p.tenant, preferred_username: p.username, realm_access: { roles: p.roles }, areas: p.areas, campaigns: p.campaigns }, now);
  if (!w.ok) throw new Refusal(403, w.code, w.text);
  if (w.version === "none") throw new Refusal(403, "NO_REPORTS", `${w.label}s look after people and access. They see no reports or numbers.`);
  if (w.rows !== p.dataTenant) throw new Refusal(403, "UNKNOWN_TENANT", "The sign-in list and the access policy disagree about your organisation, so there is no access.");
  if (w.places !== "all" && w.places.length !== 1) throw new Refusal(403, "TWO_AREAS", "Your sign-in names more than one place. This service can only handle one.");
  const area = w.places === "all" ? "*" : Object.values(w.places[0]).join("|");
  // Tenant and sub together: a username can be given to somebody else later.
  return P.withName({ id: `${p.tenant}:${p.sub}`, tenant: p.tenant, username: p.username, role: w.role, area, campaigns: w.campaigns, rows: w.rows, email: p.email ?? null, signedIn: true, rights: { areas: p.areas, campaigns: p.campaigns }, // as Keycloak has them
    label: `${w.label}, ${area === "*" ? w.tenantLabel : P.placeLabel(area)}` }, p.displayName);
}

/** The same description of a person -> somebody who sets up reports without seeing figures, or null. They have no role here, no area and no sign-in to ask with. */
function toSetup(p, now) {
  const w = resolveClaims({ tenant: p.tenant, preferred_username: p.username, realm_access: { roles: p.roles }, areas: p.areas, campaigns: p.campaigns }, now);
  if (!w.ok || w.version !== "none" || w.rows !== p.dataTenant) return null;
  const setup = setupRights(w); return setup && { id: `${p.tenant}:${p.sub}`, tenant: p.tenant, role: w.role, area: null, label: `${w.label}, ${w.tenantLabel}`, setup };
}

/** At most `most` at the same time, answers in order. */
async function together(list, most, work) {
  const out = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(most, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await work(list[i]); } }));
  return out;
}

/** The people of one tenant, read with this service's own Keycloak account: `people(tenant)` lists everyone, `people.one(tenant, sub)`
 * asks about one person, or answers null if they are gone. In Keycloak that account needs: "service accounts" on for the client, the
 * realm-management role "view-users" and nothing more, and the optional scope "kc-admin-api". Its token is kept in memory only. */
export function keycloakPeople({ client = load("share"), fetch: f = fetch, page = 100, most = 10 } = {}) {
  const tokens = new Map();
  async function ask(url, init, gone = false) {
    const r = await f(url, { ...init, signal: AbortSignal.timeout(8000) });
    if (gone && r.status === 404) return null;
    if (!r.ok) throw Object.assign(new Error(`Keycloak answered ${r.status} to ${new URL(url).pathname.replace(/[0-9a-f-]{36}/, "…")}`), { status: r.status });
    return r.json();
  }
  /** Runs `work` with a fresh enough token; once more with a new one if Keycloak no longer takes it (its keys or the client changed). */
  async function signedIn(tenant, work) {
    const i = client.issuers.find((x) => x.tenant === tenant); if (!i) throw new Error("not a tenant we trust");
    const at = i.privateUrl ?? i.issuer; // the address for servers, when the public one is another
    const api = `${at.replace("/realms/", "/admin/realms/")}/users`;
    for (let again = false; ; again = true) {
      let t = tokens.get(tenant);
      if (!t || t.until < Date.now()) {
        const r = await ask(`${at}/protocol/openid-connect/token`, { method: "POST", body: new URLSearchParams({ grant_type: "client_credentials", client_id: client.client, client_secret: i.clientSecret, scope: "kc-admin-api" }) });
        tokens.set(tenant, t = { headers: { authorization: `Bearer ${r.access_token}` }, until: Date.now() + ((r.expires_in ?? 60) - 30) * 1000 });
      }
      try { return await work(api, t.headers, i); } catch (e) { tokens.delete(tenant); if (again || e.status !== 401) throw e; }
    }
  }
  /** Roles are asked per person: a list by group would miss a role given to the person directly. */
  async function withRoles(tenant, i, api, headers, u) {
    const roles = u?.enabled ? await ask(`${api}/${u.id}/role-mappings/realm/composite`, { headers }, true) : null;
    return roles && { tenant, sub: u.id, dataTenant: i.dataTenant, username: u.username, email: u.email ?? null, displayName: [u.firstName, u.lastName].filter(Boolean).join(" "), roles: roles.map((r) => r.name), areas: u.attributes?.areas ?? [], campaigns: u.attributes?.campaigns ?? [] };
  }
  const all = (tenant) => signedIn(tenant, async (api, headers, i) => {
    const users = [];
    for (let first = 0; ; first += page) { const some = await ask(`${api}?first=${first}&max=${page}&briefRepresentation=false`, { headers }); users.push(...some); if (some.length < page) break; }
    return (await together(users, most, (u) => withRoles(tenant, i, api, headers, u))).filter(Boolean);
  });
  all.one = (tenant, sub) => signedIn(tenant, async (api, headers, i) => withRoles(tenant, i, api, headers, await ask(`${api}/${encodeURIComponent(sub)}`, { headers }, true)));
  return all;
}

export function makeSignIn({ mode = SETTINGS.signIn, verify, people, clock = () => new Date(), remember = () => {}, log = console.log } = {}) {
  if (!MODES.includes(mode)) throw new Error(`SHARE_SIGN_IN must be one of ${MODES.join(", ")}`);
  const needsToken = mode !== "header";
  if (needsToken && !verify) verify = createVerifier({ issuers: trusted(), audience: SETTINGS.audience });
  if (needsToken && !people) people = keycloakPeople();

  async function identify(headers) { const p = await whoAsks(headers); if (!p.token) return p; const me = toPerson(p.p, clock()); remember(me); return P.withToken(me, p.token); }
  /** The narrow way in for setup.mjs, with a real sign-in only. Everybody it isn't for gets the answer they always got. */
  async function identifySetup(headers) {
    if (headers.authorization === undefined) throw new Refusal(401, "SIGN_IN", "Sign in first.");
    const { p } = await whoAsks(headers), me = toSetup(p, clock()); if (me) { remember(me); return me; }
    toPerson(p, clock()); throw new Refusal(403, "SETUP_ONLY", "This is only for people who set up reports without seeing figures. You can set yours up in the usual way.");
  }
  /** The same person as Keycloak has them now, or null when they may not set anything up any more. Throws when Keycloak can't say. */
  async function confirmSetup(tenant, id) { const found = await people.one(tenant, id.slice(tenant.length + 1)); const me = found && toSetup(found, clock()); return me ? { ...me, email: found.email } : null; }
  async function whoAsks(headers) {
    try { current(); } catch (e) { if (e instanceof PolicyDown) throw new Refusal(503, "NO_POLICY", e.message); throw e; }
    if (headers.authorization !== undefined) {
      if (!needsToken) throw new Refusal(401, "SIGN_IN_OFF", "This service is set to demo roles only, so it can't take a sign-in.");
      const token = /^Bearer +(\S+)$/i.exec(headers.authorization)?.[1];
      if (!token) throw new Refusal(401, "NOT_A_TOKEN", "Only Bearer sign-in is accepted.");
      let p;
      try { p = await verify(token); } catch (e) { if (!(e instanceof SignInError)) throw e; log(`sign-in refused: ${e.code}`); throw new Refusal(e.status, e.code, e.message); }
      return { p, token };
    }
    if (mode === "token") throw new Refusal(401, "SIGN_IN", "Sign in first.");
    return P.identifyDemo(headers);
  }

  const read = new Map(); // tenant -> { at, ok, busy }
  /** Brings a tenant's people up to date. Returns false, and forgets the old list, when Keycloak can't say. */
  async function refresh(tenant, maxAgeSeconds = SETTINGS.peopleKeptSeconds) {
    if (tenant === "demo") return true;
    const had = read.get(tenant);
    if (had?.busy && maxAgeSeconds >= SETTINGS.peopleKeptSeconds) return had.busy;
    if (had && !had.busy && Date.now() - had.at < Math.min(maxAgeSeconds, had.ok ? Infinity : 15) * 1000) return had.ok;
    const now = { at: Date.now(), ok: false };
    now.busy = (async () => {
      try {
        const list = [];
        for (const p of await people(tenant)) try { const x = toPerson(p, clock()); list.push(x); } catch (e) { if (!(e instanceof Refusal)) throw e; /* no role, no area and so on: not somebody we can serve */ }
        P.setPeople(tenant, list); list.forEach(remember); now.ok = true;
      } catch (e) { P.setPeople(tenant, null); if (had?.ok !== false) log(`people of ${tenant} can't be read: ${e.message}`); }
      now.busy = null; return now.ok;
    })();
    read.set(tenant, now);
    return now.busy;
  }
  /** One person as Keycloak has them this moment, or null when they may not be served any more. Throws when Keycloak can't say. */
  async function confirm(p) {
    if (p.tenant === "demo" || p.outside) return p;
    const found = await people.one(p.tenant, p.id.slice(p.tenant.length + 1));
    let x = null; if (found) try { x = toPerson(found, clock()); remember(x); } catch (e) { if (!(e instanceof Refusal)) throw e; }
    P.setPerson(p.tenant, p.id, x); return x;
  }
  return { mode, identify, identifySetup, confirmSetup, refresh, confirm, demo: mode !== "token", tenants: () => needsToken ? Object.keys(current().data.tenants) : [] };
}

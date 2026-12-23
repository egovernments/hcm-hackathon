// The entrance that only takes Keycloak's sign-in, beside the private one with the made-up people. The sign-in service here is made up, but the tokens are real ones, checked by the shared library.
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { start } from "../engine.mjs";
import { pick } from "./port.mjs";

const { SignJWT, UnsecuredJWT, exportJWK, generateKeyPair } = await import(createRequire(new URL("../../../identity/lib/node/index.mjs", import.meta.url)).resolve("jose"));
const BELOZU = "Zemebodor/Belepim/Belozu", ours = await generateKeyPair("RS256"), foreign = await generateKeyPair("RS256"), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PEOPLE = { district: ["district", "Zemebodor/Belepim"], "district-2": ["district", "Zemebodor/Kelodor"], "supervisor-belozu": ["supervisor", BELOZU], national: ["national", "*"], partner: ["partner", "Zemebodor"], admin: ["admin", null] };
let idp, IDP, engine, MENU, DOOR, URL_, life = 300, refreshing = true, asked = 0; const codes = new Map(), left = new Set(), state = mkdtempSync(join(tmpdir(), "engine-keycloak-"));

const claims = (name, more = {}) => ({ typ: "Bearer", tenant: "HCMDEMO", sub: `sub-${name}`, preferred_username: name, name: `${name} (demo)`, realm_access: { roles: [PEOPLE[name]?.[0]].filter(Boolean) }, areas: [PEOPLE[name]?.[1]].filter(Boolean), campaigns: ["*"], ...more });
const sign = (c, { key = ours.privateKey, realm = "HCMDEMO", aud = "engine", from = 0, seconds = life } = {}) => { const now = Math.floor(Date.now() / 1000) + from; return new SignJWT(c).setProtectedHeader({ alg: "RS256", kid: "one" }).setIssuer(`${IDP}/realms/${realm}`).setAudience(aud).setIssuedAt(now).setExpirationTime(now + seconds).sign(key); };
const bearer = async (name, more, how) => ({ authorization: `Bearer ${await sign(claims(name, more), how)}` });

before(async () => {
  idp = createServer(async (req, res) => {
    const u = new URL(req.url, IDP), json = (x, s = 200) => res.writeHead(s, { "content-type": "application/json" }).end(JSON.stringify(x)), [, , realm] = u.pathname.split("/"), at = `${IDP}/realms/${realm}`;
    if (u.pathname.endsWith("/openid-configuration")) return json({ issuer: at, authorization_endpoint: `${at}/auth`, token_endpoint: `${at}/token`, jwks_uri: `${at}/protocol/openid-connect/certs`, end_session_endpoint: `${at}/logout`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], code_challenge_methods_supported: ["S256"] });
    if (u.pathname.endsWith("/certs")) return json({ keys: [{ ...await exportJWK(ours.publicKey), kid: "one", alg: "RS256", use: "sig" }] });
    if (u.pathname.endsWith("/userinfo")) { asked++; const { sub } = JSON.parse(Buffer.from(req.headers.authorization.split(".")[1], "base64url")); return left.has(sub) ? json({ error: "invalid_token" }, 401) : json({ sub }); }
    if (u.pathname.endsWith("/token")) {
      let body = ""; for await (const b of req) body += b; const p = new URLSearchParams(body), again = p.get("grant_type") === "refresh_token", c = again ? { name: p.get("refresh_token") } : codes.get(p.get("code"));
      if (!c || (again && !refreshing)) return json({ error: "invalid_grant" }, 400);
      return json({ access_token: await sign(claims(c.name)), id_token: await sign({ sub: `sub-${c.name}`, nonce: c.nonce }), refresh_token: c.name, token_type: "Bearer", expires_in: life });
    }
    json({}, 404);
  });
  await new Promise((r) => idp.listen(0, "127.0.0.1", r)); IDP = `http://127.0.0.1:${idp.address().port}`;
  process.env.ENGINE_THINK = "stand-in"; const port = await pick(), second = await pick(); MENU = `http://127.0.0.1:${port}`; URL_ = DOOR = `http://127.0.0.1:${second}`;
  const realm = (tenant, dataTenant) => ({ tenant, issuer: `${IDP}/realms/${tenant}`, dataTenant, label: tenant, clientSecret: "made-up" });
  engine = await start({ port, state, say() {}, signInPort: second, signInUrl: URL_, signInClient: { client: "engine", issuers: [realm("HCMDEMO", "ng.state"), realm("HCMOTHER", "xx.other")] } });
  await engine.core.subscriptions.idle(60_000);
});
after(async () => { await engine?.stop(); idp?.close(); idp?.closeAllConnections(); rmSync(state, { recursive: true, force: true }); });

const get = (path, headers = {}, at = DOOR) => fetch(at + path, { headers, redirect: "manual" });
const post = (path, body, headers = {}, at = DOOR) => fetch(at + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
/** fetch leaves out a `host` header without a word, so this one speaks HTTP itself. -> the status */
const named = (host, path, headers = {}, body = null) => new Promise((ok, no) => { const q = request(DOOR + path, { method: body ? "POST" : "GET", headers: { ...headers, host, ...(body && { "content-type": "application/json" }) } }, (a) => { a.resume(); a.on("end", () => ok(a.statusCode)); }); q.on("error", no); q.end(body ? JSON.stringify(body) : undefined); });
/** The whole way of a browser. -> the cookie */
async function browser(name) {
  const a = await get("/auth/login?next=/"), to = new URL(a.headers.get("location")), started = a.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), code = `code-${Math.random()}`; assert.equal(to.searchParams.get("code_challenge_method"), "S256");
  codes.set(code, { name, nonce: to.searchParams.get("nonce") });
  const b = await get(`/auth/callback?code=${code}&state=${to.searchParams.get("state")}`, { cookie: started }); assert.equal(b.status, 302, await b.text()); assert.equal(b.headers.get("location"), "/");
  return b.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("hcm_engine_") && !c.includes("_login"));
}

test("signing in with a browser: name, role and area come from the token; signing out ends it", async () => {
  assert.equal((await get("/api/me")).status, 401); assert.deepEqual(await (await get("/api/people")).json(), { simulated: false, people: [], sign_in: "/auth/login" });
  const cookie = await browser("supervisor-belozu"), me = await (await get("/api/me", { cookie })).json();
  assert.deepEqual([me.simulated, me.person.role, me.person.place, me.person.name, me.may.see, me.may.mode, me.sign_out, me.places], [false, "supervisor", BELOZU, "supervisor-belozu (demo)", true, false, "/auth/logout", [BELOZU]]);
  const sent = await post("/api/capture", { channel: "sms", place: BELOZU, text: "SPAQ is finished here", key: "k1" }, { cookie, origin: DOOR }); assert.equal(sent.status, 202);
  assert.deepEqual(engine.core.get((await sent.json()).event.id).actor, { kind: "person", id: "HCMDEMO:sub-supervisor-belozu", role: "supervisor" });
  assert.equal((await post("/api/capture", { channel: "sms", place: "Zemebodor/Kelodor/Pluarambo", text: "x", key: "k2" }, { cookie, origin: DOOR })).status, 404);
  for (const headers of [{ cookie }, { cookie, origin: "https://elsewhere.example" }, { cookie, origin: MENU }]) assert.equal((await post("/api/capture", { channel: "sms", place: BELOZU, text: "x", key: "k3" }, headers)).status, 403);
  const out = await get("/auth/logout", { cookie }); assert.equal(out.status, 302); assert.match(out.headers.get("location"), /\/logout\?/); assert.equal((await get("/api/me", { cookie })).status, 401);
});

test("no way to the made-up people: not by the menu, its cookie, a header or the other entrance's name", async () => {
  const last = () => engine.core.log.last().seq, menu = (await post("/api/sign-in", { person: "national" }, { origin: MENU }, MENU)).headers.get("set-cookie").split(";")[0];
  assert.equal((await get("/api/me", { cookie: menu }, MENU)).status, 200); assert.equal((await get("/api/me", { cookie: menu })).status, 401);
  const r = await post("/api/sign-in", { person: "national" }, { origin: DOOR }); assert.equal(r.status, 403); assert.equal(r.headers.get("set-cookie"), null);
  for (const headers of [{ "x-demo-role": "national" }, { "x-demo-role": "national", "x-demo-person": "national", "x-demo-name": "x" }, { "x-forwarded-host": new URL(MENU).host, cookie: menu }]) assert.equal((await get("/api/me", headers)).status, 401);
  const mineToo = await bearer("national"), there = new URL(MENU).host, sms = (key) => ({ channel: "sms", place: BELOZU, text: "x", key }), mine = await browser("supervisor-belozu");
  assert.equal(await named(there, "/api/me", { cookie: menu }), 401); assert.equal(await named(there, "/api/sign-in", { origin: MENU }, { person: "national" }), 403);
  assert.equal(await named(there, "/api/capture", { cookie: mine, origin: MENU }, sms("h1")), 403, "under the other entrance's name"); assert.equal(await named(new URL(DOOR).host, "/api/capture", { cookie: mine, origin: DOOR }, sms("h2")), 202);
  for (const at of [MENU, DOOR]) for (const host of ["live.campaign.example", "live.campaign.example:443", "LIVE.trial.test"]) for (const path of ["/", "/health", "/api/people", "/api/me", "/auth/login"]) assert.equal(await new Promise((ok) => request(at + path, { headers: { host, cookie: menu, ...mineToo } }, (a) => { a.resume(); ok(a.statusCode); }).end()), 421, `${at} ${host} ${path}`);
  await assert.rejects(start({ port: 1, state: "/nonexistent/x", publicHosts: ["our-machine:8580", "live.campaign.example"] }), /can't have a public name: live\.campaign\.example/);
  assert.equal((await get("/api/me?person=national&role=national", {})).status, 401);
  const who = await bearer("district"), me = await (await get("/api/me", { ...who, "x-demo-role": "national", cookie: menu })).json(); assert.deepEqual([me.person.role, me.person.place], ["district", "Zemebodor/Belepim"]);
  assert.equal((await get("/api/me", who, MENU)).status, 401, "and a token opens nothing at the private entrance"); assert.equal((await get("/auth/login", {}, MENU)).status, 404); assert.ok(last() > 0);
});

test("a token that isn't right opens nothing and leaves nothing behind", async () => {
  const good = (await bearer("national")).authorization, [h, , s] = good.slice(7).split("."), changed = `${h}.${Buffer.from(JSON.stringify({ ...claims("national"), iss: `${IDP}/realms/HCMDEMO` })).toString("base64url")}.${s}`, now = Math.floor(Date.now() / 1000);
  const none = new UnsecuredJWT(claims("national")).setIssuer(`${IDP}/realms/HCMDEMO`).setAudience("engine").setIssuedAt(now).setExpirationTime(now + 300).encode();
  const bad = {
    "another key": (await bearer("national", {}, { key: foreign.privateKey })).authorization, "no signature": `Bearer ${none}`, "changed afterwards": `Bearer ${changed}`, "for another tool": (await bearer("national", {}, { aud: "share" })).authorization,
    expired: (await bearer("national", {}, { from: -400 })).authorization, "older than ten minutes": (await bearer("national", {}, { from: -700, seconds: 3600 })).authorization, "an ID token": (await bearer("national", { typ: "ID" })).authorization,
    "the other organisation": (await bearer("national", { tenant: "HCMOTHER" }, { realm: "HCMOTHER" })).authorization, "the other organisation under our name": (await bearer("national", {}, { realm: "HCMOTHER" })).authorization, "ours, naming the other": (await bearer("national", { tenant: "HCMOTHER" })).authorization,
    "a place nobody knows": (await bearer("national", {}, { realm: "HCMNEW" })).authorization, "not a token": "Bearer x", "a password": "Basic eDp5",
  };
  for (const [what, authorization] of Object.entries(bad)) for (const r of [await get("/api/me", { authorization }), await get("/api/stories", { authorization }), await get("/api/stream", { authorization }), await post("/api/capture", { channel: "sms", place: BELOZU, text: "bad token", key: what }, { authorization }), await post("/api/mode", { mode: "normal" }, { authorization })]) assert.ok([401, 403].includes(r.status), `${what}: ${r.status}`);
  assert.equal(engine.core.read({ type: "report.received", limit: 5000 }).filter((e) => e.data.text === "bad token").length, 0);
});

test("a right token without the rights: no role, an unknown one, two roles, no area, two areas, no campaign, partner, administrator, an agent's account", async () => {
  for (const [name, more] of [["national", { realm_access: { roles: [] } }], ["national", { realm_access: { roles: ["minister"] } }], ["district", { realm_access: { roles: ["district", "national"] } }], ["district", { areas: [] }], ["district", { areas: ["Zemebodor/Belepim", "Zemebodor/Kelodor"] }], ["district", { campaigns: [] }], ["partner"], ["admin"], ["national", { preferred_username: "engine.coordinator" }]]) {
    const h = await bearer(name, more), said = `${name} ${JSON.stringify(more)}`, me = await get("/api/me", h); assert.ok(me.status === 403 || (me.status === 200 && !(await me.json()).may.see), `${said}: ${me.status}`);
    for (const p of ["/api/stories", "/api/status", "/api/approvals", "/api/unseen", "/api/stream", "/api/events"]) assert.equal((await get(p, h)).status, 403, `${said} ${p}`); assert.equal((await post("/api/capture", { channel: "sms", place: BELOZU, text: "x", key: said }, h)).status === 202, false, said); assert.equal((await post("/api/mode", { mode: "normal" }, h)).status, 403, said); }
});

test("another area looks like something that doesn't exist; our own tool may send for a person with their token", async () => {
  const mine = await bearer("supervisor-belozu"), r = await post("/api/capture", { channel: "call", place: BELOZU, text: "a boy is vomiting", key: "call-1", confirmed: true }, mine); assert.equal(r.status, 202); const id = (await r.json()).event.chain;
  assert.equal((await get(`/api/chain/${id}`, await bearer("district"))).status, 200);
  const other = await bearer("district-2"), hidden = await get(`/api/chain/${id}`, other), unknown = await get("/api/chain/ev_01MAAAAAAAAAAAAAAAAAAAAAAA", other); assert.equal(hidden.status, 404); assert.deepEqual(await hidden.json(), await unknown.json());
  assert.equal((await post(`/api/care/${id}`, {}, other)).status, 404); assert.equal(JSON.stringify(await (await get("/api/stories?last=100", other)).json()).includes("Belozu"), false);
});

test("live updates end when the sign-in does: signed out, expired, or not renewed", async () => {
  const open = async (headers) => { const r = await get("/api/stream", headers); assert.equal(r.status, 200); let over = false; (async () => { try { for await (const _ of r.body); } catch { /* cut */ } over = true; })(); return async (most) => { for (const end = Date.now() + most; Date.now() < end; await wait(100)) if (over) return true; return over; }; };
  const cookie = await browser("district"), a = await open({ cookie }); assert.equal(await a(1500), false); await get("/auth/logout", { cookie }); assert.equal(await a(9000), true, "signed out");
  life = 3; try { const b = await open(await bearer("district")); assert.equal(await b(25_000), true, "expired"); // 3 s, and the clocks may differ by 10
    refreshing = false; const c = await browser("district"); const d = await open({ cookie: c }).catch(() => null); if (d) assert.equal(await d(9000), true, "not renewed"); assert.equal((await get("/api/me", { cookie: c })).status, 401); } finally { life = 300; refreshing = true; }
});

test("signed out somewhere else: this page ends with it, live updates too", async (t) => {
  const cookie = await browser("national"); asked = 0; await wait(3200); assert.equal((await get("/api/me", { cookie })).status, 200); if (!asked) return t.skip("the shared library doesn't ask Keycloak about it yet");
  const r = await get("/api/stream", { cookie }); let over = 0; (async () => { try { for await (const _ of r.body); } catch { /* cut */ } over = Date.now(); })();
  left.add("sub-national"); const at = Date.now(); while (!over && Date.now() - at < 15_000) await wait(50); assert.ok(over, "cut"); assert.ok(over - at < 10_000, `${over - at} ms`); assert.equal((await get("/api/me", { cookie })).status, 401); left.clear();
});

test("under a public name only our Keycloak's public address opens the entrance", async (t) => {
  const { issuersFor } = await import("../http/session.mjs"), at = (issuer, more) => [{ tenant: "HCMDEMO", issuer, privateUrl: "http://127.0.0.1:8520/realms/HCMDEMO", ...more }], LIVE = "https://live.campaign.example", RIGHT = "https://signin.campaign.example/realms/HCMDEMO", PRIVATE = "http://127.0.0.1:8520/realms/HCMDEMO";
  assert.deepEqual(issuersFor(LIVE, at(RIGHT, { alsoIssuer: [PRIVATE] })), at(RIGHT), "and the old name doesn't count beside it"); assert.equal(issuersFor("https://live.trial.test", at("https://signin.trial.test/realms/HCMDEMO")).length, 1);
  for (const wrong of [PRIVATE, `${RIGHT}/`, RIGHT.replace("https", "http"), RIGHT.replace("HCMDEMO", "HCMOTHER"), "https://signin.campaign.example.example/realms/HCMDEMO", "https://signin.trial.test/realms/HCMDEMO"]) assert.throws(() => issuersFor(LIVE, at(wrong, { alsoIssuer: [RIGHT] })), /stays closed .* has to be exactly https:\/\/signin\.campaign\.example\/realms\/HCMDEMO/, wrong);
  assert.throws(() => issuersFor(LIVE, [...at(RIGHT), ...at(RIGHT)]), /stays closed/); for (const url of ["http://live.campaign.example", "https://live.campaign.example:8443", "https://engine.campaign.example"]) assert.throws(() => issuersFor(url, at(RIGHT)), /stays closed/, url);
  for (const url of ["http://127.0.0.1:8583", "http://127.0.0.1:18590", "http://our-machine:8583"]) assert.deepEqual(issuersFor(url, at(PRIVATE)), at(PRIVATE), url);
  // The whole engine: the private entrance works, the second one isn't there, and /health says why.
  const home = mkdtempSync(join(tmpdir(), "engine-closed-")), port = await pick(), second = await pick(), one = await start({ port, state: home, say() {}, signInPort: second, signInUrl: LIVE, signInClient: { client: "engine", issuers: at(PRIVATE).map((i) => ({ ...i, clientSecret: "made-up" })) } }); t.after(async () => { await one.stop(); rmSync(home, { recursive: true, force: true }); });
  const h = await (await fetch(`http://127.0.0.1:${port}/health`)).json(); assert.equal(h.ok, false); assert.match(h.reason, /stays closed/); assert.equal((await fetch(`http://127.0.0.1:${port}/api/people`)).status, 200); await assert.rejects(fetch(`http://127.0.0.1:${second}/health`));
});

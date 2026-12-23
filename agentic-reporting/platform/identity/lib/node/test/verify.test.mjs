// Forged, expired and misdirected tokens, against a small key server started here. No Keycloak needed.
import assert from "node:assert/strict";
import { createHmac, createPublicKey } from "node:crypto";
import http from "node:http";
import { after, before, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createSignIn, createVerifier } from "../index.mjs";

let server, at, issuers, verify, published = {}, hits = 0, away = false; // away: the key server answers with an error, as when Keycloak is starting
const pair = async (kid) => { const k = await generateKeyPair("RS256", { extractable: true }); return { kid, private: k.privateKey, public: k.publicKey, jwk: { ...(await exportJWK(k.publicKey)), kid, alg: "RS256", use: "sig" } }; };
let one, two, other, stranger;
const now = () => Math.floor(Date.now() / 1000);
const claims = (extra = {}) => ({ sub: "s-1", typ: "Bearer", aud: ["share"], preferred_username: "district", tenant: "HCMDEMO", realm_access: { roles: ["district", "offline_access"] }, areas: ["Zemebodor/Belepim"], campaigns: ["*"], iss: issuers[0].issuer, iat: now(), exp: now() + 600, ...extra });
const sign = (c, k = one, header = {}) => new SignJWT(c).setProtectedHeader({ alg: "RS256", kid: k.kid, ...header }).sign(k.private);
const refused = (token, code) => assert.rejects(verify(token), (e) => e.code === code || assert.fail(`${e.code} instead of ${code}: ${e.message}`));

before(async () => {
  [one, two, other, stranger] = await Promise.all(["one", "two", "other", "stranger"].map(pair));
  published = { HCMDEMO: [one.jwk], HCMOTHER: [other.jwk] };
  server = http.createServer((q, r) => { hits++; if (away) return void r.writeHead(503).end(); r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ keys: published[q.url.split("/")[2]] ?? [] })); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  at = `http://127.0.0.1:${server.address().port}`;
  issuers = [["HCMDEMO", "ng.state"], ["HCMOTHER", "xx.other"]].map(([tenant, dataTenant]) => ({ tenant, dataTenant, label: tenant, issuer: `${at}/realms/${tenant}`, clientSecret: "x" }));
  verify = createVerifier({ issuers, audience: "share", keyCooldownMs: 0 });
});
after(() => server.close());

test("a good token gives the person", async () => {
  const p = await verify(await sign(claims()));
  assert.deepEqual({ ...p, expiresAt: 0 }, { id: "HCMDEMO.district", sub: "s-1", tenant: "HCMDEMO", dataTenant: "ng.state", username: "district", name: "district", email: null, roles: ["district"], areas: ["Zemebodor/Belepim"], campaigns: ["*"], expiresAt: 0 });
});
test("no areas, campaigns or roles in the token means none", async () => {
  const p = await verify(await sign(claims({ areas: undefined, campaigns: undefined, realm_access: undefined })));
  assert.deepEqual([p.roles, p.areas, p.campaigns], [[], [], []]);
});
test("forged: signed with someone else's key under our key's name", async () => refused(await sign(claims(), { ...stranger, kid: "one" }), "NOT_VALID"));
test("forged: a changed role under the real signature", async () => {
  const [h, , s] = (await sign(claims())).split(".");
  await refused([h, Buffer.from(JSON.stringify(claims({ realm_access: { roles: ["national"] } }))).toString("base64url"), s].join("."), "NOT_VALID");
});
test("forged: no signature, and our public key used as a shared secret", async () => {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  await refused(`${part({ alg: "none" })}.${part(claims())}.`, "NOT_VALID");
  const body = `${part({ alg: "HS256", kid: "one" })}.${part(claims())}`;
  const pem = createPublicKey({ key: one.jwk, format: "jwk" }).export({ type: "spki", format: "pem" });
  await refused(`${body}.${createHmac("sha256", pem).update(body).digest("base64url")}`, "NOT_VALID");
});
test("expired, too old, and not valid yet", async () => {
  await refused(await sign(claims({ iat: now() - 700, exp: now() - 100 })), "EXPIRED");
  await refused(await sign(claims({ iat: now() - 3600, exp: now() + 3600 })), "EXPIRED"); // long-lived, but older than the policy allows
  await refused(await sign(claims({ nbf: now() + 300 })), "NOT_VALID");
  await refused(await sign(claims({ exp: undefined })), "NOT_VALID");
});
test("Keycloak away: made-up key ids don't make us ask again and again, and a good token still works", async () => {
  const v = createVerifier({ issuers, audience: "share", keyCooldownMs: 400 }), good = await sign(claims()), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await v(good); away = true;
  try {
    for (let round = 0; round < 2; round++) { // one question for each pause, whether or not it is answered
      await wait(450); const n = hits;
      for (let i = 0; i < 5; i++) await assert.rejects(v(await sign(claims(), { ...stranger, kid: `made-up-${i}` })), (e) => e.status === 503);
      assert.equal(hits, n + 1); assert.equal((await v(good)).tenant, "HCMDEMO");
    }
    const fresh = createVerifier({ issuers, audience: "share", keyCooldownMs: 400 }), n = hits; // one that has no keys yet
    for (let i = 0; i < 5; i++) await assert.rejects(fresh(good), (e) => e.code === "KEYS_UNAVAILABLE" && e.status === 503);
    assert.equal(hits, n + 1); away = false; await wait(450); assert.equal((await fresh(good)).tenant, "HCMDEMO");
  } finally { away = false; }
});
test("nested too deep", async () => {
  const part = (s) => Buffer.from(s).toString("base64url"), [h, p, s] = (await sign(claims())).split(".");
  for (const n of [3000, 20_000, 200_000]) { const deep = "[".repeat(n) + "]".repeat(n); for (const t of [`${h}.${part(deep)}.${s}`, `${part(`{"a":${deep}}`)}.${p}.${s}`]) await assert.rejects(verify(t), (e) => e.status === 401); }
});
test("for another tool", async () => { await refused(await sign(claims({ aud: "superset" })), "WRONG_AUDIENCE"); await refused(await sign(claims({ aud: undefined })), "WRONG_AUDIENCE"); });
test("an ID token is not an access token", async () => refused(await sign(claims({ typ: "ID" })), "NOT_VALID"));
test("unknown issuer, without asking it for keys", async () => { const n = hits; await refused(await sign(claims({ iss: `${at}/realms/NOWHERE` }), stranger), "UNKNOWN_ISSUER"); assert.equal(hits, n); });
test("tenants stay apart", async () => {
  await refused(await sign(claims({ tenant: "HCMOTHER" })), "TENANT_MISMATCH");              // real issuer, other tenant's name
  await refused(await sign(claims({ tenant: undefined })), "TENANT_MISMATCH");
  await refused(await sign(claims({ iss: issuers[1].issuer, tenant: "HCMDEMO" }), other), "TENANT_MISMATCH"); // the other realm claiming to be us
  await refused(await sign(claims(), other), "NOT_VALID");                                   // the other realm's key, our issuer
  assert.equal((await verify(await sign(claims({ iss: issuers[1].issuer, tenant: "HCMOTHER" }), other))).dataTenant, "xx.other");
});
test("key rotation: a new key works at once, without a restart", async () => {
  published.HCMDEMO = [two.jwk, one.jwk];
  await verify(await sign(claims(), two)); await verify(await sign(claims(), one));
  published.HCMDEMO = [two.jwk];
});
test("rubbish", async () => { for (const t of ["", "x", "a.b.c", undefined]) await refused(t, "NOT_A_TOKEN"); });
test("a bad Bearer token is refused, never treated as no sign-in; other schemes too", async () => {
  const s = createSignIn({ client: { client: "share", issuers }, baseUrl: "http://127.0.0.1:9" });
  await assert.rejects(s.person({ method: "GET", headers: { authorization: "Bearer a.b.c" } }), { status: 401 });
  await assert.rejects(s.person({ method: "GET", headers: { authorization: "Basic eA==" } }), { status: 401 });
  assert.equal(await s.person({ method: "GET", headers: {} }), null);
});
test("two names for one Keycloak: both are accepted, a third is not, and other tenants stay apart", async () => {
  published.HCMDEMO = [one.jwk]; // an earlier test changed the keys
  const both = createVerifier({ audience: "share", issuers: issuers.map((i) => ({ ...i, privateUrl: i.issuer, alsoIssuer: [`https://signin.example/realms/${i.tenant}`] })) });
  for (const iss of [issuers[0].issuer, "https://signin.example/realms/HCMDEMO"]) assert.equal((await both(await sign(claims({ iss })))).id, "HCMDEMO.district");
  const no = async (token, code) => assert.rejects(both(token), (e) => e.code === code || assert.fail(e.code));
  await no(await sign(claims({ iss: "https://signin.example.org/realms/HCMDEMO" })), "UNKNOWN_ISSUER");
  await no(await sign(claims({ iss: "https://signin.example/realms/HCMDEMO" }), other), "NOT_VALID");
  await no(await sign(claims({ iss: "https://signin.example/realms/HCMOTHER" }), other), "TENANT_MISMATCH");
  await no(await sign(claims({ iss: "https://signin.example/realms/HCMDEMO", iat: now() - 700, exp: now() - 100 })), "EXPIRED");
  assert.throws(() => createVerifier({ audience: "share", issuers: [{ ...issuers[0], alsoIssuer: ["https://signin.example/realms/HCMDEMO"] }] }), /privateUrl/);
});

// The realm itself, on a throwaway tenant (HCMTEMP) made from the template and deleted afterwards. The demo tenants are not touched.
//   node --test platform/identity/test/realm.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { createSignIn, createVerifier, load, trusted } from "../lib/node/index.mjs";

const T = "HCMTEMP", from = trusted().find((i) => i.tenant === "HCMOTHER"), issuer = from.issuer.replace("HCMOTHER", T), secret = load("tests").issuers.find((i) => i.tenant === "HCMOTHER").clientSecret;
const realm = JSON.parse(readFileSync(new URL("../state/import/HCMOTHER.json", import.meta.url), "utf8").replaceAll("HCMOTHER", T));
const passwords = Object.fromEntries(realm.users.filter((u) => u.credentials).map((u) => [u.username, u.credentials[0].value]));
function kc(args, input) { // args are shell words; "K" is kcadm with its login
  const r = spawnSync("docker", ["exec", "-i", "hack-identity-keycloak-1", "sh", "-c", `C=/tmp/kc-$$; /opt/keycloak/bin/kcadm.sh config credentials --config $C --server http://localhost:8080 --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null 2>&1; K() { x=$1; shift; /opt/keycloak/bin/kcadm.sh $x "$@" --config $C; }; ${args}; s=$?; rm -f $C; exit $s`], { input, encoding: "utf8" });
  if (r.status) throw new Error(`${r.stderr}`.slice(0, 400)); return r.stdout;
}
const post = async (what, data) => { const r = await fetch(`${issuer}/protocol/openid-connect/${what}`, { method: "POST", body: new URLSearchParams({ client_id: "tests", client_secret: secret, ...data }) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const token = (username) => post("token", { grant_type: "password", username, password: passwords[username], scope: "openid" });
const user = (name) => `U=$(K get users -r ${T} -q username=${name} -q exact=true --fields id --format csv --noquotes)`;
let verify;
before(() => { kc("K create realms -f -", JSON.stringify(realm)); verify = createVerifier({ issuers: [{ tenant: T, dataTenant: "zz.temp", label: T, issuer }], audience: "share", keyCooldownMs: 0 }); });
after(() => kc(`K delete realms/${T}`));

test("a new tenant from the template works, and nobody else trusts it until it is on the list", async () => {
  const t = (await token("district")).access_token, p = await verify(t);
  assert.deepEqual([p.id, p.dataTenant, p.areas], ["HCMTEMP.district", "zz.temp", ["Zemebodor/Belepim"]]);
  await assert.rejects(createVerifier({ issuers: trusted(), audience: "share" })(t), { code: "UNKNOWN_ISSUER" });
});
test("Keycloak's real key is changed: old and new tokens work, and after the old key is removed only new ones do", async () => {
  const before = (await token("district")).access_token; await verify(before);
  const old = JSON.parse(kc(`K get components -r ${T} -q name=rsa-generated`))[0].id;
  kc(`K create components -r ${T} -s name=next -s providerId=rsa-generated -s providerType=org.keycloak.keys.KeyProvider -s 'config.priority=["200"]' -s 'config.algorithm=["RS256"]'`);
  const next = (await token("district")).access_token, kid = (t) => JSON.parse(Buffer.from(t.split(".")[0], "base64url")).kid;
  assert.notEqual(kid(before), kid(next)); await verify(next); await verify(before);
  kc(`K delete components/${old} -r ${T}`);
  await assert.rejects(createVerifier({ issuers: [{ tenant: T, issuer }], audience: "share" })(before), { code: "NOT_VALID" });
});
test("a person cannot change their own area", async () => {
  const t = (await token("district")).access_token;
  for (const method of ["GET", "POST"]) assert.ok([401, 403].includes((await fetch(`${issuer}/account`, { method, headers: { authorization: `Bearer ${t}`, accept: "application/json", "content-type": "application/json" }, body: method === "POST" ? JSON.stringify({ attributes: { areas: ["*"] } }) : undefined })).status));
});
test("a changed area and a closed account take effect at the next renewal", async () => {
  const one = await token("district");
  kc(`${user("district")}; K update users/$U -r ${T} -s 'attributes.areas=["Kelerizu"]'`);
  const two = await post("token", { grant_type: "refresh_token", refresh_token: one.refresh_token });
  assert.deepEqual((await verify(two.access_token)).areas, ["Kelerizu"]);
  kc(`${user("district")}; K update users/$U -r ${T} -s enabled=false`);
  assert.equal((await post("token", { grant_type: "refresh_token", refresh_token: two.refresh_token })).status, 400);
});
test("the share service can look people up, and can do nothing else", async () => {
  const share = realm.clients.find((c) => c.clientId === "share"), me = { grant_type: "client_credentials", client_id: "share", client_secret: share.secret };
  const admin = issuer.replace("/realms/", "/admin/realms/"), t = (await post("token", { ...me, scope: "kc-admin-api" })).access_token;
  const call = (path, { method = "GET", body, token = t, at = admin } = {}) => fetch(`${at}/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const people = (await call("users?briefRepresentation=false&max=100")).body, one = people.find((u) => u.username === "other-national");
  assert.deepEqual(one.attributes.areas, ["*"]);
  assert.ok((await call(`users/${one.id}/role-mappings/realm/composite`)).body.some((r) => r.name === "national"));
  const groups = (await call("groups?briefRepresentation=false&max=100")).body, group = groups.find((g) => g.name === "national");
  assert.deepEqual(group.realmRoles, ["national"]); assert.ok((await call(`groups/${group.id}/members?briefRepresentation=false&max=100`)).body.some((u) => u.id === one.id));
  const role = (await call(`users/${one.id}/role-mappings/realm`)).body[0] ?? { id: one.id, name: "admin" };
  for (const [what, path, o] of [
    ["change a person", `users/${one.id}`, { method: "PUT", body: { ...one, attributes: { areas: ["*"], campaigns: ["*"] } } }], ["add a person", "users", { method: "POST", body: { username: "new-one", enabled: true } }],
    ["delete a person", `users/${one.id}`, { method: "DELETE" }], ["set a password", `users/${one.id}/reset-password`, { method: "PUT", body: { type: "password", value: "x".repeat(20) } }],
    ["give a role", `users/${one.id}/role-mappings/realm`, { method: "POST", body: [role] }], ["move someone to a group", `users/${one.id}/groups/${groups.find((g) => g.name === "admin").id}`, { method: "PUT" }],
    ["become someone", `users/${one.id}/impersonation`, { method: "POST" }], ["sign someone out", `users/${one.id}/logout`, { method: "POST" }],
    ["read clients and their secrets", "clients"], ["change the realm", "", { method: "PUT", body: { enabled: false } }],
    ...["HCMDEMO", "HCMOTHER", "master"].map((r) => [`read ${r}`, "users?max=1", { at: admin.replace(T, r) }]),
  ]) assert.ok([401, 403].includes((await call(path, o)).status), what);
  // Its token opens nothing as a person, and nobody else gets this power.
  assert.deepEqual((await verify(t)).roles, []);
  assert.equal((await call("users?max=1", { token: (await post("token", me)).access_token })).status, 401, "without the extra scope");
  assert.equal((await post("token", { grant_type: "password", username: "other-national", password: passwords["other-national"], scope: "openid kc-admin-api" })).error, "invalid_scope", "another client can't ask for it");
});
test("PKCE is required, unknown return addresses are refused, and passwords can't be sent through ordinary clients", async () => {
  const ask = (q) => fetch(`${issuer}/protocol/openid-connect/auth?${new URLSearchParams({ client_id: "share", response_type: "code", scope: "openid", redirect_uri: `${process.env.SHARE_URL ?? "http://127.0.0.1:8515"}/auth/callback`, ...q })}`, { redirect: "manual" });
  assert.match((await ask({})).headers.get("location"), /error=invalid_request.*code_challenge/);
  assert.equal((await ask({ redirect_uri: "http://evil.example/", code_challenge: "x".repeat(43), code_challenge_method: "S256" })).status, 400);
  const share = realm.clients.find((c) => c.clientId === "share");
  assert.equal((await post("token", { grant_type: "password", client_id: "share", client_secret: share.secret, username: "other-national", password: passwords["other-national"] })).error, "unauthorized_client");
});
test("five wrong passwords lock the account for a while", async () => {
  for (let i = 0; i < 6; i++) await post("token", { grant_type: "password", username: "other-district", password: "wrong" });
  assert.equal((await token("other-district")).access_token, undefined, "even with the right password");
});
test("the administrators' own realm does not accept plain http from the network", async () => {
  const r = await fetch(issuer.replace(T, "master") + "/protocol/openid-connect/token", { method: "POST", body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: "x", password: "x" }) });
  assert.equal((await r.json()).error_description, "HTTPS required");
});

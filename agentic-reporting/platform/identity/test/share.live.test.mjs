// The share service's account on the running tenants: it can read its own tenant and nothing else. Changes nothing.
//   node --test platform/identity/test/share.live.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { load } from "../lib/node/index.mjs";
const { client, issuers } = load("share");
for (const i of issuers) test(`${i.tenant}: reads its own people, not clients, not another tenant`, async () => {
  const { access_token } = await (await fetch(`${i.issuer}/protocol/openid-connect/token`, { method: "POST", body: new URLSearchParams({ grant_type: "client_credentials", client_id: client, client_secret: i.clientSecret, scope: "kc-admin-api" }) })).json();
  const get = (path, realm = i.tenant) => fetch(`${i.issuer.replace("/realms/", "/admin/realms/").replace(i.tenant, realm)}/${path}`, { headers: { authorization: `Bearer ${access_token}` } });
  const groups = await (await get("groups?briefRepresentation=false&max=100")).json(), at = Date.now();
  const people = (await Promise.all(groups.map(async (g) => (await (await get(`groups/${g.id}/members?briefRepresentation=false&max=100`)).json()).map((u) => [u.username, g.realmRoles])))).flat();
  assert.ok(people.some(([n, r]) => n === "district" && r[0] === "district"), `${people.length} people in ${Date.now() - at} ms`);
  assert.equal((await get("clients")).status, 403);
  for (const other of [...issuers.map((x) => x.tenant).filter((x) => x !== i.tenant), "master"]) assert.equal((await get("users?max=1", other)).status, 403, other);
});

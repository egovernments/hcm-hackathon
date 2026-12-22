// Two apps, one sign-in: signing out of one, losing a role or closing an account reaches the other at its next renewal.
// Runs on a throwaway tenant whose tokens live 34 seconds, so apps renew about every 4 seconds. On the real tenants a token lives 10 minutes.
//   node --test platform/identity/test/door.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { after, before, test } from "node:test";
import { createDoor } from "../lib/node/door.mjs";
import { load, trusted } from "../lib/node/index.mjs";
import { Browser } from "../lib/node/test/browser.mjs";

const T = "HCMTEMPD", other = trusted().find((i) => i.tenant === "HCMOTHER"), issuer = other.issuer.replace("HCMOTHER", T);
const realm = { ...JSON.parse(readFileSync(new URL("../state/import/HCMOTHER.json", import.meta.url), "utf8").replaceAll("HCMOTHER", T)), accessTokenLifespan: 34 };
const password = (u) => realm.users.find((x) => x.username === u).credentials[0].value;
// Not spawnSync: the two apps live in this process, and would drop their connections while it waits.
const kc = (args, input = "") => new Promise((ok, no) => {
  const r = spawn("docker", ["exec", "-i", "hack-identity-keycloak-1", "sh", "-c", `C=/tmp/kd-$$; /opt/keycloak/bin/kcadm.sh config credentials --config $C --server http://localhost:8080 --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null 2>&1; K() { x=$1; shift; /opt/keycloak/bin/kcadm.sh $x "$@" --config $C; }; ${args}; s=$?; rm -f $C; exit $s`], { stdio: ["pipe", "ignore", "pipe"] });
  let err = ""; r.stderr.on("data", (d) => { err += d; }); r.on("close", (c) => (c ? no(new Error(err.slice(0, 300))) : ok())); r.stdin.end(input);
});
const APPS = { app: process.env.APP_URL ?? "http://127.0.0.1:8518", share: process.env.SHARE_URL ?? "http://127.0.0.1:8515" }, local = {}, servers = [];
class Here extends Browser { go(url, ...a) { let u = String(url); for (const k in APPS) u = u.replace(APPS[k], local[k]); return super.go(u, a[0] && { ...a[0], headers: { ...a[0].headers } }, a[1]); } }
async function start(name, mode) {
  const client = { client: name, issuers: [{ tenant: T, dataTenant: "zz", label: T, issuer, clientSecret: realm.clients.find((c) => c.clientId === name).secret }] };
  const door = createDoor({ client, baseUrl: APPS[name], private: /^\/who/, mode });
  const s = http.createServer(async (q, r) => { if (q.headers.host === new URL(local[name]).host) q.headers.host = new URL(APPS[name]).host; if (await door(q, r)) return; r.end(JSON.stringify({ person: q.person?.username ?? null, role: q.person?.roles[0] ?? q.headers["x-demo-role"] ?? null, areas: q.person?.areas, token: /^Bearer /.test(q.headers.authorization ?? "") })); });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok)); servers.push(s); local[name] = `http://127.0.0.1:${s.address().port}`;
}
const who = async (b, name, headers = {}) => { const r = await b.go(`${APPS[name]}/who`, { headers: { accept: "application/json", ...headers } }, 0); return { status: r.status, ...(r.text ? JSON.parse(r.text) : {}) }; };
// All tools share one Keycloak session, so the second one needs no password.
const both = async (u) => { const b = new Here(); await b.signIn(`${APPS.app}/auth/login`, T, u, password(u)); await b.go(`${APPS.share}/auth/login`); assert.deepEqual([(await who(b, "app")).person, (await who(b, "share")).person], [u, u]); return b; };
const until = async (f, ms = 12_000) => { const end = Date.now() + ms; for (;;) { if (await f()) return true; if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 500)); } };
before(async () => { await kc("K create realms -f -", JSON.stringify(realm)); await start("app", "both"); await start("share", "token"); });
after(async () => { servers.forEach((s) => s.close()); await kc(`K delete realms/${T}`); });

test("the role switch works beside sign-in, and never on top of it", async () => {
  const b = new Here(); assert.equal((await who(b, "app", { "x-demo-role": "state" })).role, "state");
  assert.equal((await who(b, "share", { "x-demo-role": "state" })).status, 401, "mode token");
  assert.equal((await who(b, "app", { "x-demo-role": "state", authorization: "Bearer a.b.c" })).status, 401);
  const s = await both("district"), w = await who(s, "app", { "x-demo-role": "national" }); assert.deepEqual([w.role, w.token], ["district", true]);
});
test("signing out of one app signs out of the other, and the demo role does not come back in its place", async () => {
  const b = await both("district"); await b.go(`${APPS.app}/auth/logout`);
  assert.equal((await who(b, "app", { "x-demo-role": "state" })).role, "state", "after signing out here, the switch is back");
  assert.ok(await until(async () => (await who(b, "share")).status === 401));
  const c = await both("district"); await c.go(`${APPS.share}/auth/logout`);
  assert.ok(await until(async () => { const w = await who(c, "app", { "x-demo-role": "national" }); assert.notEqual(w.role, "national"); return w.status === 401; }), "ended, not a demo role");
});
test("a changed area, a lost role and a closed account reach both apps", async () => {
  const b = await both("other-district"), U = `U=$(K get users -r ${T} -q username=other-district -q exact=true --fields id --format csv --noquotes)`;
  const everywhere = (f) => until(async () => f(await who(b, "app")) && f(await who(b, "share")), 25_000);
  await kc(`${U}; K update users/$U -r ${T} -s 'attributes.areas=["Kelerizu"]'`); assert.ok(await everywhere((w) => w.areas?.[0] === "Kelerizu"), "area");
  await kc(`${U}; G=$(K get users/$U/groups -r ${T} --fields id --format csv --noquotes); K delete users/$U/groups/$G -r ${T}`); assert.ok(await everywhere((w) => w.status === 200 && w.role === null), "role");
  await kc(`${U}; K update users/$U -r ${T} -s enabled=false`); assert.ok(await everywhere((w) => w.status === 401), "account");
});

// Keycloak: one group for each role, and nothing that quietly gives more. A stand-in answers in place of Keycloak.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync } from "node:fs";
import { delimiter, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { privateCopy } from "./copy.mjs";

const real = { fetch: globalThis.fetch, path: process.env.PATH };
let copy, lib, P, ROLES, TENANTS, realms, refuse;
/** Keycloak's own roles, which every realm has. */
const OWN = ["offline_access", "uma_authorization", "default-roles-x"];

before(async () => {
  copy = privateCopy();
  // "docker inspect" only says at which address Keycloak is.
  mkdirSync(join(copy.root, "bin")); copy.write("bin/docker", "#!/bin/sh\necho '192.0.2.1 '\n"); chmodSync(join(copy.root, "bin/docker"), 0o700);
  process.env.PATH = join(copy.root, "bin") + delimiter + real.path;
  copy.write("../identity/.env", "ADMIN_USER=someone\nADMIN_PASSWORD=made-up\nPORT=1234\n");
  lib = await copy.load("lib/tool-keycloak.mjs");
  P = (await copy.load("lib/policy.mjs")).loadPolicy(); ROLES = Object.keys(P.data.roles); TENANTS = Object.keys(P.data.tenants);
  globalThis.fetch = answer;
});
after(() => { globalThis.fetch = real.fetch; process.env.PATH = real.path; copy.remove(); });
beforeEach(() => { refuse = null; realms = Object.fromEntries(TENANTS.map((t) => [t, { roles: OWN.map((name) => ({ id: `r-${name}`, name })), groups: [], users: [] }])); });

const json = (x, status = 200) => new Response(JSON.stringify(x), { status });
async function answer(address, { method = "GET", body } = {}) {
  const u = new URL(address), sent = typeof body === "string" ? JSON.parse(body) : body;
  if (refuse?.(u.pathname)) return json({}, 403);
  if (u.pathname.startsWith("/realms/master/")) return sent.get("password") === "made-up" ? json({ access_token: "t", expires_in: 60 }) : json({}, 401);
  const [, , , tenant, kind, id, , , all] = u.pathname.split("/"), R = realms[tenant];
  if (kind === "roles" && !id) return method === "POST" ? (R.roles.push({ id: `r-${sent.name}`, ...sent }), new Response(null, { status: 201 })) : json(R.roles);
  if (kind === "roles") return json(R.roles.find((r) => r.name === id));
  if (kind === "groups" && !id) return method === "POST" ? (R.groups.push({ id: `g-${sent.name}`, name: sent.name, realmRoles: [] }), new Response(null, { status: 201 })) : json(R.groups.map(({ realmRoles, ...g }) => g));
  if (kind === "groups" && method === "POST") { R.groups.find((g) => g.id === id).realmRoles.push(...sent.map((r) => r.name)); return new Response(null, { status: 204 }); }
  if (kind === "groups") return json(R.groups.find((g) => g.id === id));
  if (kind === "users" && !id) return json(R.users.map(({ held, ...u2 }) => u2));
  // "composite" also names the roles somebody has through a group or another role
  if (kind === "users" && all === "composite") return json(R.users.find((x) => x.id === id).held.map((name) => ({ name })));
  return json({}, 404);
}
const ready = async () => { const k = lib.keycloakTool(P); await k.apply((await k.plan([])).changes); return k; };

test("an empty realm gets every role and one group for each, and then nothing is left to do", async () => {
  const k = lib.keycloakTool(P), first = await k.plan([]);
  assert.equal(first.changes.length, TENANTS.length * ROLES.length * 2);
  assert.equal(first.changes.length, first.total);
  await k.apply(first.changes);
  for (const t of TENANTS) assert.deepEqual(realms[t].groups.map((g) => [g.name, g.realmRoles]), ROLES.map((r) => [r, [r]]));
  assert.deepEqual((await k.plan([])).changes, []);
});

test("a role that brings others, and a group that gives more or nothing, are reported", async () => {
  const k = await ready(), R = realms.HCMDEMO, group = (n) => R.groups.find((g) => g.name === n);
  R.roles.find((r) => r.name === "partner").composite = true;
  group("district").realmRoles.push("national"); group("state").realmRoles.length = 0;
  const { changes } = await k.plan([]);
  assert.deepEqual(changes.map((c) => c.id).sort(), ["composite:HCMDEMO:partner", "group-roles:HCMDEMO:district", "group-roles:HCMDEMO:state"]);
  assert.ok(changes.every((c) => c.do === "report"));
  const before = JSON.stringify(realms); await k.apply(changes);
  assert.equal(JSON.stringify(realms), before, "it reports, and changes nothing by itself");
});

test("a role the policy doesn't know is named, Keycloak's own roles aren't", async () => {
  const k = await ready(); realms.HCMOTHER.roles.push({ id: "x", name: "superuser" });
  const { notes, changes } = await k.plan([]);
  assert.deepEqual(changes, []);
  assert.equal(notes.length, 1); assert.match(notes[0], /HCMOTHER has a role the policy doesn't know: superuser\./);
});

test("somebody whose sign-in gives no access is named with the reason", async () => {
  const k = await ready(), person = { tenant: "HCMDEMO", username: "x", name: "X", roles: ["state", "national"], areas: ["*"], campaigns: ["*"] };
  assert.match((await k.plan([person])).notes.join(), /X \(x, HCMDEMO\) gets nothing: The sign-in has 2 roles/);
});

test("people: with every role they hold, without those switched off, and nothing is made up for them", async () => {
  realms.HCMDEMO.users = [
    { id: "1", username: "a", firstName: "A", enabled: true, attributes: { areas: ["North"], campaigns: ["*"] }, held: ["state", "national", ...OWN] },
    { id: "2", username: "gone", enabled: false, attributes: { areas: ["*"] }, held: ["national"] },
    { id: "3", username: "bare", enabled: true, held: OWN },
  ];
  assert.deepEqual(await lib.livePeople(P), [
    { tenant: "HCMDEMO", username: "a", name: "A", roles: ["state", "national"], areas: ["North"], campaigns: ["*"] },
    { tenant: "HCMDEMO", username: "bare", name: "bare", roles: [], areas: [], campaigns: [] },
  ]);
});

test("a Keycloak that refuses is an error, never an empty list", async () => {
  refuse = (p) => p.startsWith("/realms/master/");
  await assert.rejects(lib.livePeople(P), /refused the administrator \(403\)/);
  refuse = (p) => p.endsWith("/users");
  await assert.rejects(lib.livePeople(P), /users gave 403/);
  refuse = (p) => p.endsWith("/groups");
  await assert.rejects(lib.keycloakTool(P).plan([]), /groups gave 403/);
});

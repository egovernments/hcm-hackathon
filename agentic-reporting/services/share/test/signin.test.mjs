// Real signatures, made-up issuer: tokens are signed here with a throwaway key and checked by the identity owner's own library.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify as checkSignature } from "node:crypto";
import { tmpdir } from "node:os";
import { ticketMaker } from "../tickets.mjs";
import { fromHere } from "../entries.mjs";
import { createServer } from "node:http";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createVerifier } from "../../../platform/identity/lib/node/index.mjs";
import { POLICY_FILE, loadPolicy } from "../../../platform/access/lib/policy.mjs";
import { compileShare } from "../../../platform/access/lib/tool-share.mjs";
import { useFiles } from "../rules.mjs";
import * as P from "../policy.mjs";
import { keycloakPeople } from "../signin.mjs";
import { setup } from "./helpers.mjs";
const { SignJWT, exportJWK, generateKeyPair } = createRequire(new URL("../../../platform/identity/lib/node/index.mjs", import.meta.url))("jose");

const good = await generateKeyPair("RS256"), forged = await generateKeyPair("RS256");
const keys = createServer(async (_, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ keys: [{ ...(await exportJWK(good.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] })); });
await new Promise((ok) => keys.listen(0, "127.0.0.1", ok)); keys.unref();
const ISS = (t) => `http://sign-in.test/realms/${t}`, jwksUri = `http://127.0.0.1:${keys.address().port}/`;
const issuers = [["HCMDEMO", "ng.state"], ["HCMOTHER", "xx.other"]].map(([tenant, dataTenant]) => ({ tenant, dataTenant, issuer: ISS(tenant), jwksUri }));

const PEOPLE = {
  national: [["national"], ["*"]], state: [["state"], ["Zemebodor"]], district: [["district"], ["Zemebodor/Belepim"]], "district-2": [["district"], ["Zemebodor/Kelodor"]],
  supervisor: [["supervisor"], ["Zemebodor/Belepim/Triavizu"]], partner: [["partner"], ["Zemebodor"]], analyst: [["analyst"], ["Zemebodor"]], admin: [["admin"], []],
};
/** A made-up Keycloak: `people` is what it would say now, whatever older tokens claim. */
function world() {
  const now = {}; for (const [t, dataTenant] of [["HCMDEMO", "ng.state"], ["HCMOTHER", "xx.other"]]) now[t] = Object.entries(PEOPLE).map(([username, [roles, areas]]) => ({ tenant: t, dataTenant, sub: `${t}-${username}-sub`, username, email: `${username}@example.org`, roles, areas, campaigns: ["*"] }));
  const w = { now, down: false, asked: 0, of: (u, t = "HCMDEMO") => now[t].find((p) => p.username === u) };
  w.people = async (t) => { w.asked++; if (w.down) throw new Error("connection refused"); return structuredClone(now[t]); };
  w.people.one = async (t, sub) => { if (w.down || w.downForOne) throw new Error("connection refused"); return structuredClone(now[t].find((p) => p.sub === sub) ?? null); };
  w.token = async (username, { tenant = "HCMDEMO", key = good.privateKey, iss = ISS(tenant), age = 0, aud = ["share"], without = [], alg = "RS256", ...claims } = {}) => {
    const p = w.of(username, tenant), t = Math.floor(Date.now() / 1000) - age;
    const c = { typ: "Bearer", preferred_username: username, email: p.email, realm_access: { roles: p.roles }, tenant, areas: p.areas, campaigns: p.campaigns, ...claims };
    for (const k of without) delete c[k];
    return { token: await new SignJWT(c).setProtectedHeader({ alg, kid: "k1" }).setIssuer(iss).setSubject(p.sub).setAudience(aud).setIssuedAt(t).setExpirationTime(t + 600).sign(key) };
  };
  return w;
}
const verify = createVerifier({ issuers, audience: "share" });
async function start(t, over = {}) { const w = world(), s = await setup({ signIn: "both", verify, people: w.people, ...over }); t.after(s.stop); return { w, s, me: (who) => s.call(who, "GET", "/me") }; }
const WHEN = { type: "daily", time: "07:00" };

test("a token decides role and place, and beats the demo header", async (t) => {
  const { w, s, me } = await start(t), d = await w.token("district");
  const r = await me({ ...d, as: "national" });
  assert.equal(r.status, 200); assert.deepEqual([r.body.me.role, r.body.me.area.code, r.body.me.id], ["district", "Zemebodor|Belepim", "HCMDEMO:HCMDEMO-district-sub"]);
  assert.equal(r.body.simulation, undefined); assert.equal(r.headers.get("x-demo-simulation"), null); assert.equal(r.body.me.signIn.by, "token");
  const demo = await me("district"); assert.equal(demo.body.me.id, "district"); assert.match(demo.body.simulation, /does not protect/);
  const spec = (await s.call(d, "POST", "/scope", { spec: s.spec() })).body.spec;
  assert.deepEqual(spec.sections[0].query.filters.map((f) => f.value), ["SMC 2026", "Zemebodor", "Belepim"]);
});
test("forged, expired, wrong-tenant, wrong-tool and broken tokens are refused, and never fall back to the header", async (t) => {
  const { w, me } = await start(t);
  const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${(await w.token("national")).token.split(".")[1]}.`;
  const [h, , sig] = (await w.token("district")).token.split("."), swapped = `${h}.${(await w.token("national")).token.split(".")[1]}.${sig}`;
  for (const [name, token, code] of [
    ["signed with another key", (await w.token("national", { key: forged.privateKey })).token, "NOT_VALID"], ["unsigned", none, "NOT_VALID"], ["another person's claims", swapped, "NOT_VALID"],
    ["expired", (await w.token("district", { age: 700 })).token, "EXPIRED"], ["tenant changed", (await w.token("district", { iss: ISS("HCMDEMO"), tenant: "HCMOTHER" })).token, "TENANT_MISMATCH"],
    ["unknown issuer", (await w.token("district", { iss: "http://evil.test/realms/HCMDEMO" })).token, "UNKNOWN_ISSUER"], ["for another tool", (await w.token("district", { aud: ["storage"] })).token, "WRONG_AUDIENCE"],
    ["an ID token", (await w.token("district", { typ: "ID" })).token, "NOT_VALID"], ["nonsense", "abc", "NOT_A_TOKEN"],
  ]) { const r = await me({ token, as: "national" }); assert.deepEqual([r.status, r.body.error.code], [401, code], name); }
  const basic = await (await start(t)).s.call("national", "GET", "/me", undefined, { authorization: "Basic eDp5" }); assert.equal(basic.status, 401);
});
test("missing claims mean no access; so do two roles, an unknown role and two places", async (t) => {
  const { w, me } = await start(t);
  for (const [name, o, code] of [["no area", { without: ["areas"] }, "NO_AREA"], ["empty area", { areas: [] }, "NO_AREA"], ["everywhere, for a district", { areas: ["*"] }, "WRONG_AREA"], ["no campaign", { without: ["campaigns"] }, "NO_CAMPAIGN"], ["no role", { realm_access: { roles: [] } }, "NO_ROLE"],
    ["no role claim", { without: ["realm_access"] }, "NO_ROLE"], ["unknown role", { realm_access: { roles: ["minister"] } }, "NO_ROLE"], ["two roles", { realm_access: { roles: ["district", "state"] } }, "TWO_ROLES"], ["two places", { areas: ["Zemebodor/Belepim", "Zemebodor/Kelodor"] }, "TWO_AREAS"]])
    { const r = await me({ ...(await w.token("district", o)), as: "national" }); assert.deepEqual([r.status, r.body.error.code], [403, code], name); }
  assert.equal((await me(await w.token("admin"))).status, 403);
});
test("tenants and the simulation never meet: same username, same place, nothing shared", async (t) => {
  const { w, s } = await start(t), a = await w.token("district"), b = await w.token("district", { tenant: "HCMOTHER" }), bn = await w.token("national", { tenant: "HCMOTHER" });
  const r = await s.make(a); await s.call(a, "PUT", `/reports/${r.id}/access`, { level: "everyone" });
  assert.equal((await s.call(await w.token("national"), "GET", `/reports/${r.id}`)).status, 200);
  for (const who of [b, bn, "district", "national"]) { assert.equal((await s.call(who, "GET", `/reports/${r.id}`)).status, 404); assert.ok(!(await s.call(who, "GET", "/reports")).body.reports.length); }
  for (const who of [bn, "national"]) assert.ok(!JSON.stringify((await s.call(who, "GET", "/audit")).body).includes("Daily"), "not even a title in the audit trail");
  assert.equal((await s.call(b, "POST", "/scope", { spec: s.spec() })).body.error.code, "NO_DATA");
  assert.equal((await s.call(b, "POST", "/export", { spec: s.spec(), format: "pdf" })).status, 403); assert.deepEqual((await s.call(b, "GET", "/areas")).body.areas, []);
  for (const person of ["HCMOTHER:HCMOTHER-district-sub", "nobody"]) assert.equal((await s.call(a, "POST", "/shares", { reportId: r.id, channel: "app", with: [{ person }] })).body.error.code, "UNKNOWN_PERSON");
  const mine = await s.make("district"); assert.equal((await s.call(a, "GET", `/reports/${mine.id}`)).status, 404, "the demo header can't plant things for signed-in people");
});
test("campaigns in the token limit the numbers", async (t) => {
  const { w, s } = await start(t); w.of("state").campaigns = ["Bed nets 2026"]; const st = await w.token("state");
  assert.equal((await s.call(st, "POST", "/scope", { spec: s.spec() })).body.error.code, "OTHER_CAMPAIGN");
  const all = (await s.call(st, "POST", "/scope", { spec: s.spec({ campaign: "" }) })).body.spec.sections[0].query.filters.find((f) => f.dimension === "campaign");
  assert.deepEqual(all, { dimension: "campaign", op: "in", value: ["Bed nets 2026"] });
  assert.deepEqual((await s.call(st, "GET", "/options")).body.campaigns.map((c) => c.id), ["Bed nets 2026"]);
});
test("a schedule runs with nobody signed in, with today's rights, and keeps no token", async (t) => {
  const { w, s } = await start(t, { tickets: () => "a.b.c" }), d = await w.token("district"), r = await s.make(d);
  const c = await s.call(d, "POST", "/schedules", { reportId: r.id, when: WHEN, channel: "email", to: ["me", "supervisor"], format: "pdf" });
  assert.equal(c.status, 201, JSON.stringify(c.body)); const before = w.asked;
  await s.goto("2026-12-23T06:00:05Z"); // no request is made here
  assert.deepEqual(s.sent.map((m) => m.to).sort(), ["district@example.org", "supervisor@example.org"]); assert.ok(w.asked >= before);
  for (const f of readdirSync(s.dir).filter((f) => f.startsWith("t.db"))) assert.ok(!readFileSync(join(s.dir, f)).includes(d.token.split(".")[2].slice(0, 40)), f);
  // Moved to another LGA in Keycloak: the next run follows, though the old token still says Belepim.
  w.of("district").areas = ["Zemebodor/Kelodor"]; await new Promise((ok) => setTimeout(ok, 5100)); s.calls.length = 0;
  await s.call(d, "PATCH", `/schedules/${c.body.schedule.id}`, { to: ["me"] }); await s.goto("2026-12-24T06:00:05Z");
  assert.ok(s.calls[0].spec.filters.some((f) => f.value === "Kelodor")); assert.ok(!s.calls[0].spec.filters.some((f) => f.value === "Belepim"));
});
for (const [name, change] of [["role removed", (p) => { p.roles = []; }], ["account closed", (p, w) => { w.now.HCMDEMO = w.now.HCMDEMO.filter((x) => x !== p); }], ["place removed", (p) => { p.areas = []; }]])
  test(`${name} in Keycloak: the schedule stops and the next person up is told`, async (t) => {
    const { w, s } = await start(t), d = await w.token("district"), r = await s.make(d);
    const { schedule } = (await s.call(d, "POST", "/schedules", { reportId: r.id, when: WHEN, channel: "email", to: ["me"], format: "pdf" })).body;
    change(w.of("district"), w); await new Promise((ok) => setTimeout(ok, 5100)); await s.goto("2026-12-22T06:00:05Z");
    assert.equal(s.sent.length, 0); assert.equal(s.calls.length, 0);
    assert.equal(s.app.db.get("SELECT active FROM schedules WHERE id = ?", schedule.id).active, 0);
    assert.match((await s.call(await w.token("state"), "GET", "/inbox")).body.messages[0].subject, /has stopped/);
    if (name === "role removed") assert.equal((await s.call(await w.token("district"), "GET", "/me")).status, 403);
  });
test("Keycloak out of reach: nothing is sent on old knowledge, it is tried again, and new schedules say so", async (t) => {
  const { w, s } = await start(t), d = await w.token("district"), r = await s.make(d), body = { reportId: r.id, when: WHEN, channel: "email", to: ["me"], format: "pdf" };
  await s.call(d, "POST", "/schedules", body);
  w.down = true; await new Promise((ok) => setTimeout(ok, 5100)); await s.goto("2026-12-22T06:00:05Z"); assert.equal(s.sent.length, 0);
  assert.equal((await s.call(d, "POST", "/schedules", body)).body.error.code, "PEOPLE_UNAVAILABLE");
  assert.equal((await s.call(d, "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ role: "state" }] })).status, 200, "sharing with a role still works");
  assert.equal((await s.call(d, "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"], format: "pdf" })).status, 201, "and so does sending to oneself"); assert.equal(s.sent.length, 1);
  w.down = false; await new Promise((ok) => setTimeout(ok, 5100)); await s.goto("2026-12-22T06:01:10Z"); assert.equal(s.sent.length, 2);
});
test("one setting chooses: tokens only, or the simulation only", async (t) => {
  const only = await start(t, { signIn: "token" });
  assert.equal((await only.me("national")).body.error.code, "SIGN_IN"); assert.equal((await only.me(await only.w.token("state"))).status, 200);
  assert.ok((await only.s.call(null, "GET", "/roles")).body.roles.every((r) => !r.people.length));
  assert.equal((await only.s.call(null, "GET", "/health")).body.simulation, undefined, "nothing is simulated any more");
  const off = await start(t, { signIn: "header" });
  assert.equal((await off.me({ ...(await off.w.token("state")), as: "state" })).body.error.code, "SIGN_IN_OFF"); assert.equal((await off.me("state")).status, 200);
  await assert.rejects(setup({ signIn: "tokens" }), /must be one of/);
});
test("the policy file is the source: a change there changes this service, and a broken file lets nobody in", async (t) => {
  const { w, s, me } = await start(t), f = join(s.dir, "policy.yaml"), text = readFileSync(POLICY_FILE, "utf8"); t.after(() => useFiles()); const use = () => useFiles({ policy: f, applied: join(s.dir, "rights.json") });
  writeFileSync(f, text.replace(/(schedule:\n    label: Schedule a report to themselves\n    who: )\[[^\]]*\]/, "$1[national]")); use();
  const d = await w.token("district"); assert.equal((await me(d)).body.me.can.schedule, false);
  assert.equal((await s.call(d, "POST", "/schedules", { reportId: (await s.make(d)).id, when: WHEN, channel: "email", to: ["me"] })).status, 403);
  writeFileSync(join(s.dir, "rights.json"), JSON.stringify(compileShare(loadPolicy()))); use(); assert.equal((await me(d)).body.me.can.schedule, true, "once applied, the compiled file is what counts");
  writeFileSync(f, "roles: ["); use(); assert.equal((await me(d)).status, 503); assert.equal((await me("national")).status, 503);
});
test("the list of people comes from Keycloak, page by page, without closed accounts", async () => {
  const users = [1, 2, 3].map((n) => ({ id: `u${n}`, username: `p${n}`, enabled: n !== 2, attributes: { areas: ["*"], campaigns: ["*"] } })), seen = [];
  const f = async (u, o) => { seen.push([u, o.headers?.authorization]); const url = new URL(u), first = Number(url.searchParams.get("first")); return Response.json(u.endsWith("/token") ? { access_token: "svc" } : u.includes("role-mappings") ? [{ name: "national" }] : users.slice(first, first + 2)); };
  const list = await keycloakPeople({ client: { client: "share", issuers: [{ ...issuers[0], clientSecret: "x" }] }, fetch: f, page: 2 })("HCMDEMO");
  assert.deepEqual(list.map((p) => [p.username, p.roles[0], p.dataTenant]), [["p1", "national", "ng.state"], ["p3", "national", "ng.state"]]);
  assert.ok(seen.slice(1).every(([u, a]) => u.startsWith("http://sign-in.test/admin/realms/HCMDEMO/users") && a === "Bearer svc"));
});
test("with a private address, people and our own token are asked for there, never through the public door", async () => {
  const seen = [], f = async (u) => { seen.push(u); return Response.json(u.endsWith("/token") ? { access_token: "svc" } : u.includes("role-mappings") ? [{ name: "national" }] : [{ id: "u1", username: "p1", enabled: true, attributes: { areas: ["*"], campaigns: ["*"] } }]); };
  const list = await keycloakPeople({ client: { client: "share", issuers: [{ ...issuers[0], issuer: "https://public.test/realms/HCMDEMO", privateUrl: "http://private.test:1/realms/HCMDEMO", clientSecret: "x" }] }, fetch: f })("HCMDEMO");
  assert.equal(list.length, 1); assert.equal(seen[0], "http://private.test:1/realms/HCMDEMO/protocol/openid-connect/token");
  assert.ok(seen.slice(1).every((u) => u.startsWith("http://private.test:1/admin/realms/HCMDEMO/users")));
});
test("the list of people gives each one's place as a code, in the same form as /me", async (t) => {
  const { w, s, me } = await start(t);
  for (const who of [await w.token("district"), "district"]) {
    const mine = (await me(who)).body.me, people = (await s.call(who, "GET", "/options")).body.people;
    assert.equal(people.find((p) => p.id === mine.id).areaCode, mine.area.code); assert.equal(people.find((p) => p.role === "national").areaCode, "*"); assert.ok(people.every((p) => p.areaCode));
  }
});
test("people are chosen by display name, role and place; the same line gets a number; no name goes anywhere else", async (t) => {
  const { w, s } = await start(t), now = w.now.HCMDEMO, st = await w.token("state");
  for (const p of now) p.displayName = `Name-${p.username} (demo)`;
  now.push({ ...now.find((p) => p.username === "district"), sub: "twin", username: "gh-twin", email: "twin@example.org" }, { ...now.find((p) => p.username === "district-2"), sub: "far", username: "far", displayName: "Name-far", areas: ["Kelerizu"], roles: ["state"] });
  const people = (await s.call(st, "GET", "/people?audience=internal&for=send")).body.people, o = (await s.call(st, "GET", "/options")).body.people;
  assert.deepEqual(people.filter((p) => p.label.endsWith("Belepim") && p.role === "district").map((p) => p.line).sort(), ["Name-district (demo), District data officer, Belepim (1)", "Name-district (demo), District data officer, Belepim (2)"]);
  assert.equal(people.find((p) => p.role === "national").line, `Name-national (demo), ${people.find((p) => p.role === "national").label}`);
  for (const p of people) assert.equal(o.find((x) => x.id === p.id).line, p.line, "both lists show people the same way");
  assert.equal(o.some((x) => x.areaCode === "Kelerizu"), false, "somebody of another state isn't on a state's list"); assert.deepEqual(o.filter((x) => !people.some((p) => p.id === x.id)).map((x) => x.role).sort(), ["partner", "state"], "themselves, and the partner, who gets partner versions only");
  assert.doesNotMatch(JSON.stringify([people, o]), /username|gh-twin|@/);
  const r = await s.make(st); await s.call(st, "POST", "/shares", { reportId: r.id, channel: "email", to: ["me", "district"], format: "pdf" });
  await s.call(st, "POST", "/schedules", { reportId: r.id, when: WHEN, channel: "email", to: ["role:district"], format: "pdf" });
  for (const table of ["people", "messages", "audit", "shares", "runs", "schedules", "items"]) assert.doesNotMatch(JSON.stringify(s.app.db.all(`SELECT * FROM ${table}`)), /Name-/, table);
  assert.doesNotMatch(JSON.stringify([s.sent, s.calls, (await s.call(null, "GET", "/roles")).body]), /Name-/);
  assert.equal((await s.call("state", "GET", "/people?audience=internal&for=send")).body.people[0].name, null, "demo roles have no names");
});
test("the access list and Shared by name people as they are now, and fall back to the role when somebody has left", async (t) => {
  const { w, s } = await start(t), now = w.now.HCMDEMO, st = await w.token("state"), d = await w.token("district");
  for (const p of now) p.displayName = `Name-${p.username} (demo)`;
  const r = await s.make(st), put = await s.call(st, "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ person: "district" }, { role: "supervisor" }] });
  const list = (await s.call(st, "GET", `/reports/${r.id}`)).body.report.access.with, one = list.find((x) => x.person);
  assert.equal(one.line, "Name-district (demo), District data officer, Belepim"); assert.equal(list.find((x) => x.role).line, undefined); assert.match(JSON.stringify(put.body), /Name-district/);
  const seen = (await s.call(d, "GET", `/reports/${r.id}`)).body.report; assert.equal(seen.sharedBy.name, "Name-state (demo)"); assert.deepEqual(Object.keys(seen.owner), ["id", "label"], "names only where people choose, in the access list and in Shared by"); assert.deepEqual(Object.keys(seen.access), ["level"]);
  assert.equal((await s.call(st, "GET", `/reports/${r.id}`)).body.report.sharedBy, undefined, "not on one's own report");
  await s.call(st, "POST", "/shares", { reportId: r.id, channel: "email", to: ["district"], format: "link" }); assert.equal(s.sent.length, 1);
  for (const table of ["people", "messages", "audit", "shares", "runs", "items", "versions"]) assert.doesNotMatch(JSON.stringify(s.app.db.all(`SELECT * FROM ${table}`)), /Name-/, table);
  assert.doesNotMatch(JSON.stringify(s.sent), /Name-/);
  P.setPeople("HCMDEMO", []); // both have left
  assert.equal(P.linesOf({ signedIn: true, tenant: "HCMDEMO" }, [one.person]).size, 0);
  assert.equal(s.app.store.accessOf(r.id, undefined, { signedIn: true, tenant: "HCMDEMO" }).with.find((x) => x.person).line, "District data officer, Belepim");
  const own = await s.make("state"); await s.call("state", "PUT", `/reports/${own.id}/access`, { level: "shared", with: [{ person: "district" }] });
  const demo = (await s.call("district", "GET", `/reports/${own.id}`)).body.report; assert.equal(demo.sharedBy.name, null); assert.equal(demo.sharedBy.line, demo.sharedBy.label);
});
test("who opened what is noted, once an hour for each version, without figures; so is being refused, also from another tenant", async (t) => {
  const { w, s } = await start(t), st = await w.token("state"), far = await w.token("national", { tenant: "HCMOTHER" }), r = await s.make(st);
  const opens = () => s.app.db.all("SELECT person, item_id, at, outcome, detail FROM audit WHERE action = 'report.open'");
  for (const p of ["", "?scoped=1", "/versions/1"]) assert.equal((await s.call(st, "GET", `/reports/${r.id}${p}`)).status, 200);
  assert.equal(opens().length, 1); assert.deepEqual({ ...opens()[0], at: 0 }, { person: "HCMDEMO:HCMDEMO-state-sub", item_id: r.id, at: 0, outcome: "done", detail: '{"version":1}' });
  s.time.at = new Date(+s.time.at + 3700000); await s.call(st, "GET", `/reports/${r.id}`); assert.equal(opens().length, 2);
  assert.equal((await s.call(far, "GET", `/reports/${r.id}`)).status, 404); assert.equal(opens().length, 2);
  const no = s.app.db.get("SELECT * FROM audit WHERE tenant = 'HCMOTHER' AND outcome = 'refused'"); assert.equal(no.person, "HCMOTHER:HCMOTHER-national-sub"); assert.equal(no.action, `GET /reports/${r.id}`); assert.equal(no.item_title, null);
});
test("the audit trail can be asked for one account by name, and shows nobody more than before", async (t) => {
  const { w, s } = await start(t), T = "HCMDEMO", tok = {}; for (const u of ["national", "analyst", "state", "district", "district-2", "partner"]) tok[u] = await w.token(u);
  const far = await w.token("district", { tenant: "HCMOTHER" }), farNational = await w.token("national", { tenant: "HCMOTHER" });
  for (const u of [tok.national, tok.state, tok.district, tok["district-2"], tok.partner, far]) await s.make(u);
  const ask = async (who, q = "") => { const r = await s.call(who, "GET", `/audit${q}`); assert.equal(r.status, 200); return r.body.entries; }, ids = (l) => l.map((e) => e.id), id = (u, tenant = T) => `${tenant}:${tenant}-${u}-sub`;
  for (const u of ["national", "state", "district", "district-2", "partner"]) { const l = await ask(tok.national, `?person=${T}.${u}`); assert.ok(l.length, u); assert.ok(l.every((e) => e.person.id === id(u)), u); assert.deepEqual(ids(l), ids(await ask(tok.national, `?person=${id(u)}`)), `${u}: the same as by id`); }
  // Nobody by that name, half a name, other letters, another tenant, or nothing after the dot: no entries, and never the whole list
  for (const q of [`${T}.nobody`, `${T}.dist`, `${T}.District`, `${T}.`, `${T}.%25`, `${T}.${id("district")}`, "HCMOTHER.district", "district"]) assert.deepEqual(await ask(tok.national, `?person=${q}`), [], q);
  assert.deepEqual(await ask(farNational, `?person=${T}.district`), []); assert.ok((await ask(farNational, "?person=HCMOTHER.district")).every((e) => e.person.id === id("district", "HCMOTHER")));
  // Whoever asks, a name gives exactly the lines of that person already in their own list
  for (const u of ["national", "analyst", "state", "district", "partner"]) { const all = await ask(tok[u], "?limit=500"); for (const v of ["national", "state", "district", "district-2", "partner"]) assert.deepEqual(ids(await ask(tok[u], `?person=${T}.${v}&limit=500`)), ids(all.filter((e) => e.person.id === id(v))), `${u} asks for ${v}`); }
  assert.ok((await ask(tok.state, `?person=${T}.district`)).length); assert.deepEqual(await ask(tok.state, `?person=${T}.national`), []); assert.deepEqual(await ask(tok.district, `?person=${T}.state`), []);
  // An account outside their view stays unnamed, even on a report of their own that it opened
  const r = await s.make(tok.state); await s.call(tok.state, "PUT", `/reports/${r.id}/access`, { level: "everyone" }); await s.call(tok.national, "GET", `/reports/${r.id}`);
  assert.ok((await ask(tok.state, `?reportId=${r.id}`)).some((e) => e.person.id === id("national"))); assert.deepEqual(await ask(tok.state, `?person=${T}.national`), []);
  assert.deepEqual(await ask("national", "?person=demo.district"), [], "the simulation has no accounts");
});
test("the service's log names each program that still uses a demo role, once, and never a signed-in one", async (t) => {
  const lines = [], { w, s, me } = await start(t, { log: (...x) => lines.push(x.join(" ")) }), seen = () => lines.filter((l) => l.startsWith("demo role used"));
  await me(await w.token("state")); assert.equal(seen().length, 0);
  await me("state"); await me("district"); assert.equal(seen().length, 1); assert.match(seen()[0], /app none, agent node, from .*127\.0\.0\.1, first at GET \/me$/);
  await s.call("state", "GET", "/reports/r_secret", undefined, { "x-app": "v1\u00e9" }); assert.equal(seen().length, 2); assert.doesNotMatch(seen()[1], /r_secret|state/);
});
test("fixed figures from a dashboard: only for people whose area holds the reader's", async (t) => {
  const s = await setup(); t.after(s.stop);
  const part = { id: "f", title: "From Superset", show: "table", query: {}, internalOnly: false, data: { columns: ["lga", "visits"], rows: [["Belepim", 987654]], readBy: "district" }, source: { system: "superset" } };
  const make = async (who) => { const r = await s.make(who, { sections: [part, { title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" } }] }); await s.call(who, "PUT", `/reports/${r.id}/access`, { level: "shared", with: [{ role: "district", right: "edit" }, { role: "state" }] }); return r; };
  const r = await make("national"), has = (x) => JSON.stringify(x.body).includes("987654");
  assert.equal(r.spec.sections[0].data.readBy.id, "national", "a stamp from the browser is replaced");
  for (const p of ["", "?scoped=1", "/versions/1"]) { const x = await s.call("district", "GET", `/reports/${r.id}${p}`); assert.equal(x.status, 200); assert.ok(!has(x), p); }
  assert.ok(has(await s.call("national", "GET", `/reports/${r.id}?scoped=1`)));
  const opened = (await s.call("district", "GET", `/reports/${r.id}`)).body.report; assert.match(opened.spec.sections[0].hiddenForYou, /own area/);
  assert.equal((await s.call("district", "PUT", `/reports/${r.id}`, { spec: { ...opened.spec, title: "New" }, baseVersion: 1 })).status, 200);
  assert.ok(has(await s.call("national", "GET", `/reports/${r.id}`)), "saving does not lose what was hidden"); assert.ok(!has(await s.call("district", "GET", `/reports/${r.id}`)));
  assert.ok(!has(await s.call("district", "POST", `/reports/${r.id}/copy`, {})));
  await s.call("district", "POST", `/reports/${r.id}/export`, { format: "pdf" }); assert.ok(!JSON.stringify(s.calls).includes("987654"));
  await s.call("national", "POST", "/shares", { reportId: r.id, channel: "email", to: ["district"], format: "pdf" }); assert.ok(!JSON.stringify(s.calls).includes("987654"));
  const d = await make("district"); assert.ok(has(await s.call("state", "GET", `/reports/${d.id}?scoped=1`)), "a state may open an LGA's figures");
  assert.ok(!has(await s.call("state", "POST", `/reports/${d.id}/copy`, { audience: "partner" })));
  assert.equal((await s.call("state", "POST", "/reports", { spec: s.spec({ audience: "partner", sections: [part] }) })).body.error.code, "NOT_PARTNER_SAFE");
  assert.ok(has(await s.call("district", "POST", "/scope", { spec: s.spec({ sections: [part] }) })), "one's own unsaved report keeps them");
});
test("links of signed-in people never say who is reading, and the log's wider averages stay out of their messages", async (t) => {
  const { w, s } = await start(t), d = await w.token("district"), r = await s.make(d);
  s.data.sites = { F1: { at: ["Zemebodor", "Belepim", "Triavizu"], treated: 60 }, F2: { at: ["Zemebodor", "Belepim", "Belozu"], treated: 90 } };
  s.data.issues = [{ state: "Zemebodor", lga: "Belepim", ward: "Triavizu", facility: "F1", cycle: "Cycle 1", issue_theme: "Refusals", issue_place: "F1", issue_finding: "27% (81 of 300); campaign: 2%", issue_next_step: "" }];
  await s.call(d, "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"], format: "pdf" });
  assert.match(s.sent[0].text, /Look first at Triavizu: 60\.0% of its target\. F1: refusals\.\n/); assert.doesNotMatch(s.sent[0].text, /[?&]as=|campaign: 2%|against 2%/);
  assert.doesNotMatch((await s.call(d, "GET", "/inbox")).body.messages[0].link, /as=/);
  const only = await start(t, { signIn: "token" }), e = await only.w.token("state"), q = await only.s.make(e); await only.s.call(e, "POST", "/shares", { reportId: q.id, channel: "email", to: ["me"], format: "pdf" }); assert.doesNotMatch(only.s.sent[0].text + only.s.sent[0].html, /[?&;]as=/);
});
test("role lookups run side by side, never more than ten, and one person can be asked about alone", async () => {
  const users = Array.from({ length: 35 }, (_, n) => ({ id: `u${n}`, username: `p${n}`, enabled: true, attributes: { areas: ["*"], campaigns: ["*"] } })); let busy = 0, top = 0, tokens = 0, refuse = false;
  const f = async (u) => {
    if (u.endsWith("/token")) { tokens++; return Response.json({ access_token: "svc", expires_in: 300 }); }
    if (refuse) { refuse = false; return Response.json({}, { status: 401 }); }
    if (u.includes("role-mappings")) { top = Math.max(top, ++busy); await new Promise((ok) => setTimeout(ok, 5)); busy--; return Response.json([{ name: "national" }]); }
    const id = /users\/([^/?]+)$/.exec(u)?.[1]; if (id) { const x = users.find((y) => y.id === id); return Response.json(x ?? {}, { status: x ? 200 : 404 }); }
    return Response.json(users);
  };
  const people = keycloakPeople({ client: { client: "share", issuers: [{ ...issuers[0], clientSecret: "x" }] }, fetch: f });
  assert.deepEqual((await people("HCMDEMO")).map((p) => p.username), users.map((u) => u.username)); assert.equal(top, 10);
  assert.equal((await people.one("HCMDEMO", "u3")).username, "p3"); assert.equal(await people.one("HCMDEMO", "gone"), null); assert.equal(tokens, 1);
  users[3].enabled = false; assert.equal(await people.one("HCMDEMO", "u3"), null);
  refuse = true; assert.equal((await people.one("HCMDEMO", "u4")).username, "p4"); assert.equal(tokens, 2, "a refused token is replaced once");
});
test("a reader is asked about just before their message, even when the list still names them", async (t) => {
  const { w, s } = await start(t), d = await w.token("district"), r = await s.make(d), list = w.people, one = list.one;
  await s.call(d, "POST", "/schedules", { reportId: r.id, when: WHEN, channel: "email", to: ["me", "supervisor"], format: "pdf" });
  w.people.one = async (...a) => { const p = await one(...a); return p?.username === "supervisor" ? { ...p, areas: [] } : p; };
  await s.goto("2026-12-23T06:00:05Z"); assert.deepEqual(s.sent.map((m) => m.to), ["district@example.org"]);
  const run = (await s.call(d, "GET", "/schedules")).body.schedules[0].lastRun; assert.equal(run.deliveries.find((x) => x.status === "skipped")?.to.role ?? "supervisor", "supervisor"); assert.equal(run.status, "sent");
});
test("Keycloak away for all four tries: nothing is sent, the owner is told once, and the schedule goes on", async (t) => {
  const { w, s } = await start(t), d = await w.token("district"), r = await s.make(d);
  await s.call(d, "POST", "/schedules", { reportId: r.id, when: WHEN, channel: "email", to: ["me"], format: "pdf" });
  w.downForOne = true; // the list is fresh, but nobody can be confirmed
  for (const at of ["06:00:05", "06:01:10", "06:06:15", "06:21:20", "06:40:00"]) await s.goto(`2026-12-22T${at}Z`);
  w.downForOne = false; assert.equal(s.sent.length, 0);
  const told = (await s.call(d, "GET", "/inbox")).body.messages.filter((m) => /was not sent/.test(m.subject)); assert.equal(told.length, 1); assert.match(told[0].text, /could not be checked.*run again/);
  const { lastRun } = (await s.call(d, "GET", "/schedules")).body.schedules[0]; assert.deepEqual([lastRun.status, lastRun.attempts], ["failed", 4]);
  await s.goto("2026-12-23T06:00:05Z"); assert.equal(s.sent.length, 1);
});
test("a signed-in person's numbers are asked for with their own token, never a demo role; it is kept nowhere", async (t) => {
  const { w, s } = await start(t), d = await w.token("district"), r = await s.make(d); s.data.asked.length = 0;
  await s.call(d, "POST", "/scope", { spec: s.spec() }); await s.call(d, "POST", "/shares", { reportId: r.id, channel: "email", to: ["me"], format: "pdf" });
  assert.ok(s.data.asked.length); assert.ok(s.data.asked.every((a) => a.token === `Bearer ${d.token}` && !a.role && a.url.startsWith(`${process.env.DATA_URL ?? "http://127.0.0.1:8535"}/`)));
  const sig = d.token.split(".")[2]; for (const f of readdirSync(s.dir).filter((f) => f.startsWith("t.db"))) assert.ok(!readFileSync(join(s.dir, f)).includes(sig), f); assert.ok(!JSON.stringify((await s.call(d, "GET", "/me")).body).includes(sig));
  // Someone who isn't here has no token: nothing is asked for them, anywhere, and they get a link.
  s.data.asked.length = s.sent.length = s.calls.length = 0; const seen = (await s.call(d, "POST", "/preview", { reportId: r.id, channel: "email", to: ["me", "supervisor"] })).body.preview; assert.equal(seen.linksOnly.count, 1); assert.match(seen.linksOnly.text, /^Field supervisor.* gets a link, without figures or a file\. They sign in/);
  const x = (await s.call(d, "POST", "/shares", { reportId: r.id, channel: "email", to: ["me", "supervisor"], format: "pdf" })).body.share, m = s.sent.find((y) => y.to === "supervisor@example.org"); assert.deepEqual([x.status, x.gotLink.length, x.withoutFile.length, x.canTryAgain, s.sent.length, s.calls.length], ["sent", 1, 0, false, 2, 1]); assert.match(x.summary, /^Sent\. Field supervisor.* got a link/);
  assert.equal(m.attachment, null); assert.match(m.text, /District data officer.* shared a report with you\. Sign in to see the figures for your area\./); assert.match(m.text, /\/r\//); assert.doesNotMatch(m.text.replace(/https?:\S+/g, ""), /%|\d,\d{3}| of \d/); assert.doesNotMatch(m.text, /Data up to/);
  assert.ok(s.data.asked.every((a) => a.token === `Bearer ${d.token}` && a.url.startsWith(`${process.env.DATA_URL ?? "http://127.0.0.1:8535"}/`))); assert.equal((await s.call(await w.token("supervisor"), "GET", "/inbox")).body.messages[0].figures, null);
  assert.deepEqual((await s.call(d, "GET", `/people?reportId=${r.id}&for=send`)).body.people.map((p) => p.gets).filter((g) => g !== "link"), []); assert.ok((await s.call(d, "GET", `/people?reportId=${r.id}&for=schedule`)).body.people.every((p) => p.gets === "report"));
});

const pair = generateKeyPairSync("ed25519"), maker = ticketMaker({ pem: pair.privateKey.export({ type: "pkcs8", format: "pem" }), kid: "share-1" });
test("a scheduled run asks for each absent reader with their own signed ticket; a request never makes one", async (t) => {
  let made = 0; const { w, s } = await start(t, { tickets: (...a) => { made++; return maker(...a); } }), st = await w.token("state"), r = await s.make(st);
  const plan = (await s.call(st, "POST", "/schedules", { reportId: r.id, when: WHEN, channel: "email", to: ["district", "district-2"], format: "pdf" })).body.schedule; await s.call(st, "POST", "/shares", { reportId: r.id, channel: "email", to: ["district"], format: "pdf" }); await s.call(st, "POST", `/schedules/${plan.id}/test`, { to: "everyone" });
  assert.equal(made, 0, "sending now and trying out are requests"); s.sent.length = s.calls.length = s.data.asked.length = 0; await s.fresh(); await s.goto("2026-12-23T06:00:05Z");
  assert.deepEqual(s.sent.map((m) => m.to), ["district@example.org", "district-2@example.org"]); assert.ok(made > 0);
  assert.ok(s.data.asked.every((a) => a.url.startsWith(`${process.env.DATA_URL ?? "http://127.0.0.1:8535"}/`) && a.token?.startsWith("Acting ") && !a.role), "never the open service, never a demo role");
  const seen = new Set(); for (const a of s.data.asked) {
    const [h, c, sig] = a.token.slice(7).split("."), read = (x) => JSON.parse(Buffer.from(x, "base64url")), claims = read(c); assert.ok(checkSignature(null, Buffer.from(`${h}.${c}`), pair.publicKey, Buffer.from(sig, "base64url"))); seen.add(claims.sub);
    assert.deepEqual(read(h), { alg: "EdDSA", typ: "acting+jwt", kid: "share-1" }); assert.deepEqual(Object.keys(claims).sort(), ["areas", "aud", "campaigns", "exp", "iat", "iss", "jti", "role", "run", "sub", "tenant"]); assert.ok(claims.exp - claims.iat <= 120); assert.equal(claims.run, `schedule:${plan.id}`);
    assert.deepEqual([claims.role, claims.areas, claims.campaigns], { "HCMDEMO.state": ["state", ["Zemebodor"], ["*"]], "HCMDEMO.district": ["district", ["Zemebodor/Belepim"], ["*"]], "HCMDEMO.district-2": ["district", ["Zemebodor/Kelodor"], ["*"]] }[claims.sub]);
    if (claims.sub === "HCMDEMO.district") assert.ok(!a.body?.includes("Kelodor")); if (claims.sub === "HCMDEMO.district-2") assert.ok(!a.body?.includes("Belepim"));
  }
  assert.equal(seen.size, 3); assert.deepEqual(s.calls.map((c) => c.who.username), ["district", "district-2"]); // the files too, each in the reader's name
  const any = s.data.asked[0].token.split(".")[2]; for (const f of readdirSync(s.dir).filter((f) => f.startsWith("t.db"))) assert.ok(!readFileSync(join(s.dir, f)).includes(any)); s.data.asked.length = 0; await s.call(["state"], "GET", "/options"); assert.ok(s.data.asked.every((a) => a.role === "state"));
});
test("a demo person's schedule gets no ticket", async (t) => {
  let made = 0; const { s } = await start(t, { tickets: () => { made++; return "x.y.z"; } }), r = await s.make("district"); await s.call("district", "POST", "/schedules", { reportId: r.id, when: WHEN, channel: "email", to: ["me", "supervisor"], format: "pdf" });
  await s.goto("2026-12-22T06:00:05Z"); assert.equal(s.sent.length, 2); assert.equal(made, 0);
});
test("the bridge writes its activity here once, with its own key, marked as its own", async (t) => {
  const { w, s } = await start(t, { bridgeKey: join(tmpdir(), `bridge-${process.pid}.key`) }), key = "k".repeat(43); writeFileSync(join(tmpdir(), `bridge-${process.pid}.key`), key, { mode: 0o600 }); t.after(() => rmSync(join(tmpdir(), `bridge-${process.pid}.key`)));
  const e = { id: "00000000-0000-4000-8000-000000000002", at: "2026-12-22T04:44:42.897Z", tenant: "HCMDEMO", person: "HCMDEMO.district", role: "district", simulated: true, action: "draft from Superset", outcome: "done", report: "Field dashboard", format: null, detail: { dashboard: 6 } };
  const put = async (x = {}, h = { authorization: `Service ${key}` }) => s.call(null, "POST", "/audit/entries", { ...e, ...x }, h), list = async (who) => (await s.call(who, "GET", "/audit?action=bridge")).body.entries;
  assert.equal((await put({}, {})).status, 401); assert.equal((await put({}, { authorization: "Service wrong" })).status, 401); assert.equal((await put({}, { "x-demo-role": "national" })).status, 401); assert.equal((await put()).status, 201); assert.deepEqual([(await put()).status, (await put()).body.alreadyHere], [200, true]);
  for (const x of [{ extra: 1 }, { action: "report.share" }, { action: "toString" }, { outcome: "failed" }, { report: "x".repeat(301) }, { detail: { a: {} } }, { role: "king" }, { tenant: "OTHER" }, { id: "1" }, { at: "2099-01-01T00:00:00Z" }, { person: null }]) assert.equal((await put({ id: "another-id-1", ...x })).status, 422, JSON.stringify(x));
  assert.equal((await put({ id: "a-stranger-1", tenant: null, person: "stranger", role: null, simulated: null, outcome: "refused", report: null, detail: { code: "unknown_person" } })).status, 201);
  assert.equal((await put({ id: "signed-in-1", simulated: false, action: "file from draft", format: "pdf" })).status, 201);
  const all = await list("national"); assert.equal(all.length, 2); assert.ok(all.every((x) => x.source === "bridge" && x.action.startsWith("bridge.") && /written by the bridge/.test(x.plain))); assert.equal(all[1].person.id, "district");
  assert.deepEqual([(await list("district")).length, (await list("state")).length, (await list("supervisor")).length], [1, 1, 0]); const d = await list(await w.token("district")); assert.deepEqual(d.map((x) => [x.person.id, x.detail.format]), [["HCMDEMO:HCMDEMO-district-sub", "pdf"]]);
  assert.ok(!fromHere({ remoteAddress: "203.0.113.9", localAddress: "127.0.0.1" }) && fromHere({ remoteAddress: "::ffff:127.0.0.1", localAddress: "127.0.0.1" }));
});
test("the AI chat writes what it allowed and refused, with its own key; the bridge can say translate", async (t) => {
  const f = (n) => join(tmpdir(), `${n}-${process.pid}.key`), keys = { bridge: "b".repeat(43), chat: "c".repeat(43) }; for (const [n, k] of Object.entries(keys)) writeFileSync(f(`x${n}`), k, { mode: 0o600 }); t.after(() => ["xbridge", "xchat"].forEach((n) => rmSync(f(n))));
  const { s } = await start(t, { bridgeKey: f("xbridge"), chatKey: f("xchat") }), e = { id: "chat-entry-0001", at: "2026-12-22T04:44:42.897Z", tenant: "HCMDEMO", person: "HCMDEMO.district", role: "district", simulated: true, action: "share from chat", outcome: "refused", report: null, format: null, detail: { policy: "share.partner", to: "partner", channel: "email", reason: "Internal report." } };
  const put = async (x = {}, k = "chat") => (await s.call(null, "POST", "/audit/entries", { ...e, ...x }, { authorization: `Service ${keys[k]}` })).status;
  assert.deepEqual([await put(), await put()], [201, 200]); assert.deepEqual([await put({ id: "chat-entry-0002", action: "translate" }), await put({ id: "chat-entry-0003", action: "file from draft" }), await put({ id: "chat-entry-0004", detail: { question: "x" } }), await put({ id: "chat-entry-0005" }, "bridge")], [422, 422, 422, 422]);
  const [x] = (await s.call("national", "GET", "/audit?action=chat")).body.entries; assert.deepEqual([x.source, x.action, x.outcome, x.person.id], ["chat", "chat.share", "refused", "district"]); assert.match(x.plain, /tried: asked in the AI chat to share.*written by the AI chat/);
  assert.equal(await put({ id: "chat-entry-0006", outcome: "done", action: "save from chat" }), 201);
  assert.equal(await put({ id: "translate-0001", action: "translate", outcome: "done", detail: { from: "report", to: "superset" } }, "bridge"), 201); assert.equal(await put({ id: "translate-0002", action: "Translate", detail: {} }, "bridge"), 422);
  const [y] = (await s.call("national", "GET", "/audit?action=bridge.translate")).body.entries; assert.deepEqual([y.action, y.detail.from, y.detail.to], ["bridge.translate", "report", "superset"]);
});
test("a schedule for other people starts the next day, and so does every change that would be a click", async (t) => {
  const { w, s } = await start(t, { tickets: maker }), st = await w.token("state"), r = await s.make(st), at = (time, x = {}) => ({ type: "daily", time, ...x }), make = async (b) => (await s.call(st, "POST", "/schedules", { reportId: r.id, when: at("07:00"), channel: "email", to: ["me", "district"], format: "pdf", ...b })).body, patch = async (id, b) => (await s.call(st, "PATCH", `/schedules/${id}`, b)).body.schedule;
  const a = (await make()).schedule; assert.equal(a.nextRunAt, "2026-12-23T06:00:00.000Z"); assert.match(a.startNote, /^The next one goes out on 23 December 2026 at 07:00\. A schedule for other people starts on the day after/);
  const mine = (await make({ to: ["me"] })).schedule; assert.deepEqual([mine.nextRunAt, mine.startNote], ["2026-12-22T06:00:00.000Z", null]);
  assert.equal((await make({ when: at("07:00", { endsOn: "2026-12-22" }) })).error.code, "STARTS_TOMORROW");
  const far = (await make({ timezone: "Pacific/Pago_Pago", when: at("18:30") })).schedule; assert.ok(far.nextRunAt >= "2026-12-22T23:00:00Z", "a far time zone doesn't bring tomorrow closer");
  assert.equal((await patch(a.id, { name: "Other" })).nextRunAt, a.nextRunAt, "another change doesn't shorten the wait");
  await s.fresh(); await s.goto("2026-12-23T06:00:05Z"); const n = s.sent.length; assert.ok(n >= 2); await s.goto("2026-12-23T07:00:00Z");
  const same = await patch(a.id, { when: at("07:00"), note: "Hello", format: "docx" }); assert.deepEqual([same.nextRunAt, same.startNote], ["2026-12-24T06:00:00.000Z", null], "sending the same form again is no change");
  assert.equal((await patch(a.id, { when: at("08:30") })).nextRunAt, "2026-12-24T07:30:00.000Z", "a new time today would be a click");
  await s.goto("2026-12-24T07:30:05Z"); await s.goto("2026-12-25T05:00:00Z"); const more = await patch(a.id, { to: ["me", "district", "district-2"] }); assert.equal(more.nextRunAt, "2026-12-25T07:30:00.000Z", "the others don't miss today's"); assert.match(more.startNote, /^People you just added get their first one on 26 December 2026 at 08:30\. Everyone else/);
  s.sent.length = 0; await patch(a.id, { name: "Again" }); await s.goto("2026-12-25T07:30:05Z"); const got = () => s.sent.map((m) => m.to); assert.ok(got().includes("district@example.org") && !got().includes("district-2@example.org"), String(got()));
  s.sent.length = 0; await s.goto("2026-12-26T07:30:05Z"); assert.ok(got().includes("district-2@example.org"), String(got()));
  const only = await patch(mine.id, { to: ["district"] }); assert.ok(only.nextRunAt >= "2026-12-27", "a list with only new people waits as a whole"); await s.goto("2026-12-27T05:00:00Z"); await patch(a.id, { active: false }); assert.equal((await patch(a.id, { active: true })).nextRunAt, "2026-12-28T07:30:00.000Z"); assert.equal((await patch(a.id, { to: ["me"] })).nextRunAt, "2026-12-27T07:30:00.000Z");
  const c = (await s.call(st, "POST", "/schedules/check", { reportId: r.id, when: at("07:00"), to: ["district"] })).body; assert.match(JSON.stringify(c), /goes out on 28 December/);
  const demo = await s.make("state"); assert.equal((await s.call("state", "POST", "/schedules", { reportId: demo.id, when: at("07:00"), channel: "email", to: ["district"] })).body.schedule.nextRunAt, "2026-12-27T06:00:00.000Z");
});
test("signed in, a sending planned once reaches other people on the next day at the earliest, and is refused rather than moved", async (t) => {
  const { w, s } = await start(t, { tickets: maker }), st = await w.token("state"), r = await s.make(st), once = (date, time = "10:00") => ({ type: "once", date, time }), make = async (b) => (await s.call(st, "POST", "/schedules", { reportId: r.id, channel: "email", to: ["me", "district"], formats: ["pdf", "docx"], ...b })).body, patch = async (id, b) => (await s.call(st, "PATCH", `/schedules/${id}`, b)).body;
  assert.equal((await make({ when: once("2026-12-22") })).error.code, "STARTS_TOMORROW"); assert.equal((await s.call(st, "POST", "/schedules/check", { reportId: r.id, when: once("2026-12-22"), to: ["district"] })).body.error.code, "STARTS_TOMORROW");
  const mine = (await make({ when: once("2026-12-22"), to: ["me"] })).schedule; assert.equal(mine.nextRunAt, "2026-12-22T09:00:00.000Z"); assert.equal((await patch(mine.id, { to: ["me", "district"] })).error.code, "STARTS_TOMORROW"); assert.equal((await patch(mine.id, { to: ["district"] })).error.code, "STARTS_TOMORROW");
  const a = (await make({ when: once("2026-12-23") })).schedule; assert.deepEqual([a.nextRunAt, a.startNote], ["2026-12-23T09:00:00.000Z", null]); assert.equal((await patch(a.id, { when: once("2026-12-22") })).error.code, "STARTS_TOMORROW"); assert.equal((await patch(a.id, { name: "x" })).schedule.nextRunAt, a.nextRunAt);
  const d = (await make({ when: once("2026-12-22"), active: false })).schedule; assert.equal(d.status, "paused"); assert.equal((await patch(d.id, { active: true })).error.code, "STARTS_TOMORROW");
  await s.goto("2026-12-23T09:00:05Z"); assert.equal(s.sent.filter((m) => m.to === "district@example.org").length, 1); await s.goto("2026-12-24T09:00:05Z"); assert.equal(s.sent.filter((m) => m.to === "district@example.org").length, 1);
});

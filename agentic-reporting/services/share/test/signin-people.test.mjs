// Signed-in people: their list from Keycloak, their names on screens, and who sees whose activity.
import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../policy.mjs";
import { keycloakPeople } from "../signin.mjs";
import { issuers, start, WHEN } from "./signin-world.mjs";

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

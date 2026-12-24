// Sending for signed-in people: rights asked again just before, signed tickets, and no kept tokens.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify as checkSignature } from "node:crypto";
import { ticketMaker } from "../tickets.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { start, WHEN } from "./signin-world.mjs";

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

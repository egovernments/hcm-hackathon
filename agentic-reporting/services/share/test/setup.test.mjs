// An access administrator sets reports up and sees no figure anywhere.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createVerifier } from "../../../platform/identity/lib/node/index.mjs";
import { POLICY_FILE } from "../../../platform/access/lib/policy.mjs";
import { ticketMaker } from "../tickets.mjs";
import { setupRights, useFiles } from "../rules.mjs";
import { setup } from "./helpers.mjs";
const { SignJWT, exportJWK, generateKeyPair } = createRequire(new URL("../../../platform/identity/lib/node/index.mjs", import.meta.url))("jose");
const here = Boolean(await import("../../../platform/access/lib/setup.mjs").catch(() => null)) && /setup_without_figures/.test(readFileSync(POLICY_FILE, "utf8")), only = { skip: !here && "the access policy doesn't have this action yet" };

const good = await generateKeyPair("RS256"), T = "HCMDEMO", ISS = `http://sign-in.test/realms/${T}`;
const keys = createServer(async (_, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ keys: [{ ...(await exportJWK(good.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] })); }); await new Promise((ok) => keys.listen(0, "127.0.0.1", ok)); keys.unref();
const verify = createVerifier({ issuers: [{ tenant: T, dataTenant: "ng.state", issuer: ISS, jwksUri: `http://127.0.0.1:${keys.address().port}/` }], audience: "share" });
const maker = ticketMaker({ pem: generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }), kid: "t1" });
const PEOPLE = { national: ["*"], state: ["Zemebodor"], district: ["Zemebodor/Belepim"], supervisor: ["Zemebodor/Belepim/Triavizu"], partner: ["Zemebodor"], analyst: ["Zemebodor"], admin: [] };
async function start(t, over = {}) {
  const now = Object.entries(PEOPLE).map(([username, areas]) => ({ tenant: T, dataTenant: "ng.state", sub: `${username}-sub`, username, email: `${username}@example.org`, roles: [username], areas, campaigns: ["*"] })), w = { now, down: false, of: (u) => now.find((p) => p.username === u) };
  const people = async () => { if (w.down) throw new Error("down"); return structuredClone(now); }; people.one = async (_, sub) => { if (w.down) throw new Error("down"); return structuredClone(now.find((p) => p.sub === sub) ?? null); };
  w.token = async (u) => { const p = w.of(u), at = Math.floor(Date.now() / 1000); return { token: await new SignJWT({ typ: "Bearer", preferred_username: u, email: p.email, realm_access: { roles: p.roles }, tenant: T, areas: p.areas, campaigns: p.campaigns }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISS).setSubject(p.sub).setAudience(["share"]).setIssuedAt(at).setExpirationTime(at + 600).sign(good.privateKey) }; };
  const calls = [], s = await setup({ signIn: "both", verify, people, tickets: maker, render: async (r) => { calls.push(structuredClone({ format: r.format, role: r.who.role, spec: r.spec })); return { bytes: Buffer.from("%PDF"), type: "application/pdf" }; }, ...over }); t.after(s.stop);
  s.app.store.syncOfficial("daily", s.spec({ title: "Daily progress", campaign: "{{campaign}}" }), [{ key: "campaign", label: "Campaign", type: "campaign", required: true, default: "" }], { catalogueKey: "daily" }, T);
  s.app.store.syncOfficial("forpartners", s.spec({ title: "Partner summary", audience: "partner", campaign: "{{campaign}}" }), [], { catalogueKey: "forpartners" }, T);
  const cat = s.app.lens.catalogue(); cat.reports = [...(cat.reports ?? []).filter((r) => !["daily", "forpartners"].includes(r.key)), ...["daily", "forpartners"].map((key) => ({ key, title: key === "daily" ? "Daily progress" : "Partner summary", for: ["state"], sections: [{ title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" } }] }))]; s.app.lens.catalogue = () => cat;
  const goto = async (iso) => { s.time.at = new Date(iso); await s.app.engine.tick(); await s.app.setup.tick(); }, ad = await w.token("admin");
  const plan = (b = {}) => s.call(ad, "POST", "/setup/schedules", { report: "daily", campaign: "SMC 2026", to: ["district", "supervisor"], when: { type: "daily", time: "07:00" }, formats: ["pdf", "docx"], ...b });
  return { s, w, ad, goto, plan, calls, list: async () => (await s.call(ad, "GET", "/setup/schedules")).body.schedules, app: s.app };
}
const FIGURE = /\b(100|200|75|80)\b%?|Belepim|Triavizu|Zemebodor|@|records|\/r\//i;

test("each reader gets their own report, asked for in their own name; the administrator reads back only the plan", only, async (t) => {
  const { s, goto, plan, list, calls } = await start(t), a = await plan(); assert.equal(a.status, 201, JSON.stringify(a.body)); const p = a.body.schedule; assert.deepEqual([p.status, p.nextRunAt, p.plain.slice(0, 18)], ["planned", "2026-12-23T06:00:00.000Z", "Every day at 07:00"]);
  s.data.asked.length = 0; await goto("2026-12-22T06:00:05Z"); assert.equal(s.sent.length, 0, "tomorrow at the earliest"); assert.equal(s.data.asked.length, 0); await goto("2026-12-23T06:00:05Z");
  assert.deepEqual(s.sent.map((m) => m.to).sort(), ["district@example.org", "supervisor@example.org"]); for (const m of s.sent) { assert.equal(m.attachment.files.length, 2); assert.match(m.text, /your access administrator set it up/); assert.match(m.text, /\/r\/t_daily_HCMDEMO\?campaign=smc-2026/); }
  assert.match(s.sent.find((m) => m.to.startsWith("district")).text, /200 visits/); assert.match(s.sent.find((m) => m.to.startsWith("supervisor")).text, /100 visits/); assert.ok(calls.filter((c) => c.role === "supervisor").every((c) => JSON.stringify(c.spec).includes("Triavizu")));
  const who = new Set(s.data.asked.map((q) => { const h = q.token ?? ""; assert.match(h, /^Acting /); return JSON.parse(Buffer.from(h.slice(7).split(".")[1], "base64url")).sub; })); assert.deepEqual([...who].sort(), ["HCMDEMO.district", "HCMDEMO.supervisor"], "never the administrator's name, and nobody else's");
  const early = await list(); assert.equal(early[0].lastRun.status, "under_way"); await goto("2026-12-23T06:46:00Z"); const l = await list(); assert.deepEqual(l[0].lastRun, { plannedFor: "2026-12-23T06:00:00.000Z", status: "done", plain: "It ran." });
  const { id, ...rest } = l[0]; assert.doesNotMatch(JSON.stringify(rest), FIGURE); assert.deepEqual(Object.keys(l[0]).sort(), ["active", "campaign", "finished", "formats", "id", "lastRun", "nextRunAt", "nextRuns", "plain", "report", "status", "timezone", "to", "when"]);
});
test("the run keeps no headline, no reason, no count and no duration, not even as an empty field", only, async (t) => {
  const { s, goto, plan } = await start(t); await plan(); await goto("2026-12-23T06:00:05Z"); assert.equal(s.sent.length, 2);
  assert.deepEqual(s.app.db.all("PRAGMA table_info(setup_runs)").map((c) => c.name), ["id", "setup_id", "slot", "plan", "open", "outcome", "attempts", "retry_at"]); assert.equal(s.app.db.get("SELECT count(*) AS n FROM runs").n, 0); assert.equal(s.app.db.get("SELECT count(*) AS n FROM schedules").n, 0);
  for (const r of s.app.db.all("SELECT * FROM setup_runs")) assert.doesNotMatch(JSON.stringify({ ...r, id: "", setup_id: "" }), FIGURE); for (const r of s.app.db.all("SELECT * FROM audit WHERE action LIKE 'setup.%'")) assert.doesNotMatch(r.detail, FIGURE);
  assert.equal(s.app.db.get("SELECT count(*) AS n FROM messages WHERE to_key LIKE '%admin%'").n, 0); assert.equal(s.app.db.get("SELECT count(*) AS n FROM audit WHERE action = 'template.use'").n, 0);
});
test("readers with data, without data and without a place in it give the same answer at every moment", only, async (t) => {
  const { s, goto, plan, list } = await start(t); let quiet = false; s.data.arrived = () => quiet ? {} : { "2026-08-30": 9, "2026-08-31": 9 };
  const at = ["2026-12-23T06:00:05Z", "2026-12-23T06:20:00Z", "2026-12-23T06:46:00Z", "2026-12-23T09:00:00Z", "2026-12-23T21:30:00Z", "2026-12-23T23:30:00Z"], see = async () => { const o = []; for (const x of at) { await goto(x); o.push((await list()).map(({ id, ...y }) => y)); } return o; };
  await plan({ to: ["supervisor"] }); const full = await see(), n = s.sent.length; assert.equal(n, 1); const b = await start(t); b.s.data.arrived = () => ({}); await b.plan({ to: ["supervisor"] }); const none = []; for (const x of at) { await b.goto(x); none.push((await b.list()).map(({ id, ...y }) => y)); }
  assert.deepEqual(none, full); assert.ok(b.s.sent.length <= 1); if (b.s.sent.length) { assert.equal(b.s.sent[0].attachment, null); assert.match(b.s.sent[0].text, /No records/); }
  const c = await start(t); c.w.now.splice(c.w.now.findIndex((p) => p.username === "supervisor"), 1); await c.plan({ to: ["supervisor"] }); const nobody = []; for (const x of at) { await c.goto(x); nobody.push((await c.list()).map(({ id, ...y }) => y)); } assert.deepEqual(nobody, full, "nor whether anybody has that role");
});
test("the administrator gets in nowhere else, and nobody else gets in here", only, async (t) => {
  const { s, w, ad, plan } = await start(t), id = (await plan()).body.schedule.id;
  for (const [m, p] of [["GET", "/me"], ["GET", "/options"], ["GET", "/areas"], ["GET", "/reports"], ["GET", "/templates"], ["GET", "/templates/t_daily_HCMDEMO"], ["GET", "/schedules"], ["GET", "/shares"], ["GET", "/inbox"], ["GET", "/audit"], ["GET", "/people"], ["GET", "/metrics"], ["POST", "/preview"], ["POST", "/shares"], ["POST", "/schedules"], ["POST", "/export"], ["POST", "/scope"], ["POST", "/templates/t_daily_HCMDEMO/use"], [`POST`, `/schedules/${id}/test`]]) {
    const x = await s.call(ad, m, p, m === "POST" ? {} : undefined); assert.deepEqual([x.status, x.body.error.code], [403, "NO_REPORTS"], `${m} ${p}`); }
  for (const p of ["/setup", "/setup/preview", `/setup/schedules/${id}/test`, `/setup/schedules/${id}/runs`, "/setup/options/x"]) assert.equal((await s.call(ad, "GET", p)).status, 404, p); assert.equal((await s.call(ad, "POST", `/setup/schedules/${id}/test`, {})).status, 404);
  for (const u of ["national", "state", "district", "supervisor", "partner", "analyst"]) for (const [m, p] of [["GET", "/setup/options"], ["GET", "/setup/schedules"], ["POST", "/setup/schedules"], ["GET", `/setup/schedules/${id}`], ["DELETE", `/setup/schedules/${id}`]]) assert.equal((await s.call(await w.token(u), m, p, m === "POST" ? {} : undefined)).status, 403, `${u} ${p}`);
  assert.equal((await s.call("national", "GET", "/setup/options")).status, 401, "a demo role is no sign-in"); assert.equal((await s.call(null, "GET", "/setup/options")).status, 401);
  assert.deepEqual((await s.call(await w.token("national"), "GET", "/schedules")).body.schedules, []);
  w.now.push({ ...w.of("admin"), sub: "admin2-sub", username: "admin2", email: "admin2@example.org" }); const other = await w.token("admin2"); assert.deepEqual((await s.call(other, "GET", "/setup/schedules")).body.schedules, []); assert.equal((await s.call(other, "PATCH", `/setup/schedules/${id}`, { active: false })).status, 404);
});
test("what may be offered, and what is refused", only, async (t) => {
  const { s, ad, plan } = await start(t); s.data.asked.length = 0; const o = (await s.call(ad, "GET", "/setup/options")).body; assert.equal(s.data.asked.length, 0, "the data service isn't asked");
  assert.deepEqual(o.reports.map((r) => [r.key, r.title, r.parts[0].title]), [["daily", "Daily progress", "Visits"]]); assert.deepEqual(o.sendTo.map((x) => x.role).sort(), ["analyst", "district", "national", "state", "supervisor"]); assert.equal(o.conditions, false); assert.ok(o.campaigns.some((c) => c.label === "SMC 2026"));
  const code = async (b) => (await plan(b)).body.error?.code;
  for (const [b, c] of [[{ to: ["partner"] }, "WHO"], [{ to: ["admin"] }, "WHO"], [{ to: ["me"] }, "WHO"], [{ to: [] }, "WHO"], [{ to: ["someone@example.org"] }, "WHO"], [{ to: ["HCMDEMO:district-sub"] }, "WHO"], [{ to: undefined }, "WHO"], [{ report: "forpartners" }, "REPORT"], [{ report: "nothing" }, "REPORT"], [{ campaign: "Other" }, "CAMPAIGN"],
    [{ when: { type: "condition", time: "07:00", condition: { measure: "tasks", per: "ward", op: "above", value: 1 } } }, "NO_CONDITIONS"], [{ when: { type: "daily", time: "07:00", condition: {} } }, "NO_CONDITIONS"], [{ when: { type: "daily", time: "07:00", ifNoNewData: "short_note" } }, "WHEN"], [{ note: "Hello" }, "NOT_HERE"], [{ title: "x" }, "NOT_HERE"], [{ channel: "sms" }, "NOT_HERE"], [{ formats: ["csv"] }, "FORMAT"], [{ formats: ["pptx"] }, "FORMAT"],
    [{ when: { type: "once", date: "2026-12-22", time: "20:00" } }, "STARTS_TOMORROW"], [{ when: { type: "once", date: "2026-12-21", time: "20:00" } }, "PASSED"], [{ when: { type: "daily", time: "25:00" } }, "TIME"]]) assert.equal(await code(b), c, JSON.stringify(b));
  for (const when of [{ type: "once", date: "2026-12-22", time: "20:00" }, { type: "daily", time: "07:00", endsOn: "2026-12-22" }]) { const e = (await plan({ when })).body.error; assert.equal(e.code, "STARTS_TOMORROW"); assert.doesNotMatch(e.message, /report now/, "nothing can be sent at once from here"); }
  const c = (await s.call(ad, "POST", "/setup/schedules/check", { report: "daily", campaign: "SMC 2026", to: ["district"], when: { type: "once", date: "2026-12-23", time: "10:00", range: { from: "2026-08-30", to: "2026-08-31" } } })).body; assert.equal(c.plain, "Once, on 23 December 2026 at 10:00, Lagos time, about 30 to 31 August 2026"); assert.equal(c.nextRuns.length, 1);
});
test("changing, pausing, drafts, once and removing", only, async (t) => {
  const { s, ad, goto, plan, list } = await start(t), patch = async (id, b) => (await s.call(ad, "PATCH", `/setup/schedules/${id}`, b)).body, a = (await plan()).body.schedule;
  assert.deepEqual([(await patch(a.id, { active: false })).schedule.status, (await patch(a.id, { active: true })).schedule.nextRunAt], ["paused", a.nextRunAt]); const b = (await patch(a.id, { to: ["state"], formats: ["link"], when: { type: "weekly", weekday: "friday", time: "08:00" } })).schedule; assert.deepEqual([b.to[0].role, b.formats, b.nextRunAt], ["state", ["link"], "2026-12-25T07:00:00.000Z"]); assert.equal((await patch(a.id, { to: ["partner"] })).error.code, "WHO"); assert.equal((await patch(a.id, { note: "x" })).error.code, "NOT_HERE");
  await goto("2026-12-25T07:00:05Z"); assert.deepEqual(s.sent.map((m) => [m.to, m.attachment]), [["state@example.org", null]]); await s.call(ad, "DELETE", `/setup/schedules/${a.id}`); assert.deepEqual(await list(), []); s.sent.length = 0;
  const o = (await plan({ active: false, when: { type: "once", date: "2026-12-27", time: "10:00" }, to: ["district"] })).body.schedule; assert.equal(o.status, "paused"); assert.equal((await patch(o.id, { active: true })).schedule.status, "planned"); await goto("2026-12-27T09:00:05Z"); await goto("2026-12-27T09:01:00Z"); await goto("2026-12-28T09:00:05Z"); assert.equal(s.sent.length, 1);
  const x = (await list())[0]; assert.deepEqual([x.status, x.finished, x.nextRunAt], ["done", true, null]); assert.equal((await patch(o.id, { active: true })).error.code, "FINISHED"); assert.equal((await patch(o.id, { active: false })).error.code, "FINISHED");
});
test("delivery problems are not told to whoever set it up; a stop in the middle sends nothing twice", only, async (t) => {
  const { s, goto, plan, list } = await start(t); await plan(); s.mailer.fail = 99; for (const x of ["06:00:05", "06:01:10", "06:06:20", "06:21:30"]) await goto(`2026-12-23T${x}Z`); assert.equal((await list())[0].lastRun.status, "under_way"); await goto("2026-12-23T06:46:00Z"); assert.deepEqual([(await list())[0].lastRun.status, (await list())[0].lastRun.plain], ["done", "It ran."]); assert.equal(s.sent.length, 0); assert.deepEqual(s.app.db.all("SELECT person, outcome FROM audit WHERE action IN ('setup.run', 'setup.delivery') ORDER BY id").map((a) => [a.person, a.outcome]), [[`${T}:admin-sub`, "done"], ["system", "failed"]]);
  s.mailer.fail = 1; await goto("2026-12-24T06:00:05Z"); assert.equal(s.sent.length, 1); await goto("2026-12-24T06:01:10Z"); assert.equal(s.sent.length, 2); assert.equal(new Set(s.sent.map((m) => m.to)).size, 2); await goto("2026-12-24T07:00:00Z"); assert.equal((await list())[0].lastRun.status, "done");
  s.app.db.run("UPDATE messages SET status = 'sending' WHERE status = 'sent'"); s.app.db.run("UPDATE setup_runs SET open = 1, outcome = NULL WHERE slot >= '2026-12-24'"); await goto("2026-12-24T07:01:00Z"); assert.equal(s.sent.length, 2, "found in the inbox, so not sent again");
});
test("without the role the plans stop; without the sign-in service nothing goes out", only, async (t) => {
  const { s, w, goto, plan } = await start(t); await plan(); w.down = true; await goto("2026-12-23T06:00:05Z"); assert.equal(s.sent.length, 0); w.down = false; await goto("2026-12-23T06:01:10Z"); assert.equal(s.sent.length, 2);
  w.of("admin").roles = ["national"]; w.of("admin").areas = ["*"]; await goto("2026-12-24T06:00:05Z"); assert.equal(s.sent.length, 2); assert.deepEqual({ ...s.app.db.get("SELECT active, next_run_at FROM setups") }, { active: 0, next_run_at: null }); assert.equal(s.app.db.get("SELECT count(*) AS n FROM audit WHERE action = 'setup.stop'").n, 1); assert.deepEqual(s.app.db.all("SELECT outcome FROM setup_runs ORDER BY slot").map((r) => r.outcome), ["done", "not_run"]);
});
test("a reader who lost their role gets nothing, and a person of another place gets theirs", only, async (t) => {
  const { s, w, goto, plan } = await start(t); w.now.push({ ...w.of("district"), sub: "d2-sub", username: "d2", email: "d2@example.org", areas: ["Zemebodor/Kelodor"] }); await plan({ to: ["district"] }); w.of("district").roles = ["partner"]; await goto("2026-12-23T06:00:05Z"); assert.deepEqual(s.sent.map((m) => m.to), ["d2@example.org"]); assert.match(s.sent[0].text, /Kelodor/); assert.doesNotMatch(s.sent[0].text, /Belepim/);
});
test("without the action in the policy everything is refused as before", only, async (t) => {
  const { s, ad, goto, plan } = await start(t); await plan(); const text = readFileSync(POLICY_FILE, "utf8"), cut = text.replace(/\n  setup_without_figures:[\s\S]*?(?=\n {0,2}\S)/, ""); assert.notEqual(cut, text); const f = join(s.dir, "policy.yaml"); writeFileSync(f, cut); useFiles({ policy: f, applied: join(s.dir, "none.json") }); t.after(() => useFiles());
  const x = await s.call(ad, "GET", "/setup/options"); assert.deepEqual([x.status, x.body.error.code], [403, "NO_REPORTS"]); assert.equal((await plan()).status, 403); await goto("2026-12-23T06:00:05Z"); assert.equal(s.sent.length, 0); assert.equal(s.app.db.get("SELECT active FROM setups").active, 0); rmSync(f);
});
test("the policy's own words decide who may", only, () => { assert.equal(setupRights(null), null); assert.equal(setupRights({ ok: true, version: "none" }), null); });
// Same words for the administrator with and without records, whatever happens to the mails.
const at = ["06:00:05", "06:01:10", "06:06:20", "06:21:30", "06:46:00", "09:00:00", "21:30:00", "23:30:00"];
async function outcome(t, { data, people = () => {}, fail = 99, to = ["supervisor"] }) { const x = await start(t); if (!data) x.s.data.arrived = () => ({}); people(x.w); await x.plan({ to }); if (typeof fail === "number") x.s.mailer.fail = fail; else fail(x.s); const o = []; for (const h of at) { await x.goto(`2026-12-23T${h}Z`); o.push((await x.list())[0].lastRun?.status); } return { o, sent: x.s.sent.map((m) => m.to) }; }
test("mail server away: same words with and without data", only, async (t) => { const a = await outcome(t, { data: true }), b = await outcome(t, { data: false }); assert.deepEqual(b.o, a.o); });
const bad = (who) => (s) => { const send = s.mailer.send.bind(s.mailer); s.mailer.send = (m) => { if (m.to === who) return Promise.reject(new Error("refused")); return send(m); }; };
test("one bad address: same words with and without data", only, async (t) => { const f = bad("supervisor@example.org"), a = await outcome(t, { data: true, fail: f }), b = await outcome(t, { data: false, fail: f }); assert.deepEqual(b.o, a.o); });
test("a second account with the administrator's own address gets nothing", only, async (t) => { const a = await outcome(t, { data: true, fail: 0, people: (w) => { w.now.push({ ...w.of("district"), sub: "d9-sub", username: "d9", email: ` ${w.of("admin").email.toUpperCase()} ` }); }, to: ["district"] }); assert.equal(a.sent.filter((x) => /admin/i.test(x)).length, 0); });
test("a file that can't be made: same words with and without data", only, async (t) => { const f = (s) => { s.app.engine.tools.attachAll = async () => { throw new Error("too big"); }; }, a = await outcome(t, { data: true, fail: f }), b = await outcome(t, { data: false, fail: f }); assert.deepEqual(a.sent, []); assert.deepEqual(b.o, a.o); });

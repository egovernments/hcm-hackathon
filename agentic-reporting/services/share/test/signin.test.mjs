// Real signatures, made-up issuer: tokens are signed here with a throwaway key and checked by the identity owner's own library.
import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { fromHere } from "../entries.mjs";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { POLICY_FILE, loadPolicy } from "../../../platform/access/lib/policy.mjs";
import { compileShare } from "../../../platform/access/lib/tool-share.mjs";
import { useFiles } from "../rules.mjs";
import { setup } from "./helpers.mjs";
import { forged, ISS, start, WHEN } from "./signin-world.mjs";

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

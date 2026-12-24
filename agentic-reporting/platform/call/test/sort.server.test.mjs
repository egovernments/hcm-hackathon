// The desk that understands questions, as its own process with a real engine behind it. Only the model is played (fake-mind.mjs); the reports and the rights are real.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { call, caller, engine, port, until } from "./world.mjs";

const REPORT = "We have run out of medicine in Belozu."; let door, desk, plain, chat, seen = [];
before(async () => {
  door = await engine(); const p = await port(); chat = createServer((req, res) => { seen.push(req.headers); if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ name: "figures", description: "One figure.", input_schema: { type: "object", properties: { figure: { type: "string" } } } })); } res.writeHead(403, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { code: "NOT_FOR_YOU" } })); }); await new Promise((r) => chat.listen(p, "127.0.0.1", r));
  const env = { CALL_MIND: "on", CALL_TEST_MIND: "./test/fake-mind.mjs" }; [desk, plain] = await Promise.all([call(door, { ...env, CALL_FIGURES: `http://127.0.0.1:${p}` }), call(door, env)]);
});
after(async () => { await desk?.close(); await plain?.close(); chat?.close(); await door?.close(); });
const last = (c) => c.view.said.filter((s) => s.who === "desk").at(-1).text, answered = (c, re) => c.until((v) => re.test(v.said.at(-1).text));

test("a report, then 'what happened to my report?': the real engine's answer, only for the person who sent it, and no second report", async () => {
  const c = await caller(desk.base); await c.phase("listening"); await c.act("say", REPORT); await c.phase("confirming"); await c.act("yes"); await c.phase("passed"); await c.act("say", "What happened to my report?"); await answered(c, /^Your report from Belozu at \d\d:\d\d: "We have run out of medicine in Belozu"/);
  await c.act("hang_up"); await c.phase("over"); assert.equal(c.view.sent.length, 1); assert.equal((await door.stories()).length, 1);
  const other = await caller(desk.base, { person: "supervisor", place: "Zemebodor/Belepim/Triavizu" }); await other.phase("listening"); await other.act("say", "What happened to my report?"); await answered(other, /^I can't find a report that you made/); assert.doesNotMatch(last(other), /Your report|Belozu/); await other.act("hang_up"); await other.phase("over"); assert.equal(other.view.sent.length, 0);
});
test("figures: asked with the caller's own sign-in; refused is said without a number; without the service the desk says that it can't", async () => {
  const c = await caller(desk.base); await c.phase("listening"); await c.act("say", "How many children were treated?"); await answered(c, /can't give that figure for your sign-in/); assert.equal(seen.at(-1)["x-demo-person"], "supervisor-belozu"); assert.equal(seen.at(-1).cookie, undefined); await c.act("hang_up"); await c.phase("over");
  const d = await caller(plain.base); await d.phase("listening"); await d.act("say", "How many children were treated?"); await answered(d, /can't look that up on the phone yet/); await d.act("hang_up"); await d.phase("over"); assert.equal(d.view.sent.length, 0);
});
test("the page says that a model reads along, and no words are taken before it did", async () => {
  const c = await caller(desk.base), r = await fetch(`${desk.base}/api/desk`, { headers: { cookie: c.cookie ?? "" } }); if (r.ok && c.view) { const j = await r.json(); assert.equal(j.reads, "model"); assert.equal(j.talks, true); }
  assert.equal(c.refused, undefined); await c.act("hang_up"); await c.phase("over");
});
test("the forms with figures are made ready when the page opens, once for each person", async () => {
  const count = () => desk.server.out.split('"what":"warmed"').length - 1, before = count(), c = await desk.client().as("district"); for (let i = 0; i < 3; i++) assert.equal((await c.get("/api/desk")).status, 200); await until(() => count() === before + 1); await c.get("/api/desk"); await new Promise((r) => setTimeout(r, 200)); assert.equal(count(), before + 1); assert.doesNotMatch(plain.server.out, /warmed/);
});
test("in a call to somebody no figures are looked up, even where the caller could have them", async () => {
  const c = await desk.client().as("district"), id = door.ring.start("district"); let s; await until(async () => (s = await c.post(`/api/ring/${id}`, { do: "picked_up", key: "tab-one-1234", typing: true, told: "all" })).status === 201); const n = seen.length; let v = null;
  const r = await fetch(`${desk.base}/api/calls/${s.json.call}/stream`, { headers: { cookie: c.cookie } }); (async () => { let rest = ""; try { for await (const b of r.body.pipeThrough(new TextDecoderStream())) { rest += b; const m = rest.split("\n\n"); rest = m.pop(); for (const x of m) if (x.startsWith("data: ")) v = JSON.parse(x.slice(6)); } } catch { /* closed */ } })();
  await until(() => v?.phase === "asking"); await c.post(`/api/calls/${s.json.call}`, { do: "say", text: "How many children are waiting?" }); await until(() => v.said.some((x) => x.who === "caller") && v.said.at(-1).who === "desk" && !v.thinking); assert.ok(!v.said.some((x) => /There are figures/.test(x.text)), JSON.stringify(v.said.slice(-3))); assert.ok(!seen.slice(n).some((h) => h["content-type"])); await c.post(`/api/calls/${s.json.call}`, { do: "hang_up" });
});
test("the model is told the caller's role and the campaign's own day, from the engine", async () => {
  const c = await caller(plain.base); await c.phase("listening"); await new Promise((r) => setTimeout(r, 1500)); /* as long as a greeting takes; the record is fetched meanwhile */ await c.act("say", "Tell me my role in this campaign."); await answered(c, /^[A-Z][\w ]+, 1\. The campaign is SMC 2026\. In the campaign it is now \d+ July/); await c.act("hang_up"); await c.phase("over"); assert.equal(c.view.sent.length, 0);
});
test("switched off while it runs: the fixed rules go on in the same call, nobody is signed out, and back on it answers again", async () => {
  const off = join(plain.state, "mind-off"), c = await caller(plain.base); await c.phase("listening"); writeFileSync(off, "");
  await c.act("say", "Is the road to Belozu open again?"); await c.phase("confirming"); await c.act("no"); await c.phase("listening"); rmSync(off); await c.act("say", "Tell me my role in this campaign."); await answered(c, /The campaign is SMC 2026/); await c.act("hang_up"); await c.phase("over"); assert.deepEqual(c.view.sent.map((x) => x.confirmed), [false]); // what was said and never confirmed still goes out, marked as such
});
test("somebody who is called is told before picking up that a model reads along: without that nothing begins", async () => {
  const c = await desk.client().as("district"), id = door.ring.start("district"), pick = (told) => c.post(`/api/ring/${id}`, { do: "picked_up", key: "tab-one-9999", typing: true, ...(told && { told }) }); const judged = desk.server.out.split('"what":"judged"').length;
  await until(async () => (await pick()).status === 409); assert.equal((await pick()).json.error.code, "told"); assert.deepEqual(door.ring.did, []); assert.equal((await pick(true)).json.error.code, "told", "a page that only spoke of reports once they are passed on"); assert.equal(desk.server.out.split('"what":"judged"').length, judged);
  const s = await pick("all"); assert.equal(s.status, 201); await c.post(`/api/calls/${s.json.call}`, { do: "hang_up" }); await until(() => door.ring.did.includes("ended"));
});
test("no report of their own: the latest from the area is never called theirs", async () => {
  const c = await caller(desk.base, { person: "supervisor", place: "Zemebodor/Belepim/Triavizu" }); await c.phase("listening"); await c.act("say", "What happened to my report?"); await answered(c, /^I can't find a report that you made/); assert.doesNotMatch(last(c), /[Yy]our report/); await c.act("hang_up"); await c.phase("over");
});
test("the log holds no words", () => { for (const s of [desk, plain]) { assert.match(s.server.out, /"what":"judged"/); assert.doesNotMatch(s.server.out, /medicine|treated|report from/); } });
test("the model is made ready with the same tools as in a call, so that nobody waits for a new form", () => { assert.match(plain.server.out, /"what":"ready_for","tools":\["area"\]/); });

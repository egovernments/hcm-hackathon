// An error nobody expected, in one call: only this call ends, its page says so, nothing of the words gets into the log, and everybody else goes on talking.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { fakeDeepgram, loud, silent, tones } from "./fake-deepgram.mjs";
import { makeCalls } from "../lib/calls.mjs";
import { call, caller, client, engine, port, until } from "./world.mjs";

let door, dg, s; const FIXED = tones(mkdtempSync(join(tmpdir(), "call-tones-")), ["flux-tobi-en", "aura-2-harmonia-en"]), LOAD = `--import=${join(import.meta.dirname, "break.mjs")}`, soon = (n) => new Promise((r) => setTimeout(r, n));
const env = () => ({ CALL_LINE: "voice", DEEPGRAM_API_KEY: "made-up", CALL_TEST_DEEPGRAM: dg.url, CALL_FIXED: FIXED, NODE_OPTIONS: LOAD });
before(async () => { door = await engine(); dg = await fakeDeepgram(await port()); s = await call(door, env()); });
after(async () => { rmSync(FIXED, { recursive: true, force: true }); await s?.close(); dg?.close(); await door?.close(); });
function sound(base, line, cookie) {
  const ws = new WebSocket(base.replace("http", "ws") + line.path, { headers: { origin: base, cookie } }), me = { ws, texts: [], ended: 0, shut: false }; ws.on("message", (d, bin) => { if (bin) return; const m = JSON.parse(d); if (m.text) me.texts.push(m.text); if (m.end) { me.ended++; ws.send(JSON.stringify({ played: m.end })); } }); ws.on("close", () => { me.shut = true; }); ws.on("error", () => {});
  me.speak = (n = 5) => { for (let i = 0; i < n; i++) ws.send(loud()); }; me.pause = (n = 5) => { for (let i = 0; i < n; i++) ws.send(silent()); }; return me;
}
async function officer() {
  const id = door.ring.start("district", { step: false }), c = await client(s.base).as("district"), up = await c.post(`/api/ring/${id}`, { do: "picked_up", key: "tab-one-1234", told: "all" }); assert.equal(up.status, 201);
  const path = `/api/calls/${up.json.call}`, me = { act: (what, text) => c.post(path, { do: what, text }), now: async () => (await c.get(`${path}/now?known=`)).json?.now, line: sound(s.base, up.json.line, c.cookie) }; await until(() => me.line.texts.some((t) => /say: understood/.test(t))); await soon(300); return me;
}
async function other() { dg.words = []; const c = await caller(s.base); c.line = sound(s.base, c.started.line, c.cookie); await c.phase("listening"); return c; }

test("hanging up itself breaks, with no answer given: the call ends, the page doesn't claim an answer, the engine is told, and another call goes on", async () => {
  const pid = s.server.child.pid, bintu = await other(); dg.words = ["zebra-end and then"]; const daniel = await officer(); daniel.line.speak(3); await soon(200); await daniel.act("hang_up"); await until(async () => (await daniel.now()).phase === "over");
  const v = await daniel.now(); assert.equal(v.ended, "fault"); assert.equal(v.result, null); assert.equal(v.unknown, false); await until(() => door.ring.did.includes("ended"), 5000, String(door.ring.did)); await until(() => daniel.line.shut);
  assert.equal(s.server.child.exitCode, null); assert.equal(s.server.child.pid, pid); assert.equal(bintu.view.phase, "listening"); await bintu.act("hang_up"); await bintu.phase("over");
  assert.match(s.server.out, /"what":"call_fault".*"name":"TypeError","where":"[a-z-]+\.mjs:\d+"/); assert.doesNotMatch(s.server.out, /zebra|on purpose/);
});
test("the desk breaks while it takes in a sentence: the call ends by itself and says why; what was said before stays kept and is passed on", async () => {
  dg.words = ["We have run out of medicine in Belozu.", "zebra-final again"]; const c = await caller(s.base), line = sound(s.base, c.started.line, c.cookie); await c.phase("listening"); line.speak(); line.pause(); await c.phase("confirming"); await until(() => line.ended >= 2); line.speak(); line.pause(); await c.phase("over");
  assert.equal(c.view.ended, "fault"); await until(async () => (await door.stories()).some((e) => /run out of medicine/.test(e.data.text)), 8000, "the report from before the fault didn't arrive"); assert.equal((await fetch(`${s.base}/health`)).status, 200);
  const next = await other(); await next.act("hang_up"); await next.phase("over");
});
for (const how of ["timer", "promise"]) test(`an error nobody waits for (${how}): only that call ends, and the report from before arrives`, async () => {
  const pid = s.server.child.pid, bintu = await other(), report = `We have run out of medicine in Belozu, ${how}.`; dg.words = [report, `zebra-${how} again`]; const c = await caller(s.base), line = sound(s.base, c.started.line, c.cookie); await c.phase("listening"); line.speak(); line.pause(); await c.phase("confirming"); await until(() => line.ended >= 2); line.speak(); line.pause(); await c.phase("over");
  assert.equal(c.view.ended, "fault"); assert.equal(s.server.child.exitCode, null); assert.equal(s.server.child.pid, pid); assert.equal(bintu.view.phase, "listening"); await until(async () => (await door.stories()).some((e) => e.data.text.includes(`Belozu, ${how}`)), 8000, "the report from before the fault didn't arrive"); assert.doesNotMatch(s.server.out, /zebra|on purpose/); await bintu.act("hang_up"); await bintu.phase("over");
});
test("an answer whose reply got lost: the page never says that there was none, neither during the call nor after it", async () => {
  dg.words = []; const d = await officer(); door.ring.loses = true; try {
    await d.act("understood"); await until(async () => (await d.now()).error); assert.equal((await d.now()).unknown, true); assert.ok(door.ring.did.includes("understood by button"), String(door.ring.did));
    await d.act("hang_up"); await until(async () => (await d.now()).phase === "over"); const v = await d.now(); assert.equal(v.result, null); assert.equal(v.unknown, true);
  } finally { door.ring.loses = false; }
});
test("an answer that the engine refused for the moment, and then no other: the engine says that there was none, and so does the page", async () => {
  dg.words = []; const d = await officer(); door.ring.broken = true; try { await d.act("understood"); await until(async () => (await d.now()).error); } finally { door.ring.broken = false; }
  await d.act("hang_up"); await until(async () => (await d.now()).phase === "over"); const v = await d.now(); assert.equal(v.result, null); assert.equal(v.unknown, false);
});
test("a line that is lost before it is open leaves nothing behind: no clock goes on, and its minutes are free", async () => {
  const real = globalThis.setTimeout, freed = []; let clocks = 0; const calls = makeCalls({ door: { mode: async () => "normal" }, unsent: { set() {}, of: () => [], done() {} }, limits: { start: () => ({ seconds: 600 }), end: (id) => freed.push(id) }, voice: { open: async ({ on }) => { on.lost(); await soon(60); throw new Error("no line"); } }, typed: {}, clean: (t) => t, log() {} });
  try { await assert.rejects(calls.begin({ person: { id: "p", role: "supervisor" }, cookie: "c", place: "A/B", typing: false }), { code: "line" }); await soon(100); globalThis.setTimeout = (...a) => { clocks++; return real(...a); }; await new Promise((r) => real(r, 200)); assert.equal(clocks, 0); assert.equal(freed.length, 1); } finally { globalThis.setTimeout = real; await calls.close(10); }
});
test("after a fault the line is free again and the person can call at once", async () => { const d = (await (await fetch(`${s.base}/api/desk`)).json()); assert.equal(d.idle ?? d.free === 4, true, JSON.stringify(d).slice(0, 300)); });
test("an error outside of every call still ends the program, so that systemd starts it afresh; the log has no words", async () => {
  const t = await call(door, { ...env(), BREAK_OUTSIDE: "3000" }); try { await until(() => t.server.child.exitCode !== null, 10_000); assert.equal(t.server.child.exitCode, 1); assert.match(t.server.out, /stopped_by_error/); assert.doesNotMatch(t.server.out, /outside of every call/); } finally { await t.close(); }
});

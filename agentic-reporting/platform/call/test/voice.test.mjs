// The voice line from the page's WebSocket to the engine, with a Deepgram of our own.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { fakeDeepgram, loud, silent, tones } from "./fake-deepgram.mjs";
import { call, caller, client, engine, port, until } from "./world.mjs";
import { MARK, NO_WORDS } from "../lib/words.mjs";

const KEY = "not-a-real-key", VOICES = ["flux-tobi-en", "aura-2-harmonia-en"], FIXED = tones(mkdtempSync(join(tmpdir(), "call-tones-")), VOICES); let door, dg, s; const REPORT = "We have run out of medicine in Belozu.";
before(async () => { door = await engine(); dg = await fakeDeepgram(await port()); s = await call(door, { CALL_LINE: "voice", DEEPGRAM_API_KEY: KEY, CALL_TEST_DEEPGRAM: dg.url, CALL_FIXED: FIXED }); });
after(async () => { rmSync(FIXED, { recursive: true, force: true }); await s?.close(); dg?.close(); await door?.close(); });
const texts = async (part) => (await door.stories()).filter((e) => e.data.text.includes(part)).map((e) => e.data.text);
async function phone(words, more = {}) {
  dg.words = [...words]; const c = await caller(s.base); assert.ok(!c.refused, JSON.stringify(c.refused?.json)); const ws = new WebSocket(s.base.replace("http", "ws") + c.started.line.path, { headers: { origin: s.base, cookie: c.cookie, ...more } });
  c.got = { bytes: 0, plays: [], raw: "", ended: 0 }; ws.on("message", (d, bin) => { if (bin) { c.got.bytes += d.length; assert.equal(d.length % 2, 0); return; } c.got.raw += d; const m = JSON.parse(d); if (m.play) c.got.plays.push(m.play); if (m.end) { c.got.ended = m.end; ws.send(JSON.stringify({ played: m.end })); } }); ws.on("error", () => {});
  try { await new Promise((r, no) => { ws.on("open", r); ws.on("close", () => no(new Error("refused"))); }); } catch (e) { await c.act("hang_up"); await c.phase("over"); throw e; } c.ws = ws; c.speak = (n = 5) => { for (let i = 0; i < n; i++) ws.send(loud()); }; c.pause = (n = 5) => { for (let i = 0; i < n; i++) ws.send(silent()); }; return c;
}
test("spoken, read back, spoken yes, one event; the desk's voice reaches the caller", async () => {
  const c = await phone([REPORT, "Yes."]); await c.phase("listening"); c.speak(); await c.until((v) => v.partial === REPORT); assert.equal(c.view.phase, "listening"); c.pause(); await c.phase("confirming"); assert.equal(c.view.draft, REPORT); assert.equal((await texts(REPORT)).length, 0);
  await until(() => c.got.ended >= 2); // a yes counts only once the question has begun
  c.speak(); c.pause(); await c.phase("passed"); assert.deepEqual(await texts(REPORT), [REPORT]); assert.ok(dg.spoken.some((t) => t.startsWith("We have run out") && t.endsWith("Is that right?"))); assert.ok(c.got.bytes > 6000); await c.act("hang_up"); await c.phase("over"); await until(() => dg.open.size === 0);
});
test("the sound line carries text, so nobody else gets it: another person, no sign-in", async () => {
  const c = await phone([REPORT]); await c.phase("listening"); const other = await client(s.base).as("supervisor"), got = [];
  const listen = (cookie) => new Promise((r) => { const w = new WebSocket(s.base.replace("http", "ws") + c.started.line.path, { headers: { origin: s.base, ...(cookie && { cookie }) } }); w.on("message", (d) => got.push(String(d))); w.on("close", (code) => r(code)); w.on("unexpected-response", (_q, a) => { r(a.statusCode); w.terminate(); }); w.on("error", () => {}); });
  const codes = await Promise.all([listen(other.cookie), listen(null)]); c.speak(); c.pause(); await c.phase("confirming"); assert.equal(codes[0], 1008); assert.ok([401, 1008].includes(codes[1])); assert.deepEqual(got, []); assert.match(c.got.raw, /"text":/); await c.act("hang_up"); await c.phase("over");
});
test("hanging up in the middle of a sentence: the words still arrive, marked", async () => { const c = await phone(["Mike team has a sick child"]); await c.phase("listening"); c.speak(2); await c.until((v) => v.partial); await c.act("hang_up"); await c.phase("over"); assert.deepEqual(await texts("Mike team"), [`${MARK}Mike team has a sick child`]); });
test("the connection to Deepgram breaks in the middle: opened again, the sentence is sent once more", async () => {
  const c = await phone(["November team has no medicine in Belozu"]); await c.phase("listening"); c.speak(10); await c.until((v) => v.partial); const before = dg.heardBytes; dg.drop(); await until(() => dg.heardBytes - before >= 10 * 2560); c.pause(); await c.phase("confirming"); assert.equal(c.view.draft, "November team has no medicine in Belozu"); await c.act("hang_up"); await c.phase("over");
});
test("Deepgram stays away: what was heard is kept, and typing is offered", async () => {
  const c = await phone(["Oscar team has no medicine in Belozu"]); await c.phase("listening"); c.speak(); await c.until((v) => v.partial); dg.refuse = true; dg.drop(); try { await c.until((v) => v.typing); assert.ok(c.view.said.some((x) => x.text === "Oscar team has no medicine in Belozu")); await c.act("yes"); await c.phase("passed"); await c.act("hang_up"); await c.phase("over");
    const x = await caller(s.base); assert.deepEqual([x.refused.status, x.refused.json.error.code], [503, "line"]); const t = await caller(s.base, { typing: true }); assert.ok(t.started); await t.act("hang_up"); await t.phase("over"); } finally { dg.refuse = false; }
});
test("the voice fails: the words stand on the screen and the call goes on", async () => { dg.mute = true; try { const c = await phone(["Papa team has no medicine in Belozu"]); await c.phase("listening"); c.speak(); c.pause(); await c.phase("confirming"); await c.act("yes"); await c.phase("passed"); await c.act("hang_up"); await c.phase("over"); assert.deepEqual(await texts("Papa"), ["Papa team has no medicine in Belozu"]); } finally { dg.mute = false; } });
test("sound without words is passed on as that", async () => { const c = await phone([]); await c.phase("listening"); await new Promise((r) => setTimeout(r, 1700)); c.speak(20); c.pause(22); await c.until((v) => v.said.some((x) => /didn't understand/.test(x.text))); await c.act("hang_up"); await c.phase("over"); assert.ok((await texts(NO_WORDS)).includes(MARK + NO_WORDS)); });
test("Tobi (Flux) speaks; without Flux, Harmonia takes over and the report still arrives", async () => {
  const mine = s, t = s = await call(door, { CALL_LINE: "voice", DEEPGRAM_API_KEY: KEY, CALL_TEST_DEEPGRAM: dg.url, CALL_FIXED: FIXED, CALL_VOICES: VOICES.join(",") });
  try { for (const [team, off] of [["Sierra", false], ["Tango", true]]) { dg.noFlux = off; const from = dg.asked.length, c = await phone([`${team} team has no medicine in Belozu`]); await c.phase("listening"); c.speak(); c.pause(); await c.phase("confirming"); await until(() => dg.spoken.some((x) => x.startsWith(team))); await c.act("yes"); await c.phase("passed"); await c.act("hang_up"); await c.phase("over"); assert.equal((await texts(team)).length, 1);
    const speak = dg.asked.slice(from).filter((a) => a.url.includes("/speak")); assert.ok(speak.length); for (const a of speak) assert.match(a.url, /mip_opt_out=true/); assert.match(speak[0].url, /^\/v2\/speak\?model=flux-tobi-en/); assert.equal(speak.some((a) => a.url.startsWith("/v1/speak?model=aura-2-harmonia-en")), off); assert.equal(t.server.out.includes("voice_changed"), off); }
  } finally { dg.noFlux = false; s = mine; await t.close(); }
});
test("without the sound files the voice makes every sentence during the call, and the report arrives", async () => {
  const mine = s; s = await call(door, { CALL_LINE: "voice", DEEPGRAM_API_KEY: KEY, CALL_TEST_DEEPGRAM: dg.url, CALL_FIXED: join(FIXED, "none") });
  try { const c = await phone(["Uniform team has no medicine in Belozu"]); await c.phase("listening"); c.speak(); c.pause(); await c.phase("confirming"); await until(() => dg.spoken.some((x) => x.includes("Uniform team"))); await c.act("yes"); await c.phase("passed"); await c.act("hang_up"); await c.phase("over"); assert.equal((await texts("Uniform")).length, 1); } finally { await s.close(); s = mine; }
});
test("nobody else gets into the line", async () => {
  await assert.rejects(phone([], { origin: "http://evil.example" })); await assert.rejects(phone([], { origin: undefined })); const c = await phone([], {}); const other = await client(s.base).as("supervisor");
  const ws = new WebSocket(s.base.replace("http", "ws") + c.started.line.path, { headers: { origin: s.base, cookie: other.cookie } }); assert.equal(await new Promise((r) => { ws.on("close", (code) => r(code)); ws.on("error", () => {}); }), 1008); await c.act("hang_up"); await c.phase("over");
});
test("the key: only at Deepgram. No words, tokens or key in the log, files or page; every request opts out", async () => {
  const c = await phone(["Quebec team has no medicine in Belozu"]); await c.phase("listening"); c.speak(); c.pause(); await c.phase("confirming"); const pages = await Promise.all(["/", "/js/main.js", "/js/voice.js", "/js/sound.js", "/api/desk", "/api/people", "/health"].map(async (x) => { const r = await fetch(s.base + x); assert.ok(r.ok, x); return (await r.text()) + JSON.stringify([...r.headers]); }));
  assert.ok(readFileSync(join(s.state, "unsent.json"), "utf8").includes("Quebec")); await c.act("hang_up"); await c.phase("over"); assert.ok(!readFileSync(join(s.state, "unsent.json"), "utf8").includes("Quebec"));
  for (const x of [c.all, c.got.raw, JSON.stringify(c.started), ...pages, s.server.out, ...readdirSync(s.state).map((f) => readFileSync(join(s.state, f), "utf8"))]) assert.ok(!x.includes(KEY));
  assert.ok(!/medicine|Belozu|Quebec|secret words/.test(s.server.out), "words in the log"); for (const w of ["heard", "passed_on", "call_ended"]) assert.ok(s.server.out.includes(`"${w}"`), w); assert.ok(!s.server.out.includes(c.started.call));
  assert.ok(dg.asked.length > 3); for (const a of dg.asked) { assert.equal(a.auth, `Token ${KEY}`); assert.match(a.url, /mip_opt_out=true/); if (a.url.startsWith("/v2/listen")) { assert.match(a.url, /redact_usage=true/); assert.match(a.url, /keyterm=Belozu/); } }
});
// Last in this file: a call to an officer sends no place names to the listening service, and the test of the key above wants them in every other call.
test("a call to an officer ends with noise, an unfinished sentence, silence or a broken line: the answer stands once, and the desk keeps running", async () => {
  const pid = s.server.child.pid, bintu = await phone([]); await bintu.phase("listening"); // somebody else's call goes on all the while
  for (const [how, words, answer] of [["noise", [], true], ["noise", [], false], ["words", ["A second child has fainted and"], false], ["silence", [], true], ["broken", [], true]]) {
    dg.words = [...words]; const id = door.ring.start("district", { step: false }), c = await client(s.base).as("district"), up = await c.post(`/api/ring/${id}`, { do: "picked_up", key: "tab-one-1234", told: "all" }); assert.equal(up.status, 201, JSON.stringify(up.json));
    const path = `/api/calls/${up.json.call}`, ws = new WebSocket(s.base.replace("http", "ws") + up.json.line.path, { headers: { origin: s.base, cookie: c.cookie } }); let asked = false, shut = false; ws.on("message", (d, bin) => { if (bin) return; const m = JSON.parse(d); if (/say: understood/.test(m.text ?? "")) asked = true; if (m.end) ws.send(JSON.stringify({ played: m.end })); }); ws.on("close", () => { shut = true; }); ws.on("error", () => {});
    await until(() => asked); await new Promise((r) => setTimeout(r, 300)); if (how === "noise") for (let i = 0; i < 20; i++) ws.send(loud()); if (how === "words") for (let i = 0; i < 3; i++) ws.send(loud()); await new Promise((r) => setTimeout(r, 200)); if (how === "broken") { dg.refuse = true; dg.drop(); }
    try { await c.post(path, { do: answer ? "understood" : "hang_up" }); await until(() => shut, 15000, `${how}: the call didn't end; ${s.server.out.slice(-600)}`); } finally { dg.refuse = false; }
    await until(() => door.ring.did.length >= 2); assert.equal(door.ring.did.filter((d) => d.startsWith("understood")).length, answer ? 1 : 0, how); if (how === "words") assert.equal(door.ring.words.at(-1)?.words, words[0]);
    assert.equal(s.server.child.exitCode, null, how); assert.equal((await fetch(`${s.base}/health`)).status, 200);
  }
  assert.equal(s.server.child.pid, pid); assert.equal(bintu.view.phase, "listening"); await bintu.act("hang_up"); await bintu.phase("over");
});

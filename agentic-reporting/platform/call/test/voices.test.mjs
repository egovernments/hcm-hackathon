// The desk's voice and the one that takes over: never two voices in one sentence.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { makeVoice } from "../lib/line-voice.mjs";
import { SAY } from "../lib/words.mjs";

const A = 5000, B = 9000, tone = (v, ms) => { const b = Buffer.alloc(ms * 32); for (let i = 0; i < b.length; i += 2) b.writeInt16LE(v, i); return b; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), TEXT = `${SAY.lead} No medicine in Belozu. Is that right?`;
/** how: "good", "refuses", "silent", "breaks" (after some sound) or "slow" (sound comes slowly). */
function voice(name, v, how) {
  const me = { name, how, asked: [], stopped: 0, fixed: new Map([SAY.lead, SAY.thanks, SAY.onScreen, SAY.greeting].map((t) => [t, tone(v + 1, 60)])) };
  me.speak = async function* (text, { signal }) {
    me.asked.push(text); const off = new Promise((_, no) => { const f = () => { me.stopped++; no(Object.assign(new Error("stopped"), { code: "stopped" })); }; if (signal.aborted) f(); signal.addEventListener("abort", f); }); off.catch(() => {});
    if (me.how === "refuses") throw Object.assign(new Error("no"), { code: "deepgram_500" }); if (me.how === "silent") await off;
    for (let i = 0; i < 6; i++) { if (me.how === "breaks" && i === 3) throw Object.assign(new Error("no"), { code: "deepgram_broke_off" }); await Promise.race([sleep(me.how === "slow" ? 60 : 3), off]); yield tone(v, 100); }
  }; return me;
}
async function line(a, b, first = 150) {
  const log = [], make = makeVoice({ openEar: async () => ({ audio() {}, finish: async () => {} }), voices: [a, b], first, log: (what, x) => log.push({ what, ...x }) });
  const open = async () => { const l = await make.open({ id: "12345678", terms: [], on: { joined() {}, lost() {} } }), page = new EventEmitter(); page.readyState = 1; page.close = () => {}; let now = null; const heard = [];
    page.send = (m) => { if (Buffer.isBuffer(m)) { for (let i = 0; i < m.length; i += 2) { const s = m.readInt16LE(i); if (now.at(-1) !== s) now.push(s); } return; } const x = JSON.parse(m); if (x.play) heard.push(now = []); if (x.end) setTimeout(() => page.emit("message", JSON.stringify({ played: x.end }), false), 5); }; l.attach(page); return { ...l, heard }; };
  return { log, open, changes: () => log.filter((x) => x.what === "voice_changed").map((x) => x.code) };
}
test("the first voice says everything, its own \"I heard:\" included", async () => { const a = voice("a", A, "good"), b = voice("b", B, "good"), l = await line(a, b), c = await l.open(); await c.say(TEXT); await c.say(SAY.thanks); assert.deepEqual(c.heard, [[A + 1, A], [A + 1]]); assert.deepEqual(b.asked, []); assert.deepEqual(l.changes(), []); });
for (const how of ["refuses", "silent"]) test(`the first voice ${how}: the other one says the whole sentence and stays, also in the next call`, async () => {
  const a = voice("a", A, how), b = voice("b", B, "good"), l = await line(a, b), c = await l.open(); await c.say(SAY.greeting); const from = Date.now(); await c.say(TEXT); assert.ok(Date.now() - from < 700); a.how = "good"; await c.say(SAY.thanks); await c.say("Did you mean Belozu?"); assert.deepEqual(c.heard, [[A + 1], [B + 1, B], [B + 1], [B]]); assert.equal(a.asked.length, 1); assert.equal(l.changes().length, 1);
  const d = await l.open(); await d.say(SAY.greeting); assert.deepEqual(d.heard, [[B + 1]]);
});
test("the first voice breaks off: no other voice finishes its sentence; a new sentence points to the screen", async () => { const a = voice("a", A, "breaks"), b = voice("b", B, "good"), l = await line(a, b), c = await l.open(); await c.say(TEXT); assert.deepEqual(c.heard, [[A + 1, A, B + 1]]); assert.deepEqual(b.asked, []); await c.say(SAY.thanks); assert.deepEqual(c.heard[1], [B + 1]); });
test("both voices away: the call goes on", async () => { const l = await line(voice("a", A, "refuses"), voice("b", B, "refuses")), c = await l.open(); await c.say(TEXT); await c.say(SAY.thanks); assert.deepEqual(c.heard, [[B + 1], [B + 1]]); });
test("interrupted, or prepared for nothing: the voice stops at once and isn't blamed for it", async () => {
  const a = voice("a", A, "slow"), b = voice("b", B, "good"), l = await line(a, b, 5000), c = await l.open(); const said = c.say(TEXT); for (let i = 0; i < 500 && !c.heard[0]?.includes(A); i++) await sleep(10); c.hush(); await Promise.race([said, sleep(500)]); const n = c.heard[0].length; await sleep(200); assert.equal(c.heard[0].length, n); assert.ok(a.stopped >= 1); c.prepare(TEXT); await sleep(20); c.prepare("Did you mean Belepim?"); await sleep(20); await c.say("Did you mean Belepim?"); assert.deepEqual(c.heard[1], [A]); assert.deepEqual(l.changes(), []); assert.deepEqual(b.asked, []);
});
test("the question at the end is reported when it is being heard, not when its sound was sent, and never after an interruption", async () => {
  const v = { name: "a", fixed: new Map(), async *speak() { for (let i = 0; i < 10; i++) yield tone(A, 100); } }, l = await makeVoice({ openEar: async () => ({ audio() {}, finish: async () => {} }), voices: [v], first: 150, log: () => {} }).open({ id: "12345678", terms: [], on: { joined() {}, lost() {} } });
  const page = new EventEmitter(); let bytes = 0; Object.assign(page, { readyState: 1, close() {}, send(m) { if (Buffer.isBuffer(m)) { bytes += m.length; return; } const x = JSON.parse(m); if (x.play) bytes = 0; if (x.end) setTimeout(() => page.emit("message", JSON.stringify({ played: x.end }), false), bytes / 32); } }); l.attach(page);
  let from = Date.now(), at = null; await l.say(TEXT, () => { at = Date.now() - from; }); const all = Date.now() - from; assert.ok(at >= 380 && at < all - 300, `the question after ${at} ms, all of it ${all} ms`);
  at = null; from = Date.now(); const p = l.say(TEXT, () => { at = Date.now() - from; }); await sleep(150); l.hush(); await p; await sleep(600); assert.equal(at, null); await l.finish();
});

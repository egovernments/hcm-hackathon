// While the warehouse question is open, nothing a caller says may get lost: not two words, not a report with a question in it, not what stands beside the answer, and not when they hang up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEPOT } from "../lib/order.mjs";
import { makeTalk } from "../lib/talk.mjs";
import { beyond, SAY } from "../lib/words.mjs";

const soon = (n = 5) => new Promise((r) => setTimeout(r, n)), ASK = "Shall I ask the warehouse for more medicine for Belepim?", W = { ask: 1 }, ONE = ["Belepim"], TWO = ["Belepim", "Triavizu"];
/** end: "Yes.", "No." or null: hangs up at once. last: words the line only hands over at the end. */
async function call(own, steps, { end = null, last = null, check } = {}) {
  const said = [], passed = [], went = []; let owed = [];
  const c = makeTalk({ id: "c", own, places: TWO, depot: () => ({ places: own.map((p) => `Z/${p}`), check: async () => check ?? { ok: true, question: ASK, contents_hash: "h" }, send: async (o) => { went.push(o); return { ok: true, say: "Asked." }; } }), line: { say: async (t, asking) => { said.push(t); asking?.(); }, hush() {}, prepare() {}, finish: async () => last && { text: last } }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } });
  c.joined(); await soon(); for (const s of steps) { if (s === W) c.warehouse(null); else c.final(s, true); await soon(); }
  owed = c.owed().map((o) => o.text).join(" "); if (end) { c.final(end, true); await soon(); } await c.hangUp("caller"); return { said, passed, went, owed, text: passed.map((p) => p.text).join(" ") };
}
const NEWS = ["fire here", "child fainted", "Fire!", "a child fainted in Belepim", "Belepim, a child fainted there.", "The road is blocked, can you help?", "What? A child fainted!", "No, a child fainted.", "Yes, and a child fainted.", "Yes, sixty, and a child fainted.", "I don't know, a child fainted.", "Hello, a child fainted.", "Not now, a child fainted."], WORD = /fire|fainted|blocked/i;

test("whatever is said beside the question is kept; the desk says that it isn't passed on yet, and comes back to it", async () => {
  for (const own of [ONE, TWO]) for (const text of NEWS) for (const end of ["Yes.", "No.", null]) {
    const name = `${text} | ${own.length} | ${end ?? "hangs up"}`, r = await call(own, [W, text], { end }); assert.match(r.text, WORD, name); assert.match(r.owed, WORD, `${name}: survives a restart`);
    assert.ok(r.said.some((s) => s.startsWith(/fainted/.test(text) ? SAY.danger : DEPOT.kept)), `${name}: ${r.said.join(" / ")}`); if (/fainted/.test(text)) { assert.equal(r.went.length, 0, name); continue; } /* illness is read back at once: a yes then confirms the report, never the warehouse request */ assert.ok(r.passed.every((p) => !p.confirmed), name); if (end !== "Yes.") assert.equal(r.went.length, 0, name);
  }
});
test("hanging up in the middle loses nothing from before, from beside, or from the last moment", async () => {
  for (const own of [ONE, TWO]) {
    let r = await call(own, ["The road is blocked in Belepim.", "No.", W], {}); assert.match(r.text, /blocked/);
    r = await call(own, ["The road is blocked in Belepim.", "Yes.", W, "fire here", "child fainted"]); for (const w of [/blocked/, /fire/, /fainted/]) assert.match(r.text, w);
    r = await call(own, [W, "fire here"], { last: "child fainted" }); for (const w of [/fire/, /fainted/]) assert.match(r.text, w);
    r = await call(own, [W], { last: "fire here" }); assert.match(r.text, /fire/); assert.equal(r.went.length, 0);
  }
});
test("words of a report that isn't settled keep the warehouse question closed", async () => { const r = await call(ONE, ["The road is blocked in Belepim.", W]); assert.ok(!r.said.includes(ASK)); assert.match(r.text, /blocked/); });
test("the engine refuses after a place with news in it: both are said", async () => { const r = await call(TWO, [W, "Belepim, the bridge there is gone."], { check: { ok: false, say: "Not possible." } }); assert.ok(r.said.includes(`${DEPOT.kept} Not possible.`)); assert.match(r.text, /bridge/); });
test("a mere answer is no report", async () => {
  for (const [own, text] of [[TWO, "For Belepim, please."], [TWO, "Belepim"], [ONE, "Yes, send sixty doses."], [ONE, "I'm not sure."], [ONE, "Yes, but only for Belepim."], [ONE, "Who are you?"], [ONE, "The warehouse?"]]) { const r = await call(own, [W, text]); assert.deepEqual([r.passed, r.said.filter((s) => s.startsWith(DEPOT.kept))], [[], []], text); }
  assert.equal(beyond("no medicine in Belepim", ONE), true); assert.equal(beyond("Yes, sixty children wait", ONE, true), true);
});

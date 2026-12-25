// The advice to get help: a clear sign brings it at once, a doubtful report brings a gentler one right after it was read back. No model is involved, and it never stands between the question and the answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBrief } from "../lib/brief.mjs";
import { isIll, maybeIll } from "../lib/gate.mjs";
import { makeTalk } from "../lib/talk.mjs";
import { SAY } from "../lib/words.mjs";

const soon = (n = 4) => new Promise((r) => setTimeout(r, n)), PLACES = ["Triavizu", "Belozu"], count = (l, x) => l.filter((t) => t.includes(x)).length;
async function talk(texts, { accept = {} } = {}) {
  const said = [], passed = []; const t = makeTalk({ id: "c", places: PLACES, own: PLACES, line: { say: async (x, asking) => { said.push(x); asking?.(); }, hush() {}, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e", ...accept }; } });
  t.joined(); await soon(); for (const x of texts) { t.final(x, true); await soon(); } const before = [...said]; await t.hangUp("caller"); return { said: before, passed };
}
const PLAIN = ["The medicine is running out in Triavizu.", "Many families in Belozu refuse the treatment."], UNSURE = ["She is gone.", "Something is wrong with the boy in Triavizu.", "The mother is worried about her baby in Belozu."], CLEAR = "A child fainted in Triavizu.";

test("the sentences below are what they are meant to be", () => { for (const t of PLAIN) assert.equal(maybeIll(t, PLACES), false, t); for (const t of UNSURE) { assert.equal(maybeIll(t, PLACES), true, t); assert.equal(isIll(t, PLACES), false, t); } assert.equal(isIll(CLEAR, PLACES), true); });
test("a doubtful report: once in the call, in front of the read-back, so nobody misses it by hanging up, and the question still comes last", async () => {
  for (const t of UNSURE) for (const answer of ["Yes.", "Hm, one moment", "No."]) { const { said } = await talk([t, answer, "Yes.", t, "Yes."]); assert.ok(said[1].startsWith(SAY.care), said.join(" / ")); assert.ok(said[1].endsWith("?")); assert.equal(said.filter((x, i) => x.includes(SAY.care) && x !== said[i - 1]).length, 1, said.join(" / ")); assert.equal(count(said, SAY.danger), 0); }
  const { said, passed } = await talk([UNSURE[1], "Yes."]); assert.equal(said.at(-1), SAY.passed); assert.equal(passed[0].confirmed, true); const gone = await talk([UNSURE[1]]); assert.equal(count(gone.said, SAY.care), 1);
});
test("not passed on: the advice comes all the same", async () => { const { said } = await talk([UNSURE[1], "Yes."], { accept: { ok: false, drop: true, reason: "Not here." } }); assert.equal(count(said, SAY.care), 1, said.join(" / ")); });
test("an ordinary report hears neither; a clear sign hears the strong one at once, and never the gentler one after it", async () => {
  for (const t of PLAIN) { const { said } = await talk([t, "Yes."]); assert.equal(count(said, SAY.care) + count(said, SAY.danger), 0, said.join(" / ")); assert.equal(said.at(-1), SAY.passed); }
  const { said } = await talk([CLEAR, "Yes.", UNSURE[1], "Yes."]); assert.ok(said[1].startsWith(SAY.danger)); assert.equal(count(said, SAY.danger), 1); assert.equal(count(said, SAY.care), 0);
  const later = await talk([UNSURE[1], "Yes.", CLEAR, "Yes."]); assert.equal(count(later.said, SAY.care), 1); assert.equal(count(later.said, SAY.danger), 1, "a gentle one before doesn't hold back the strong one");
});
test("the check is missing or fails: nobody can tell, so the gentler advice comes", () => { assert.equal(maybeIll(PLAIN[0], PLACES, undefined), false); for (const broken of [null, () => { throw new Error("x"); }, () => undefined]) assert.equal(maybeIll(PLAIN[0], PLACES, broken), true); });
test("an officer in the desk's call: the same two, for what they say beside their answer", async () => {
  const run = async (texts) => { const said = []; const b = makeBrief({ wait: { answer: 5000, buttons: 5000, bye: 1 }, item: { text: "Two families refused in Triavizu. If you have understood, please say so.", question: "", place: "Zemebodor/Triavizu", step: null }, line: { say: async (x, asking) => { said.push(x); asking?.(); }, hush() {}, prepare() {}, finish: async () => null }, answer: async (_w, _b, own) => ({ ok: true, kept: Boolean(own), say: "Thank you. I have noted that. Goodbye." }), ended: async () => ({}) }); b.joined(); await soon(); for (const x of texts) { b.final(x, true); await soon(); } await soon(8); await b.hangUp("caller"); return said; };
  assert.equal(count(await run(["Understood. A second child has fainted."]), SAY.danger), 1); const unsure = await run(["Understood. The mother is worried about her baby."]); assert.equal(count(unsure, SAY.care), 1, unsure.join(" / ")); const plain = await run(["Understood."]); assert.equal(count(plain, SAY.care) + count(plain, SAY.danger), 0);
});

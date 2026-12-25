// The desk without its model: switched off, its money used up, or no answer. A question to the desk isn't answered and says so; it never becomes a report. Anything that may be news is never lost.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASIDE, makeBrief } from "../lib/brief.mjs";
import { makeTalk } from "../lib/talk.mjs";
import { SAY, toDesk } from "../lib/words.mjs";

const soon = (ms = 8) => new Promise((r) => setTimeout(r, ms)), REPORT = "The road is blocked in Triavizu.";
const QUESTIONS = ["Who are you?", "What can you do for me?", "What is open in my area?", "What's open in my area today?", "What became of my reports?", "What happened to my report?", "What did I report today?", "Who decides whether the warehouse is asked?", "Who decides that?",
  "Can I ask for news of my own reports?", "Is there any news about my report?", "Has my report arrived?", "Are you a robot?", "Hello, who is this?", "what became of my reports", "Who are you? What can you do for me?"];
const NEWS = ["Can you help us?", "can you help me", "Hello, can you help us please", "Can you send more medicine to Triavizu?", "Can somebody come, a child doesn't wake up in Triavizu?", "What became of the boy in Triavizu who fell?", "What happened to my child in Triavizu after the tablets?", "When we arrived in Triavizu the box was open.", "Who are you? The road is blocked in Triavizu.",
  "What happened to my report, the store in Triavizu is empty.", "Is there no medicine left in Triavizu?", "Has my team no water in Triavizu?", "I want to report something, the bridge in Triavizu is gone."];
const words = (t) => t.toLowerCase().match(/[a-z']+/g), has = (all, t) => words(t).every((w) => words(all).includes(w));
/** model: null (off when the call began) or "fails" (it gives no answer). */
async function start(model, last = null) {
  const said = [], passed = [], talk = makeTalk({ id: "c", own: ["Triavizu"], places: ["Triavizu", "Belozu"], sorter: model && (async () => { throw Object.assign(new Error("x"), { code: "failed" }); }), line: { say: async (t) => { said.push(t); }, hush() {}, prepare() {}, finish: async () => last }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } });
  talk.joined(); await soon(); return { talk, said, passed, all: () => passed.map((p) => p.text).join(" ") };
}
for (const model of [null, "fails"]) {
  const when = model ? "the model gives no answer" : "the model is off";
  test(`${when}: a question to the desk is told so and never becomes a report, not even after hanging up`, async () => {
    for (const q of QUESTIONS) {
      const a = await start(model); a.talk.final(q, true); await soon(); assert.equal(a.said.at(-1), SAY.noAnswers, q); await a.talk.hangUp("caller"); assert.deepEqual(a.passed, [], q);
      const b = await start(model, { text: q }); await b.talk.hangUp("caller"); assert.deepEqual(b.passed, [], `${q}, hanging up at once`);
      const c = await start(model); c.talk.final(REPORT, true); await soon(); c.talk.final(q, true); await soon(); assert.equal(c.said.at(-1), `${SAY.noAnswers} ${SAY.heard(REPORT)}`, q); c.talk.final("Yes.", true); await soon(); assert.deepEqual(c.passed.map((p) => [p.text, p.confirmed]), [[REPORT, true]], q); await c.talk.hangUp("caller");
    }
  });
  test(`${when}: what may be news is read back and passed on in full, whatever it begins with`, async () => {
    for (const t of NEWS) {
      assert.equal(toDesk(t), null, t); const a = await start(model); a.talk.final(t, true); await soon(); assert.ok(a.said.at(-1).endsWith(/Triavizu/.test(t) ? SAY.heard(t) : SAY.where), `${t} -> ${a.said.at(-1)}`); if (/\?$/.test(t)) assert.ok(a.said.at(-1).replace(`${SAY.danger} `, "").startsWith(SAY.noAnswers), t); await a.talk.hangUp("caller"); assert.ok(has(a.all(), t), t);
      const b = await start(model); b.talk.final(REPORT, true); await soon(); b.talk.final(t, true); await soon(); await b.talk.hangUp("caller"); assert.ok(has(b.all(), REPORT) && has(b.all(), t), `added: ${t} -> ${b.all()}`);
    }
  });
  test(`${when}: "I want to report something" is asked for the report`, async () => { const a = await start(model); a.talk.final("I want to report something.", true); await soon(); assert.equal(a.said.at(-1), SAY.tell); a.talk.final(REPORT, true); await soon(); assert.equal(a.said.at(-1), SAY.heard(REPORT)); await a.talk.hangUp("caller"); assert.equal(a.all(), REPORT); });
}
test("somebody who only calls for help and hangs up at once leaves a trace", async () => { for (const t of NEWS.slice(0, 3)) { const a = await start(null, { text: t }); await a.talk.hangUp("caller"); assert.deepEqual(a.passed.map((p) => [p.text, p.confirmed]), [[t, false]]); } });
test("while the report is told, a question interrupts it only once", async () => {
  const said = []; let go; const brief = makeBrief({ item: { text: "Medicine is short in Triavizu. Shall I ask the warehouse?", question: "Shall I ask the warehouse?", place: "Triavizu", step: { label: "Ask" } }, line: { say: (t) => { said.push(t); return new Promise((r) => { go = r; }); }, hush() {}, prepare() {}, finish: async () => null }, answer: async () => ({ ok: true }), ended: async () => {} });
  brief.joined(); await soon(); brief.final("How many children are there?", true); await soon(); assert.equal(said.at(-1), ASIDE.no_answers); go(); await soon(); const n = said.length; brief.final("Is short in Triavizu shall I", true); await soon(); assert.equal(said.length, n); const over = brief.hangUp("done"); go(); await over;
});
test("it says only once that it can't answer", async () => { const a = await start(null); a.talk.final(NEWS[0], true); await soon(); a.talk.final("Sixty children are waiting.", true); await soon(); assert.ok(a.said.at(-1).startsWith("I heard:")); await a.talk.hangUp("caller"); });
test("somebody who is called and asks something hears that it can't be answered, and the open question stays", async () => {
  for (const step of [{ label: "Ask" }, null]) {
    const said = [], did = [], brief = makeBrief({ item: { text: "Medicine is short. Shall I ask the warehouse?", question: "Shall I ask the warehouse?", place: "Triavizu", step }, line: { say: async (t) => { said.push(t); }, hush() {}, prepare() {}, finish: async () => null }, answer: async (w) => { did.push(w); return { ok: true }; }, ended: async () => {} });
    brief.joined(); await soon(20); brief.final("How many children are waiting there?", true); await soon(); assert.equal(said.at(-1), step ? ASIDE.asked : ASIDE.asked_plain); assert.deepEqual(did, []); if (step) { brief.final("Yes.", true); await soon(); assert.deepEqual(did, [], "more was said than yes or no, so what counts is asked once more"); assert.ok(said.at(-1).endsWith(`${ASIDE.counts} Shall I ask the warehouse?`)); } brief.final(step ? "Yes." : "Understood.", true); await soon(); assert.deepEqual(did, [step ? "yes" : "understood"]); await brief.hangUp("done");
  }
});
test("said while the warehouse question is open: kept, and read back once that is settled", async () => {
  const NEWS = "The bridge to our store is gone.", ASK = "Shall I ask the warehouse for more medicine for Triavizu?";
  for (const end of ["Yes.", "No.", null]) {
    const said = [], passed = [], went = []; const c = makeTalk({ id: "c", own: ["Triavizu"], places: ["Triavizu"], depot: () => ({ places: ["Z/Triavizu"], check: async () => ({ ok: true, question: ASK, contents_hash: "h" }), send: async (o) => { went.push(o); return { ok: true, say: "Asked." }; } }), line: { say: async (x) => { said.push(x); }, hush() {}, prepare() {}, finish: async () => null }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } });
    c.joined(); await soon(5); c.warehouse(null); await soon(5); c.final(NEWS, true); await soon(5); assert.equal(went.length, 0); if (end) { c.final(end, true); await soon(20); assert.equal(went.length, end === "Yes." ? 1 : 0); assert.match(said.at(-1), /Which place|I heard: The bridge/); }
    await c.hangUp("caller"); assert.ok(has(passed.map((p) => p.text).join(" "), NEWS), `${end}: ${JSON.stringify(passed)}`); assert.ok(passed.every((p) => !p.confirmed));
  }
});

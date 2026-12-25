import test from "node:test";
import assert from "node:assert/strict";
import { makeTalk } from "../lib/talk.mjs";
import { NO_WORDS, SAY } from "../lib/words.mjs";

const soon = () => new Promise((r) => setTimeout(r, 5));
function start({ last = null, pass, own = [] } = {}) {
  const said = [], passed = []; let due = null;
  const line = { say: async (t) => { said.push(t); }, hush() {}, finish: async () => last };
  const talk = makeTalk({ id: "c1", line, own, places: ["Belozu", "Triavizu", "Belepim"], pass: pass ?? (async (p) => { passed.push(p); return { ok: true, chain: `ev_${passed.length}` }; }), timers: { set: (f) => { due = f; return 1; }, clear: () => { due = null; } } });
  return { talk, said, passed, wait: async () => { const f = due; due = null; assert.ok(f, "nothing is being waited for"); f(); await soon(); } };
}
const REPORT = "We have run out of medicine in Belozu.";

test("the whole way: greeting, words, read back, yes, passed on once", async () => {
  const { talk, said, passed } = start(); talk.joined(); await soon(); talk.started(); talk.partial("We have run"); assert.equal(talk.view().partial, "We have run"); talk.final(REPORT); await soon();
  assert.equal(passed.length, 0); assert.equal(talk.view().phase, "confirming"); talk.final("Yes."); talk.yes(); talk.yes(); await soon();
  assert.deepEqual(said, [SAY.greeting, SAY.heard(REPORT), SAY.thanks, SAY.passed]); assert.deepEqual(passed, [{ key: "call:c1:1", text: REPORT, confirmed: true }]); assert.deepEqual(talk.owed(), []);
  await talk.hangUp("caller"); assert.equal(passed.length, 1); assert.equal(talk.view().phase, "over");
});
test("hanging up before the yes passes the words on as not confirmed, with the end the line still held", async () => {
  const { talk, passed } = start({ last: { text: "And a child is sick." } }); talk.joined(); await soon(); talk.final(REPORT); await soon();
  await Promise.all([talk.hangUp("caller"), talk.hangUp("lost")]); assert.deepEqual(passed, [{ key: "call:c1:1", text: `${REPORT} And a child is sick.`, confirmed: false }]);
});
test("a yes said just before hanging up counts", async () => { const { talk, passed } = start({ last: { text: "Yes." } }); talk.joined(); await soon(); talk.final(REPORT); await soon(); await talk.hangUp("caller"); assert.equal(passed[0].confirmed, true); });
test("cut off in the middle of a sentence: the words recognised so far count", async () => { const { talk, passed } = start(); talk.joined(); await soon(); talk.started(); talk.partial("A child is vomiting"); assert.equal(talk.owed()[0].text, "A child is vomiting"); await talk.hangUp("lost"); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [["A child is vomiting", false]]); });
test("after No only the corrected words are passed on; without them, the first ones still are", async () => {
  const a = start(); a.talk.joined(); await soon(); a.talk.final("We have run out of medicine in Bellevue"); a.talk.final("No."); a.talk.final(REPORT); a.talk.yes(); await soon(); assert.deepEqual(a.passed.map((p) => p.text), [REPORT]);
  const b = start(); b.talk.joined(); await soon(); b.talk.final("A child is six"); b.talk.no(); assert.equal(b.talk.owed().length, 1); await b.talk.hangUp("caller"); assert.deepEqual(b.passed.map((p) => [p.text, p.confirmed]), [["A child is six", false]]);
});
test("a second sentence after a breath is added, it doesn't replace the report", async () => {
  const { talk, passed } = start({ own: ["Belozu"] }); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final("About sixty children are still waiting."); await soon(); assert.equal(talk.view().phase, "confirming"); assert.equal(talk.view().draft, `${REPORT} About sixty children are still waiting.`);
  talk.final("No, a child is sick in Belozu."); await soon(); assert.equal(talk.view().draft, "a child is sick in Belozu."); talk.final("yes"); await soon(); assert.equal(passed.length, 1);
});
test("words beside the yes are read back, not lost", async () => { const { talk, passed } = start(); talk.joined(); await soon(); talk.final(REPORT); talk.final("Yes, and a child is sick."); await soon(); assert.equal(passed.length, 0); assert.equal(talk.view().draft, `${REPORT} and a child is sick.`); talk.final("yes"); await soon(); assert.equal(passed.length, 1); });
test("nobody answers: asked again, then passed on as not confirmed", async () => { const { talk, passed, said, wait } = start(); talk.joined(); await soon(); talk.final(REPORT); await soon(); await wait(); assert.equal(said.at(-1), SAY.answer); assert.equal(passed.length, 0); await wait(); assert.equal(passed[0].confirmed, false); assert.ok(said.includes(SAY.unconfirmed)); });
test("not understood: once more, then typing", async () => { const { talk, said } = start(); talk.joined(); await soon(); talk.started(); talk.nothing(); await soon(); assert.ok(!talk.view().typing); talk.final("um"); assert.ok(!said.includes(SAY.type)); });
test("twice not understood offers typing, and that somebody spoke is passed on", async () => {
  const { talk, passed } = start(); talk.joined(); await soon(); await new Promise((r) => setTimeout(r, 1550)); talk.nothing(); await soon(); await new Promise((r) => setTimeout(r, 1550)); talk.nothing(); assert.ok(talk.view().typing);
  await talk.hangUp("caller"); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [[NO_WORDS, false]]);
});
test("nothing said, nothing passed on", async () => { const { talk, passed } = start(); talk.joined(); await soon(); talk.final("Hello?"); await talk.hangUp("caller"); assert.equal(passed.length, 0); assert.deepEqual(talk.owed(), []); });
test("the engine refuses: never 'passed on', and the words stay owed until it takes them", async () => {
  const { talk, said } = start({ pass: async () => ({ ok: false, later: true, reason: "no" }) }); talk.joined(); await soon(); talk.final(REPORT); talk.yes(); await soon();
  assert.ok(said.includes(SAY.notPassed)); assert.ok(!said.includes(SAY.passed)); assert.deepEqual(talk.owed(), [{ key: "call:c1:1", text: REPORT, confirmed: true }]);
  await talk.hangUp("caller"); talk.settled("call:c1:1", { ok: true, chain: "ev_9" }); assert.deepEqual(talk.owed(), []); assert.equal(talk.view().sent[0].parts[0].state, "passed");
});
test("stored but nobody acts: the desk says so", async () => { const { talk, said } = start({ pass: async () => ({ ok: true, chain: "ev_1", warning: "damaged" }) }); talk.joined(); await soon(); talk.final(REPORT); talk.yes(); await soon(); assert.ok(said.includes(SAY.passedNobody)); assert.ok(!said.includes(SAY.passed)); });
test("more after 'Passed on' is a second report", async () => { const { talk, passed } = start(); talk.joined(); await soon(); talk.final(REPORT); talk.yes(); await soon(); talk.final("A child is sick too"); await soon(); await talk.hangUp("caller"); assert.deepEqual(passed.map((p) => [p.key, p.confirmed]), [["call:c1:1", true], ["call:c1:2", false]]); });
test("no, Belepim, not Belozu: changed and read back at once, passed on only after a yes", async () => {
  const passed = [], said = [], prepared = [], talk = makeTalk({ id: "c", places: ["Belepim", "Belozu"], line: { say: async (t) => { said.push(t); }, hush() {}, finish: async () => null, prepare: (t) => prepared.push(t) }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } });
  talk.joined(); await soon(); talk.early(REPORT); talk.final(REPORT); await soon(); assert.deepEqual(prepared, [SAY.heard(REPORT)]); talk.early("No, Belepim, not Belozu."); talk.final("No, Belepim, not Belozu."); await soon();
  assert.equal(talk.view().draft, "We have run out of medicine in Belepim."); assert.equal(said.at(-1), SAY.heard("We have run out of medicine in Belepim.")); assert.equal(prepared.at(-1), said.at(-1)); assert.equal(passed.length, 0); talk.final("Yes, that's right."); await soon(); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [["We have run out of medicine in Belepim.", true]]); await talk.hangUp("caller");
});
test("the caller interrupts: the desk stops at once; its own voice doesn't stop it", async () => {
  let hushed = 0, end; const talk = makeTalk({ id: "c", line: { say: () => new Promise((r) => { end = r; }), hush() { hushed++; end?.(); }, finish: async () => null }, pass: async () => ({ ok: true, chain: "e" }) });
  talk.joined(); await soon(); talk.started(); talk.partial("Please"); talk.partial("Please tell me what"); assert.equal(hushed, 0); talk.final("Please tell me what has happened"); assert.equal(talk.view().said.length, 1); talk.started(); talk.partial("We have"); assert.equal(hushed, 1); talk.final(REPORT); assert.equal(talk.view().phase, "confirming"); await talk.hangUp("caller");
});
test("a correction that arrives in two pieces never leaves 'not Belozu' in the report", async () => {
  const { talk } = ((o) => ({ talk: makeTalk(o) }))({ id: "c", places: ["Belepim", "Belozu"], line: { say: async () => {}, hush() {}, finish: async () => null }, pass: async () => ({ ok: true, chain: "e" }) });
  talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final("No, Belepim,"); await soon(); talk.final("not Belozu."); await soon(); assert.equal(talk.view().draft, "We have run out of medicine in Belepim."); assert.equal(talk.view().phase, "confirming");
  talk.final("Not enough syringes."); await soon(); assert.equal(talk.view().draft, "We have run out of medicine in Belepim. Not enough syringes."); talk.final("Not Belepim."); await soon(); assert.equal(talk.view().phase, "listening"); await talk.hangUp("caller");
});
test("forget it: the report is taken back, and only what is said and confirmed afterwards goes out", async () => {
  const { talk, passed } = start(); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final("Actually, forget the medicine."); await soon(); assert.equal(talk.view().phase, "listening"); talk.final("The road to Belozu is blocked by water."); await soon(); talk.final("Yes."); await soon(); assert.deepEqual(passed.map((p) => p.text), ["The road to Belozu is blocked by water."]);
  const b = start(); b.talk.joined(); await soon(); b.talk.final(REPORT); await soon(); b.talk.final("The parents said forget it, we never come again to your clinic."); await soon(); assert.match(b.talk.view().draft, /forget it/);
});
test("a question or a hesitation with a yes in it doesn't confirm a report and doesn't get into it", async () => {
  for (const w of ["What happens if I say yes?", "Should I say yes?", "Yes, but wait", "I can't say yes yet", "Not yes", "What does no mean?", "Yes?", "Is that right?", "I'm not sure", "That's right?", "Sure?", "Hello, yes?", "Yes, hello?", "Yes or no?", "Yes means what?", "Yes, what does that mean?", "Yes? What for?"]) {
    const { talk, passed } = start(); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final(w); await soon(); assert.deepEqual(passed, [], w); assert.equal(talk.view().phase, "confirming", w); assert.equal(talk.view().draft, REPORT, w); talk.final("Yes."); await soon(); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [[REPORT, true]], w); }
  for (const w of ["Yes", "Yes please", "Ok, yes", "That's right"]) { const { talk, passed } = start(); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final(w); await soon(); assert.equal(passed[0]?.confirmed, true, w); }
  const { talk } = start(); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final("No medicine came yesterday, and we don't know when it comes."); await soon(); assert.match(talk.view().draft, /when it comes/);
});
test("agreement in ordinary words confirms a report that was read back, and adds nothing to it", async () => {
  const said = "We have run out of medicine in Triavizu.";
  for (const w of ["yes", "yeah", "yep", "yes please", "yes, that's right", "yes thats right", "that's right", "yes, that's correct", "correct", "yes, let's do it", "yes lets do it", "let's do it", "yes, do it", "yes, go ahead", "go ahead", "okay", "ok, yes", "sure", "yes, sure", "yes, ask them", "yes, ask the warehouse", "yes, for Triavizu", "yes, please send it", "yes, thank you", "yes yes"]) for (const f of [w, w.replace(/[,']/g, ""), `${w[0].toUpperCase()}${w.slice(1)}.`]) { const { talk, passed } = start(); talk.joined(); await soon(); talk.final(said); await soon(); talk.final(f); await soon(); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [[said, true]], f); }
});
test("more medicine beside the yes to a report is news: it is read back again, never dropped", async () => { const { talk, passed } = start(); talk.joined(); await soon(); talk.final("Many parents refuse in Belozu."); await soon(); talk.final("Yes, more medicine."); await soon(); assert.deepEqual(passed, []); assert.match(talk.view().draft, /more medicine/); });
test("whoever repeats the desk's question hasn't said yes: asked once more, and never confirmed by it", async () => {
  for (const t of ["that right? i say yes", "Is that right", "that right", "i right", "Please say yes", "right please say yes i", "yes or no", "i Is that right Please say yes"]) for (const typed of [false, true]) {
    const c = start(); c.talk.joined(); await soon(); c.talk.final(REPORT); await soon(); c.talk.final(t, typed); await soon(); assert.equal(c.passed.length, 0, t); assert.ok(c.said.length > 2 && [SAY.answer, SAY.sorry, SAY.heard(REPORT)].includes(c.said.at(-1)), t); c.talk.final(t, typed); await soon(); assert.equal(c.passed.length, 0, t); c.talk.final("Yes.", typed); await soon(); assert.deepEqual(c.passed.map((p) => p.confirmed), [true], t);
  }
  for (const t of ["Yes.", "That's right.", "Yes, that right", "Yes, please.", "Okay, right."]) { const { talk, passed } = start(); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final(t); await soon(); assert.deepEqual(passed.map((p) => p.confirmed), [true], t); }
  const h = start({ last: { text: "that right? i say yes" } }); h.talk.joined(); await soon(); h.talk.final(REPORT); await soon(); await h.talk.hangUp("caller"); assert.deepEqual(h.passed.map((p) => p.confirmed), [false], "not when hanging up either");
});
test("an addition with pieces of the desk's question in it isn't lost: it stands in the report that is passed on", async () => {
  for (const t of ["There is little or no medicine left in the other village.", "We have one or no tablets.", "They say no to the tablets.", "Mothers say yes but fathers refuse.", "Is that the last box? No, there are two.", "yes, and there is little or no water", "Please say it to the doctor, that right arm is hurt.", "The bridge is broken, that is right by the river."]) for (const typed of [false, true]) {
    const { talk, passed } = start(); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final(t, typed); await soon(); if (talk.view().phase === "confirming") { talk.final("Yes.", typed); await soon(); } await talk.hangUp("caller"); const all = passed.map((p) => p.text).join(" ").toLowerCase();
    for (const w of t.toLowerCase().replace(/^yes, and /, "").match(/[a-z]+/g).filter((x) => x.length > 4)) assert.ok(all.includes(w), `${t} lost: ${w} in ${all}`);
  }
});

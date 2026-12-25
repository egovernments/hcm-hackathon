// The desk calls an officer. Whatever they say beyond their answer goes into the story with it; the desk says that it's noted only when the engine has kept it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASIDE, goodbyeBack, makeBrief, meaning, mostlyOwn, MOST, saysMore } from "../lib/brief.mjs";

const soon = (n = 8) => new Promise((r) => setTimeout(r, n)), ASK = "Shall I ask the warehouse for more medicine for Belozu?", END = "If you have understood, please say so.";
const HEALTH = `One supervisor has called. A message from Belozu may be about somebody's health. Please read it now. There is nothing to decide. ${END}`, PLAIN = `One supervisor has called. Two families refused in Belozu. There is nothing to decide. ${END}`;
/** end: hangs up after the words instead of waiting for the desk. */
async function call(texts, { text = HEALTH, step = null, typed = false, end = false, report, keeps = true, after = [] } = {}) {
  const said = [], did = [], own = []; const b = makeBrief({ wait: { answer: end ? 5000 : 15, buttons: 50, bye: after.length ? 60 : 2 }, item: { text: step ? `Medicine is short in Belozu. ${ASK}` : text, question: step ? ASK : "", place: "Belepim", step, report }, line: { say: async (t, asking) => { said.push(t); asking?.(); }, hush() {}, prepare() {}, finish: async () => null }, answer: async (a, _by, o) => { did.push(a); own.push(o); return { ok: true, kept: Boolean(o) && keeps, say: a === "yes" ? "I'm asking the warehouse for more medicine for Belozu now. Goodbye." : "Thank you. I have noted that. Goodbye." }; }, ended: async (o) => { did.push("ended"); own.push(o); return { kept: Boolean(o) && keeps }; } });
  b.joined(); await soon(3); for (const t of texts) { b.final(t, typed); await soon(3); } for (const t of after) b.final(t, typed); if (!end) for (let i = 0; i < 40 && b.view().phase !== "over"; i++) await soon(); else await b.hangUp("caller"); return { said, did, own: own.at(-1), all: said.join(" "), view: b.view() };
}
const CARE = ["I'm looking after it.", "I'm on my way.", "We are dealing with it.", "I'll go there now.", "Will do.", "The nurse is with the child.", "The child is already in the clinic.", "My colleague is looking into it."];
test("to a mere notice, somebody who is on it has answered; to a question they haven't", () => {
  for (const t of CARE) { assert.equal(meaning(t, null), "understood", t); assert.equal(meaning(t, { label: "Ask" }, ASK), null, t); }
  for (const t of ["I'm not looking after it.", "Who is looking after it?", "A child is ill there too.", "Nobody is with the child.", "I'm on my way, but the road is blocked.", "The road is blocked."]) assert.equal(meaning(t, null), null, t);
});
test("the engine hasn't kept the words: the desk says what was noted, what wasn't, and where the rest can go", async () => {
  for (const typed of [false, true]) for (const t of ["Okay, the child is already in the clinic.", "Understood, I'll go there tomorrow.", "Yes. A second child is vomiting.", ...CARE.filter((x) => x !== "Will do.")]) {
    const r = await call([t], { typed, keeps: false }); assert.deepEqual(r.did, ["understood"], t); assert.ok(r.all.includes(`${ASIDE.understood_only} ${ASIDE.not_passed}`), `${t} -> ${r.all}`); assert.doesNotMatch(r.all, /noted that\./, t); assert.equal(r.said.at(-1), "Goodbye."); assert.ok(r.view.result.say.includes(ASIDE.not_passed), "and the page shows it");
  }
});
test("words the desk couldn't use before the answer count too, also those said while it was still telling", async () => { const r = await call(["A second child fell ill.", "Yes."]); assert.deepEqual(r.did, ["understood"]); assert.ok(r.all.includes(ASIDE.words_noted)); assert.deepEqual(r.own, { words: "A second child fell ill.", typed: false }); });
test("beside a request: the engine's sentence stays, and the rest is named", async () => { const r = await call(["The road is blocked.", "Yes, please.", "Yes."], { step: { label: "Ask" } }); assert.deepEqual(r.did, ["yes"]); assert.match(r.all, /I'm asking the warehouse.*I have also noted what else you said/); assert.deepEqual(r.own, { words: "The road is blocked.", typed: false }); assert.equal(r.said.at(-1), "Goodbye."); });
test("a mere answer: nothing is said about other words", async () => { for (const t of ["Yes.", "Understood.", "Okay, thank you.", "I understand, goodbye."]) { const r = await call([t], { text: PLAIN }); assert.deepEqual(r.did, ["understood"]); assert.equal(r.own, null); assert.match(r.all, /Thank you\. I have noted that\. Goodbye\.$/, t); } assert.equal(saysMore("Hm, one moment"), false); });
test("a report about somebody's health: the officer hears that the question stays open", async () => {
  const r = await call(["Yes."]); assert.match(r.all, /I have noted that you have understood\. The question about health stays open until you answer it in Campaign live\. Goodbye\.$/); assert.ok(!r.all.includes(ASIDE.not_passed));
  const k = await call(["Yes."], { text: PLAIN, report: { kinds: [{ id: "health", count: 1 }] } }); assert.ok(k.all.includes(ASIDE.health_open));
});
test("reached, but nothing the desk could take as an answer: it says so, and the page doesn't claim that they didn't answer", async () => {
  for (const [step, sentence] of [[null, ASIDE.unclear_end_plain], [{ label: "Ask" }, ASIDE.unclear_end_step]]) { const r = await call(["The road is blocked."], { step }); assert.deepEqual(r.did, ["ended"]); assert.equal(r.said.at(-1), sentence); assert.equal(r.view.unclear, true); assert.equal(r.own.words, "The road is blocked."); assert.equal(r.view.kept, true); }
  const h = await call(["The road is blocked."], { end: true }); assert.deepEqual(h.did, ["ended"]); assert.equal(h.view.unclear, true); const s = await call([]); assert.equal(s.said.at(-1), ASIDE.silent_plain); assert.equal(s.view.unclear, false);
});
test("the engine keeps them: every sentence that held more goes along whole, and the desk says so", async () => {
  for (const typed of [false, true]) for (const t of ["Okay, the child is already in the clinic.", "Understood, but a second child has fainted.", "Yes. A second child is vomiting.", "Okay, who takes the child to the clinic?"]) {
    const r = await call([t, "Understood."], { typed }); assert.equal(r.did[0], "understood", t); assert.deepEqual(r.own, { words: t, typed }, t); assert.ok(r.all.includes(`${ASIDE.understood_only} ${ASIDE.words_noted}`), r.all); assert.ok(!r.all.includes(ASIDE.not_passed));
  }
});
test("too long for the engine: it gets the first part, and the desk says that the rest is missing", async () => {
  const t = `Understood. ${"The road to the river is closed again. ".repeat(40)}`.trim(), r = await call([t], { typed: true }); assert.ok(r.own.words.length <= MOST && t.startsWith(r.own.words)); assert.ok(r.all.includes(ASIDE.words_partly)); assert.ok(!r.all.includes(ASIDE.words_noted));
  const e = await call([`The road is blocked. ${"Nobody can pass here. ".repeat(60)}`], { typed: true, end: true }); assert.equal(e.view.kept, "partly");
});
test("said only after the answer: it can't go along any more, and the desk says so instead of hanging up over it", async () => {
  const r = await call(["Yes."], { text: PLAIN, after: ["A second child has fainted."] }); assert.deepEqual(r.did, ["understood"]); assert.ok(r.all.includes(ASIDE.late) || r.all.includes(ASIDE.not_passed), r.all); assert.match(r.view.result.say, /isn't passed on/);
  const q = await call(["Yes."], { text: PLAIN, after: ["Thank you, goodbye."] }); assert.doesNotMatch(q.all, /passed on/);
});
test("hanging up after speaking: everything goes along with the end; after silence nothing does", async () => {
  const r = await call(["The road is blocked.", "Who is there?"], { end: true }); assert.deepEqual(r.did, ["ended"]); assert.deepEqual(r.own, { words: "The road is blocked. Who is there?", typed: false });
  const lost = await call(["The road is blocked."], { end: true, keeps: false }); assert.equal(lost.view.kept, false); const s = await call([], { end: true }); assert.equal(s.own, null); assert.equal(s.view.unclear, false);
});
test("a contradiction beside the answer is never dropped: it goes along, and the desk says so", async () => {
  for (const [step, ...last] of [[null, "Understood."], [{ label: "Ask" }, "Yes.", "Yes."]]) for (const typed of [false, true]) for (const t of ["The report is not correct.", "That is not right.", "It is not good.", "Not today.", "One more, please.", "The medicine is not good.", "I don't know, maybe it is not right."]) { const r = await call([t, ...last], { step, typed }); assert.ok(r.own?.words.includes(t), `${t} ${JSON.stringify(r.own)}`); assert.ok(r.all.includes(ASIDE.words_noted), t); }
});
test("a mere notice: only a clear yes, a thank you or being on it is understood; everything else is asked again", () => {
  for (const t of ["The problem is with the phones.", "Please send somebody to the clinic.", "Take the child to the hospital.", "I'll call you later.", "We will see.", "I would be on my way if I had a car.", "He will do nothing.", "Another child is in the hospital.", "Thank you, please send somebody.", "Yes, a second child fell ill.", "Okay, the medicine is finished too.", "Fine, the child is already dead.", "The people here have understood nothing.", "I will look at it when I have time.", "I understood nothing.", "I understand very little.", "I understand half of it.", "Got it wrong.", "I have a question.", "I have no car.", "I do not know."]) assert.equal(meaning(t, null), null, t);
  for (const t of ["Yes.", "Okay, thank you.", "I have understood.", "Understood, a second child has fainted.", "Yes. A second child is vomiting.", "Okay, I'm looking after it.", "Yes, I have.", "I got it.", "Noted, thanks.", "Okay, I'll have a look.", "Yes, I will read it.", "Yes, thank you for calling.", "Thanks for the information.", "Yes madam.", "I'm on it.", "I'll check it.", ...CARE]) assert.equal(meaning(t, null), "understood", t);
});
test("the desk's own voice, heard back with a word wrong, stays out of the story; new words beside it don't", () => {
  const own = "A child vomited after the medicine in Belozu. Please read it now. There is nothing to decide."; for (const t of ["A child tomato after the medicine in Belozu.", "There is tomato to decide.", "Please read it now. There is"]) assert.equal(mostlyOwn(t, own), true, t);
  for (const t of ["A second child is ill.", "The medicine made two children sick.", "Yes, a child vomited after the medicine.", "Nothing works in Belozu now, please come."]) assert.equal(mostlyOwn(t, own), false, t);
});
test("what might be the desk's own voice but tells of illness: asked again, and if nothing comes, the officer hears that it isn't passed on", async () => {
  const item = `One supervisor has called. A child vomited in Belozu. ${END}`, r = await call(["A child vomited again in Belozu.", "Understood."], { text: item }); assert.ok(r.all.includes(ASIDE.not_passed), r.all);
  const again = await call(["A child vomited again in Belozu.", "A child vomited again in Belozu.", "Understood."], { text: item }); assert.equal(again.own?.words, "A child vomited again in Belozu.", again.all);
});
test("that something isn't passed on is said at most twice in a call, also into a loudspeaker that gives it back", async () => {
  const r = await call(["Yes."], { text: PLAIN, after: Array.from({ length: 30 }, (_, i) => `A second child number ${i} has fainted.`) }); assert.ok((r.all.match(/isn't passed on/g) ?? []).length <= 2, r.all);
});
test("the engine takes no answer any more: the other words are named as not passed on, too", async () => { const said = []; const b = makeBrief({ wait: { answer: 40, buttons: 50, bye: 2 }, item: { text: PLAIN, question: "", place: "Belepim", step: null }, line: { say: async (t, a) => { said.push(t); a?.(); }, hush() {}, prepare() {}, finish: async () => null }, answer: async () => ({ ok: false, later: false, reason: "This call is over." }), ended: async () => ({}) }); b.joined(); await soon(3); b.final("The road is blocked."); await soon(3); b.final("Understood."); await soon(20); assert.ok(said.join(" ").includes(`This call is over. ${ASIDE.not_passed}`)); assert.ok(b.view().result.say.includes(ASIDE.not_passed)); await b.hangUp("caller"); });
test("the end of a call takes what the ear really gives back: noise without words, an unfinished sentence, nothing, or an error", async () => {
  const { openEar } = await import("../lib/ear-flux.mjs"), loud = Buffer.alloc(3200); for (let i = 0; i < 1600; i++) loud.writeInt16LE(Math.round(9000 * Math.sin(i / 5)), i * 2);
  for (const [heard, noise, answer, words] of [[null, 20, "Understood.", undefined], [null, 20, null, undefined], ["A second child has fainted and", 2, null, "A second child has fainted and"], [null, 0, null, undefined], [null, -1, "Understood.", undefined], [null, -1, null, undefined]]) {
    let own, over = false, tell; const ear = await openEar({ listen: async (_terms, h) => { tell = h; return { send() {}, end() { h.closed(); }, cut() {} }; }, terms: [], on: { started() {}, partial() {}, early() {}, final() {}, nothing() {}, deaf() {} } });
    const b = makeBrief({ clean: (t) => t.replace(/ +/g, " "), wait: { answer: 5000, buttons: 50, bye: 2 }, item: { text: PLAIN, question: "", place: "Belepim", step: null }, line: { say: async (_t, a) => { a?.(); }, hush() {}, prepare() {}, finish: async () => { const x = await ear.finish(); if (noise < 0) throw new Error("the line is gone"); return x; } }, answer: async () => ({ ok: true, say: "Thank you." }), ended: async (o) => { own = o; return { kept: true }; } });
    b.joined(); await soon(5); for (let i = 0; i < noise; i++) ear.audio(loud); if (heard) tell.turn({ event: "Update", transcript: heard }); if (answer) { b.final(answer); for (let i = 0; i < 100 && b.view().phase !== "over"; i++) await soon(5); } else await b.hangUp("caller"); over = b.view().phase === "over"; assert.ok(over, "the call really ends"); assert.equal(own?.words, words);
  }
});
test("hanging up in mid-sentence: what was recognised so far goes along with the end", async () => { let own; const b = makeBrief({ wait: { answer: 5000, buttons: 50, bye: 2 }, item: { text: PLAIN, question: "", place: "Belepim", step: null }, line: { say: async (_t, a) => { a?.(); }, hush() {}, prepare() {}, finish: async () => null }, answer: async () => ({ ok: true }), ended: async (o) => { own = o; return { kept: true }; } }); b.joined(); await soon(3); b.started(); b.partial("A second child has fainted and"); await b.hangUp("caller"); assert.equal(own.words, "A second child has fainted and"); assert.equal(b.view().unclear, true); });
test("a correction that sounds like the desk's own question: even if it's never understood, the officer hears that it isn't passed on", async () => { for (const t of ["Ask the warehouse for more nets for Belozu.", "The warehouse has no more medicine for Belozu."]) { const r = await call([t, t, "Yes.", "Yes."], { step: { label: "Ask" } }); assert.ok(r.own?.words.includes(t) || r.all.includes(ASIDE.not_passed), `${t} -> ${r.all}`); } });
test("the closing words after a no, heard back from a loudspeaker all at once, are nobody's change of mind", async () => {
  const say = "I see. I won't ask the warehouse. The reports stay on your page.", said = []; let own;
  const b = makeBrief({ wait: { answer: 5000, buttons: 50, bye: 5000 }, item: { text: `Medicine is short. ${ASK}`, question: ASK, place: "Belepim", step: { label: "Ask" } }, line: { say: async (t, asking) => { said.push(t); asking?.(); }, hush() {}, prepare() {}, finish: async () => null }, answer: async (_a, _by, o) => { own = o; return { ok: true, say }; }, ended: async () => {} });
  b.joined(); await soon(5); b.final("No."); await soon(5); for (const back of ["I see.", "I won't ask the warehouse.", "stay on your page", "I see I won't ask the warehouse the report stays on your page"]) b.final(back); await soon(10); assert.ok(!said.includes(ASIDE.late), said.join(" ")); b.final("Wait, ask them after all, yes."); await soon(10); assert.ok(said.includes(ASIDE.late), "a real change of mind is still named"); await b.hangUp("done"); assert.equal(own, null);
});
test("after the answer, an order is never taken for the desk's goodbye because the words are alike", async () => {
  const CLOSE = { no: "I see. I won't ask the warehouse. The reports stay on your page.", yes: "Thank you. I'm asking the warehouse for more medicine for Belozu now.", failed: "Your answer is noted, but I couldn't ask the warehouse. Please look at your page." };
  for (const [first, close, then] of [["No.", "no", "Ask the warehouse."], ["Yes.", "failed", "Ask the warehouse."], ["No.", "no", "Please ask the warehouse."], ["No.", "no", "Do ask the warehouse."], ["Yes.", "yes", "Don't ask the warehouse."], ["Yes.", "yes", "More medicine for Triavizu."]]) for (const at of [0, 1, 3]) {
    const said = []; let n = 0; const b = makeBrief({ wait: { answer: 5000, buttons: 50, bye: 5000 }, item: { text: `Medicine is short. ${ASK}`, question: ASK, place: "Belepim", step: { label: "Ask" } }, line: { say: async (t, asking) => { said.push(t); asking?.(); await soon(3); if (b.view().result && n++ === at) b.final(then); }, hush() {}, prepare() {}, finish: async () => null }, answer: async () => ({ ok: true, say: CLOSE[close] }), ended: async () => {} });
    b.joined(); for (let i = 0; i < 40 && b.view().phase !== "asking"; i++) await soon(3); await soon(8); b.final(first); for (let i = 0; i < 60 && b.view().phase !== "over" && !said.includes(ASIDE.late); i++) await soon(5); if (n > at) assert.ok(said.includes(ASIDE.late), `${first} ${then} at ${at}: ${said.join(" ")}`); else assert.ok(at > 1, "said too seldom to be a test"); await b.hangUp("done");
  }
  for (const back of ["I see.", "stay on your page", "I won't ask the warehouse.", "I is not ask the warehouse"]) assert.ok(goodbyeBack(back, CLOSE.no), back); for (const t of ["No.", "Yes.", "Stop.", "A child is sick."]) assert.ok(!goodbyeBack(t, `${CLOSE.no} There is no more.`), t);
});
test("typed while the desk is still asking again or reading back: it counts, because it all stands on the screen; not in the moment it appears, and spoken words still wait", async () => {
  for (const words of ["The bridge is closed.", "No more medicine for Belozu."]) for (const [typed, after, sent] of [[true, 80, true], [true, 0, false], [false, 80, false]]) {
    const did = [], said = []; let free = () => {}, slow = false; const b = makeBrief({ wait: { answer: 5000, buttons: 50, bye: 2, read: after ? 40 : 60_000 }, item: { text: `Medicine is short. ${ASK}`, question: ASK, place: "Belepim", step: { label: "Ask" } }, line: { say: (t, asking) => { said.push(t); if (slow) return new Promise((r) => { free = r; }); asking?.(); return Promise.resolve(); }, hush() { free(); }, prepare() {}, finish: async () => null }, answer: async (w, by) => { did.push(`${w} by ${by}`); return { ok: true, say: "Thank you." }; }, ended: async () => {} });
    b.joined(); await soon(30); b.final(words, typed); await soon(60); slow = true; b.final("Yes.", typed); await soon(after); assert.ok(said.at(-1).includes(words) && said.at(-1).endsWith(ASK), said.at(-1)); assert.deepEqual(did, []);
    b.final("Yes.", typed); await soon(5); assert.deepEqual(did, sent ? [`yes by ${typed ? "typed" : "voice"}`] : [], `${typed} ${after}`); if (typed && !sent) assert.equal(said.at(-1), ASK, "asked again"); slow = false; free(); await b.hangUp("done");
  }
});
test("read back, but never confirmed: the page names the sentence that isn't passed on", async () => { const t = "Ask the warehouse for more nets for Belozu."; for (const answers of [["Yes."], ["Yes.", "Yes."]]) { const r = await call([t, ...answers], { step: { label: "Ask" }, end: true }); assert.equal(r.view.unsure, t, JSON.stringify(r.own)); } assert.equal((await call(["Yes."], { step: { label: "Ask" } })).view.unsure, "", "nothing to name"); });
test("more than yes or no to the question about the warehouse: the officer hears what was heard and what counts, and confirms it", async () => {
  const step = { label: "Ask" }; for (const typed of [false, true]) for (const [t, last] of [["The road is blocked.", "Yes."], ["Yes, but the road is blocked.", "Yes."], ["Ask the warehouse for more nets for Belozu.", "No."], ["The warehouse has no more medicine for Belozu.", "Yes."]]) {
    const once = await call([t, "Yes."], { step, typed, end: true }); assert.ok(!once.did.includes("yes"), `${t}: one yes isn't enough: ${once.all}`); assert.ok(once.all.includes(`${t} ${ASIDE.counts} ${ASK}`), once.all);
    const r = await call([t, "Yes.", last], { step, typed }); assert.deepEqual(r.did, [last === "No." ? "no" : "yes"], r.all); assert.ok(r.all.includes(ASIDE.words_noted) || r.all.includes(ASIDE.not_passed), r.all);
  }
  const long = await call(["The road is blocked again near the river. ".repeat(12), "Yes.", "Yes."], { step, typed: true }); assert.ok(long.all.includes(`${ASIDE.more_than} ${ASIDE.counts} ${ASK}`)); assert.deepEqual(long.did, ["yes"]);
  for (const t of ["Yes.", "Yes, please.", "Yes, for Belozu.", "Yes, let's do it.", "No, thank you.", "No, we have enough."]) { const r = await call([t], { step }); assert.equal(r.did.length, 1, t); assert.ok(!r.all.includes(ASIDE.counts), `${t}: a plain answer is asked about once`); }
  for (const t of ["No more medicine for Belozu.", "Yes, not for Belozu."]) { const r = await call([t, "Yes."], { step, typed: true, end: true }); assert.deepEqual(r.did.filter((d) => d === "yes"), [], `${t}: made of the question's own words, and still no plain answer`); assert.ok(r.all.includes(ASIDE.counts), r.all); }
  for (const [first, then] of [["Yes.", "No, not for Belozu."], ["Yes.", "No."], ["Yes.", "No more medicine for Belozu."], ["No.", "Yes."]]) { const r = await call([first], { step, typed: true, after: [then] }); assert.equal(r.did.length, 1); assert.ok(r.all.includes(ASIDE.late), `${first} taken back with ${then}: ${r.all}`); }
  assert.ok(!(await call(["Yes."], { step, typed: true, after: ["Yes."] })).all.includes(ASIDE.late), "said twice is nothing new");
  const amount = await call(["Yes, send 500.", "Yes."], { step, typed: true }); assert.deepEqual(amount.did, ["yes"], amount.all);
});

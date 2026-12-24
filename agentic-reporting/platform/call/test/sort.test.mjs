// The desk with a model beside it: what is a report, what a question. The model is a script here; the real one is measured by test/mind-set.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASIDE, makeBrief } from "../lib/brief.mjs";
import { makeReports, stateOf } from "../lib/reports.mjs";
import { makeTalk } from "../lib/talk.mjs";
import { SAY } from "../lib/words.mjs";

const soon = (ms = 8) => new Promise((r) => setTimeout(r, ms)), REPORT = "We have run out of medicine in Belozu.", NOTHING = { report: null, say: null, end: false, urgent: false };
function start({ answers = {}, last = null, own = [], turn, moment = 1500 } = {}) {
  const said = [], passed = [], asked = []; let due = null;
  const sorter = turn ?? (async (o) => { asked.push(o); const a = answers[o.text]; if (!a) throw Object.assign(new Error("x"), { code: "failed" }); return { ...NOTHING, ...a }; });
  const talk = makeTalk({ id: "c1", own, places: ["Belozu", "Triavizu", "Belepim"], sorter, wait: { silence: 12000, answer: 15000, moment }, line: { say: async (t) => { said.push(t); }, hush() {}, finish: async () => last, prepare() {} }, pass: async (p) => { passed.push(p); return { ok: true, chain: `ev_${passed.length}` }; }, timers: { set: (f, ms) => { if (ms === moment) return setTimeout(f, ms); due = f; return 1; }, clear: (t) => { if (typeof t === "object") clearTimeout(t); else due = null; } } });
  return { talk, said, passed, asked, wait: async () => { const f = due; due = null; assert.ok(f, "nothing is being waited for"); f(); await soon(); } };
}
const Q = "What happened to my report?", A = "The warehouse has been asked for more medicine.";

test("a question is answered and never becomes a report, not even after hanging up", async () => {
  const { talk, said, passed, asked, wait } = start({ answers: { [Q]: { say: A } } }); talk.joined(); await soon(); assert.equal(said[0], SAY.open); talk.final(Q); assert.deepEqual(talk.owed().map((x) => x.text), [Q], "kept while nobody has sorted it"); await soon();
  assert.equal(said.at(-1), A); assert.deepEqual(talk.owed(), []); assert.equal(asked[0].kind, "out"); await wait(); assert.equal(said.at(-1), SAY.more); talk.final("No, thank you."); await soon(20); assert.equal(talk.view().phase, "over"); assert.deepEqual(passed, []);
});
test("a report is read back and passed on only after a yes", async () => {
  const { talk, said, passed } = start({ answers: { [REPORT]: { report: REPORT } } }); talk.joined(); await soon(); talk.final(REPORT); await soon(); assert.equal(said.at(-1), SAY.heard(REPORT)); assert.equal(passed.length, 0); talk.final("Yes."); await soon(); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [[REPORT, true]]);
});
test("both in one sentence: the answer first, then only the report is read back", async () => {
  const both = `${REPORT} And what happened to my report?`, { talk, said, passed } = start({ answers: { [both]: { report: REPORT, say: A } } }); talk.joined(); await soon(); talk.final(both); await soon(); assert.equal(said.at(-1), `${A} ${SAY.heard(REPORT)}`); talk.yes(); await soon(); assert.equal(passed[0].text, REPORT);
});
test("an emergency: first the advice to get help, whatever else the model says, then read back", async () => {
  const E = "A child can't breathe in Belozu.", { talk, said } = start({ answers: { [E]: { report: E, urgent: true, say: "Give it water." } } }); talk.joined(); await soon(); talk.final(E); await soon(); assert.equal(said.at(-1), `${SAY.danger} ${SAY.heard(E)}`);
});
test("a question before the yes: answered, asked again, the report is as it was", async () => {
  const { talk, said, passed } = start({ answers: { [REPORT]: { report: REPORT }, "Who will read this?": { say: "The district officer." } } }); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final("Who will read this?"); await soon();
  assert.equal(said.at(-1), `The district officer. ${SAY.heard(REPORT)}`); assert.equal(talk.view().phase, "confirming"); assert.equal(talk.view().draft, REPORT); talk.final("Yes"); await soon(); assert.deepEqual(passed.map((p) => p.text), [REPORT]);
});
test("with a report on the table the model gives the whole new one: it takes its place, nothing stands twice", async () => {
  const more = "Send it to the school, please.", whole = `${REPORT} ${more}`, { talk, passed, asked } = start({ answers: { [REPORT]: { report: REPORT }, [more]: { report: whole } } }); talk.joined(); await soon(); talk.final(REPORT); await soon(); talk.final(more); await soon(); assert.equal(asked[1].draft, REPORT); assert.equal(talk.view().draft, whole); await talk.hangUp("caller"); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [[whole, false]]);
});
test("corrections and yes and no stay with the fixed rules: the model isn't even asked", async () => {
  const { talk, asked } = start({ own: ["Belozu", "Belepim"], answers: { [REPORT]: { report: REPORT } } }); talk.joined(); await soon(); talk.final(REPORT); await soon(); asked.length = 0; talk.final("No."); await soon(); assert.equal(talk.view().phase, "listening"); assert.equal(asked.length, 0);
});
test("the model fails, is too slow or is out of money: every sentence is a report, as before", async () => {
  const { talk, said, passed } = start(); talk.joined(); await soon(); talk.final(REPORT); await soon(); assert.equal(said.at(-1), SAY.heard(REPORT)); talk.yes(); await soon(); assert.equal(passed[0].text, REPORT);
});
test("hanging up while the model thinks: a question is dropped, a report passed on as not confirmed, no answer counts as a report", async () => {
  for (const [r, want] of [[{ ...NOTHING, say: A }, []], [{ ...NOTHING, report: REPORT }, [REPORT]], [null, [REPORT]]]) {
    const { talk, passed } = start({ turn: async () => { await soon(30); if (!r) throw new Error("away"); return r; } }); talk.joined(); await soon(); talk.final(REPORT); await soon(); await talk.hangUp("caller"); assert.deepEqual(passed.map((p) => p.text), want); assert.ok(passed.every((p) => !p.confirmed)); assert.deepEqual(talk.owed(), []);
  }
});
test("more is said while the model thinks: both are asked about together, and the first answer isn't used", async () => {
  const asked = [], { talk, said } = start({ turn: async (o) => { asked.push(o.text); await soon(o.text === Q ? 60 : 10); return { ...NOTHING, say: o.text === Q ? "old" : "new" }; } }); talk.joined(); await soon(); talk.final(Q); await soon(); talk.started(); talk.final("The one from Belozu."); await soon(100);
  assert.deepEqual(asked, [Q, `${Q} The one from Belozu.`]); assert.equal(said.at(-1), "new"); assert.ok(!said.includes("old"));
});
test("slow: one moment, then the answer", async () => {
  const { talk, said } = start({ moment: 20, turn: async () => { await soon(60); return { ...NOTHING, say: A }; } }); talk.joined(); await soon(); talk.final(Q); await soon(90); assert.deepEqual(said.slice(-2), [SAY.moment, A]);
});
test("what the caller has probably said is asked about early, once", async () => {
  const { talk, asked, said } = start({ answers: { [Q]: { say: A } } }); talk.joined(); await soon(); talk.early(Q); talk.early(Q); await soon(); assert.equal(said.at(-1), SAY.open); talk.final(Q); await soon(); assert.equal(said.at(-1), A); assert.equal(asked.length, 1);
});

const STEP = "Shall I ask the warehouse for more medicine for Triavizu?", ITEM = { text: `In Triavizu, medicine is running out. ${STEP}`, question: STEP, step: { label: "x" }, place: "Zemebodor/Belepim" };
function called(turn, item = ITEM) { const said = [], did = [], brief = makeBrief({ item, sorter: turn, timers: { set: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return t; }, clear: clearTimeout }, wait: { answer: 60000, buttons: 60000, bye: 5, moment: 1500 }, line: { say: async (t) => { said.push(t); await soon(1); }, hush() {}, finish: async () => null, prepare() {} }, answer: async (w, by) => { did.push(`${w} by ${by}`); return { ok: true, say: null }; }, ended: async () => {} }); return { brief, said, did }; }
test("called: a question is answered, then the desk asks again; only the listener's own yes counts", async () => {
  const seen = [], { brief, said, did } = called(async (o) => { seen.push(o); return { ...NOTHING, say: "A field supervisor in Triavizu.", report: "yes", end: true }; }); brief.joined(); await soon(40); brief.final("Who said that?"); await soon(40);
  assert.equal(said.at(-1), `A field supervisor in Triavizu. ${STEP}`); assert.deepEqual(did, []); assert.equal(brief.view().phase, "asking"); assert.equal(seen[0].kind, "in"); assert.equal(seen[0].brief.question, STEP); brief.final("Yes, please."); await soon(20); assert.deepEqual(did, []); assert.ok(said.at(-1).includes(ASIDE.counts)); brief.final("Yes, please."); await soon(20); assert.deepEqual(did, ["yes by voice"]); assert.equal(seen.length, 1);
});
test("called: without an answer from the model the desk asks for yes or no, as before", async () => { const { brief, said, did } = called(async () => { throw new Error("away"); }); brief.joined(); await soon(40); brief.final("Who said that?"); await soon(20); assert.equal(said.at(-1), ASIDE.asked); assert.deepEqual(did, []); });
test("called: a button pressed while the model thinks wins, and its answer isn't said any more", async () => { const { brief, said, did } = called(async () => { await soon(40); return { ...NOTHING, say: "late" }; }); brief.joined(); await soon(40); brief.final("Who said that?"); await soon(5); brief.no(); await soon(80); assert.deepEqual(did, ["no by button"]); assert.ok(!said.includes("late") && !said.some((s) => s.startsWith("late"))); });

const story = (chain, place, words, more = []) => ({ chain, events: [{ type: "report.received", at: "2026-07-03T06:00:00Z", place: `Zemebodor/Belepim/${place}`, actor: { role_label: "Field supervisor" }, data: { text: words, channel: "call" } }, ...more] });
test("the state of a report: the engine is asked as the caller, and a kept number alone shows nothing", async () => {
  const seen = { a: [story("ev_1", "Belozu", REPORT, [{ type: "action.done", data: { action: "stock.request" } }])], b: [] }, asked = [], r = makeReports({ door: { stories: async (cookie) => { asked.push(cookie); return { status: 200, json: { stories: seen[cookie] } }; } } }); r.passed("bintu", "ev_1");
  const mine = await r.mine({ person: "bintu", cookie: "a" }); assert.match(mine.text, /^Your report from Belozu at 07:00: "We have run out of medicine in Belozu"\. The warehouse has been asked/); assert.deepEqual(mine.numbers, ["07:00"]);
  assert.doesNotMatch((await r.mine({ person: "musa", cookie: "a" })).text, /Your report/); assert.doesNotMatch((await r.mine({ person: "bintu", cookie: "b" })).text, /Belozu/); assert.deepEqual(asked, ["a", "a", "b"]);
  assert.equal((await makeReports({ door: { stories: async () => ({ status: 503 }) } }).mine({ person: "x", cookie: "c" })).ok, false);
});
test("the state of a report: five sentences, none from the text of an action", () => {
  const e = (type, action = "stock.request", more = {}) => ({ type, data: { action, text: "1,805 doses", ...more } });
  assert.match(stateOf([e("action.asked")]), /waiting for a yes/); assert.match(stateOf([e("action.asked"), e("action.rejected")]), /answer was no/); assert.match(stateOf([e("action.asked"), e("action.approved"), e("action.done")]), /has been asked/); assert.match(stateOf([e("action.asked"), e("action.failed")]), /written down/);
  assert.match(stateOf([e("action.done", "message.staff", { to: { role: "district" } })]), /district officer/); assert.match(stateOf([]), /written down/);
});
test("silence is never the answer: the question the desk has just offered is answered, typed and spoken, and what sounds like its own voice makes it ask, once", async () => {
  const W = "What can you do for me?", OPEN = "What is open in my area?", OFFER = "I can take a report, tell you what became of your reports, and say what is open in your area.", answers = { [W]: { say: OFFER }, [OPEN]: { say: "Nothing is open." }, "Tell you what became of your reports.": { say: "Not that." } };
  for (const typed of [true, false]) { const { talk, said } = start({ answers }); talk.joined(); await soon(); talk.final(W, typed); await soon(); assert.equal(said.at(-1), OFFER); talk.final(OPEN, typed); await soon(); assert.equal(said.at(-1), "Nothing is open.", String(typed)); }
  const t = start({ answers }); t.talk.joined(); await soon(); t.talk.final(W); await soon(); t.talk.final("Tell you what became of your reports.", true); await soon(); assert.equal(t.said.at(-1), "Not that.", "typed words are never an echo");
  const e = start({ answers }); e.talk.joined(); await soon(); e.talk.final(W); await soon(); e.talk.started(); e.talk.final("Tell you what became of your reports."); await soon(); assert.equal(e.said.at(-1), SAY.sorry); e.talk.started(); e.talk.final("Sorry, please say that again."); await soon(); assert.equal(e.said.filter((x) => x === SAY.sorry).length, 1, "its own echo doesn't keep it asking");
  await e.wait(); assert.equal(e.said.at(-1), SAY.more, "and it still waits for something"); e.talk.final(OPEN); await soon(); assert.equal(e.said.at(-1), "Nothing is open.");
});
test("called: words that sound like the desk's question make it ask again, once; typed ones never do", async () => {
  const Q2 = "Shall I ask the warehouse for more medicine for Belozu?", make = () => { const said = [], brief = makeBrief({ wait: { answer: 5000, buttons: 5000, bye: 5 }, item: { text: `Medicine is running out. ${Q2}`, question: Q2, step: { label: "Ask", contents_hash: "h" }, place: "Belozu" }, line: { say: async (x) => { said.push(x); }, hush() {}, finish: async () => null }, answer: async () => ({ ok: true, say: "" }), ended: async () => {} }); return { said, brief }; };
  const a = make(); a.brief.joined(); await soon(); a.brief.final("Ask the warehouse for more medicine."); await soon(); assert.equal(a.said.at(-1), `${SAY.sorry} ${Q2}`); a.brief.final("Ask the warehouse for more medicine."); await soon(); assert.equal(a.said.filter((x) => x.startsWith(SAY.sorry)).length, 1); assert.equal(a.brief.view().result ?? null, null); await a.brief.hangUp("done");
  const b = make(); b.brief.joined(); await soon(); b.brief.final("Ask the warehouse for more medicine.", true); await soon(); assert.equal(b.said.at(-1), ASIDE.unclear); assert.equal(b.brief.view().result ?? null, null); await b.brief.hangUp("done");
});
test("the desk's question said back to it: asked again without the model, which could take it for an answer", async () => {
  const { talk, said, passed, asked } = start({ answers: { [REPORT]: { report: REPORT }, "Is that right? Please say yes or no.": { say: "Yes, that's right." } } }); talk.joined(); await soon(); talk.final(REPORT, true); await soon(); const n = asked.length;
  talk.final("Is that right? Please say yes or no.", true); await soon(); assert.equal(said.at(-1), SAY.answer); assert.equal(asked.length, n); assert.equal(passed.length, 0); talk.final("Yes.", true); await soon(); assert.deepEqual(passed.map((p) => p.confirmed), [true]);
});
test("a yes while something added isn't read back yet confirms nothing; both are read back, and the next yes counts for both", async () => {
  const ADD = "About sixty children are still waiting."; for (const button of [false, true]) {
    const { talk, said, passed } = start({ answers: { [REPORT]: { report: REPORT }, [ADD]: { report: `${REPORT} ${ADD}` } } }); talk.joined(); await soon(); talk.final(REPORT); await soon();
    talk.final(ADD); if (button) talk.yes(); else talk.final("That's right."); await soon(); assert.deepEqual(passed, []); assert.match(said.at(-1), /sixty children are still waiting\. Is that right\?$/);
    talk.final("Yes."); await soon(); assert.equal(passed.length, 1); assert.equal(passed[0].confirmed, true); assert.match(passed[0].text, /medicine.*sixty children/s); await talk.hangUp("caller"); assert.equal(passed.length, 1);
  }
});
test("the question typed back again and again: the desk answers every time", async () => {
  const { talk, said, passed } = start({ answers: { [REPORT]: { report: REPORT } } }); talk.joined(); await soon(); talk.final(REPORT, true); await soon();
  for (let i = 0; i < 4; i++) { const n = said.length; talk.final("Is that right? Please say yes or no.", true); await soon(); assert.equal(said.length, n + 1); assert.equal(said.at(-1), SAY.answer); } assert.deepEqual(passed, []);
});

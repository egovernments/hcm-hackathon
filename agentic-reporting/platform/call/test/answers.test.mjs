import test from "node:test";
import assert from "node:assert/strict";
import { makeTalk } from "../lib/talk.mjs";
import { SAY } from "../lib/words.mjs";
import { ASIDE, makeBrief } from "../lib/brief.mjs";
import { DEPOT } from "../lib/order.mjs";
import { ADDED, NOT_YES, pieces, YES } from "./answers.mjs";

const REPORT = "We have run out of medicine in Belozu.", soon = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
/** ask: "read" the desk has just read the report back, "asked" it has asked "Is that right? Please say yes or no." during: the desk is still speaking. model: one beside it that doesn't answer. */
async function start({ ask = "read", during = false, model = false, last = null } = {}) {
  const passed = [], said = []; let due = null, stay = false, release = null;
  const talk = makeTalk({ id: "c", places: ["Belozu", "Triavizu", "Belepim"], ...(model && { sorter: async () => { throw Object.assign(new Error("x"), { code: "failed" }); } }), pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; },
    line: { say: (t) => { said.push(t); return stay ? new Promise((r) => { release = r; }) : Promise.resolve(); }, hush() {}, finish: async () => last, prepare() {} },
    timers: { set: (f, ms) => { if (ms !== 1500) due = f; return 1; }, clear: () => { due = null; } } });
  talk.joined(); await soon(); if (ask === "read") stay = during; talk.final(REPORT, true); await soon(); if (ask === "asked") { stay = during; due(); await soon(); }
  assert.equal(talk.view().phase, "confirming"); assert.equal(said.at(-1), ask === "asked" ? SAY.answer : SAY.heard(REPORT));
  return { talk, passed, said, stop: async () => { stay = false; release?.(); await soon(); } };
}
const ways = []; for (const ask of ["read", "asked"]) for (const model of [false, true]) for (const typed of [false, true]) ways.push({ ask, model, typed });

/** Spoken right after the desk's question, these may be the desk's own words: it asks once more, and then they count. */
const AGAIN = { read: ["Right."], asked: ["Yes, that is right.", "Yes, that right"] };
test("the table: every ordinary yes confirms, typed or spoken, once the desk has finished", async () => {
  for (const w of ways) for (const t of YES) { const { talk, passed, said } = await start(w); talk.final(t, w.typed); await soon(); if (!passed.length && AGAIN[w.ask].includes(t) && !w.typed) { assert.equal(said.at(-1), SAY.sorry); talk.final(t); await soon(); } assert.deepEqual(passed.map((p) => p.confirmed), [true], `${t} ${JSON.stringify(w)}`); }
});
test("the table: a question said back, a doubt or a no never confirms, and nor does it when hanging up", async () => {
  for (const w of ways) for (const t of NOT_YES) {
    const { talk, passed } = await start(w); talk.final(t, w.typed); await soon(); assert.ok(!passed.some((p) => p.confirmed), `${t} ${JSON.stringify(w)}`);
    if (!w.typed) { const h = await start({ ...w, last: { text: t } }); await h.talk.hangUp("caller"); assert.ok(!h.passed.some((p) => p.confirmed), `hanging up: ${t}`); }
  }
});
test("the table: an addition stands in the report that is passed on", async () => {
  for (const w of ways) for (const t of ADDED) {
    const { talk, passed } = await start(w); talk.final(t, w.typed); await soon(); if (talk.view().phase === "confirming") { talk.final("Yes.", w.typed); await soon(); } await talk.hangUp("caller");
    const all = passed.map((p) => p.text).join(" ").toLowerCase(); for (const x of t.toLowerCase().replace(/^yes, /, "").match(/[a-z]+/g)) assert.ok(all.includes(x), `${t}: "${x}" is missing in "${all}" ${JSON.stringify(w)}`);
  }
});
test("the table: of the desk's own words, misheard, only a plain yes or right can confirm, and nothing of it while the desk is speaking", async () => {
  for (const ask of ["read", "asked"]) for (const during of [false, true]) {
    const own = ask === "asked" ? SAY.answer : SAY.heard(REPORT), hit = [];
    for (const t of pieces(own)) { const { talk, passed } = await start({ ask, during }); talk.started(); talk.final(t); await soon(3); if (passed.some((p) => p.confirmed)) hit.push(t); }
    const fine = during ? ["i yes", "yes i"] : ask === "read" ? [] : ["right", "yes", "i yes", "yes i"]; assert.deepEqual(hit.filter((t) => !fine.includes(t)), [], `${ask} ${during}`);
  }
});
test("a yes while the desk says \"Please say yes or no\" is asked for again; one during the reading back doesn't count, and the report is read out", async () => {
  const { talk, passed, said, stop } = await start({ ask: "asked", during: true }); talk.started(); talk.partial("yes"); await stop(); talk.final("Yes."); await soon(); assert.equal(passed.length, 0); assert.equal(said.at(-1), SAY.sorry); talk.final("Yes."); await soon(); assert.deepEqual(passed.map((p) => p.confirmed), [true]);
  const h = await start({ ask: "asked", during: true, last: { text: "yes" } }); h.talk.started(); await h.talk.hangUp("caller"); assert.deepEqual(h.passed.map((p) => p.confirmed), [false]);
  const r = await start({ during: true }); r.talk.started(); r.talk.final("Yes."); await soon(); assert.equal(r.passed.length, 0); assert.equal(r.said.at(-1), SAY.heard(REPORT)); await r.stop(); r.talk.final("Yes."); await soon(); assert.deepEqual(r.passed.map((p) => p.confirmed), [true]);
});
test("the desk's first question never has yes or no in it, so an echo can't answer it; only the second one, after an unclear answer or none, says \"Please say yes or no\"", () => {
  for (const q of [SAY.heard(REPORT), SAY.long, SAY.onScreen, SAY.meant("Belozo", "Belozu"), DEPOT.amount, ASIDE.amount, ASIDE.unclear, ASIDE.unclear_plain, DEPOT.where, SAY.where]) assert.doesNotMatch(q, /\b(?:yes|yeah|no|okay)\b/i, q);
  for (const q of [SAY.answer, DEPOT.yes]) assert.match(q, /Please say yes/);
});
test("\"right\" just after \"Is that right?\" is asked for again, on the line or when hanging up; yes counts at once", async () => {
  const a = await start(); a.talk.started(); a.talk.final("right"); await soon(); assert.equal(a.passed.length, 0); assert.equal(a.said.at(-1), SAY.sorry); a.talk.final("Right."); await soon(); assert.deepEqual(a.passed.map((p) => p.confirmed), [true]);
  const b = await start({ last: { text: "right" } }); await b.talk.hangUp("caller"); assert.deepEqual(b.passed.map((p) => p.confirmed), [false]); const c = await start(); c.talk.final("yes"); await soon(); assert.deepEqual(c.passed.map((p) => p.confirmed), [true]);
});
test("a call to a person: a yes from the sentence before the question asks nobody, even if it arrives during the question; the person's own does", async () => {
  const Q = "Shall I ask the warehouse for more medicine for Belozu?";
  for (const s of ["The officer said yes.", "It's waiting for your yes or no.", "She said: yes, please.", "Go ahead was the answer."]) for (const starts of [true, false]) {
    const did = [], said = [], free = []; const own = /go ahead/i.test(s) ? "Go ahead." : "Yes.";
    const b = makeBrief({ item: { text: `${s} ${Q}`, question: Q, step: { label: "Ask", contents_hash: "h" }, place: "Zemebodor/Belepim" }, line: { say: (t) => { said.push(t); return new Promise((r) => free.push(r)); }, hush() {}, finish: async () => null }, answer: async (a) => { did.push(a); return { ok: true, say: "Thank you." }; }, ended: async () => {}, timers: { set: () => 1, clear() {} } });
    const next = async () => { free.shift()?.(); await soon(); }; b.joined(); await soon(); while (said.at(-1) !== Q) { if (starts && !free.done) { free.done = true; b.started(); } await next(); assert.ok(said.length < 9); }
    b.final(own); await soon(); assert.deepEqual(did, [], `${s} ${starts}`); await next(); assert.match(said.at(-1), /say that again/); await next(); b.started(); b.final(own); await soon(); assert.deepEqual(did, ["yes"], `${s} ${starts}`); await b.hangUp("caller");
  }
});

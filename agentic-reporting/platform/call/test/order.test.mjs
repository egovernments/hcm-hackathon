// "Contact the warehouse" within a call: nothing goes out before a clear yes to the engine's own question.
import assert from "node:assert/strict";
import test from "node:test";
import { DEPOT, placeFrom } from "../lib/order.mjs";
import { makeTalk } from "../lib/talk.mjs";
import { SAY } from "../lib/words.mjs";

const soon = () => new Promise((r) => setTimeout(r, 15)), T = "Zemebodor/Belepim/Triavizu", B = "Zemebodor/Belepim/Belozu", ASK = "Shall I ask the warehouse for more medicine for Triavizu?", DONE = "The warehouse is being asked for Triavizu now. The message is simulated.";
function start({ hold = null, about = null, may = true, places = [T, B], check, send, sorter, last = null, pass } = {}) {
  const said = [], checked = [], went = [], passed = []; let due = null;
  const depot = may ? { places, check: check ?? (async (o) => { checked.push({ place: o.place, again: o.again }); return { ok: true, state: "free", question: ASK, contents_hash: "h1" }; }), send: async (o) => { went.push({ place: o.place, key: o.key, by: o.by, contents_hash: o.contents_hash, again: o.again }); return send ? send(went.length) : { ok: true, state: "approved", say: DONE }; } } : null;
  const talk = makeTalk({ id: "c1", line: { say: async (t) => { said.push(t); if (hold && t === DEPOT.yes) await hold; }, hush() {}, finish: async () => last }, about, depot: () => depot, sorter, own: ["Zemebodor", "Belepim", "Triavizu", "Belozu"], pass: pass ?? (async (p) => { passed.push(p.text); return { ok: true, chain: "ev" }; }), timers: { set: (f, ms) => { if (ms !== 1500) due = f; return ms; }, clear: () => { due = null; } } });
  const ok = () => talk.yes(talk.view().warehouse?.ref ?? null); return { talk, ok, said, checked, went, passed, wait: async () => { const f = due; due = null; f(); await soon(); } };
}
test("by button: the place, the engine's question, yes, once, and what came of it", async () => {
  const c = start({ about: { place: null } }); c.talk.joined(); await soon(); assert.deepEqual(c.said, [DEPOT.where]); assert.deepEqual(c.talk.view().warehouse.places, [T, B]); c.talk.warehouse(T); await soon(); assert.equal(c.said.at(-1), ASK); assert.equal(c.went.length, 0);
  c.ok(); c.ok(); await soon(); assert.deepEqual(c.went, [{ place: T, key: "call:c1:warehouse:1", by: "button", contents_hash: "h1", again: false }]); assert.equal(c.said.at(-1), DONE); assert.equal(c.talk.view().warehouse.state, "approved"); await c.talk.hangUp("caller"); assert.deepEqual(c.passed, []);
});
test("by voice: the place is named, a no and silence ask nobody", async () => {
  const c = start({ about: { place: null } }); c.talk.joined(); await soon(); c.talk.final("For Triavizu, please."); await soon(); assert.equal(c.said.at(-1), ASK); c.talk.final("No."); await soon(); assert.equal(c.said.at(-1), DEPOT.no); assert.equal(c.went.length, 0);
  c.talk.warehouse(T); await soon(); await c.wait(); assert.equal(c.said.at(-1), DEPOT.yes); await c.wait(); assert.equal(c.said.at(-1), DEPOT.unanswered); assert.equal(c.went.length, 0); await c.talk.hangUp("caller"); assert.deepEqual(c.passed, []);
});
test("yes with something else in it isn't a clear yes", async () => {
  const c = start({ about: { place: T } }); c.talk.joined(); await soon(); c.talk.final("Yes, but only for Belozu."); await soon(); assert.equal(c.went.length, 0); assert.ok(c.said.at(-1).endsWith(DEPOT.yes)); c.talk.final("Yes, please."); await soon(); assert.equal(c.went.length, 1); assert.equal(c.went[0].by, "voice");
});
test("no answer from the engine: the same request once more, and never 'asked' when nobody knows", async () => {
  const c = start({ about: { place: T }, send: async () => ({ ok: false, code: "lost" }) }); c.talk.joined(); await soon(); c.ok(); await soon(); assert.equal(c.went.length, 2); assert.equal(c.went[0].key, c.went[1].key); assert.equal(c.said.at(-1), DEPOT.unsure); assert.equal(c.talk.view().warehouse.state, null);
});
test("something changed since the question: it is asked again, and only a new yes counts", async () => {
  const c = start({ about: { place: T }, send: async (n) => (n === 1 ? { ok: false, code: "changed" } : { ok: true, state: "approved", say: DONE }) }); c.talk.joined(); await soon(); c.ok(); await soon(); assert.equal(c.went.length, 1); assert.equal(c.said.at(-1), ASK); c.ok(); await soon(); assert.equal(c.went.length, 2); assert.equal(c.said.at(-1), DONE);
});
test("a yes right before hanging up counts, a hang-up without it doesn't", async () => {
  const a = start({ about: { place: T }, last: { text: "Yes." } }); a.talk.joined(); await soon(); await a.talk.hangUp("caller"); assert.equal(a.went.length, 1); assert.equal(a.talk.view().warehouse.state, "approved");
  const b = start({ about: { place: T } }); b.talk.joined(); await soon(); await b.talk.hangUp("caller"); assert.equal(b.went.length, 0); assert.deepEqual(b.passed, []);
});
const model = (answer) => async ({ text }) => ({ report: null, say: null, end: false, urgent: false, ...answer(text) });
test("said in the middle of a call; with a report in the same breath the report goes first", async () => {
  const c = start({ sorter: model((t) => (/ask the warehouse/.test(t) ? { warehouse: { place: "Triavizu", medicine: null, quantity: null, again: false }, report: /run out/.test(t) ? "We have run out in Triavizu." : null } : {})) }); c.talk.joined(); await soon();
  c.talk.final("Please ask the warehouse for medicine for Triavizu"); await soon(); assert.equal(c.said.at(-1), ASK); c.talk.no(); await soon(); c.talk.final("We have run out in Triavizu. Please ask the warehouse."); await soon(); assert.equal(c.talk.view().phase, "confirming"); c.ok(); await soon(); await soon(); assert.deepEqual(c.passed, ["We have run out in Triavizu."]); assert.equal(c.said.at(-1), ASK); assert.equal(c.went.length, 0);
});
test("who may not ask the warehouse says it as a report, and the officer decides", async () => {
  const words = "Please ask the warehouse for medicine for Triavizu", c = start({ may: false, sorter: model(() => ({ warehouse: { place: "Triavizu" } })) }); c.talk.joined(); await soon(); c.talk.final(words); await soon(); assert.equal(c.said.at(-1), SAY.heard(words)); assert.equal(c.talk.warehouse(T), false); c.ok(); await soon(); assert.deepEqual(c.passed, [words]);
});
test("a second quick yes never answers the next question", async () => {
  const c = start({ about: { place: T }, send: async (n) => (n === 1 ? { ok: false, code: "already" } : { ok: true, state: "approved", say: DONE }) }); c.talk.joined(); await soon(); const first = c.talk.view().warehouse.ref; assert.notEqual(c.talk.yes(first), false); await soon(); assert.equal(c.talk.view().warehouse.step, "yes"); assert.notEqual(c.talk.view().warehouse.ref, first);
  assert.equal(c.talk.yes(first), false); assert.equal(c.talk.yes(), false); c.talk.final("Yes."); await soon(); assert.equal(c.went.length, 1); assert.equal(c.said.at(-1), DEPOT.yes); c.ok(); await soon(); assert.equal(c.went.length, 2); assert.equal(c.went[1].again, true); assert.equal(c.talk.yes(first), false);
});
test("a question or a doubt with a yes in it asks nobody", async () => {
  for (const w of ["What happens if I say yes?", "Yes?", "Yes, but wait", "I can't say yes yet", "Not yes"]) { const c = start({ about: { place: T } }); c.talk.joined(); await soon(); c.talk.final(w); await soon(); assert.equal(c.went.length, 0, w); assert.equal(c.talk.view().warehouse.step, "yes", w); assert.equal(c.said.at(-1), DEPOT.yes, w); await c.talk.hangUp("caller"); }
  const d = start({ about: { place: T }, last: { text: "Yes?" } }); d.talk.joined(); await soon(); await d.talk.hangUp("caller"); assert.equal(d.went.length, 0);
});
test("a yes with an amount: the desk says that it can only ask without one", async () => { const c = start({ about: { place: T } }); c.talk.joined(); await soon(); c.talk.final("Yes, send 500 for Triavizu."); await soon(); assert.equal(c.went.length, 0); assert.equal(c.said.at(-1), DEPOT.amount); c.talk.final("Yes, let's do it."); await soon(); assert.equal(c.went.length, 1); });
test("the place is put right before the yes: the warehouse is offered for the place that was passed on, never for the first one", async () => {
  const first = { place: "Triavizu", medicine: null, quantity: null, again: false }, run = async (after, places = [T, B]) => {
    const c = start({ places, sorter: model((t) => (/run out/.test(t) ? { warehouse: first, report: "We have run out in Triavizu." } : { report: after })) }); c.talk.joined(); await soon();
    c.talk.final("We have run out in Triavizu."); await soon(); c.talk.final("Sorry, I mixed that up, it is another village."); await soon(); assert.equal(c.talk.view().draft, after); c.ok(); await soon(); await soon(); assert.deepEqual(c.passed, [after]); assert.equal(c.went.length, 0); return c; };
  assert.deepEqual((await run("We have run out in Belozu.")).checked, [{ place: B, again: false }]);
  const two = await run("We have run out in Belozu and Belepim."); assert.deepEqual(two.checked, [{ place: B, again: false }]);
  const other = await run("We have run out in Belepim."); assert.deepEqual(other.checked, []); assert.equal(other.said.at(-1), DEPOT.where);
  assert.deepEqual((await run("Not in Triavizu, in Belozu the medicine has run out.")).checked, [{ place: B, again: false }]);
  for (const [text, want] of [["Not in Triavizu, in O'Neil-ville it ran out.", "O'Neil-ville"], ["Not only in Triavizu, in Belozu too.", "Triavizu"], ["Not in Triavizu.", null], ["It ran out.", "Triavizu"]]) assert.equal(placeFrom(first, text, [T, B, "Zemebodor/Belepim/O'Neil-ville"]).place, want, text);
  const one = await run("We have run out in Belozu.", [T]); assert.deepEqual(one.checked, []); assert.equal(one.said.at(-1), SAY.passed); assert.equal(one.talk.view().warehouse, null);
});
test("a yes from while the desk says \"Please say yes or no\" asks nobody, on the line or when hanging up; the next one does", async () => {
  for (const last of [null, { text: "yes" }]) {
    let free; const c = start({ about: { place: T }, last, hold: new Promise((r) => { free = r; }) }); c.talk.joined(); await soon(); await c.wait(); assert.equal(c.said.at(-1), DEPOT.yes); c.talk.started(); c.talk.partial("yes");
    if (last) { await c.talk.hangUp("caller"); assert.equal(c.went.length, 0); continue; }
    free(); await soon(); c.talk.final("Yes."); await soon(); assert.equal(c.went.length, 0); c.talk.final("Yes."); await soon(); assert.equal(c.went.length, 1);
  }
});

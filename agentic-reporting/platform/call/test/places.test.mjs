import test from "node:test";
import assert from "node:assert/strict";
import { closest } from "../lib/places.mjs";
import { makeTalk } from "../lib/talk.mjs";
import { SAY } from "../lib/words.mjs";

const OWN = ["Zemebodor", "Belepim", "Belozu"], soon = () => new Promise((r) => setTimeout(r, 5)), ODD = "We have run out of medicine. The Umbellazu. since this morning.";
function start() { const said = [], passed = [], ready = [], notes = [], talk = makeTalk({ id: "p", own: OWN, places: [...OWN, "Triavizu"], asked: (x) => notes.push(x), line: { say: async (t) => { said.push(t); }, hush() {}, finish: async () => null, prepare: (t) => ready.push(t) }, pass: async (p) => { passed.push(p); return { ok: true, chain: "e" }; } }); talk.joined(); return { talk, said, passed, ready, notes }; }
const hear = async (t, ...words) => { for (const w of words) { await soon(); t.final(w); } await soon(); };

test("what sounds like a place, and what doesn't", () => {
  for (const [text, heard, place] of [[ODD, "The Umbellazu", "Belozu"], ["No medicine. The Imbella Zoo since this morning.", "The Imbella Zoo", "Belozu"], ["No medicine in Balazu.", "Balazu", "Belozu"], ["No medicine in Belize.", "Belize", "Belozu"], ["Two are sick in Bella Pim.", "Bella Pim", "Belepim"], ["The team in Zemi Bodo waits", "Zemi Bodo", "Zemebodor"]]) { const c = closest(text, OWN); assert.deepEqual([c.heard, c.place, text.slice(c.from, c.to)], [heard, place, heard], text); }
  assert.ok(closest("No medicine in belozu.", OWN).known);
  for (const t of ["We have run out of medicine at the school.", "The team is waiting below the bridge.", "Boxes were stolen last night", "The blue lorry is stuck", "The community leader refuses the vaccination", "The refrigerator is broken since Monday", ""]) assert.deepEqual(closest(t, OWN), {}, t);
});
test("did you mean Belozu: only after a yes it stands in the report, and all of it is read back", async () => {
  const { talk, said, passed, notes } = start(); await soon(); talk.early(ODD); await hear(talk, ODD); assert.equal(said.at(-1), `${SAY.care} I heard: The Umbellazu. Did you mean Belozu?`, "nobody can tell what the odd word means, so the gentler advice comes first"); assert.deepEqual(talk.view().ask, { heard: "The Umbellazu", place: "Belozu", places: [] }); assert.match(talk.owed().map((o) => o.text).join(), /Umbellazu/);
  await hear(talk, "Yes."); assert.equal(talk.view().phase, "confirming"); assert.equal(talk.view().draft, "We have run out of medicine. Belozu. since this morning."); assert.equal(said.at(-1), SAY.heard(talk.view().draft)); assert.equal(passed.length, 0); assert.ok(talk.view().said.some((s) => s.text === ODD));
  await hear(talk, "Yes, that's right."); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [["We have run out of medicine. Belozu. since this morning.", true]]); assert.ok(!/Umbel|Belozu/.test(JSON.stringify(notes))); await talk.hangUp("caller"); assert.equal(passed.length, 1);
});
test("no, or another place in one go", async () => {
  for (const [words, end] of [[["No.", "Belepim."], "Belepim"], [["No, Belepim."], "Belepim"], [["No, Belepim, not Belozu."], "Belepim"], [["not Belozu", "Zemebodor"], "Zemebodor"]]) { const { talk, passed } = start(); await hear(talk, "No medicine in Balazu.", ...words); assert.equal(talk.view().phase, "confirming", words.join()); assert.equal(talk.view().draft, `No medicine in ${end}.`); assert.equal(passed.length, 0); await talk.hangUp("caller"); }
});
test("no place at all: asked once, by voice or button, and never in a circle", async () => {
  const a = start(); await hear(a.talk, "We have run out of medicine at the school."); assert.equal(a.said.at(-1), "Which place?"); assert.deepEqual(a.talk.view().ask, { heard: null, place: null, places: OWN }); await hear(a.talk, "In Belozu."); assert.equal(a.talk.view().draft, "We have run out of medicine at the school, in Belozu."); await a.talk.hangUp("caller");
  const b = start(); await hear(b.talk, "We have run out of medicine at the school.", "Belazoo."); assert.equal(b.said.at(-1), "I heard: Belazoo. Did you mean Belozu?"); await hear(b.talk, "Yes."); assert.equal(b.talk.view().draft, "We have run out of medicine at the school, in Belozu."); await b.talk.hangUp("caller");
  const c = start(); await hear(c.talk, "We have run out of medicine at the school.", "Somewhere near the river."); assert.equal(c.talk.view().phase, "confirming"); assert.match(c.talk.view().draft, /school\. Somewhere near the river\.$/); await hear(c.talk, "And two children are sick there."); assert.match(c.talk.view().draft, /sick there\.$/); assert.equal(c.said.filter((s) => s === "Which place?").length, 1); await c.talk.hangUp("caller");
});
test("hanging up at the question: the words go out as heard, not confirmed", async () => { const { talk, passed } = start(); await hear(talk, ODD); await talk.hangUp("caller"); assert.deepEqual(passed.map((p) => [p.text, p.confirmed]), [[ODD, false]]); });
test("a pause while the question is open: nothing heard gets lost", async () => {
  const { talk, said, passed } = start(); await hear(talk, "We have run out of medicine.", "The Umbellazu.", "since this morning."); assert.equal(said.at(-1), "I heard: Umbellazu. Did you mean Belozu?"); assert.match(talk.owed().map((o) => o.text).join(), /medicine, in Umbellazu\. since this morning\./);
  await hear(talk, "Yes."); assert.equal(talk.view().draft, "We have run out of medicine, in Belozu. since this morning."); await hear(talk, "Imbolozu."); assert.equal(talk.view().draft, "We have run out of medicine, in Belozu. since this morning."); await hear(talk, "Yes."); assert.equal(passed.length, 1); await talk.hangUp("caller");
  const d = start(); await hear(d.talk, "No medicine in Balazu.", "No.", "Bella Pim."); assert.equal(d.said.at(-1), "I heard: Bella Pim. Did you mean Belepim?"); await hear(d.talk, "Yes."); assert.equal(d.talk.view().draft, "No medicine in Belepim."); await d.talk.hangUp("caller");
});

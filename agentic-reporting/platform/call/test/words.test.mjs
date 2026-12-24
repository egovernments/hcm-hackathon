import test from "node:test";
import assert from "node:assert/strict";
import { answerIn, correct, echo, empty, MARK, MAX, SAY, split, ownWords } from "../lib/words.mjs";

test("yes and no, also inside a short sentence", () => {
  for (const t of ["Yes.", "yeah", "That's right.", "Yes, that is correct, thank you", "OK"]) assert.deepEqual(answerIn(t), { answer: "yes", more: "" }, t);
  for (const t of ["No.", "That's not right", "no that's wrong", "Nope"]) assert.deepEqual(answerIn(t), { answer: "no", more: "" }, t);
  for (const t of ["Hello", "um", ""]) assert.equal(answerIn(t).answer, null, t);
});
test("more words are never taken for a plain yes or no", () => {
  assert.deepEqual(answerIn("Yes, and a child is sick."), { answer: "yes", more: "and a child is sick." });
  assert.deepEqual(answerIn("No, it was in Belozu"), { answer: "no", more: "it was in Belozu" });
  for (const t of ["We have no more medicine", "No more medicine in Belozu", "No medicine since morning", "right now a child is vomiting", "The child is not well"]) assert.deepEqual(answerIn(t), { answer: null, more: t }, t);
});
test("greetings alone are no report", () => { assert.ok(empty("Hello, hello?")); assert.ok(!empty("Hello, medicine is finished")); });
test("the desk's own voice isn't taken for the caller's", () => { assert.ok(echo("tell me what has happened", SAY.greeting)); assert.ok(!echo("right", SAY.answer)); assert.ok(!echo("medicine has run out in Belozu", SAY.greeting)); });
test("long text is split, nothing is cut or lost, and every part fits with its mark", () => {
  const text = Array.from({ length: 420 }, (_, i) => `word${i}${i % 17 ? "" : "."}`).join(" "), parts = split(text);
  assert.ok(parts.length > 2); for (const p of parts) assert.ok((MARK + p).length <= MAX);
  assert.equal(parts.map((p, i) => p.replace(`Part ${i + 1} of ${parts.length}: `, "")).join(" "), text);
  const solid = "x".repeat(2500); assert.equal(split(solid).map((p) => p.replace(/^Part \d of \d: /, "")).join(""), solid);
  assert.deepEqual(split("short"), ["short"]); assert.deepEqual(split("  "), []);
});
test("corrections in one go, always shown again before a yes", () => {
  const P = ["Zemebodor", "Belepim", "Belozu", "Triavizu"], r = "We have run out of medicine in Belozu.";
  for (const t of ["Belepim, not Belozu", "it's Belepim, not Belozu.", "not Belozu, Belepim", "not Belozu but Belepim", "Belepim", "in Belepim."]) assert.equal(correct(r, t, P), "We have run out of medicine in Belepim.", t);
  assert.equal(correct(r, "Belepim not Bellozu", P), "We have run out of medicine in Belepim."); assert.equal(correct("Forty children wait in Belozu", "fourteen, not forty", P), "fourteen children wait in Belozu");
  for (const t of ["and a child is sick", "something else", "London", "not good"]) assert.equal(correct(r, t, P), null, t); assert.equal(correct("From Belozu to Belepim", "Triavizu", P), null);
  assert.equal(answerIn("No, Belepim, not Belozu").more, "Belepim, not Belozu"); assert.equal(answerIn("Yes, that's right, and a child is sick").more, "and a child is sick"); assert.equal(answerIn("That's wrong, it's Belepim").answer, "no");
});
test("a question the desk has just offered is the caller's, its own sentence isn't", async () => {
  const { HOW } = await import("../lib/mind.mjs"), area = HOW.area.what_you_can_do, inCall = HOW.in.what_you_can_do;
  for (const [t, own] of [["What is open in my area?", area], ["what is open in my area", area], ["What became of my reports?", area], ["Can I take a report?", area], ["Can you repeat the report?", inCall], ["Can I ask for news of my own reports?", "You can report something, or ask for news of your own reports."], ["I want to report something.", "You can report something, or ask for news of your own reports."], ["What more is there?", "If there is more, say it now."]]) assert.equal(ownWords(t, own), false, t);
  for (const [t, own] of [["tell you what became of your reports", area], ["what is open in your area", area], ["Tell me what has happened and where", SAY.greeting], ["Shall I ask the warehouse for more medicine", "Shall I ask the warehouse for more medicine for Belozu?"], ["Sorry, please say that again", SAY.sorry]]) assert.equal(ownWords(t, own), true, t);
});

// A wish for the warehouse: nothing is made up, nothing is sent. No network, no money.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeMind, SAID } from "../lib/mind.mjs";
import { amount, shortage, wishOf } from "../lib/wish.mjs";

const places = ["Triavizu", "Belozu"], w = (wish, more = {}) => ({ wish, place: "", medicine: "", quantity: "", ...more }), of = (text, x, more = {}) => wishOf(x, { text, places, ...more });
test("place, medicine and amount only as they were said", () => {
  assert.deepEqual(of("Send sixty doses of SPAQ to Triavizu.", w("ask", { place: "Triavizu", medicine: "SPAQ", quantity: "sixty doses" })), { place: "Triavizu", medicine: "SPAQ", quantity: "60 doses", again: false });
  assert.deepEqual(of("Send more medicine to Triavizu.", w("ask", { place: "Triavizu", medicine: "amoxicillin", quantity: "100 doses" })), { place: "Triavizu", medicine: null, quantity: null, again: false });
  assert.deepEqual(of("Tell the warehouse.", w("ask", { place: "Belozu", medicine: "medicine" })), { place: null, medicine: null, quantity: null, again: false });
  assert.equal(of("Tell the warehouse to send more there.", w("ask", { place: "Belozu" }), { earlier: "Medicine is finished in Belozu." }).place, "Belozu"); assert.equal(of("Ask them again.", w("again"), {}).again, true); assert.equal(of("Send more to Triavisu", w("ask")).place, "Triavizu");
});
test("children are no amount of medicine", () => {
  assert.equal(amount("sixty", "Sixty children are waiting, ask the warehouse."), null); assert.equal(amount("60 tablets", "Send 60 tablets"), "60 tablets"); assert.equal(amount("20 boxes", "Please send twenty boxes"), "20 boxes"); assert.equal(amount("60", "Send 60 to Belozu"), "60"); assert.equal(amount("", "Send some"), null);
});
test("taken back, or only a question: no wish", () => {
  for (const t of ["No, wait.", "No, wait, don't tell the warehouse.", "Don't ask the warehouse yet.", "Never mind the warehouse.", "Did you ask the warehouse again?", "Has more medicine been sent?"]) assert.equal(of(t, w("ask", { place: "Triavizu" })), null, t);
  assert.ok(of("Can you ask the warehouse for Triavizu?", w("ask"))); assert.equal(of("Hello.", w("ask")), null); assert.equal(of("Send more", w("none")), null);
});
function desk(t, reply) {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "wish-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, "");
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async () => ({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ kind: "other", report: "", urgent: false, look_up: "none", say: "I have sent it.", end: false, ...reply }) }] }) } } }); t.after(() => mind.close());
  return (text, role, more = {}) => mind.turn({ kind: "out", text, places, caller: { role }, tools: {}, ...more });
}
test("an officer gets the wish without a word from the model; a supervisor's wish goes as a report to the officer", async (t) => {
  const ask = desk(t, { warehouse: w("ask", { place: "Triavizu" }) }), text = "Tell the warehouse to send more medicine to Triavizu.";
  const o = await ask(text, "District data officer"); assert.deepEqual([o.report, o.say, o.warehouse], [null, null, { place: "Triavizu", medicine: null, quantity: null, again: false }]);
  const s = await ask(text, "Field supervisor"); assert.deepEqual([s.report, s.say, s.warehouse], [text, SAID.officer, null]); assert.deepEqual((await ask(text, "Anything", { tools: { warehouse: false } })).report, text);
  const far = await ask("Send more medicine to Tamboru.", "District data officer"); assert.deepEqual([far.say, far.warehouse, far.report], [SAID.only_own, null, null]);
});
test("a shortage: the report comes first, and the officer is offered the warehouse; danger offers nothing", async (t) => {
  const report = "The medicine has run out in Belozu.", x = { kind: "report", report, say: "", warehouse: w("shortage", { place: "Belozu" }) };
  const r = await desk(t, x)(report, "District data officer"); assert.equal(r.report, report); assert.equal(r.warehouse.place, "Belozu"); assert.equal((await desk(t, x)(report, "Field supervisor")).warehouse, null);
  assert.equal((await desk(t, { ...x, warehouse: w("none") })(report, "District data officer")).warehouse.place, "Belozu", "overlooked by the model");
  for (const y of ["We're out of medicine.", "No more tablets here.", "Medicine is almost finished."]) assert.ok(shortage(y), y); for (const y of ["The medicine hasn't run out.", "The road is blocked.", "Two families refused the medicine."]) assert.ok(!shortage(y), y);
  const text = "The medicine has run out in Belozu and a child can't breathe."; assert.equal((await desk(t, { ...x, report: text, urgent: true })(text, "District data officer")).warehouse, null);
});

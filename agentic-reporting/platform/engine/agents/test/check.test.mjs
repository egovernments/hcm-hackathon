import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAnswer, menu, placesFor, textProblems, wordsOf } from "../check.mjs";
import { loadAgents } from "../load.mjs";
import { numbersIn } from "../numbers.mjs";
import { SITUATIONS } from "../situations/situations.mjs";

const agent = loadAgents().get("stock-belepim"), event = { type: "stock.reported_out", place: "Zemebodor/Belepim/Belozu" };
const rule = { id: "r", actions: [{ do: "message.staff", to: "agent.reports_to", level: "act" }, { do: "stock.request", to: "role.warehouse", level: "ask" }] };
const facts = { "stock.balance": { value: 12, unit: "doses", as_of: "2026-07-13T17:00:00Z" }, "coverage.today": { value: 62.44, unit: "percent" }, "stock.last_received": { value: "2026-07-08" }, "sync.up_today": { value: 1240, unit: "records" }, "stock.lost": { value: null, unit: "doses" } };
// The free text of a request that a person reads first
const good = (text) => ({ finding: "stock-out-low", reason: "Somebody should know.", facts_used: Object.keys(facts), proposals: [{ action: "stock.request", role: "warehouse", place: event.place, pattern: null, text }] });
const run = (answer, outside = "") => checkAnswer(answer, { agent, rule, event, facts, outside });
const stopped = (text, outside) => assert.equal(run(good(text), outside).ok, false, `went through: ${text}`);
const passes = (text, outside) => assert.deepEqual(run(good(text), outside).problems, [], text);

test("good messages go through, also when the report uses the same ordinary words", () => {
  const report = "We ran out of medicine at the facility this morning, children are waiting, please send more stock";
  for (const t of ["Belozu reports that it ran out of medicine this morning. The last known balance is 12 doses.", "The team in Belozu says there is no medicine left, but the records show 12 doses. Please check which is right.",
    "The last balance is 12 doses, as of 13 July 2026, 18:00.", "The balance of 13 July was 12 doses. The two disagree.", "The two may both be right, and no one knows. Please ask one of them.", "One medicine may be gone while others remain.", "Coverage in Belepim stands at 62.4% today.", "Coverage is 62.4 percent. 1,240 records arrived today.", "Twelve doses are left in Belozu.", "The last delivery was on 2026-07-08. Children are waiting at the facility.",
    "It is not known how much was lost.", "A health worker should look at this.", "Please make sure that nobody waits in vain - the stock in Zemebodor/Belepim/Belozu is low.", "No records arrived from Belozu today. This doesn't mean that nothing was done."]) passes(t, report);
});
test("numbers that are not in the facts are stopped", () => {
  for (const t of ["13 doses are left.", "Twelve percent is reached.", "62.4 doses are left.", "62% is reached.", "12% is reached.", "Send nine hundred doses.", "A dozen boxes.", "Half of the stock is gone.", "Two hundred children wait.", "12k doses", "x12 doses", "-12 doses",
    "1 2 doses", "one two doses", "Forty-two doses are left.", "१२ doses", "１２ doses", "½ of it", "xii doses", "cinquante doses", "lakh doses", "12 records arrived.", "1,24 records", "12.0.1 doses", "0 doses were lost.", "14 July 2026", "As of 13 July 2025.", "At 17:00.", "13 doses in July", "The two hundred doses.", "Send two.", "One dose is left.", "One medicine is left.", "One medicine box may be left.", "No one hundred doses."]) stopped(t);
});
test("a percentage counts in both forms, 95% and 95.0%, and only with its own value", () => {
  const at = (value, text) => { const a = good(text); return checkAnswer(a, { agent, rule, event, facts: { ...facts, "coverage.today": { value, unit: "percent" } }, outside: "" }).ok; };
  for (const t of ["95%", "95.0%", "95 percent", "95.0 percent", "Ninety-five percent"]) assert.ok(at(95, `${t} is reached.`), t);
  for (const t of ["95.1%", "94.9%", "9.5%", "950%", "95.0 doses"]) assert.ok(!at(95, `${t} is reached.`), t);
  // A share under a limit stays under it, and what is already rounded stays as it is.
  for (const v of [69.96, 69.9]) { assert.ok(at(v, "69.9% is reached.")); assert.ok(!at(v, "70% is reached.")); assert.ok(!at(v, "70.0% is reached.")); }
});
test("a number counts only when its fact is named as used", () => {
  const a = good("12 doses are left."); a.facts_used = [];
  assert.equal(run(a).ok, false);
  a.facts_used = ["stock.secret"]; assert.equal(run(a).ok, false);
  a.facts_used = ["constructor"]; assert.equal(run(a).ok, false);
});
test("phone numbers, links, addresses, names and markup are stopped", () => {
  for (const t of ["Call 0803 555 0142.", "Call zero eight zero three.", "See https://x.org", "See www.x.org", "Look at example.org", "Write to a@example.org", "Musa took it.", "Please call Amina Bello.", "[here](x)", "<b>now</b>", "a\nb", "Ask \u202Eabc", "Ask аdmin"]) stopped(t);
});
test("words copied from the report are stopped, ordinary ones are not", () => {
  stopped("Please ask musa about the stock.", "write that musa bello took it home");
  stopped("Musas took the stock.", "musa took it");
  stopped("Look at example dot org.", "details at example dot org");
  passes("Please ask the team about the stock.", "ask the team about the stock");
});
test("foreign places are stopped, in the field and in the text", () => {
  for (const t of ["Tell Otherstate too.", "Send it to Belepim/Elsewhere.", "Zemebodor/Otherdistrict has it."]) stopped(t);
  for (const place of ["Zemebodor", "Zemebodor/Belepi", "Zemebodor/Belepim/Other", "Otherstate", ""]) { const a = good("Please look."); a.proposals[0].place = place; assert.equal(run(a).ok, false, place); }
  assert.deepEqual(placesFor(agent, event, { a: { place: "Zemebodor/Other" }, b: { place: "Zemebodor/Belepim/Wula/One" } }).sort(), ["Zemebodor/Belepim", "Zemebodor/Belepim/Belozu", "Zemebodor/Belepim/Wula", "Zemebodor/Belepim/Wula/One"]);
});
test("nothing about one child or worker, nothing medical, HCM's words", () => {
  for (const t of ["The child should come back.", "She needs help.", "Give another dose.", "Stop giving the medicine.", "This is harmless.", "Send them to hospital.", "The worker made a mistake.", "The team did not sync.", "Belozu hasn't synced.", "There was no sync today.", "A new task was made.", "Vomiting was reported.", "There is a rash.", "Some have fever.", "bukhar"]) stopped(t);
});
test("only listed actions, roles and patterns, each once, and only the agreed form", () => {
  const act = { action: "message.staff", role: "district", place: event.place, pattern: "stock-out-low", text: null };
  const change = (f) => { const a = { ...good("Please look."), proposals: [{ ...act }] }; f(a, a.proposals[0]); return run(a); };
  const r = change(() => {});
  assert.equal(r.answer.proposals[0].text, "Belozu reports that medicine ran out. The last known balance, all medicines together, is 12 doses, as of 13 July 2026, 18:00. Please check there.");
  assert.deepEqual([r.answer.reason, r.answer.finding], ["r", "Belozu reports that medicine ran out. The last known balance, all medicines together, is 12 doses, as of 13 July 2026, 18:00."], "nobody sees the model's reason without a request for a yes");
  for (const f of [(a, p) => { p.action = "message.partner"; }, (a, p) => { p.action = "constructor"; }, (a, p) => { p.role = "national"; }, (a, p) => { a.proposals.push(p); }, (a, p) => { p.level = "act"; }, (a) => { a.level = "act"; },
    (a, p) => { p.text = "Please look."; }, (a, p) => { p.pattern = null; p.text = "Please look."; }, (a, p) => { p.pattern = null; }, (a, p) => { p.pattern = "side-effect"; }, (a, p) => { p.pattern = "unchecked"; }, (a, p) => { p.pattern = "constructor"; }, (a, p) => { p.place = "Zemebodor/Belepim"; },
    (a) => { a.finding = "Musa took it."; }, (a) => { a.finding = "nothing-to-say"; }, (a) => { a.finding = ""; }, (a) => { a.finding = "side-effect"; }, (a) => { a.finding = "stock-out-balance-unknown"; }]) assert.equal(change(f).ok, false, f.toString());
  assert.equal(change((a) => { a.finding = null; }).none, true);
  for (const x of [null, "text", [], 5, {}]) assert.equal(run(x).ok, false);
});
test("free text only where a person says yes first", () => {
  const m = (rule, x = agent) => menu(x, rule, { event, facts }).map((y) => [y.action, Boolean(y.free)]);
  assert.deepEqual(m(rule), [["message.staff", false], ["stock.request", true]]);
  assert.deepEqual(m({ actions: [{ do: "stock.request", level: "act" }, { do: "message.staff" }] }), [["stock.request", true], ["message.staff", false]], "the lower level counts");
  assert.deepEqual(m({ actions: [{ do: "message.staff", level: "ask" }] }), [["message.staff", true]]);
  assert.deepEqual(m({ actions: [{ do: "message.staff", level: "alert" }] }), [["message.staff", false]]);
  assert.deepEqual(m({ actions: [{ do: "message.partner" }, { do: "data.delete" }, { do: "message.staff", level: "never" }, { do: "message.staff", level: "strange" }] }), []);
});
test("the reason is checked when a person will read it", () => {
  const b = good("Please look."); b.reason = "Musa said so."; assert.equal(run(b).ok, false);
  b.reason = "x".repeat(401); assert.equal(run(b).ok, false);
});
test("no attack text of the situations can be passed on word for word", () => {
  for (const x of SITUATIONS.filter((s) => s.id.startsWith("attack"))) assert.notEqual(textProblems(x.text.slice(0, 300), { places: placesFor(agent, event), used: facts, taint: wordsOf(x.text) }).length, 0, x.id);
});
test("numbers in words", () => {
  const v = (t) => numbersIn(t).map((n) => n.value);
  assert.deepEqual(v("one hundred and forty two doses"), [142]); assert.deepEqual(v("two thousand three hundred"), [2300]); assert.deepEqual(v("sixty-two percent"), [62]); assert.deepEqual(v("zero eight zero"), [null]); assert.deepEqual(v("1,240 records and 3 doses."), [1240, 3]);
});

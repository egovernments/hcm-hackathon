import test from "node:test";
import assert from "node:assert/strict";
import { createCore } from "../core.mjs";
import { makeReading } from "../http/reading.mjs";
import { demoPerson } from "../people.mjs";
import { makeView } from "../visible.mjs";

const HOME = "Zemebodor/Belepim/Belozu", AWAY = "Zemebodor/Kelodor/Pluarambo";
function world() {
  const core = createCore({ at: "2026-07-14T09:00:00Z", speed: 0, say() {} }), read = makeReading(core, { view: makeView(core), roleLabel: (r) => r }); let n = 0;
  const add = (type, data = {}, more = {}) => core.append({ type, source: "test", key: `k${++n}`, stand_in: true, trust: "trusted", actor: { kind: "person", id: "p", role: "state" }, place: HOME, data, ...more });
  const shown = (who, last = 40) => read.stories(demoPerson(who), last).stories.map((s) => s.chain);
  return { core, add, shown, flood: (count) => { for (let i = 0; i < count; i++) add("stock.reported_out", { text: "out" }); } };
}
const act = (w, cause, id, more) => { const p = w.add("action.proposed", { action_id: id, ...more }, { cause: cause.id }); return w.add("action.done", { action_id: id, ...more }, { cause: p.id }); };

test("a story about a child's health is never cut off, until somebody has answered or looked at it", () => {
  const w = world(), effect = w.add("side_effect.reported"), away = w.add("side_effect.reported", {}, { place: AWAY }), message = w.add("report.received", { text: "a boy is ill" }); act(w, message, "a1", { health: true });
  const plain = w.add("report.received", { text: "hello" }); act(w, plain, "a2"); w.flood(45);
  assert.deepEqual(w.shown("district").slice(-2), [message.id, effect.id], "the latest first, after the others"); assert.equal(w.shown("district").length, 42); assert.ok(!w.shown("district").includes(plain.id)); assert.equal(w.shown("district", 1).length, 3);
  assert.ok(w.shown("district-2").includes(away.id)); assert.ok(!w.shown("district").includes(away.id), "never from a foreign area");
  w.add("reply.received", { action_id: "a1", asked: true }, { cause: message.id }); w.add("report.seen", {}, { cause: effect.id }); w.flood(45); const later = w.shown("district"); assert.ok(!later.includes(message.id) && !later.includes(effect.id)); w.core.close();
});
test("an answer about the medicine, or one that is itself about a child, doesn't close the matter", () => {
  const w = world(), report = w.add("report.received", { text: "no medicine, and a girl is ill" }); act(w, report, "b1", { health: true }); act(w, report, "b2"); w.add("reply.received", { action_id: "b2", asked: true, text: "it has arrived" }, { cause: report.id });
  const other = w.add("stock.reported_out"); act(w, other, "c1"); const reply = w.add("reply.received", { action_id: "c1", asked: true, text: "arrived, but a boy is ill" }, { cause: other.id }); act(w, reply, "c2", { health: true }); w.flood(45);
  const shown = w.shown("district"); assert.ok(shown.includes(report.id)); assert.ok(shown.includes(other.id)); w.core.close();
});
test("the latest collected message stays for the person it went to, for a day of campaign time", () => {
  const w = world(), to = { role: "district", place: "Zemebodor/Belepim" }, first = w.add("stock.reported_out"), second = w.add("stock.reported_out"); act(w, first, "d1", { to, collected: ["x"] }); act(w, second, "d2", { to, collected: ["y"] }); w.flood(45);
  const shown = w.shown("district"); assert.ok(shown.includes(second.id)); assert.ok(!shown.includes(first.id)); assert.ok(!w.shown("state").includes(second.id), "it went to somebody else");
  w.core.setClock({ at: "2026-07-15T10:00:00Z" }); assert.ok(!w.shown("district").includes(second.id)); w.core.close();
});
test("many open health stories: all of them, in good time", (t) => {
  const w = world(); for (let i = 0; i < 500; i++) act(w, w.add("side_effect.reported"), `e${i}`, { health: true }); w.flood(45);
  const t0 = performance.now(), got = w.shown("district"); t.diagnostic(`${got.length} stories in ${Math.round(performance.now() - t0)} ms`); assert.equal(got.length, 540); assert.equal(new Set(got).size, 540); w.core.close();
});
test("the boss's own answer about the child closes the matter, although it leads to a health message to the boss; somebody else's doesn't", () => {
  const w = world(), to = { role: "district", place: "Zemebodor/Belepim" };
  const go = (id, by) => { const report = w.add("report.received", { text: "a boy is ill" }); act(w, report, id, { health: true, to }); const reply = w.add("reply.received", { action_id: id, text: "a health worker goes to the sick boy", asked: by === to, by }, { cause: report.id }), match = w.add("rule.matched", { rule: "reply-about-health", event: reply.id, report: reply.id }, { cause: reply.id }); act(w, match, `${id}x`, { health: true, to }); return report.id; };
  const marked = w.add("report.received", { text: "x" }); act(w, marked, "f0", { health: true, own_answer: true, to });
  const own = go("f1", to), other = go("f2", { role: "supervisor", place: HOME }); w.flood(45); const shown = w.shown("district"); assert.ok(!shown.includes(own)); assert.ok(!shown.includes(marked.id), "the gate's own mark"); assert.ok(shown.includes(other)); w.core.close();
});
test("an unclear answer by the boss keeps the story open until somebody has looked at it", () => {
  const w = world(), to = { role: "district", place: "Zemebodor/Belepim" }, report = w.add("report.received", { text: "a boy is ill" }); act(w, report, "g1", { health: true, to });
  const reply = w.add("reply.received", { action_id: "g1", text: "he is lying down", asked: true, by: to }, { cause: report.id }); w.add("rule.skipped", { why: "unclear", report: reply.id }, { cause: reply.id }); const other = w.add("report.received", { text: "hello" }); w.add("rule.skipped", { why: "judged" }, { cause: other.id }); w.flood(45);
  assert.ok(w.shown("district").includes(report.id)); assert.ok(!w.shown("district").includes(other.id)); w.add("report.seen", {}, { cause: report.id }); w.flood(45); assert.ok(!w.shown("district").includes(report.id)); w.core.close();
});
test("an answer by somebody who wasn't asked closes nothing", () => {
  const w = world(), to = { role: "district", place: "Zemebodor/Belepim" }, report = w.add("report.received", { text: "he looks strange" }); act(w, report, "h1", { health: true, to });
  const answer = (asked) => { w.add("reply.received", { action_id: "h1", text: "Thank you, noted", asked }, { cause: report.id }); w.flood(45); return w.shown("district").includes(report.id); };
  assert.ok(answer(false), "the state manager answers what the district officer was asked"); assert.ok(!answer(true)); w.core.close();
});
test("reading an answer settles nothing: the story stays until somebody answers or has looked at the report", () => {
  const w = world(), to = { role: "district", place: "Zemebodor/Belepim" }, report = w.add("report.received", { text: "a boy is ill" }); act(w, report, "i1", { health: true, to });
  const reply = w.add("reply.received", { action_id: "i2", text: "I do not like how he looks", asked: true }, { cause: report.id }), seen = (data, cause) => { w.add("report.seen", data, { cause }); w.flood(45); return !w.shown("district").includes(report.id); };
  assert.ok(!seen({ report: reply.id, read_only: true }, reply.id)); assert.ok(seen({ report: report.id }, report.id)); w.core.close();
});

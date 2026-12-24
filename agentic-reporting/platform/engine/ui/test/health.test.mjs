import test from "node:test";
import assert from "node:assert/strict";
import { aboutHealth, healthOpen, notAnswered, step, standing, story, stateFor } from "../public/js/words.js";

let n = 0;
const ev = (type, data = {}, more = {}) => ({ id: "e" + ++n, chain: "c", type, at: "2026-07-14T09:00:00Z", place: "Z/Belepim/Belozu", data, ...more });
const act = (what, id = "a", data = {}) => ev("action." + what, { action_id: id, label: "Request stock", action: "stock.request", ...data });

test("health stays open until its own message is answered", () => {
  const side = ev("side_effect.reported", {}, { id: "s" }), told = act("done", "h", { health: true }), other = act("done", "o"), reply = (cause) => ev("reply.received", { asked: true }, { causes: [cause] });
  assert.equal(healthOpen([side, told, other]), true); assert.equal(healthOpen([side, told, other, reply(other.id)]), true); assert.equal(healthOpen([side, told, reply(told.id)]), false); assert.equal(healthOpen([side, ev("report.seen")]), false);
  assert.equal(healthOpen([side, told, reply(told.id), act("proposed", "h2", { health: true })]), true); assert.equal(healthOpen([ev("stock.reported_out")]), false); assert.equal(healthOpen([side, told, reply(told.id), act("proposed", "h4", { health: true, own_answer: true })]), false);
  const me = { role: "district", place: "Z/B" }, mine = ev("reply.received", { by: me, asked: true }, { causes: [told.id] });
  const about = ev("rule.matched", { rule: "reply-about-health", report: mine.id }, { cause: mine.id }), back = (to) => ({ ...act("proposed", "h3", { health: true, to }), cause: about.id });
  assert.equal(healthOpen([side, told, mine, about, back(me)]), false, "their own answer, sent back to them"); assert.equal(healthOpen([side, told, mine, about, back({ role: "state", place: "Z" })]), true); assert.equal(healthOpen([side, told, mine, act("proposed", "h3", { health: true, to: me })]), true, "nothing says that it came from the answer"); assert.equal(healthOpen([side, told, mine, act("proposed", "h3", { health: true, to: { role: "state", place: "Z" } })]), true);
});
test("health: what a judge didn't confirm isn't claimed", () => {
  const side = ev("side_effect.reported", {}, { id: "s" }), done = act("done", "h", { rule: "r", health: true }), judged = (answer) => ev("agent.answered", { purpose: "judge", rule: "r", answer });
  assert.equal(aboutHealth([side]), "yes"); assert.equal(aboutHealth([done]), "unchecked"); assert.equal(aboutHealth([ev("rule.matched", { rule: "r", alert: true }), done]), "yes"); assert.equal(aboutHealth([judged("yes"), done]), "yes"); assert.equal(aboutHealth([judged("unsure"), done]), "maybe"); assert.equal(aboutHealth([ev("stock.reported_out")]), null);
  const failed = ev("agent.failed", { purpose: "judge", rule: "message-about-health", last: true }), skip = (why) => ev("rule.skipped", { rule: "message-about-health", why });
  assert.equal(aboutHealth([failed]), "unchecked"); assert.equal(aboutHealth([ev("agent.failed", { ...failed.data, last: false })]), null); assert.equal(aboutHealth([skip("unchecked")]), "unchecked"); assert.equal(aboutHealth([skip("unclear")]), "maybe"); assert.equal(aboutHealth([skip("conditions")]), null);
  assert.equal(aboutHealth([ev("rule.matched", { rule: "r", alert: true }), done, failed]), "yes"); assert.equal(healthOpen([skip("unchecked")]), true); assert.equal(healthOpen([skip("unchecked"), ev("report.seen")]), false);
});
test("an unclear answer doesn't bring the red card back, a clear sign in it does", () => {
  const report = ev("report.received", { text: "A child vomited" }), match = ev("rule.matched", { rule: "message-about-health", health: true, alert: true, report: report.id }, { cause: report.id });
  const about = { action_id: "h", health: true, to: { role: "district", place: "Z/Belepim" } }, told = ev("action.proposed", about, { cause: match.id }), done = ev("action.done", about, { cause: told.id });
  const reply = ev("reply.received", { text: "A health worker is on the way", action_id: "h", asked: true, by: about.to }, { cause: done.id }), again = ev("rule.matched", { rule: "reply-about-health", report: reply.id }, { cause: reply.id }), open = [report, match, told, done];
  assert.equal(healthOpen(open), true); assert.equal(healthOpen([...open, reply, again]), false);
  for (const why of ["unclear", "unchecked"]) { assert.equal(healthOpen([...open, reply, again, ev("rule.skipped", { why, report: reply.id }, { cause: again.id })]), false, why); assert.equal(healthOpen([...open, ev("rule.skipped", { why, report: report.id })]), true, why); }
  assert.equal(healthOpen([...open, reply, again, ev("agent.failed", { purpose: "judge", urgent: true, last: true }, { cause: again.id })]), false);
  // As the engine writes it: the failed look names the answer in `for`, and its cause is the call.
  assert.equal(healthOpen([...open, reply, ev("agent.failed", { purpose: "judge", urgent: true, last: true, for: reply.id }, { cause: "the-call" })]), false, "the model failed on the answer");
  assert.equal(healthOpen([...open, reply, ev("agent.failed", { purpose: "judge", urgent: true, last: true, for: "another-report" }, { cause: "the-call" })]), true, "it failed on a new report");
  assert.equal(healthOpen([...open, reply, again, ev("action.proposed", { action_id: "up", health: true, to: { role: "state", place: "Z" } }, { cause: again.id })]), true);
  // A message about an unclear answer is no new report: the answer still stands. Stories from 24 December 2026 may hold such messages.
  const heard = ev("rule.matched", { rule: "message-about-health", event: reply.id }, { id: "m9", cause: reply.id }), sent = (urgent) => ev("action.proposed", { action_id: "a9", health: true, urgent, to: { role: "state", place: "Z" } }, { cause: heard.id });
  assert.equal(healthOpen([...open, reply, heard, sent("unclear")]), false, "answered stays answered"); assert.equal(healthOpen([...open, reply, heard, sent("health")]), true, "a clear sign in the answer"); assert.equal(healthOpen([...open, heard, sent("unclear")]), true, "nobody has answered yet");
  assert.equal(notAnswered(open), "Nobody has answered this yet."); assert.equal(notAnswered([...open, reply, heard, sent("health")]), "The last message about it has no answer yet.");
});
test("an answer by the person asked closes the open question; only a clear sign in it opens it again", () => {
  for (const [writer, asked, next] of [["supervisor", "district", "state"], ["district", "state", "district"]]) {
    const at = (type, data, cause, id = `${writer}-${type}-${cause}`) => ({ id, chain: "r", type, cause, place: "Z/Belepim/Belozu", at: "2026-07-03T07:00:00Z", data });
    const told = [at("report.received", { text: "x" }, undefined, "r"), at("rule.matched", { rule: "message-about-health", event: "r" }, "r", "m"), at("action.proposed", { action_id: "a", health: true, urgent: "unclear", to: { role: asked } }, "m", "p"), at("action.done", { action_id: "a", health: true, to: { role: asked } }, "p", "d")];
    const reply = at("reply.received", { text: "I am on my way", action_id: "a", asked: true, by: { role: asked } }, "d", "y"), look = at("rule.matched", { rule: "message-about-health", event: "y" }, "y", "m2"), sent = (urgent) => at("action.proposed", { action_id: "b", health: true, urgent, to: { role: next } }, "m2", "p2");
    assert.equal(healthOpen(told), true, writer); assert.equal(healthOpen([...told, reply]), false, "harmless"); assert.equal(healthOpen([...told, reply, look, at("rule.skipped", { why: "unclear", report: "y" }, "m2")]), false, "unclear"); assert.equal(healthOpen([...told, reply, look, sent("unclear")]), false, "unclear, with a message"); assert.equal(healthOpen([...told, reply, look, sent("health")]), true, "a clear sign");
    assert.doesNotMatch(notAnswered([...told, reply]), /Nobody/);
  }
});
test("only the person who was asked closes a question; anybody else's answer leaves it open", () => {
  const D = { role: "district", place: "Z/B" }, T = { role: "state", place: "Z" }, N = { role: "national" }, B = { role: "supervisor", place: "Z/B/X" };
  for (const [asked, others] of [[D, [T, N, B]], [T, [B, D]]]) for (const by of others) for (const urgent of ["unclear", "health"]) {
    const about = { action_id: "a", health: true, urgent, to: asked }, told = [ev("report.received", { text: "He looks strange" }, { id: "r" }), act("proposed", "a", about), act("done", "a", about)], reply = (who, is) => ev("reply.received", { text: "Thank you, noted", action_id: "a", by: who, asked: is }, { cause: told[2].id });
    const wrong = [...told, reply(by, false)], right = [...wrong, reply(asked, true)], name = `${by.role} for ${asked.role}`;
    assert.equal(healthOpen(wrong), true, name); assert.notEqual(standing(wrong).word, "Answered", name); assert.equal(notAnswered(wrong), "The person who was asked hasn't answered yet."); assert.equal(healthOpen(right), false, name); assert.equal(standing(right).word, "Answered", name);
    assert.equal(healthOpen([...told, ev("reply.received", { action_id: "a", by: asked }, { cause: told[2].id })]), true, "without the server's word it stays open"); assert.equal(healthOpen([...told, ev("reply.received", { action_id: "other", asked: true })]), true, "an answer to another message");
    assert.equal(healthOpen([...right, ev("rule.skipped", { why: "unclear", report: "new" })]), true, "a new report after the answer");
  }
});
test("an answer nobody has marked as seen is never shown as settled", () => {
  const s = (word, healthOpen) => ({ state: { kind: "good", word }, healthOpen });
  assert.equal(stateFor(s("Answered", false), true).word, "Answer to read"); assert.equal(stateFor(s("Answered", true), false).word, "Still open"); assert.equal(stateFor(s("Answered", false), false).word, "Answered"); assert.equal(stateFor(s("Message sent", true), false).word, "Message sent");
});
test("a clear sign typed in an answered story opens it again, also for the person who answered last", () => {
  const D = { role: "district", place: "Z/B" }, T = { role: "state", place: "Z" }, B = { role: "supervisor", place: "Z/B/X" };
  for (const [writer, asked] of [[B, D], [D, T]]) {
    const report = ev("report.received", { text: "He looks strange" }), first = { action_id: "a", health: true, urgent: "unclear", to: asked }, told = [report, ev("action.proposed", first, { cause: report.id }), ev("action.done", first, { id: `sent-${asked.role}` })], answer = ev("reply.received", { text: "Thank you, I am on my way", action_id: "a", by: asked, asked: true }, { cause: `sent-${asked.role}` });
    const typed = ev("proposal.made", { text: "Now a girl is vomiting", proposed_by: writer }, { cause: report.id }), match = ev("rule.matched", { rule: "message-about-health", health: true, alert: true, event: typed.id }, { cause: typed.id }), again = { action_id: "b", rule: "message-about-health", health: true, urgent: "health", to: asked }, all = [...told, answer, typed, match, ev("action.proposed", again, { cause: match.id }), ev("action.done", again)];
    assert.equal(healthOpen([...told, answer]), false, asked.role); assert.equal(healthOpen(all), true, asked.role); const s = story("c", all); assert.equal(s.healthOpen, true); assert.equal(s.health, "yes"); assert.equal(stateFor(s, false).word, "Still open"); assert.equal(notAnswered(all), "The last message about it has no answer yet.");
    assert.equal(healthOpen([...all, ev("reply.received", { text: "I am with her", action_id: "b", by: asked, asked: true })]), false, "and an answer closes it again");
  }
});
test("beside an answer nobody reads that there is none, and the sentence is true for everybody who sees the story", () => {
  const to = { role: "supervisor", place: "Z/B/X" }, boss = { role: "district", place: "Z/B" }, by = (who, id, asked = true) => ev("reply.received", { text: "I do not like how he looks", action_id: id, by: who, asked });
  const typed = [ev("proposal.made", { text: "How is he now?" }, { id: "q" }), ev("rule.skipped", { why: "unclear", report: "q" }, { cause: "q" }), act("done", "a", { to })], health = act("done", "h", { health: true, urgent: "unclear", to: boss });
  assert.equal(notAnswered(typed), "Nobody has answered this yet."); assert.equal(notAnswered([...typed, by(to, "a", false)]), "The person who was asked hasn't answered yet.");
  // Answered, for whoever asked and for whoever only may see it: no "please read it", because the person who wrote it sees the same.
  assert.equal(notAnswered([...typed, by(to, "a")]), "There is an answer below."); assert.equal(healthOpen([...typed, by(to, "a")]), true);
  // Seen by whoever asked: the question is closed, so no sentence stands there at all.
  assert.equal(healthOpen([...typed, by(to, "a"), ev("report.seen", { by: boss })]), false);
  // Two questions, one answered: whichever came first.
  const two = "There is an answer below, but the message about health has none yet."; assert.equal(notAnswered([health, ...typed, by(to, "a")]), two); assert.equal(notAnswered([...typed, health, by(to, "a")]), two); assert.equal(notAnswered([...typed, by(to, "a"), health]), "The last message about it has no answer yet.");
  // An answer to the first report is none to a second one that came later in the same story, before anybody got a message about it.
  const first = [ev("report.received", { text: "She looks strange" }), health, by(boss, "h")], second = ev("report.received", { text: "She looks odd", again: 1 }), later = "There is an answer below, but a later report has none yet.";
  assert.equal(healthOpen([...first, second, ev("rule.skipped", { why: "unclear", report: second.id }, { cause: second.id })]), true); assert.equal(notAnswered([...first, second, ev("rule.skipped", { why: "unclear", report: second.id }, { cause: second.id })]), later); assert.equal(notAnswered([...first, ev("side_effect.reported")]), later); assert.equal(notAnswered([...first, second, by(boss, "h")]), "There is an answer below.");
  assert.equal(notAnswered([...typed, act("done", "b", { to }), by(to, "a")]), "There is an answer below."); assert.equal(notAnswered([health, by(boss, "h"), ...typed, by(to, "a")]), "There is an answer below.");
});
test("one person reading an answer settles nothing for the others; marking the report as seen does", () => {
  const D = { role: "district", place: "Z/B" }, T = { role: "state", place: "Z" }, B = { role: "supervisor", place: "Z/B/X" };
  for (const [asker, reader, asked] of [[D, T, B], [T, D, D]]) {
    const report = ev("report.received", { text: "He looks strange" }), health = act("done", "h", { health: true, urgent: "unclear", to: asker }), story1 = [report, ev("rule.skipped", { why: "unclear", report: report.id }), health, act("done", "a", { to: asked }), ev("reply.received", { text: "I do not like how he looks", action_id: "a", by: asked, asked: true })];
    const read = ev("report.seen", { by: reader, read_only: true }), seen = ev("report.seen", { by: asker, report: report.id });
    assert.equal(healthOpen(story1), true, asker.role); assert.equal(healthOpen([...story1, read]), true, `${reader.role} only read it`); assert.equal(healthOpen([...story1, read, seen]), false); assert.equal(healthOpen([...story1, seen]), false);
  }
  assert.match(step(ev("report.seen", { by: T, read_only: true })).text, /read the answer$/); assert.match(step(ev("report.seen", { by: T })).text, /seen this report$/);
  assert.notEqual(standing([act("alerted", "t", { told: D }), ev("report.seen", { by: T, read_only: true })]).word, "Seen"); assert.equal(standing([act("alerted", "t", { told: D }), ev("report.seen", { by: D })]).word, "Seen");
});

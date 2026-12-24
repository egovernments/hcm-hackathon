// What an answer to a message about somebody's health does: it closes the question. An unclear one sends nothing and is only there to be read; a clear sign in it goes out at once (CONTRACT.md, 57).
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { standIn } from "../../agents/standin.mjs";
import { BELOZU, people, world } from "./world.mjs";

const D = "district@Zemebodor/Belepim", S = "state@Zemebodor", RULES = ["../rules", "../rules-demo"].map((d) => join(import.meta.dirname, d));
/** The prepared judge itself, as on the demo's engine. */
const prepared = standIn(), judge = async (question, event) => (await prepared.ask({ purpose: "judge", input: { question, event, facts: {}, outside: JSON.stringify(event.data.text) } })).json.answer;
const by = (id) => ({ place: BELOZU, trust: "untrusted", actor: { kind: "person", id, role: id } });
const page = (w, who) => w.gate.unhandled(people[who]).items.map((x) => [x.event.id, x.why, x.health]);
/** One reports, the message goes to the other, and somebody answers it. */
async function story({ from, type = "report.received", text = "He looks strange", ...more }) {
  const w = world({ judge, ...more }), first = w.add(type, { text }, by(from)); await w.rest(); const [told] = w.all("action.done").filter((e) => e.data.health), n = w.sent.length;
  const answer = async (who, words, asked = told.data.to.role === who) => { const e = w.add("reply.received", { text: words, action_id: told.data.action_id, asked }, { ...by(who), cause: told.id }); await w.rest(); return e; };
  return { w, first, told, answer, since: () => w.sent.slice(n).map((m) => m.to) };
}
const WAYS = [["supervisor", "district", D, S, "state"], ["district", "state", S, D, "district"]]; // who reports, who is asked, where a clear sign in the answer goes, and who reads an unclear one
const HARMLESS = ["I am on my way", "Thank you, I have asked the health facility.", "OK", "Noted, I will call them"], UNCLEAR = "He still looks strange";

test("the prepared judge says what these tests rest on", async () => {
  const q = "Could the message be about somebody's health, for example a child who feels ill?"; for (const text of [...HARMLESS, UNCLEAR]) assert.equal(await judge(q, { data: { text } }), "unsure", text);
});
test("an ordinary or unclear answer sends nothing, closes the question, and is there to be read by the other one, without the mark for health", async () => {
  for (const rulesDir of RULES) for (const [from, asked, to, , reader] of WAYS) for (const text of [...HARMLESS, UNCLEAR]) for (const type of ["report.received", "side_effect.reported"]) {
    const name = `${from}, ${type}: ${text}`, s = await story({ from, type, rulesDir }); assert.equal(s.told.data.to.id, to, name);
    const e = await s.answer(asked, text); assert.deepEqual(s.since(), [], name);
    assert.deepEqual(page(s.w, reader), [[e.id, "unclear", undefined]], name); assert.deepEqual(page(s.w, asked), [], `${name}: nobody has to read their own answer`);
    assert.ok(s.w.gate.markSeen({ id: e.id, who: people[reader] })); assert.deepEqual(page(s.w, reader), []);
  }
});
test("the judge says no to an answer, rightly or wrongly: it stands with the other one, in both directions, sends nothing and has no mark for health", async () => {
  for (const rulesDir of RULES) for (const [from, asked, , , reader] of WAYS) for (const type of ["report.received", "side_effect.reported"]) for (const other of ["no", "yes"]) for (const text of ["He has stopped moving about", "Thank you"]) {
    const name = `${from}, ${type}, ${other}: ${text}`, s = await story({ from, type, rulesDir, judge: async (q, e) => (e.type === "reply.received" ? (/health/.test(q) ? "no" : other) : judge(q, e)) }), e = await s.answer(asked, text); assert.deepEqual(s.since(), [], name);
    for (const who of ["supervisor", "district", "state", "national", "other"]) assert.deepEqual(page(s.w, who).filter(([id]) => id === e.id), who === reader ? [[e.id, "answer", undefined]] : [], `${name}, ${who}`);
    assert.equal(s.w.gate.markSeen({ id: e.id, who: people[asked] }), null); assert.ok(s.w.gate.markSeen({ id: e.id, who: people[reader] })); assert.ok(!page(s.w, reader).some(([id]) => id === e.id));
  }
});
test("only the reader's own Seen takes the answer away: no answer of theirs, about medicine or about the matter itself, and no restart", async () => {
  for (const [from, asked, , , reader] of WAYS) {
    const s = await story({ from, judge: async (q, e) => (/health/.test(q) && e.type === "reply.received" ? "no" : judge(q, e)) }), e = await s.answer(asked, "He has stopped moving about"), there = (w = s.w) => page(w, reader).some(([id]) => id === e.id); assert.ok(there());
    s.w.add("reply.received", { text: "OK", action_id: "act_medicine", asked: true }, { ...by(reader), cause: s.told.id }); await s.w.rest(); assert.ok(there(), "about something else");
    const next = world({ core: Object.assign(Object.create(s.w.core), { subscribe() {} }), sent: s.w.sent, mode: null, judge }); assert.ok(there(next), "after a restart");
    await s.answer(reader, "I am going there now"); assert.ok(there(), "writing back isn't Seen"); assert.ok(s.w.gate.markSeen({ id: e.id, who: people[reader] })); assert.ok(!there());
  }
});
test("the medicine story: an answer to a message that isn't about health adds nothing to read", async () => {
  for (const rulesDir of RULES) {
    const w = world({ rulesDir, judge: async (q, e) => (/health/.test(q) ? "no" : "yes") }); w.balance(1468); w.says("SPAQ is finished here"); await w.rest(); w.yes(w.request()); await w.rest(); const told = w.of("message.staff", "action.done")[0];
    assert.equal(told.data.to.id, D); w.add("reply.received", { text: "Thank you", action_id: told.data.action_id, asked: true }, { ...by("district"), cause: told.id }); await w.rest();
    for (const who of ["supervisor", "district", "state", "national"]) assert.deepEqual(page(w, who), [], who);
  }
});
test("a clear sign in an answer goes out at once, by the list or by the judge, also after an unclear one", async () => {
  for (const rulesDir of RULES) for (const [from, asked, , next] of WAYS) for (const [text, more] of [["the child is vomiting now", {}], ["He looks odd", { judge: async (q, e) => (/health/.test(q) ? (e.type === "reply.received" && /odd/.test(e.data.text) ? "yes" : "unsure") : "yes") }]]) {
    const s = await story({ from, rulesDir, ...more }); await s.answer(asked, "OK"); assert.deepEqual(s.since(), []); const e = await s.answer(asked, text); assert.deepEqual(s.since(), [next], `${from}: ${text}`);
    assert.deepEqual(s.w.all("action.proposed").filter((x) => x.data.urgent === "health").map((x) => x.data.to.id), [next]); assert.ok(!page(s.w, "district").concat(page(s.w, "state")).some(([id]) => id === e.id));
  }
});
test("only the person who was asked closes the question; what is written after the answer is a question of its own", async () => {
  const s = await story({ from: "district" }), open = [s.first.id, "unclear", true]; assert.deepEqual(page(s.w, "state"), [open]);
  for (const who of ["supervisor", "district", "national"]) { await s.answer(who, "OK"); assert.ok(page(s.w, "state").some(([id]) => id === s.first.id), `${who} wasn't asked and closes nothing`); }
  for (const asked of [undefined, false, "true"]) { await s.answer("state", "OK", asked === undefined ? null : asked); assert.ok(page(s.w, "state").some(([id]) => id === s.first.id), "only the mark from the sign-in counts"); }
  s.w.add("reply.received", { text: "OK", action_id: "act_another", asked: true }, { ...by("state"), cause: s.told.id }); await s.w.rest(); assert.ok(page(s.w, "state").some(([id]) => id === s.first.id), "an answer to another message closes nothing");
  await s.answer("state", "OK"); assert.ok(!page(s.w, "state").some(([id]) => id === s.first.id));
  const later = s.w.add("visit.recorded_batch", { text: "She looks strange, too" }, { ...by("district"), cause: s.first.id }); await s.w.rest(); assert.ok(page(s.w, "state").some(([id, , health]) => id === later.id && health));
});
test("the state manager answers what the district officer was asked: it isn't marked as asked, sends nothing, and stands there for the district officer to read", async () => {
  const s = await story({ from: "supervisor" }); assert.equal(s.told.data.to.id, D); const e = await s.answer("state", "Thank you, I have asked the health facility."); assert.equal(e.data.asked, false);
  assert.deepEqual(s.since(), []); assert.ok(page(s.w, "district").some(([id]) => id === e.id)); assert.ok(!s.w.gate.care(s.first.chain, people.district).error, "still theirs to look after");
});
test("an unclear answer about medicine keeps its ordinary message", async () => {
  const w = world({ judge: async (q, e) => (/health/.test(q) ? (e.type === "reply.received" ? "unsure" : "no") : e.type === "reply.received" ? "unsure" : "yes") }); w.balance(12); w.says("We ran out"); await w.rest(); w.yes(w.request()); await w.rest();
  const n = w.sent.length; w.add("reply.received", { text: "Hm, not really" }, { ...by("supervisor"), cause: w.of("stock.request", "action.done")[0].id }); await w.rest(); const after = w.sent.slice(n).map((m) => m.body); assert.ok(!after.some((b) => /health/.test(b)), JSON.stringify(after)); assert.match(after.join(), /arrived/);
});

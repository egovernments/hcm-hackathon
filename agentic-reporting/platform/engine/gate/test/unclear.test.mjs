// Not clear whether it is about somebody's health: counted apart from a clear sign, so that it never holds one back (CONTRACT.md, 49).
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { standIn } from "../../agents/standin.mjs";
import { BELOZU, TRIAVIZU, people, world } from "./world.mjs";

const D = "district@Zemebodor/Belepim", S = "state@Zemebodor", BODY = /may be about somebody's health/, RULES = ["../rules", "../rules-demo"].map((d) => join(import.meta.dirname, d));
const by = (id) => ({ trust: "untrusted", actor: { kind: "person", id, role: id } });
/** The prepared judge itself, as on the demo's engine. */
const prepared = standIn(), judge = async (question, event) => { const { json } = await prepared.ask({ purpose: "judge", input: { question, event, facts: {}, outside: JSON.stringify(event.data.text) } }); return json.answer; };
/** Messages that went out, by what they were counted as. */
const out = (w, kind, to = D) => { const done = new Set(w.all("action.done").map((e) => e.data.action_id)); return w.all("action.proposed").filter((e) => e.data.urgent === kind && done.has(e.data.action_id) && e.data.to.id === to); };
const TEXTS = ["Please count the boxes again", "Ask the team about the missing records", "We start at eight tomorrow", "The road is flooded", "Two phones are broken"];
const about = (w, to) => w.sent.filter((m) => BODY.test(m.body) && m.to === to), report = (w, text, who = "supervisor", i = 0) => w.add("report.received", { text }, { ...by(who), place: i % 2 ? BELOZU : TRIAVIZU });

test("the prepared judge says what these tests rest on", async () => {
  const q = "Could the message be about somebody's health, for example a child who feels ill?"; for (const text of [...TEXTS, "He looks strange", "They look strange"]) assert.equal(await judge(q, { data: { text } }), "unsure", text); assert.equal(await judge(q, { data: { text: "a child is vomiting" } }), "yes");
});
test("25 unclear reports, then a clear one: it goes out at once, with both sets of rules", async () => {
  for (const rulesDir of RULES) {
    const w = world({ judge, rulesDir }); for (let i = 0; i < 25; i++) report(w, `${TEXTS[i % 5]}, number ${i}`, "supervisor", i); await w.rest(); assert.equal(about(w, D).length, 20, "the unclear ones have their own 20");
    const clear = report(w, "a child is vomiting"), said = report(w, "The baby doesn't wake up"); await w.rest(); assert.deepEqual(out(w, "health").map((e) => e.chain), [clear.chain, said.chain]);
    const page = w.gate.unhandled(people.district).items; assert.equal(page.filter((x) => x.health).length, 5, "the unclear ones that were held back stand first on the page"); assert.ok(!w.sent.some((m) => /reports about children's health/.test(m.body)), "nobody reads that they are all about health"); assert.deepEqual(w.sent.filter((m) => /it isn't clear whether/.test(m.body)).map((m) => m.to), [D, S]);
  }
});
test("25 clear signs: 20 messages and one with the number, at once; unclear ones don't count among them", async () => {
  const w = world({ judge }); for (let i = 0; i < 10; i++) report(w, TEXTS[i % 5]); for (let i = 0; i < 25; i++) report(w, `child ${i} vomited`, "supervisor", i); await w.rest();
  const clear = out(w, "health"), numbers = w.sent.filter((m) => m.to === D && /reports about children's health in the last hour/.test(m.body)); assert.deepEqual([clear.length, numbers.length], [20, 1]); assert.equal(about(w, D).length, 30);
  assert.equal(w.gate.unhandled(people.district).items.filter((x) => x.health).length, 5);
});
test("a judge that can't answer counts as unclear, too, and one report is still one message to a person", async () => {
  const w = world({ judge: async (q) => (/health/.test(q) ? "failed" : "yes") }); w.balance(12); w.says("They look strange"); await w.rest(); const mine = w.of("message.staff", "action.done").filter((e) => e.data.to.id === D);
  assert.equal(mine.length, 1); assert.equal(out(w, "unclear").length, 1); assert.equal(about(w, D).length, 1); assert.equal(about(w, S).length, 0);
});
test("a proposal typed by hand: harmless or unclear sends nothing about health and stands on the page; a clear sign goes to the boss, also after 30 of them", async () => {
  const task = (w, who, text, i) => w.gate.proposeByHand(people[who], { action: "task.create", place: BELOZU, text, key: `typed-${who}-${i}` }, { campaign: "SMC 2026" });
  for (const [who, boss] of [["supervisor", D], ["district", S], ["state", D]]) {
    const w = world({ judge }); for (let i = 0; i < 30; i++) task(w, who, `${TEXTS[i % 5]}, number ${i}`, i); await w.rest(); assert.equal(w.sent.length, 0, who); assert.equal(w.gate.unhandled(people[who === "district" ? "state" : "district"]).items.filter((x) => x.why === "unclear").length, 30, who);
    task(w, who, "A child vomited after the dose", 30); await w.rest(); assert.deepEqual(out(w, "health", boss).length, 1, who); assert.equal(w.sent.length, 1, who);
  }
});

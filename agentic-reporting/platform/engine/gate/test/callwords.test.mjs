// What the officer says in the desk's call beyond the answer (CONTRACT.md, 68): kept in the story, read by no rule except the ones about somebody's health.
import test from "node:test";
import assert from "node:assert/strict";
import { makeWriting } from "../../core/http/writing.mjs";
import { healthOpen, steps } from "../../ui/public/js/words.js";
import { engine, officer } from "./calls-world.mjs";
import { PLACES } from "./world.mjs";

const HEALTH = /may be about somebody's health/, me = { ...officer, role_label: "District manager", place: "Zemebodor/Belepim" };
async function rung(t, reports = (e) => e.two()) {
  const e = await engine(t), keep = makeWriting(e.c, { places: () => PLACES }).inCall; await reports(e); const [call] = e.ringing(); assert.ok(call, "it rings");
  const act = (b) => e.c.parts.calls.act(me, call.id, b, keep); act({ do: "picked_up" }); await e.rest();
  const all = () => e.c.read({ limit: 5000 }), sent = () => e.of("message.staff", "action.done").length, asked = () => all().filter((x) => x.type === "agent.called").length;
  return { e, call, act, all, sent, asked, said: () => all().filter((x) => x.type === "reply.received"), told: () => all().filter((x) => x.type === "action.done" && HEALTH.test(x.data.text ?? "")) };
}
test("plain words are kept in the same story, unconfirmed: no message, no request, no model, once however often they are sent", async (t) => {
  const { e, call, act, all, sent, said, asked } = await rung(t), before = [sent(), asked(), e.of("stock.request", "action.proposed").length], b = { do: "answered", answer: "understood", by: "voice", words: "Tell them I am coming tomorrow, and it has arrived", typed: false };
  const first = act(b); assert.equal(first.kept, true); assert.equal(act(b).kept, true); await e.rest(); const [r, ...more] = said(); assert.equal(more.length, 0);
  assert.throws(() => act({ ...b, words: "Something else" }), (x) => x.status === 409 && x.code === "key"); const { words, typed, ...plain } = b, again = act(plain); assert.equal(again.say, first.say); assert.ok(first.say); assert.ok(!("kept" in again));
  assert.equal(r.chain, e.c.get(call.id).chain); assert.deepEqual([r.data.text, r.data.asked, r.data.confirmed, r.data.typed, r.data.channel, r.trust], [b.words, false, false, false, "call", "untrusted"]);
  assert.deepEqual([sent(), e.of("stock.request", "action.proposed").length], [before[0], before[2]]); assert.equal(all().filter((x) => x.type === "follow_up.closed").length, 0, "\"it has arrived\" closes nothing");
  assert.ok(all().filter((x) => x.type === "agent.called" && x.data.for === r.id).every((x) => /health/.test(x.data.rule)), "only the question about health may be asked");
});
test("a clear new sign goes to the state manager, once; no model gets the words", async (t) => {
  const { e, act, told, said, all } = await rung(t), n = told().length, b = { do: "answered", answer: "understood", by: "voice", words: "Yes, and a second child is vomiting" };
  act(b); act(b); await e.rest(); const now = told().slice(n); assert.deepEqual(now.map((x) => x.data.to.role), ["state"]); assert.match(now[0].data.text, /^In a call from the campaign desk, the officer for Belepim said something that may be about somebody's health\. Please read it now/); assert.equal(all().filter((x) => x.type === "agent.called" && x.data.for === said()[0].id).length, 0);
});
test("words in a call about somebody's health send nothing by themselves and leave the question open; an answer in Campaign live closes it", async (t) => {
  const { e, act, told, said, all } = await rung(t, async (x) => { x.says("anna", "A child vomited after the medicine", "health"); x.says("ben", "A boy has fever", "health"); await x.rest(); }), n = told().length;
  act({ do: "answered", answer: "understood", by: "voice", words: "I am looking after it" }); await e.rest(); assert.equal(told().length, n); assert.equal(all().filter((x) => x.type === "agent.called" && x.data.for === said()[0].id).length, 0);
  const story = all().filter((x) => x.chain === said()[0].chain); assert.equal(healthOpen(story), true);
});
test("picked up, said something, hung up: the story says so; without words it stays as it was", async (t) => {
  const one = await rung(t); assert.equal(one.act({ do: "ended", words: "Who is this", typed: true }).kept, true); await one.e.rest(); const end = one.all().find((x) => x.type === "call.not_answered"); assert.deepEqual([end.data.reason, end.data.said], ["ended", true]); assert.equal(one.said()[0].data.typed, true);
  assert.match(JSON.stringify(steps(one.all().filter((x) => x.chain === end.chain))), /couldn't be taken as an answer/);
});
test("words in the wrong place or shape are refused before anything is written", async (t) => {
  const { act, all } = await rung(t), n = all().length, bad = (b) => assert.throws(() => act(b), (e) => e.status === 400);
  bad({ do: "answered", answer: "understood", by: "voice", words: "" }); bad({ do: "answered", answer: "understood", by: "voice", words: "x".repeat(1001) }); bad({ do: "answered", answer: "understood", by: "voice", words: 7 }); bad({ do: "busy", words: "Hello" }); bad({ do: "ended", typed: true }); bad({ do: "ended", words: "Hello", typed: "yes" }); assert.equal(all().length, n);
});

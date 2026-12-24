// What may be about somebody's health reaches no model and no prepared answer, at any step, and a person hears of it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createCore } from "../../core/api.mjs";
import { world } from "../../gate/test/world.mjs";
import { aboutHealth, healthOpen } from "../../ui/public/js/words.js";
import { makeAgents } from "../agents.mjs";
import { mayGo, wasCleared } from "../keep.mjs";
import { loadAgents } from "../load.mjs";
import { standIn } from "../standin.mjs";
import { makeThink } from "../think.mjs";

const PLACE = "Zemebodor/Belepim/Belozu", person = { source: "capture", trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } };
function set({ paid = true, standBy = null } = {}) {
  const core = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), asked = [];
  const provider = { name: "scripted", paid, budgetElsewhere: true, async ask(q) { asked.push(JSON.stringify([q.system, q.content])); return { json: q.purpose === "judge" ? { answer: /somebody's health/.test(q.content.split("\n")[0]) ? "no" : "yes" } : (await standIn().ask(q)).json, use: { tokens_in: 1, tokens_out: 1, usd: 0 } }; } };
  const all = makeAgents({ core, standBy, agents: loadAgents(), think: makeThink({ provider, spend: null, mode: () => "normal" }) });
  return { core, asked, w: world({ core, handle: all.handle, judge: all.judge, agents: all.agents() }) };
}
const SAYS = [["report.received", { channel: "sms" }], ["report.received", { channel: "call", kind: "other", confirmed: true }], ["stock.reported_out", { channel: "sms" }], ["refusal.reported", { channel: "sms", count: 12 }], ["side_effect.reported", { channel: "sms" }]];

const CLEAR = ["We ran out of SPAQ and a child vomited", "A boy has fever"], DOUBTFUL = ["We ran out of SPAQ. Something strange happened at the second house", "The goats ate our lists", "Ibrahim has the key"];
const HEALTH = /may be about somebody's health|side effect was reported/, NOBODY = /Nobody has checked this message\. Please read it\./;
test("a clear and a doubtful sentence, from every door: nothing is sent, and the boss gets the sentence that fits", async () => {
  for (const paid of [true, false]) for (const text of [...CLEAR, ...DOUBTFUL]) for (const [type, data] of SAYS) {
    const { w, asked } = set({ paid }); w.balance(12); w.add(type, { ...data, text }, person); await w.rest();
    const name = `${type}: ${text}`, clear = CLEAR.includes(text) || type === "side_effect.reported", said = w.sent.map((m) => m.body), log = w.all();
    assert.deepEqual(asked, [], name); assert.equal(w.all("agent.called").length, 0, name);
    assert.equal(said.filter((x) => HEALTH.test(x)).length, clear ? 1 : 0, `${name}\n${said.join("\n")}`); assert.equal(said.filter((x) => NOBODY.test(x)).length, clear ? 0 : 1, `${name}\n${said.join("\n")}`);
    assert.ok(said.every((x) => !/vomit|fever|purple|goats|Ibrahim|illness/.test(x)), name);
    for (const e of w.all("agent.failed")) { assert.deepEqual([e.data.result, e.data.model, e.data.last], ["kept_from_model", null, true]); assert.doesNotMatch(JSON.stringify(e.data), /vomit|fever|purple|goats|Ibrahim/); }
    assert.equal(aboutHealth(log), clear ? "yes" : "unchecked", name);
  }
});
test("many ways to say that the medicine is gone reach the model and lead to a request that waits for the officer's yes", async () => {
  const says = ["SPAQ is finished here", "We ran out of SPAQ this morning. Children are waiting.", "The medicine is finished", "There is no more medicine in Belozu", "We have no tablets left", "Our stock is empty, please send more", "No SPAQ left at our post",
    "The malaria tablets are used up at our school in Belozu.", "We are out of medicine since yesterday", "Medicine is finished, sixty children are waiting", "no more SPAQ since this morning", "we have run out, 60 children are waiting", "hello we have run out of the medicine here in belozu", "We need more SPAQ, the last box is empty", "All our SPAQ is gone", "Please send SPAQ to Belozu, we are out"];
  for (const text of says) for (const data of [{ channel: "sms" }, { channel: "call", kind: "shortage", confirmed: true }]) {
    const { w, asked } = set(); w.balance(12); w.add("report.received", { ...data, text }, person); await w.rest();
    assert.ok(asked.some((x) => x.includes(text)), text); assert.equal(w.request()?.action.id, "stock.request", text); assert.equal(w.of("stock.request", "action.done").length, 0, "nothing goes out before the yes");
    w.yes(w.request()); await w.rest(); assert.equal(w.of("stock.request", "action.done").length, 1, text);
  }
});
test("a reply and a report the caller's page sorted as health are kept back too", async () => {
  const { w, asked } = set(); w.add("report.received", { channel: "call", kind: "health", text: "The road is blocked" }, person); await w.rest(); assert.deepEqual(asked, []);
  const about = w.all("action.done")[0]; w.add("reply.received", { text: "It came, but one child is not the same", action_id: about.data.action_id }, { ...person, cause: about.id }); await w.rest();
  assert.deepEqual(asked, []);
});
test("whatever is written in a story about somebody's health stays away from the model, also when it sounds ordinary", async () => {
  for (const [type, text] of [["side_effect.reported", "one report"], ["report.received", "A child vomited after the medicine"]]) {
    const { w, asked } = set(); w.add(type, { channel: "sms", text }, person); await w.rest();
    const about = w.all("action.done").find((e) => e.data.action === "message.staff");
    for (const [i, reply] of ["The road is blocked", "Yes, it has arrived"].entries()) w.add(i ? "report.received" : "reply.received", { text: reply, ...(i ? { channel: "sms" } : { action_id: about.data.action_id }) }, { ...person, cause: about.id });
    await w.rest(); assert.deepEqual(asked, [], type); assert.equal(w.all("agent.called").length, 0, type);
  }
});
test("the officer's answer closes a story about somebody's health; only a new clear sign in it goes on as a health message", async () => {
  const officer = { source: "capture", trust: "untrusted", actor: { kind: "person", id: "district", role: "district" } }, by = { role: "district", place: "Zemebodor/Belepim" };
  for (const [type, text] of [["report.received", "A child vomited after the medicine"], ["side_effect.reported", "one report"]]) for (const [answer, sign] of [["Seen. Nothing to do", false], ["I am on my way", false], ["The road is blocked", false], ["He has fever now", true], ["Seen, and a second child is vomiting now", true]]) {
    const { w, asked } = set(), name = `${type}: ${answer}`; w.add(type, { channel: "sms", text }, person); await w.rest(); assert.equal(healthOpen(w.all()), true, name);
    const about = w.all("action.done").find((e) => e.data.health === true && e.data.to.role === "district"), before = w.sent.length;
    w.add("reply.received", { text: answer, asked: true, by, action_id: about.data.action_id }, { ...officer, cause: about.id }); await w.rest();
    assert.deepEqual(asked, [], name); assert.equal(w.sent.slice(before).filter((m) => HEALTH.test(m.body)).length, sign ? 1 : 0, name); assert.ok(w.sent.length - before <= 1, name); assert.equal(healthOpen(w.all()), sign, name);
  }
});
test("officer and state manager answer in turn: one message at most for an answer, none without one, and the first plain answer ends it", async () => {
  const PLAIN = ["Seen. Nothing to do", "Thank you, I know", "The road is blocked"], SIGN = ["The child who vomited is fine now", "Seen, and a second child is vomiting now", "He has fever"];
  const says = async (w, role, place, text) => { const about = w.all("action.done").findLast((e) => e.data.health === true && e.data.to.role === role), before = w.sent.length; if (!about) return null; w.add("reply.received", { text, asked: true, by: { role, place }, action_id: about.data.action_id }, { source: "capture", trust: "untrusted", actor: { kind: "person", id: role, role }, cause: about.id }); await w.rest(); return w.sent.slice(before); };
  const officer = ["district", "Zemebodor/Belepim"], state = ["state", "Zemebodor"];
  for (const plain of PLAIN) {
    const { w, asked } = set(); w.add("report.received", { channel: "sms", text: "A child vomited after the medicine" }, person); await w.rest();
    for (const [i, sign] of [...SIGN, ...SIGN].entries()) { const [role, place] = i % 2 ? state : officer, sent = await says(w, role, place, sign); assert.ok(sent && sent.length <= 1, `${role}: ${sign}`); await w.rest(); const n = w.sent.length; await w.rest(); assert.equal(w.sent.length, n, "nothing goes out by itself"); }
    for (const [role, place] of [officer, state]) assert.deepEqual(await says(w, role, place, plain), [], `${role}: ${plain}`);
    assert.equal(healthOpen(w.all()), false, plain); assert.deepEqual(asked, []);
  }
});
test("the end of a long text counts, a fault in the check is a doubt, and without the check nothing goes", () => {
  const event = (text, more) => ({ type: "report.received", source: "capture", place: PLACE, data: { text, channel: "sms" }, ...more }), kept = (sign) => ({ code: "kept_from_model", sign }), x = () => ({ outside: "x" });
  const fine = x(); mayGo(event("The road to Triavizu is blocked"), fine, ["Zemebodor/Belepim/Triavizu"]); assert.equal(wasCleared(fine), true);
  const long = x(); assert.throws(() => mayGo(event(`${"The road is blocked. ".repeat(40)}Something strange happened`), long), kept("doubtful")); assert.equal(wasCleared(long), false);
  for (const check of [() => { throw new Error("x"); }, null, () => true, () => undefined]) assert.throws(() => mayGo(event("The road is blocked"), x(), [], check), kept("doubtful"));
  assert.throws(() => mayGo(event("He has fever"), x()), kept("health"));
  assert.doesNotThrow(() => mayGo(event(undefined, { source: "feed", data: { count: 12 } }), x()), "totals carry no words");
  assert.throws(() => mayGo({ type: "x", source: "feed", place: PLACE, data: { note: "vomiting" } }, x()), kept("health"));
});
test("no call to a model without the barrier: think() refuses, and nothing else in the engine knows a model", async () => {
  let asked = 0; const think = makeThink({ provider: { name: "x", paid: false, ask: async () => { asked++; return { json: {}, use: {} }; } }, mode: () => "normal" });
  await assert.rejects(think({ purpose: "judge", prompt: {}, input: { outside: "The road is blocked" }, signal: new AbortController().signal }), { code: "kept_from_model" }); assert.equal(asked, 0);
  const root = join(import.meta.dirname, "../.."), files = ["agents", "core", "gate"].flatMap((d) => readdirSync(join(root, d), { recursive: true }).map((f) => join(d, f))).concat("index.mjs").filter((f) => f.endsWith(".mjs") && !/(^|\/)(test|situations|node_modules|state)\//.test(f));
  const holding = (what) => files.filter((f) => what.test(readFileSync(join(root, f), "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, ""))).sort();
  assert.ok(files.length > 50);
  assert.deepEqual(holding(/@anthropic-ai|\.messages\.|\bcompletions\b/i), ["agents/claude.mjs"], "a model is only known in claude.mjs");
  assert.deepEqual(holding(/claude\.mjs/), ["agents/api.mjs"]); assert.deepEqual(holding(/provider\.ask\(/), ["agents/standby.mjs", "agents/think.mjs"]); assert.deepEqual(holding(/\bawait think\(/), ["agents/agents.mjs"]);
  assert.deepEqual(holding(/\bletThrough\b/), ["agents/keep.mjs"], "only the barrier itself lets something through");
});

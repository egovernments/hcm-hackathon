// A side effect is about somebody's health by its kind: its words never reach a model, and the boss gets the message all the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCore } from "../../core/api.mjs";
import { world } from "../../gate/test/world.mjs";
import { makeAgents } from "../agents.mjs";
import { loadAgents } from "../load.mjs";
import { makeThink } from "../think.mjs";

const PLACE = "Zemebodor/Belepim/Belozu", TEXTS = ["A child vomited after the medicine", "The road is blocked", "x"];
function set() {
  const core = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), asked = [];
  const provider = { name: "scripted", paid: true, budgetElsewhere: true, async ask(q) { asked.push(q); return { json: {}, use: { tokens_in: 1, tokens_out: 1, usd: 0 } }; } };
  const all = makeAgents({ core, agents: loadAgents(), think: makeThink({ provider, spend: null, mode: () => "normal" }) });
  return { core, asked, all };
}
const report = (type, text) => ({ type, source: "capture", key: `k:${type}:${text}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" }, place: PLACE, campaign: "SMC 2026", data: { text, channel: "sms" } });

test("through the whole gate: no question and no agent call, one message to the boss, the text nowhere in it", async () => {
  const { core, asked, all } = set(), w = world({ core, handle: all.handle, judge: all.judge, agents: all.agents() });
  for (const text of TEXTS) core.append(report("side_effect.reported", text));
  await w.rest();
  assert.equal(asked.length, 0); assert.equal(w.all("agent.called").length, 0); assert.equal(w.all("agent.failed").length, 0);
  const told = w.all("action.done").filter((e) => e.data.action === "message.staff");
  assert.equal(told.length, TEXTS.length); assert.ok(told.every((e) => e.data.health === true));
  assert.equal(w.sent.length, TEXTS.length);
  for (const s of w.sent) { assert.match(s.body, /side effect was reported/); assert.doesNotMatch(s.body, /vomit|road|couldn't check/); }
  for (const e of w.all("agent.answered")) { assert.equal(e.data.without_model, "health"); assert.equal(e.data.usd, 0); }
});
test("the sentence names today's number only when it is known, and a question about such a report is answered without the model", async () => {
  const { core, asked, all } = set(), rule = { id: "se", title: "A side effect was reported", handle: "safety", urgent: true, actions: [{ do: "message.staff" }] };
  const value = (v) => ({ "side_effects.today": { value: v, unit: "reports", as_of: "2026-07-14T08:00:00Z" } });
  const one = core.append(report("side_effect.reported", "one")), two = core.append(report("side_effect.reported", "two"));
  assert.equal((await all.handle(one, rule, value(4))).finding_pattern, "side-effect-counted");
  assert.equal((await all.handle(two, rule, value(null))).finding_pattern, "side-effect");
  assert.deepEqual((await all.handle(one, rule, value(9))).proposals[0].text.includes("4"), true, "asked again after a restart, the stored answer counts");
  assert.equal(await all.judge("Is it a shortage today?", one, {}, { rule }), "unsure");
  assert.equal(asked.length, 0);
});

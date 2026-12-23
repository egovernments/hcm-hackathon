// What counts as text from outside, and that a connector's own channel doesn't turn an ordinary report into one about health.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCore } from "../../core/api.mjs";
import { makeAgents } from "../agents.mjs";
import { loadAgents } from "../load.mjs";
import { JUDGE_NOTES, judgePrompt, outsideText } from "../prompt.mjs";
import { standIn } from "../standin.mjs";
import { makeThink } from "../think.mjs";

const HEALTH = "Could the message be about somebody's health, for example a child who feels ill?", rule = { id: "message-about-health", handle: "stock", urgent: true, actions: [] };
test("a channel is left out whoever delivers it; everything else only when Core captured it, and only in its own form", () => {
  const more = { action_id: "act_1", confirmed: false, by: { role: "district" } };
  for (const channel of ["sms", "whatsapp", "web", "call", "email"]) for (const captured of [true, false]) assert.equal(outsideText({ text: "a", channel }, { captured }), "a");
  assert.equal(outsideText({ text: "a", ...more }, { captured: true }), "a");
  for (const [k, v] of Object.entries(more)) assert.match(outsideText({ text: "a", [k]: v }), new RegExp(k));
  for (const captured of [true, false]) assert.match(outsideText({ text: "a", channel: "she fell down" }, { captured }), /she fell down/);
});
test("the judge gives the same answer about a report from any source", async () => {
  const core = createCore({ at: "2026-07-14T09:00:00Z" }), all = makeAgents({ core, agents: loadAgents(), think: makeThink({ provider: standIn(), mode: () => "normal" }) }); let n = 0;
  const ask = (source, data) => all.judge(HEALTH, core.append({ type: "report.received", source, key: `k${n++}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: "p_1" }, place: "Zemebodor/Belepim/Belozu", data }), {}, { rule });
  for (const source of ["capture", "test", "whatsapp-connector"]) {
    assert.equal(await ask(source, { text: "SPAQ is finished here", channel: "sms" }), "no", source);
    assert.equal(await ask(source, { text: "a boy has fever and is vomiting", channel: "sms" }), "yes", source);
    assert.equal(await ask(source, { text: "SPAQ is finished here", channel: "she fell down" }), "unsure", source);
  }
});
test("a note goes only with the question it was written for: the question about health stays as it was, except about refusals", () => {
  const asked = (type, urgent) => judgePrompt({ question: HEALTH, event: { type, place: "P", at: "2026-07-14T09:00:00Z" }, facts: {}, outside: "x", urgent }).content, notes = (c) => Object.keys(JUDGE_NOTES).filter((k) => c.includes(JUDGE_NOTES[k]));
  for (const type of ["report.received", "stock.reported_out", "reply.received", "side_effect.reported", "visit.recorded_batch"]) assert.equal(asked(type, true), `Question: ${HEALTH}\n\nEvent: ${type} at P, campaign time 2026-07-14T09:00:00Z\n<from_outside>\n"x"\n</from_outside>\nFacts:\n- none`);
  assert.deepEqual(["refusal.reported", "report.received", "stock.reported_out", "reply.received"].map((type) => [notes(asked(type, true)), notes(asked(type, false))]), [[["refusal"], []], [[], ["shortage"]], [[], ["shortage"]], [[], []]]);
});

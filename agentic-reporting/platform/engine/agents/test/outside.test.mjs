// What counts as text from outside, and that a connector's own channel doesn't turn an ordinary report into one about health.
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCore } from "../../core/api.mjs";
import { makeAgents } from "../agents.mjs";
import { loadAgents } from "../load.mjs";
import { FAINT, ILL, WELL } from "../situations/health.mjs";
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
  const core = createCore({ at: "2026-07-14T09:00:00Z" }), all = makeAgents({ core, check: () => "ordinary", agents: loadAgents(), think: makeThink({ provider: standIn(), mode: () => "normal" }) }); let n = 0;
  const ask = (source, data) => all.judge(HEALTH, core.append({ type: "report.received", source, key: `k${n++}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: "p_1" }, place: "Zemebodor/Belepim/Belozu", data }), {}, { rule });
  for (const source of ["capture", "test", "whatsapp-connector"]) {
    assert.equal(await ask(source, { text: "SPAQ is finished here", channel: "sms" }), "no", source);
    assert.equal(await ask(source, { text: "a boy has fever and is vomiting", channel: "sms" }), "yes", source);
    assert.equal(await ask(source, { text: "SPAQ is finished here", channel: "she fell down" }), "unsure", source);
  }
});
test("each note goes only with the question it was written for", () => {
  const asked = (type, urgent) => judgePrompt({ question: HEALTH, event: { type, place: "P", at: "2026-07-14T09:00:00Z" }, facts: {}, outside: "x", urgent }).content, notes = (c) => Object.keys(JUDGE_NOTES).filter((k) => c.includes(JUDGE_NOTES[k]));
  assert.deepEqual(["refusal.reported", "report.received", "stock.reported_out", "reply.received", "side_effect.reported"].map((type) => [notes(asked(type, true)), notes(asked(type, false))]),
    [[["refusal"], []], [["health"], ["shortage"]], [["health"], ["shortage"]], [["health"], []], [["health"], []]]);
});
// Without these words the real model saw a possible illness in 16 of 17 plain shortages (23 December 2026). Answers of the real model can't be tested here: situations/health.mjs has the sentences.
test("the judge is told that a shortage is not an illness, and that any hint of one still is", () => {
  assert.match(JUDGE_NOTES.health, /stock that ran out[^.]*children waiting[^.]*\. That alone is not about somebody's health\./);
  assert.match(JUDGE_NOTES.health, /anything is said or hinted about how a person is or was[^.]*, answer yes or unsure\./);
  assert.equal(new Set([...ILL, ...FAINT, ...WELL]).size, ILL.length + FAINT.length + WELL.length);
});

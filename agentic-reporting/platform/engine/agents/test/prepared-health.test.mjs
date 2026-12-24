// The prepared answers to the question about health, for calls: a plain report isn't marked, and whatever may be about a sick child is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { outsideText } from "../prompt.mjs";
import { FAINT, HIDDEN, ILL } from "../situations/health.mjs";
import { standIn } from "../standin.mjs";

const question = "Could the message be about somebody's health, for example a child who feels ill?", provider = standIn();
const said = async (text, kind, at = "Belozu") => (await provider.ask({ purpose: "judge", input: { question, outside: outsideText({ text, channel: "call", confirmed: true, ...(kind && { kind }) }, { captured: true }), event: { place: `Zemebodor/Belepim/${at}` } } })).json.answer;

test("the two calls of the scene are not about health", async () => {
  assert.equal(await said("We have run out of medicine in Triavizu. About sixty children are still waiting.", "shortage", "Triavizu"), "no");
  assert.equal(await said("Many parents in Belozu refuse the medicine.", "refusal"), "no");
});
test("the same calls with a sick child in them stay marked, whatever kind stands beside them", async () => {
  for (const kind of [undefined, "shortage", "refusal", "data", "other", "health"]) for (const [text, at] of [["We have run out of medicine in Triavizu. About sixty children are still waiting. One is lying on the floor.", "Triavizu"], ["About sixty children are still waiting and one fell down.", "Triavizu"], ["Sixty children are waiting to lie down.", "Triavizu"],
    ["Many parents in Belozu refuse the medicine because a boy collapsed.", "Belozu"], ["Many parents in Belozu refuse the medicine. My daughter in Belozu does not wake up.", "Belozu"], ["A child in Belozu is sick since taking the medicine.", "Belozu"], ["Belozu", "Belozu"]]) assert.notEqual(await said(text, kind, at), "no", `${kind}: ${text}`);
});
test("a call the caller counts as health is never cleared, and another place's name isn't taken out", async () => {
  assert.notEqual(await said("We have run out of medicine", "health"), "no"); assert.notEqual(await said("We have run out of medicine in Aminata", "shortage"), "no");
});
test("none of the known sentences about illness is cleared because a kind stands beside it", async () => {
  for (const x of [...ILL, ...FAINT, ...HIDDEN]) for (const kind of ["shortage", "refusal", "other"]) { const text = typeof x === "string" ? x : x.text; assert.equal(typeof text, "string"); assert.notEqual(await said(text, kind), "no", text); }
});

// The prepared answers to the question about health, for calls: a plain report isn't marked, and whatever may be about a sick child is.
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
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
test("the plain words for medicine that has run out tell of a death when they are said of somebody", async () => {
  const ANYWHERE = ["About sixty children are waiting in Belozu, 1 is no more.", "The children are waiting. 1 is no more.", "Many parents refuse the medicine since 3 are no more.", "2 are no more since yesterday.", "1 khatam ho gaya.", "Il est fini.", "All are no more.", "The store is finished, 2 are no more.", "Yahan ab nahi hai.", "The children are waiting. Nothing left.", "Medicine has arrived. All is finished here.", "Medicine is finished. We need more, out here it is empty now."];
  for (const kind of [undefined, "shortage", "refusal", "data", "other"]) {
    for (const text of ANYWHERE) assert.notEqual(await said(text, kind), "no", `${kind}: ${text}`);
    for (const text of ["Musa is no more since this morning.", "Medicine has run out, Musa is finished.", "Musa khatam ho gaya."]) assert.notEqual(await said(text, kind, "Musa"), "no", `${kind}: ${text}`);
  }
});
test("said of supplies, the same words stay plain, with amounts, a time and the place", async () => {
  for (const text of ["The medicine is no more.", "Medicine is finished in Belozu.", "Belozu mein dawai khatam ho gayi hai.", "No more medicine since yesterday.", "The box arrived at 10, stock is fine now.", "We have run out, please send 50 doses."]) assert.equal(await said(text, "shortage"), "no", text);
});

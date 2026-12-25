// A number somebody typed reaches people who see less only after a yes to exactly those words.
import test from "node:test"; import assert from "node:assert/strict";
import { askFirst } from "../src/setup/ask.ts";
const refusal = (...texts) => Object.assign(new Error("Your words hold a number."), { code: "TYPED_NUMBERS", saved: { id: "r_1" }, texts: texts.map((text) => ({ at: "title", text })) });
/** A service that wants a yes to these words. */
const service = (...words) => { const got = []; return { got, send: async (b) => { got.push(b); const open = words.filter((w) => !b.typedOk?.includes(w)); if (open.length) throw refusal(...open); return "sent"; } }; };

test("a yes sends the same again with exactly those words, and with what was saved meanwhile", async () => {
  const s = service("Reached 81%"); let asked = ""; assert.equal(await askFirst(s.send, { to: ["a"] }, (w) => ((asked = w), true)), "sent");
  assert.match(asked, /Reached 81%/); assert.deepEqual(s.got[1], { to: ["a"], saved: { id: "r_1" }, typedOk: ["Reached 81%"] });
});
test("a no sends nothing more", async () => { const s = service("Reached 81%"); await assert.rejects(askFirst(s.send, {}, () => false), { code: "TYPED_NUMBERS" }); assert.equal(s.got.length, 1); });
test("the same words are never asked about twice, so nobody goes round in circles", async () => {
  let asked = 0, sent = 0; await assert.rejects(askFirst(async () => { sent++; throw refusal("81%"); }, {}, () => ++asked > 0)); assert.equal(asked, 1); assert.equal(sent, 2);
});
test("another refusal isn't a question", async () => { let asked = 0; await assert.rejects(askFirst(async () => { throw Object.assign(new Error("no"), { code: "NOT_ALLOWED" }); }, {}, () => ++asked > 0), { code: "NOT_ALLOWED" }); assert.equal(asked, 0); });

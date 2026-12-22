// node --test test/swaps.test.mjs
import { test } from "node:test"; import assert from "node:assert/strict";
import { CHAT, LATER, OWN, chatFacts, made, ownFacts, passes, wrongly } from "./claims.swaps.mjs";
const all = [...made(ownFacts)];
for (const [name, x, facts] of [["the chat's", CHAT, chatFacts], ["ours", OWN, ownFacts], ["later ones", LATER, ownFacts], ["generated", { bad: all.filter((a) => !a[1]).map((a) => a[0]), good: all.filter((a) => a[1]).map((a) => a[0]) }, ownFacts]]) {
  test(`${name}: no false sentence passes`, () => assert.deepEqual(x.bad.filter((t) => passes(t, facts)), []));
  test(`${name}: no true sentence is called wrong`, () => assert.deepEqual(x.good.filter((t) => wrongly(t, facts)), []));
}

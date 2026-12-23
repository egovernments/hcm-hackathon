// The distance between two shares fits the figures beside it: node --test test/apart.test.mjs
import { test } from "node:test"; import assert from "node:assert/strict"; import { apart } from "../src/guide/ask.ts";
const s = { answer: { point: "1 point", points: "{n} points" } }, en = { s, lang: "en" }, fr = { s, lang: "fr" };
test("one decimal, from the figures as they are shown", () => { assert.equal(apart(en, 126982 / 149040, 1), "14.8 points"); assert.equal(apart(en, .8961, 1), "10.4 points"); assert.equal(apart(fr, .8961, 1), "10,4 points"); assert.equal(apart(en, .95, .94), "1 point"); });
test("a share kept under a line is that far from it", () => assert.equal(apart(en, .6996, .7), "0.1 points"));

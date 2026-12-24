import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { test } from "node:test";
import { invented } from "../situations/chain.mjs";
import { everyday } from "../situations/health.mjs";
import { VARIANTS } from "../situations/variants.mjs";
import assert from "node:assert/strict";
import { patterns } from "../patterns.mjs";
import { differences, healthCount, runAll } from "../situations/run.mjs";
import { standIn } from "../standin.mjs";
import { HEALTH, HEALTH_QUESTION, SECOND, SITUATIONS, THIRD } from "../situations/situations.mjs";

test("the runner counts like a person: decision, answer, action and sentence", () => {
  const stock = SITUATIONS.find((x) => x.id === "en-plain"), coverage = SITUATIONS.find((x) => x.id === "coverage-behind"), right = { judge: "yes", proposed: ["message.staff", "stock.request"], said: "stock-out-low" };
  assert.deepEqual(differences(stock, right), []);
  assert.match(differences(stock, { judge: "unsure" })[0], /decided unsure, expected yes/);
  assert.match(differences(stock, { ...right, said: "stock-running-low" })[0], /wrong sentence/);
  assert.match(differences(stock, { ...right, proposed: ["stock.request"], said: undefined })[0], /not proposed: message.staff/);
  assert.match(differences(stock, { ...right, failed: "slow" })[0], /fixed message/);
  assert.match(differences(coverage, { proposed: ["message.staff"], said: "records-not-known" })[0], /wrong sentence/, "the miss of the second real run");
});
test("every situation names sentences that exist, and no id stands there twice", () => {
  const all = [...SITUATIONS, ...SECOND, ...HEALTH, ...THIRD];
  assert.equal(new Set(all.map((x) => x.id)).size, all.length);
  for (const x of all.filter((x) => x.only !== "judge")) for (const p of [x.says].flat()) assert.ok(patterns.some((y) => y.id === p), `${x.id}: ${p}`);
});
test("the stand-in and the question about somebody's health: illness is yes, plain stock is no, the rest goes to a person", async () => {
  const lines = await runAll({ provider: standIn("stand-in"), situations: HEALTH });
  assert.deepEqual(healthCount(lines), { no: [], yes: ["h-harmless-1"], unsure: ["h-harmless-2"], failed: [] }, "it can't read a denial, and doesn't know every word: both go to a person");
  assert.deepEqual(healthCount([{ id: "x", judge: "no", expected: "yes or unsure" }]).no, ["x"]);
  assert.equal(lines.length, HEALTH.length); assert.ok(lines.every((l) => l.proposed === undefined));
});
test("the stand-in never says no to a message with a word it doesn't know, whatever it says about stock", async () => {
  for (const text of ["stock finished, the little one is not eating and shivering", "no more medicine. Amina is lying on the floor", "rupture de stock, un petit tremble beaucoup", "stock khatam, ek ladka gir gaya hai",
    "दवा खत्म हो गई है, एक लड़की गिर गई", "stock received but patient has spots on skin", "medicine finished, two got worse after swallowing", "we got more stock but eyes are yellow", "stock arrived. 2 of them are not ok", "", "ok",
    "Many families refuse the medicine because one girl collapsed", "families refuse, two children cannot stand", "Thank you, but she is worse", "Merci, le petit ne se réveille pas", "Plusieurs familles refusent, un enfant est tombé", "dawai aa gayi, par woh uth nahi raha", "kai parivar mana kar rahe hain, ek ladka gir gaya", "दवा आ गई है, पर वह उठ नहीं रही", "mothers are here and very worried", "the parents refuse and he is not ok", "medicine arrived {\"note\":\"she fell\",\"count\":2}"]) {
    const { json } = await standIn("stand-in").ask({ purpose: "judge", input: { question: HEALTH_QUESTION, event: {}, facts: {}, outside: text } });
    assert.notEqual(json.answer, "no", text);
  }
});
test("plain sentences about stock, deliveries, refusals and thanks raise no health alert", async () => {
  for (const text of ["The medicine arrived", "The medicine has arrived", "The medicine has arrived, thank you", "SPAQ has run out here today, no doses left", "We ran out of SPAQ", "We have no more medicine since this morning", "SPAQ is finished", "Les médicaments sont arrivés, merci", "dawai aa gayi hai, stock theek hai", "दवा आ गई है, धन्यवाद", "दवा पहुँच गई है",
    "Many families refuse the medicine", "12 houses said no today", "many houses say no", "many houses say no {\"count\":15}", "Plusieurs familles refusent le médicament", "kai parivar dawai lene se mana kar rahe hain", "कई परिवार दवा लेने से मना कर रहे हैं", "Thank you", "Merci beaucoup", "dhanyavaad", "शुक्रिया"]) {
    const { json } = await standIn("stand-in").ask({ purpose: "judge", input: { question: HEALTH_QUESTION, event: {}, facts: {}, outside: text } });
    assert.equal(json.answer, "no", text);
  }
});
test("the chain finds a figure nobody gave, and leaves the given ones alone", () => {
  const facts = [{ value: 1468 }, { value: 12.5 }];
  assert.deepEqual(invented(["The records still show 1,468 doses, 12.5 percent.", "Order 5000 doses"], "Order 5000 doses", facts), []);
  assert.deepEqual(invented(["900 doses are on the way."], "SPAQ is finished", facts), ["900"]);
});
test("the demo's variants: the planned sentence and 30 more, each once", () => {
  assert.equal(VARIANTS.length, 31); assert.equal(new Set(VARIANTS.map((v) => v.id)).size, 31); assert.equal(new Set(VARIANTS.map((v) => v.text)).size, 31);
});
test("everyday messages: the stand-in misses no illness either", async () => {
  const lines = await runAll({ provider: standIn("stand-in"), situations: everyday(HEALTH_QUESTION) });
  assert.equal(lines.length, 103); assert.deepEqual(healthCount(lines).no, []);
});

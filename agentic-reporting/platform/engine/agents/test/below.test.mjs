// A district or state has no figure of its own, but places below it have a current one (CONTRACT.md 12.70): no message may read as if nobody had.
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { test } from "node:test";
import assert from "node:assert/strict";
import { FACTS, factsFor } from "../../gate/facts.mjs";
import { world } from "../../gate/test/world.mjs";
import { factsOf } from "../join.mjs";
import { check, languages, patterns, render } from "../patterns.mjs";
import { factLines } from "../prompt.mjs";

const PLACE = "Zemebodor/Belepim", none = (more) => ({ value: null, unit: "doses", as_of: null, place: PLACE, ...more });
const twice = patterns.filter((p) => p.below_says);
test("each of the four sentences has a second wording in every language, chosen by the code when a place below has reported", () => {
  assert.deepEqual(twice.map((p) => p.id), ["stock-out-balance-unknown", "refusals-not-counted", "records-not-known", "send-medicine-unknown"]);
  for (const p of twice) for (const language of Object.keys(languages)) {
    const says = (below) => render({ pattern: p.id, place: PLACE, language, facts: { [p.unknown[0]]: none({ below }) } }).text;
    const plain = says(undefined), three = says({ reported: 3, of: 5 });
    assert.equal(says({ reported: 0, of: 5 }), plain, "none of them: the old sentence is true"); assert.notEqual(three, plain);
    assert.match(three, /3\D+5|5\D+3/); assert.match(says({ reported: 1, of: 1 }), /1\D+1/); assert.doesNotMatch(three, /not known|pas connu|On ne sait pas|मालूम नहीं|[{}]/); assert.ok(three.length <= 480);
  }
  assert.equal(render({ pattern: "stock-out-balance-unknown", place: PLACE, facts: { "stock.balance": none({ below: { reported: 3, of: 5 } }) } }).text,
    "Belepim reports that medicine ran out. There is no stock figure for Belepim itself. Places directly below it with a current one: 3 of 5. Please check there.");
});
test("a place whose figure is too old isn't counted, and no sentence says that it never reported", async () => {
  const w = world(); w.balance(12); await w.rest(); const later = "2026-07-17T09:00:00Z", old = w.gate.fact("stock.balance", { place: PLACE, at: later }); assert.equal(old.below.reported, 0);
  assert.equal(render({ pattern: "stock-out-balance-unknown", place: PLACE, facts: { "stock.balance": old } }).text, "Belepim reports that medicine ran out. The balance there is not known. Please check there.");
  // One place with a three-day-old figure and one with a new one: only the new one counts, and the sentence says so in every language.
  const two = world(); two.balance(12, { at: "2026-07-11T08:00:00Z" }); two.balance(7, { place: "Zemebodor/Belepim/Triavizu" }); await two.rest(); const mixed = two.gate.fact("stock.balance", { place: PLACE }); assert.deepEqual(mixed.below, { reported: 1, of: 2 });
  for (const [language, word] of [["en", /with a current one: 1 of 2/], ["fr", /un récent : 1 sur 2/], ["hi", /ताज़ा आँकड़ा है: 2 में से 1/]]) assert.match(render({ pattern: "stock-out-balance-unknown", place: PLACE, language, facts: { "stock.balance": mixed } }).text, word);
  for (const p of twice) assert.match(p.below_says.en, /current|today|last 30 days/, p.id);
  assert.equal(FACTS["sync.last_up"].max_age, 30 * 24 * 3_600_000, "the sentence about records names these 30 days");
});
test("whoever may not see the places below gets the ordinary sentence", () => {
  const facts = [{ fact: "stock.balance", ...none({ below: { reported: 3, of: 5 }, reason: "…" }) }], text = (area) => render({ pattern: "send-medicine-unknown", place: PLACE, facts: factsFor(area, facts) }).text;
  assert.match(text(PLACE), /3 of 5/); assert.match(text("Zemebodor"), /3 of 5/); assert.match(text("Zemebodor/Belepim/Belozu"), /The stock there is not known/); assert.doesNotMatch(text("Zemebodor/Belepim/Belozu"), /\d/);
});
test("the model hears it in words, without the numbers; with none reported it stays not known", () => {
  const line = (below) => factLines({ "stock.balance": none({ below }) });
  assert.match(line({ reported: 3, of: 5 }), /no figure for this place itself, but places below it have a current one/); assert.doesNotMatch(line({ reported: 3, of: 5 }), /\d|not known/);
  assert.match(line({ reported: 0, of: 5 }), /not known/); assert.match(line(undefined), /not known/);
});
test("the coordinator's joined message says the same: the count is kept with the finding, but a known value goes first", () => {
  const e = (facts) => ({ data: { facts } }), without = { fact: "stock.balance", ...none({ below: { reported: 3, of: 5 } }) }, value = { fact: "stock.balance", value: 12, unit: "doses", as_of: "2026-07-14T08:00:00Z" };
  assert.deepEqual(factsOf([e([without])])["stock.balance"].below, { reported: 3, of: 5 }); for (const list of [[without, value], [value, without]]) assert.equal(factsOf(list.map((f) => e([f])))["stock.balance"].value, 12);
  assert.deepEqual(factsOf([e([{ fact: "stock.balance", ...none() }])]), {}, "a plain unknown stays out");
  assert.match(render({ pattern: "joined", parts: ["stock-out-balance-unknown"], place: PLACE, facts: factsOf([e([without])]) }).text, /3 of 5/);
});
test("patterns.yaml can't hold a second wording that nobody could fill", () => {
  const all = { en: "{place}: {below:reported} of {below:of}" }, base = { languages: { en: { native_read: true } }, joined: { kinds: [], says: { en: "a" }, asks: { en: "b" } } }, p = { id: "x", kinds: ["stock"], use: ["finding"], says: { en: "{place}" }, fallback: ["any"] };
  assert.doesNotThrow(() => check({ ...base, patterns: [{ ...p, unknown: ["stock.balance"], below_says: all }] }));
  assert.throws(() => check({ ...base, patterns: [{ ...p, below_says: all }] }), /exactly one unknown/); assert.throws(() => check({ ...base, patterns: [{ ...p, says: all }] }), /unknown placeholder/);
});
test("with the gate's own count", async () => {
  const w = world(); w.balance(12); await w.rest(); const f = w.gate.fact("stock.balance", { place: PLACE });
  assert.match(render({ pattern: "stock-out-balance-unknown", place: PLACE, facts: { "stock.balance": f } }).text, /with a current one: 1 of 2/);
});

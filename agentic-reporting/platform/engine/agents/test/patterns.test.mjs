import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { textProblems } from "../check.mjs";
import { percentValue } from "../../../../app/catalogue/figures.mjs";
import { shown } from "../numbers.mjs";
import { check, factsIn, fitting, languages, matter, matters, patterns, render } from "../patterns.mjs";

const place = "Zemebodor/Belepim/Belozu", at = "2026-07-14T08:00:00Z";
const facts = { "stock.balance": { value: 1240, unit: "doses", as_of: at }, "sync.last_up": { value: at, unit: null, as_of: at }, "coverage.today": { value: 41.27, unit: "percent", as_of: at }, "coverage.campaign": { value: 71.5, unit: "percent", as_of: at }, "refusals.today": { value: 1, unit: "refusals", as_of: at }, "side_effects.today": { value: 4, unit: "reports", as_of: at } };
const values = { count: 1234, list: "medicine ran out (Belozu)" }, noPlace = /^(not-checked-for-illness|health-flood|unclear-flood|not-checked-flood|request-also-waits|request-waits|not-confirmed|not-confirmed-some)(-more)?$/;

test("every pattern in every language is filled completely and fits into a message", () => {
  for (const { id } of patterns) for (const language of Object.keys(languages)) {
    const r = render({ pattern: id, place, facts, language, values });
    assert.doesNotMatch(r.text, /[{}]|undefined|null|NaN/, id); if (!noPlace.test(id)) assert.match(r.text, /Belozu/, id); assert.ok(r.text.length <= 480, id);
    assert.deepEqual([r.language, r.native_read], [language, language === "en"]);
  }
});
test("the English patterns keep our own rules for texts", () => {
  // The fixed sentence (12.46) says "illness" and names no symptom. Nothing else may.
  for (const { id } of patterns) assert.deepEqual(textProblems(render({ pattern: id, place, facts, values }).text.replace("Nobody has checked this message for illness.", "").replace("that nobody has checked for illness", "").replaceAll(/\b(20|1,234) (?=reports|messages|more)|(?<=and )1,234 more/g, "").replace("(Belozu)", "").replace("in one hour", ""), { places: [place], used: Object.fromEntries(factsIn(id).map((f) => [f, facts[f]])), taint: new Set() }), [], id);
});
test("a pattern whose facts aren't known can't be chosen or filled", () => {
  const ids = (f) => fitting({ kind: "stock", use: "message.staff", place, facts: f }).map((p) => p.id);
  assert.deepEqual(ids({ "stock.balance": { value: null, unit: "doses", as_of: null } }), ["stock-out-balance-unknown"]);
  // Never looked up, or known only in part: neither "it is 5" nor "it is not known" would be true
  for (const f of [{}, { "stock.balance": { value: 5, unit: "doses" } }, { "stock.balance": { value: 5, unit: "boxes", as_of: at } }]) assert.deepEqual(ids(f), []);
  assert.deepEqual(ids({ "stock.balance": { value: 0, unit: "doses", as_of: at } }), ["stock-out-low", "stock-out-but-records-differ", "stock-running-low"]);
  assert.throws(() => render({ pattern: "stock-out-low", place, facts: {} }), /not known/);
  assert.throws(() => render({ pattern: "constructor", place, facts }), /no pattern/);
});
test("records can't be called unknown when today's coverage is known", () => {
  const ids = (coverage) => fitting({ kind: "coverage", use: "finding", place, facts: { "sync.last_up": { value: null }, "coverage.today": coverage } }).map((p) => p.id);
  assert.ok(!ids(facts["coverage.today"]).includes("records-not-known")); assert.ok(ids({ value: null, unit: "percent" }).includes("records-not-known"));
});
test("facts as a list, unknown language, one and several", () => {
  const list = Object.entries(facts).map(([fact, f]) => ({ fact, ...f }));
  assert.equal(render({ pattern: "refusals-counted", place, facts: list, language: "constructor" }).text, "Families at Belozu refuse the medicine. Recorded today: 1 refusal. Please ask the team for the reasons.");
  assert.match(render({ pattern: "coverage-behind-today", place, facts, language: "fr" }).text, /41,3 % .* le 14 juillet 2026, 09:00/);
});
test("percentages are written by the catalogue's rule, always with their decimal, and rounding twice changes nothing", () => {
  const says = (value, language) => render({ pattern: "coverage-behind-today", place, language, facts: { ...facts, "coverage.today": { ...facts["coverage.today"], value } } }).text;
  for (const [value, en, fr] of [[95, "95.0%", "95,0 %"], [69.96, "69.9%", "69,9 %"], [69.9, "69.9%", "69,9 %"], [99.97, "99.9%", "99,9 %"], [0, "0.0%", "0,0 %"]]) {
    for (const l of ["en", "hi"]) assert.ok(says(value, l).includes(` ${en}`), `${l}: ${says(value, l)}`);
    assert.ok(says(value, "fr").includes(` ${fr}`), says(value, "fr"));
  }
  for (let i = 0; i <= 1200; i++) { const v = i / 10; assert.equal(shown({ value: v, unit: "percent" }), v.toFixed(1)); assert.equal(percentValue(v / 100), v); }
});
test("a joint message that is too long loses whole findings, never half a sentence", () => {
  const parts = ["stock-out-low", "stock-running-low", "no-records-since", "coverage-behind-both", "refusals-counted", "side-effect-counted"];
  for (const language of ["en", "fr", "hi"]) { const { text } = render({ pattern: "joined", parts, place, facts, language }); assert.ok(text.length <= 480); assert.match(text, /[.।]$/); }
});
test("a mistake in patterns.yaml stops the start", () => {
  const load = () => parse(readFileSync(join(import.meta.dirname, "../patterns.yaml"), "utf8"));
  for (const spoil of [(d) => { delete d.patterns[1].says.hi; }, (d) => { d.patterns[1].says.fr = "Bonjour {place}"; }, (d) => { d.patterns.push(d.patterns[1]); }, (d) => { delete d.languages.fr.native_read; }, (d) => { d.patterns[1].says = { en: "{text}", fr: "{text}", hi: "{text}" }; }]) { const d = load(); spoil(d); assert.throws(() => check(d)); }
});
test("the sentence about somebody's health is for rules only: no agent, so no model, can choose it", () => {
  for (const kind of ["stock", "data", "coverage", "safety", "coordinator"]) for (const use of ["finding", "message.staff"]) assert.ok(!fitting({ kind, use, place, facts: {} }).some((p) => p.id === "maybe-health"));
  for (const language of ["en", "fr", "hi"]) assert.match(render({ pattern: "maybe-health", place, language }).text, /Belozu/);
});
test("count and list come from the gate only, and only into sentences no model can choose", () => {
  assert.equal(render({ pattern: "held-back-more", place, language: "en", values }).text, "Too many messages in one hour, so these were held back: medicine ran out (Belozu), and 1,234 more. Open Campaign live to see all of them.");
  assert.equal(render({ pattern: "health-flood", place, values: undefined }).text, "More than 20 reports about children's health in the last hour. Please open the page.");
  // Unclear reports are never said to be about health
  assert.equal(render({ pattern: "unclear-flood", place, values: undefined }).text, "More than 20 reports in the last hour where it isn't clear whether they are about somebody's health. Please open the page.");
  assert.equal(render({ pattern: "unclear-flood-more", place, values: { count: 34 } }).text, "34 reports in the last hour where it isn't clear whether they are about somebody's health. Please open the page.");
  for (const v of [undefined, {}, { list: "x" }, { list: "x", count: 1.5 }, { list: "x", count: "2" }, { list: " ", count: 2 }, { list: "x", count: -1 }]) assert.throws(() => render({ pattern: "held-back-more", place, values: v }), /not known/);
  assert.equal(render({ pattern: "held-back", place, values: { list: "$& {place} {count}" } }).text.includes("$& {place} {count}"), true, "the list is put in as it is");
  const spoiled = parse(readFileSync(join(import.meta.dirname, "../patterns.yaml"), "utf8")); for (const l of ["en", "fr", "hi"]) spoiled.patterns.find((p) => p.id === "stock-out-low").says[l] = "{list}"; assert.throws(() => check(spoiled), /only the gate may fill/);
  for (const p of patterns.filter((x) => x.id.startsWith("send-medicine"))) assert.deepEqual([p.kinds, p.use], [[], ["stock.request"]]);
  for (const kind of ["stock", "data", "coverage", "safety", "coordinator"]) assert.deepEqual(fitting({ kind, use: "stock.request", place, facts }), []);
});
test("short names for matters, in every language", () => {
  assert.deepEqual(Object.keys(matters), ["shortage", "message", "reply", "still-open", "refusals", "silent-place", "findings"]);
  assert.equal(matter("shortage", "fr"), "rupture de médicaments"); assert.equal(matter("shortage", "xx"), "medicine ran out"); assert.throws(() => matter("constructor", "en"), /no matter/);
  const d = parse(readFileSync(join(import.meta.dirname, "../patterns.yaml"), "utf8")); delete d.matters.reply.hi; assert.throws(() => check(d), /matter reply is missing in hi/);
});
test("the sentence about a waiting request needs nothing, says nothing about the request, and fits behind every message about health", () => {
  for (const language of ["en", "fr", "hi"]) {
    const { text } = render({ pattern: "request-also-waits", place, language }), alone = render({ pattern: "request-waits", place, language }).text;
    const unconfirmed = ["not-confirmed", "not-confirmed-some"].map((id) => render({ pattern: id, place, language }).text).sort((a, b) => b.length - a.length)[0];
    for (const t of [text, alone, unconfirmed]) assert.doesNotMatch(t, /Belozu|medic|médic|दवा|stock|स्टॉक/i); assert.match(alone, /Campaign live/);
    for (const pattern of ["maybe-health", "not-checked-for-illness-alone", "unchecked-side-effect", "side-effect", "side-effect-counted"]) assert.ok(`${render({ pattern, place, facts, language }).text} ${text} ${unconfirmed}`.length <= 480, `${pattern} ${language}`);
  }
  for (const kind of ["stock", "data", "coverage", "safety", "coordinator"]) assert.ok(!fitting({ kind, use: "message.staff", place, facts }).some((p) => /^(request-|not-confirmed)/.test(p.id)));
});

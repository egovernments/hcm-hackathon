// The report by call. All places and reports are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { textProblems } from "../check.mjs";
import { spoken } from "../patterns.mjs";
import { kindOfCall } from "../kinds.mjs";
import { checkSpoken, FIXED, KINDS, MAX_SECONDS, secondsOf, spokenReply, spokenReport } from "../spoken.mjs";

const area = "Zemebodor/Belepim", now = "2026-07-03T10:00:00Z";       // 11:00 in the campaign
let n = 0;
const r = (kind, place, more = {}) => ({ kind, place: `${area}/${place}`, at: "2026-07-03T08:05:00Z", confirmed: true, caller: `p_${++n}`, ...more });
const ask = (place) => ({ action: "stock.request", place: `${area}/${place}` });
const text = (reports, step = null, more = {}) => spokenReport({ area, reports, step, now, ...more }).text;

/** The page speaks sentence by sentence: each at most 200 characters, with its mark at the end and none inside. */
const spokenWell = (t) => { assert.ok(t.length <= 480); assert.match(t, /[.?]$/); for (const one of t.split(/(?<=[.?]) /)) { assert.ok(one.length <= 200, one); assert.match(one, /^[^.?!]+[.?]$/, one); } };
test("two calls and a proposal, word for word", () => {
  const s = spokenReport({ area, now, reports: [r("refusal", "Triavizu"), r("shortage", "Belozu", { at: "2026-07-03T08:20:00Z" })], step: ask("Belozu") });
  assert.equal(s.report, "This is the campaign desk with a report for Belepim. Two supervisors have called. In Belozu, medicine is running out. In Triavizu, families are refusing.");
  assert.equal(s.question, "Shall I ask the warehouse for more medicine for Belozu?");
  assert.equal(s.text, `${s.report} ${s.question}`); assert.ok(s.seconds <= MAX_SECONDS);
  assert.deepEqual([s.language, s.translated], ["en", false], "still to be translated");
});
test("one report, several of the same kind, unconfirmed ones, nothing to propose", () => {
  assert.equal(text([r("data", "Belozu")]), "This is the campaign desk with a report for Belepim. One supervisor has called. In Belozu, there is a problem with phones or data. There is nothing to decide. If you have understood, please say so.");
  assert.match(text([r("shortage", "Belozu"), r("shortage", "Triavizu")]), /In Belozu and Triavizu, medicine is running out\./);
  assert.match(text(["Belozu", "Triavizu", "Aba", "Oke"].map((p) => r("refusal", p))), /In four places, among them Belozu, Triavizu and Aba, families are refusing\./);
  assert.match(text([r("shortage", "Belozu", { confirmed: false })], ask("Belozu")), /Not confirmed: in Belozu, medicine is running out\. Shall I ask/);
  assert.doesNotMatch(text([r("shortage", "Belozu", { confirmed: false }), r("shortage", "Belozu")]), /Not confirmed/, "a second caller confirmed it");
});
test("the count is true: people only when each call came from somebody else", () => {
  assert.match(text([r("shortage", "Belozu", { caller: "a" }), r("refusal", "Belozu", { caller: "a" })]), /Two calls have come in/);
  assert.match(text([r("shortage", "Belozu", { caller: undefined }), r("refusal", "Belozu")]), /Two calls have come in/);
  assert.match(text(Array.from({ length: 13 }, () => r("shortage", "Belozu"))), /13 supervisors have called/);
});
test("no time is spoken, whenever the calls came", () => {
  for (const at of ["2026-07-03T08:59:00Z", "2026-07-02T13:10:00Z", "2026-06-30T13:10:00Z"]) for (const more of [[], [r("refusal", "Triavizu")], [r("health", "Aba"), r("refusal", "Triavizu"), r("data", "Oke"), r("other", "Aba")]]) assert.doesNotMatch(text([r("shortage", "Belozu", { at }), ...more], ask("Belozu")), /since|o'clock|half past|yesterday|noon|June|July|\d/);
});
test("health comes first, names no symptom, and is never called unconfirmed", () => {
  const t = text([r("shortage", "Belozu"), r("health", "Triavizu", { confirmed: false })], ask("Belozu"));
  assert.match(t, /have called\. A message from Triavizu may be about somebody's health\. Please read it now\. In Belozu/); assert.doesNotMatch(t, /Not confirmed/);
});
test("nothing a caller said, no name and no number gets in", () => {
  const t = text([r("shortage", "Belozu", { text: "Musa is vomiting", name: "Musa", caller: "Musa", phone: "0803 555 0142" })], ask("Belozu"));
  assert.doesNotMatch(t, /Musa|vomit|0803|0142/);
});
test("what isn't in order stops the call instead of being spoken", () => {
  const bad = (reports, step, more, why) => assert.throws(() => spokenReport({ area, reports, step, now, ...more }), why);
  bad([], null, {}, /no call/); bad([r("theft", "Belozu")], null, {}, /unknown kind/);
  bad([{ ...r("shortage", "x"), place: "Zemebodor/Kelodor/Oke" }], null, {}, /outside the area/); bad([{ ...r("shortage", "x"), place: "Zemebodor/Belepimo/Oke" }], null, {}, /outside the area/);
  bad([r("shortage", "Belozu", { confirmed: undefined })], null, {}, /confirmed/); bad([r("shortage", "Belozu", { at: "soon" })], null, {}, /needs a time/);
  bad([r("shortage", "Belozu", { at: "2026-07-03T10:01:00Z" })], null, {}, /future/); bad([r("shortage", "Call 0803. Now!")], null, {}, /can be spoken/);
  bad([r("refusal", "Belozu")], ask("Belozu"), {}, /step/); bad([r("shortage", "Belozu")], ask("Triavizu"), {}, /step/); bad([r("shortage", "Belozu")], { action: "data.delete", place: `${area}/Belozu` }, {}, /step/);
});
test("20 seconds at most, whatever comes together, and nothing is left out silently", () => {
  const names = ["Belozu", "Triavizu", "Aba", "Oke", "Kelo"];
  for (let set = 1; set < 2 ** KINDS.length; set++) for (const places of [1, 2, 3, 5]) for (const sure of [true, false, "mixed"]) for (const wish of [true, false]) {
    const kinds = KINDS.filter((_, i) => set & (1 << i)), reports = kinds.flatMap((k) => names.slice(0, places).map((p, i) => r(k, p, { confirmed: sure === "mixed" ? i % 2 === 1 : sure, at: "2026-07-02T08:35:00Z" })));
    const step = wish && kinds.includes("shortage") ? ask("Belozu") : null, s = spokenReport({ area, reports, step, now });
    assert.ok(secondsOf(s.text) <= MAX_SECONDS, `${s.seconds} s: ${s.text}`); assert.doesNotMatch(s.text, /[{}]|undefined|null/); spokenWell(s.text);
    if (kinds.includes("health")) assert.match(s.text, /somebody's health/);
    if (step) assert.match(s.report, /medicine is running out/, "the reason for the question stays");
    const said = { shortage: /running out/, refusal: /refusing/, data: /phones or data/, other: /something else/ };
    if (kinds.some((k) => said[k] && !said[k].test(s.report))) assert.match(s.report, /There is more on your page\./);
  }
});
test("the sentences after the answer", () => {
  const step = ask("Belozu"), say = (w, s = step) => spokenReply(w, { step: s }).text;
  assert.equal(say("yes"), "Thank you. I'm asking the warehouse for more medicine for Belozu now. Goodbye.");
  assert.match(say("no"), /I won't ask the warehouse/); assert.equal(say("understood", null), "Thank you. I have noted that. Goodbye."); assert.equal(say("again"), "I'll say it again.");
  assert.match(say("unclear"), /answer the question, or say: again/); assert.match(say("unclear", null), /understood the report, please say so, or say: again/);
  assert.match(say("silent"), /question stays/); assert.match(say("silent", null), /report stays/); assert.match(say("already"), /already answered/); assert.match(say("failed"), /couldn't ask the warehouse/);
  assert.equal(FIXED.again, say("again")); assert.equal(FIXED.unclear, say("unclear")); assert.equal(FIXED.unclear_plain, say("unclear", null)); assert.equal(FIXED.silent, say("silent")); assert.equal(FIXED.silent_plain, say("silent", null));
  for (const w of ["yes", "no", "understood", "again", "unclear", "silent", "already", "failed"]) spokenWell(say(w));
  for (const w of ["yes", "no", "failed"]) assert.throws(() => spokenReply(w), /Without a proposed step/);
  assert.throws(() => spokenReply("maybe", { step }), /no such reply/);
});
test("the sentences keep our own rules for texts, and a broken one stops the start", () => {
  for (const [id, s] of Object.entries(spoken)) assert.deepEqual(textProblems(s.en.replace(/ ?Goodbye\./, "").replace(/\bone /i, "the ").replace(/\{[^}]*\}/g, "Belozu"), { places: [`${area}/Belozu`], used: {}, taint: new Set() }), [], id);
  assert.throws(() => checkSpoken(Object.fromEntries(Object.entries(spoken).filter(([k]) => k !== "more"))), /more is missing/); assert.throws(() => checkSpoken({ ...spoken, opening: { en: "Hello {name}." } }), /opening in en/);
  assert.throws(() => checkSpoken({ ...spoken, joke: { en: "x" } }), /joke is unknown/);
});
test("how people say it on the phone", () => {
  const is = { shortage: ["Hello, this is Musa. We have no SPAQ left and there are children waiting.", "We don't have any medicine left", "no SPAQ 2 left here", "There is nothing left", "We ran out this morning", "we need more SPAQ", "We need some more medicine please", "They say no medicine is left"],
    refusal: ["The mothers say no", "The families send us away", "They sent the team away", "A father doesn't want it", "they said no to the medicine"], data: ["They say no network here", "The phone has no credit, nothing left"],
    other: ["We don't need more medicine", "We do not need more SPAQ", "There are no children left to visit", "We ran out of time", "Nobody said no one came"] };
  for (const [kind, texts] of Object.entries(is)) for (const x of texts) assert.equal(kindOfCall(x), kind, x);
});
test("a call is sorted into one of five kinds; what isn't clear stays open, and a sign of illness always counts", () => {
  const is = { shortage: ["SPAQ is finished here", "We have run out of medicine in Belozu.", "not enough medicine", "Il n'y a plus de médicaments"], refusal: ["Many families are refusing", "People here do not want the medicine", "Les familles refusent"],
    data: ["The phones do not send anything", "my phone battery is empty", "no network since yesterday"], health: ["a boy is vomiting", "The medicine is finished and a child is ill", "Un enfant ne respire pas bien, il est malade"], other: ["It is finished here", "The medicine arrived", "We have enough medicine", "The road is closed", "", undefined] };
  for (const [kind, texts] of Object.entries(is)) for (const t of texts) assert.equal(kindOfCall(t), kind, t);
  assert.equal(kindOfCall("It is finished here", { health: "no", shortage: "yes" }), "shortage", "the judge's answer comes first");
  assert.equal(kindOfCall("SPAQ is not here", { health: "unsure", shortage: "yes" }), "health"); assert.equal(kindOfCall("a boy is vomiting", { health: "no" }), "health");
  assert.equal(kindOfCall("The medicine ran out last week", { health: "no", shortage: "no" }), "other"); assert.equal(kindOfCall("SPAQ is finished here", { shortage: "failed" }), "shortage");
});

// The desk listens while it speaks. Whatever it takes for agreement (its owner's list, 24 December) must not come from the engine's own sentences.
const AGREES = /\b(yes|yeah|yep|yup|ok|okay|al ?right|all right|sure|of course|correct|exactly|absolutely|definitely|go ahead|right|true|(let'?s )?do (it|that)|go for (it|that)|i agree|i approve|oui|haan|haa)\b|हाँ|हां|d'accord/iu;
test("no sentence the desk speaks for the engine holds a word it would take for agreement", () => {
  const spoken = parse(readFileSync(new URL("../patterns.yaml", import.meta.url), "utf8")).spoken, all = Object.entries(spoken).flatMap(([id, says]) => Object.entries(says).map(([language, text]) => [`${id}.${language}`, text]));
  assert.ok(all.length >= 60, `${all.length} sentences`); assert.deepEqual(all.filter(([, text]) => AGREES.test(text)), []);
  assert.deepEqual(all.filter(([id, text]) => !/^reply_understood/.test(id) && /\bunderstood\W*$/i.test(text)), [], "in a call that only passes something on this word counts too, so no sentence ends with it");
  for (const text of ["already waiting for your yes", "All right. I won't", "That is correct"]) assert.match(text, AGREES, "the list itself works");
  // The refusals the desk reads aloud as they come (error.text). Only the lines that refuse; "yes" is also a word of the program.
  for (const f of ["../../gate/warehouse.mjs", "../../core/calls.mjs", "../../gate/calls.mjs"]) for (const [, text] of readFileSync(new URL(f, import.meta.url), "utf8").matchAll(/(?:\bno\("\w+", |\bover\(|\bform\(|HttpError\(\d+, "\w+", |\bsay: )["`]([^"`]+)["`]/g)) assert.doesNotMatch(text, AGREES, f);
});

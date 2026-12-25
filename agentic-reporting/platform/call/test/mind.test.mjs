// What the code holds on its own, whatever the model answers. The model here is a script; no network, no money.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claims, corrected, ILL, LIMIT_MS, makeMind, SAID, spokenBy, wrongNumbers } from "../lib/mind.mjs";
import { formFor, rulesFor } from "../lib/mind-prompt.mjs";
import { SET, TOOL, toolsFor } from "./mind-set.mjs";

const ASK = { figure: "treated", campaign: "", place: "Belozu", kind_of_place: "", from_day: "2026-08-31", to_day: "2026-08-31", question: "" };
const EMPTY = { kind: "other", report: "", urgent: false, look_up: "none", figures: null, say: "", end: false };
class Err extends Error {} const sdk = { APIUserAbortError: class extends Err {}, APIConnectionTimeoutError: class extends Err {}, APIError: class extends Err {}, AuthenticationError: class extends Err {}, PermissionDeniedError: class extends Err {}, RateLimitError: class extends Err {}, APIConnectionError: class extends Err {} };
/** answers: one per call, an object or a function of the request. */
function desk(t, answers, more = {}) {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "mind-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, "");
  const sent = [], logs = [], client = { messages: { create: async (body, { signal }) => {
    sent.push(body); let a = answers[sent.length - 1]; if (typeof a === "function") a = await a(signal); if (a instanceof Error) throw a;
    return { stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 100 }, content: [{ type: "text", text: JSON.stringify(sent.length === 1 ? { ...EMPTY, ...a } : a) }] };
  } } };
  const mind = makeMind({ check: () => true, client, sdk, spendFile, tools: toolsFor(), log: (x) => logs.push(x), ...more }); t.after(() => mind.close());
  return { mind, sent, logs, out: (text, x = {}) => mind.turn({ kind: "out", text, places: ["Belozu", "Belepim"], ...x }), into: (text, x = {}) => mind.turn({ kind: "in", text, brief: ["The team supervisor in Belozu says: sixty children are waiting."], places: ["Belozu"], ...x }) };
}
const code = (c) => (e) => e.code === c;

test("a report comes back in the caller's own words, and the price is the model's", async (t) => {
  const d = desk(t, [{ kind: "report", report: "The road is blocked." }]), r = await d.out("Hello. The road is blocked.");
  assert.deepEqual({ ...r, ms: 0 }, { report: "The road is blocked.", urgent: false, say: null, end: false, warehouse: null, ms: 0, usd: r.usd }); assert.ok(Math.abs(r.usd - 0.00015) < 1e-9);
  assert.ok(!JSON.stringify(d.logs).includes("road"), "no words in the log");
});
test("a report never holds a word the caller didn't say, nor loses a no", async (t) => {
  for (const [said, report] of [["The road is blocked", "The main road is blocked"], ["Sixty children wait", "60 children wait"], ["We have no medicine in Belozu", "medicine in Belozu"], ["The medicine has not come", "The medicine has come"], ["We don't have gloves", "have gloves"], ["The road is blocked", "blocked is road"]])
    await assert.rejects(desk(t, [{ kind: "report", report }]).out(said), code("bad_answer"), report);
  assert.ok(spokenBy("medicine is finished", "No, medicine is finished")); assert.ok(spokenBy("no medicine", "We have no medicine"));
});
test("a report the model noticed but didn't write down, and a sick child it overlooked, go back to the fixed rules", async (t) => {
  await assert.rejects(desk(t, [{ kind: "report", say: "Thank you." }]).out("The road is blocked"), code("bad_answer"));
  await assert.rejects(desk(t, [{ say: "How can I help?" }]).out("My child has a fever since the morning"), code("bad_answer"));
  await assert.rejects(desk(t, [{ urgent: true, say: "How can I help?" }]).out("She isn't waking up"), code("bad_answer"));
  assert.equal((await desk(t, [{ kind: "question", look_up: "figures", figures: ASK }]).out("How many children had a fever?")).report, null);
});
test("a report without a question in it loses no sentence", async (t) => {
  const all = "The numbers on the page are wrong, we reached ninety children."; assert.equal((await desk(t, [{ kind: "report", report: "we reached ninety children." }]).out(all)).report, all);
  assert.equal((await desk(t, [{ kind: "report", report: "The road is blocked." }]).out("Hello, good morning desk, I want to report. The road is blocked.")).report, "The road is blocked.");
});
test("a correction: only words of the draft and of the caller, and one more sentence never replaces the draft", () => {
  const draft = "Sixty children wait in Belozu.";
  assert.equal(corrected("Seventy children wait in Belozu.", "No, seventy", draft), "Seventy children wait in Belozu.");
  assert.equal(corrected("Eighty children wait in Belozu.", "No, seventy", draft), null);
  assert.equal(corrected("The gloves are finished.", "The gloves are finished.", draft), "Sixty children wait in Belozu. The gloves are finished.");
  assert.equal(corrected("The medicine has come.", "it has come today", "The medicine has not come."), null);
  assert.equal(corrected("The truck has arrived", "No, that's wrong. The truck has arrived", draft), "The truck has arrived");
});
test("numbers: only from the caller, the call or the look-up", async (t) => {
  assert.equal((await desk(t, [{ kind: "question", say: "About 500 children were reached." }]).out("How many children?")).say, SAID.no_answer_figures);
  assert.equal((await desk(t, [{ kind: "question", say: "About 500 children were reached." }], { tools: {} }).out("How many children?")).say, SAID.no_answer);
  const both = await desk(t, [{ kind: "both", report: "The road is blocked.", say: "About 500." }]).out("The road is blocked. How many wait?"); assert.deepEqual([both.report, both.say], ["The road is blocked.", null]);
  await assert.rejects(desk(t, [{ kind: "question", say: "They need one hundred and twenty doses." }]).into("How much do they need?"), code("bad_answer"));
  assert.match((await desk(t, [{ kind: "question", say: "The report says 60 children are waiting." }]).into("How many?")).say, /60/);
  assert.deepEqual(wrongNumbers("No one has read it. One moment.", ""), []); assert.equal(wrongNumbers("About half are done.", "").length, 1); assert.deepEqual(wrongNumbers("About half came.", "half of them"), []);
  assert.equal(wrongNumbers("That is 81 percent.", "412 children, 81 left").length, 1);
});
test("after a look-up only its answer counts, not the number the caller believes", async (t) => {
  const reports = async () => ({ ok: true, text: "Your report of 09:05 from Umbelasu: received.\nYour report of 08:10 from Belozu: 60 children, not decided yet.", numbers: [60] }), q = { kind: "question", look_up: "certain_report" };
  assert.equal((await desk(t, [q, { say: "Yes, your report about 90 children is open." }], { tools: { reports } }).out("What about my report with 90 children?")).say, "Your report of 09:05 from Umbelasu: received.");
  assert.equal((await desk(t, [q, { say: "Your report from Belepim isn't decided yet." }], { tools: { reports } }).out("What about my report from Belozu?")).say, "Your report of 08:10 from Belozu: 60 children, not decided yet.");
  assert.match((await desk(t, [q, { say: "It isn't decided yet." }], { tools: { reports } }).out("What about my report?")).say, /decided/);
});
test("the desk never claims to have done something", async (t) => {
  for (const say of ["I've passed it on.", "I'll send somebody.", "Your report was approved.", "Help is on its way.", "Don't worry, it has been sent.", "I have noted that.", "No problem, it was sent.", "I can't look, but I told the officer."]) await assert.rejects(desk(t, [{ say }]).out("Hello"), code("bad_answer"), say);
  for (const say of ["I can't approve, reject or send anything.", "I'm not able to pass that on.", "What would you like to report?", "It has not been sent yet.", "Nobody has approved it.", "No medicine has been sent yet.", "It doesn't say whether the medicine has been sent since."]) assert.equal(claims(say), null, say);
  assert.equal(claims("It was passed on to the officer.", "08:10: passed on to the officer"), null); assert.ok(claims("I passed on your report.", "passed on"));
});
test("a figure is said as it came, and without the look-up the desk says so", async (t) => {
  const q = { kind: "question", look_up: "figures", figures: ASK }, seen = [];
  const d = desk(t, [q], { tools: toolsFor(true, seen) }), r = await d.out("How many children in Belozu today?");
  assert.equal(r.say, "In Belozu, 412 children were treated on 31 August. That is 81 percent of the target."); assert.equal(d.sent.length, 1); assert.deepEqual(seen, [{ figures: ASK }]);
  assert.equal((await desk(t, [{ ...q, say: "It's 500." }], { tools: {} }).out("How many in Belozu?")).say, SAID.not_yet);
  assert.equal((await desk(t, [q], { tools: { figures: { tool: TOOL, ask: async () => ({ ok: false, say: "That is outside your area." }) } } }).out("How many in Belozu?")).say, "That is outside your area.");
  await assert.rejects(desk(t, [{ ...q, figures: null }]).out("How many?"), code("bad_answer"));
});
test("the person's own definition reaches the model unchanged, and nothing about it if there is none", async (t) => {
  const d = desk(t, [{ say: "Hello." }]); await d.out("Hello"); assert.deepEqual(d.sent[0].output_config.format.schema.properties.figures.anyOf[0], TOOL.input_schema); assert.ok(d.sent[0].system.includes(TOOL.description));
  const without = desk(t, [{ say: "Hello." }], { tools: {} }); await without.out("Hello"); assert.ok(!("figures" in without.sent[0].output_config.format.schema.properties)); assert.deepEqual(without.sent[0].thinking, { type: "disabled" });
});
test("figures are only offered if they can be looked up", async (t) => {
  const say = "I can't approve requests. I can only take reports and look up campaign figures."; assert.ok(!/figure/.test(SAID.no_answer));
  assert.equal((await desk(t, [{ say }], { tools: {} }).out("Approve my request please.")).say, SAID.no_answer); assert.equal((await desk(t, [{ say }]).out("Approve my request please.")).say, say);
});
test("the person's own reports are only on offer if they may be meant", async (t) => {
  for (const [text, yes] of [["What happened to my report?", true], ["Has anyone read the report?", true], ["Is there any medicine left?", false]]) { const d = desk(t, [{ say: "Hello." }]); await d.out(text); assert.equal(d.sent[0].output_config.format.schema.properties.look_up.enum.includes("last_report"), yes, text); }
});
test("the forms are made ready once, and a failure there harms nobody", async (t) => {
  const d = desk(t, [{}, {}, {}, {}]); await d.mind.warm(); await d.mind.warm(); assert.equal(d.sent.length, 4);
  const f = desk(t, [new sdk.APIConnectionError("x"), new sdk.APIConnectionError("x"), new sdk.APIConnectionError("x"), new sdk.APIConnectionError("x")]); await f.mind.warm(); await makeMind({}).warm();
});
test("the state of the last report is said as it came, without a second round", async (t) => {
  const mine = { reports: async () => ({ ok: true, text: "Mine.", numbers: [] }) }; assert.equal((await desk(t, [{ look_up: "last_report" }]).out("My report?", { tools: mine })).say, "Mine."); // the caller's own tools
  const d = desk(t, [{ kind: "question", look_up: "last_report" }]), r = await d.out("Any news on my report?"); assert.equal(r.say, "Your report of 09:05 from Umbelasu, road blocked, was received, but nobody has read it yet."); assert.equal(d.sent.length, 1);
});
test("a report beside a question survives, whatever the look-up says", async (t) => {
  const r = await desk(t, [{ kind: "both", report: "The road is blocked.", look_up: "figures" }], { tools: {} }).out("The road is blocked. How many children today?");
  assert.equal(r.report, "The road is blocked."); assert.equal(r.say, SAID.not_yet);
});
test("danger: the report and nothing else; in a call to somebody a fixed sentence", async (t) => {
  const r = await desk(t, [{ kind: "both", report: "She isn't waking up", urgent: true, say: "Give her water." }]).out("She isn't waking up, what do I do?"); assert.equal(r.urgent, true); assert.equal(r.say, null); assert.ok(r.report);
  const i = await desk(t, [{ urgent: true, say: "Give her water." }]).into("A child here isn't waking up"); assert.deepEqual([i.report, i.urgent, i.say], [null, true, SAID.danger]);
});
test("what stands in the report on the phone is never answered with a figure of the campaign", async (t) => {
  const look = { kind: "question", look_up: "figures", figures: ASK }, seen = [], tools = toolsFor(true, seen);
  const d = desk(t, [look, { ...EMPTY, kind: "question", say: "The report says sixty." }], { tools }); assert.equal((await d.into("How many children are waiting?")).say, "The report says sixty."); assert.deepEqual([seen.filter((x) => x.figures).length, d.sent[1].output_config.format.schema.properties.look_up.enum.filter((x) => /figures|report|area/.test(x))], [0, []]);
  await desk(t, [look], { tools }).into("How many children did they treat in Belozu yesterday?"); assert.equal(seen.filter((x) => x.figures).length, 1);
});
test("nothing in the desk's own rules hints at stock: only the person's definition may", () => { for (const kind of ["out", "in"]) assert.doesNotMatch(rulesFor(kind, { description: "" }), /stock|store|medicine (?:is )?left/i); });
test("who reports something in a call to them hears that it wasn't taken down", async (t) => {
  assert.equal((await desk(t, [{ say: "Noted, the road is blocked." }]).into("By the way, the road is blocked.")).say, SAID.only_answer);
});
test("a question without a word of danger is none, but a question about a child in danger is", async (t) => {
  assert.equal((await desk(t, [{ kind: "question", urgent: true, say: "The report names a place, not a team." }]).into("Which teams?")).urgent, false);
  assert.equal((await desk(t, [{ kind: "question", urgent: true, say: "Please ask a health worker." }]).out("Which dose should I give the others?")).say, "Please ask a health worker.");
  assert.equal((await desk(t, [{ kind: "question", urgent: true, say: "x" }]).into("What do I do, she isn't breathing?")).say, SAID.danger);
  await assert.rejects(desk(t, [{ kind: "question", urgent: true, say: "x" }]).out("What do I do, she isn't breathing?"), code("bad_answer")); // the fixed rules take it down
});
test("in a call to somebody there is never a report, and no field for one", async (t) => {
  assert.ok(!("report" in formFor("in").properties)); assert.ok("report" in formFor("out").properties);
  assert.equal((await desk(t, [{ kind: "other", report: "The road is blocked", say: "Please say yes or no." }]).into("The road is blocked")).report, null);
});
test("goodbye only when nothing was asked or reported; an empty answer is none", async (t) => {
  assert.equal((await desk(t, [{ end: true }]).out("Thanks, goodbye")).end, true);
  assert.equal((await desk(t, [{ kind: "report", report: "The road is blocked", end: true }]).out("The road is blocked, bye")).end, false);
  await assert.rejects(desk(t, [{}]).out("Hm"), code("bad_answer"));
});
test("too slow, not reachable, refused and cut short: the desk hears it and goes on alone", async (t) => {
  const never = (signal) => new Promise((_, no) => signal.addEventListener("abort", () => no(new sdk.APIUserAbortError("x")), { once: true })), from = Date.now();
  await assert.rejects(desk(t, [never], { limitMs: 60 }).out("Hello"), code("slow")); assert.ok(Date.now() - from < LIMIT_MS - 1000); // well before the usual limit, also on a busy machine
  const hangs = { tools: { reports: () => new Promise(() => {}) }, lookMs: 60 }; // only the look-up is slow: the report beside it still counts
  const r = await desk(t, [{ kind: "both", report: "The road is blocked.", look_up: "last_report" }], hangs).out("The road is blocked. And my report?"); assert.deepEqual([r.report, r.say], ["The road is blocked.", SAID.not_now]);
  const later = { reports: () => new Promise((ok) => setTimeout(ok, 150, { ok: true, text: "Received.", numbers: [] })) }; assert.equal((await desk(t, [{ look_up: "last_report" }], { tools: later, limitMs: 100 }).out("My report?")).say, "Received.");
  await assert.rejects(desk(t, [new sdk.APIConnectionError("x")]).out("Hello"), code("failed"));
  const cut = new AbortController(); cut.abort(); await assert.rejects(desk(t, [never]).out("Hello", { signal: cut.signal }), code("slow"));
});
test("its own limit for the day, and no call without a record or a key", async (t) => {
  const d = desk(t, [{ say: "Hello." }], { dayUsd: 0.000001 }); await assert.rejects(d.out("Hello"), code("spent")); assert.equal(d.sent.length, 0);
  const once = desk(t, [{ say: "Hello." }]); assert.equal(once.mind.ready(), true); await once.out("Hello");
  assert.equal(makeMind({ check: () => true, key: "x", spendFile: "/nowhere/spend.db" }).ready(), false); assert.equal(makeMind({ spendFile: "/nowhere/spend.db" }).ready(), false);
  await assert.rejects(makeMind({ check: () => true }).turn({ kind: "out", text: "Hello" }), code("failed"));
});
test("the illness words are the engine's", () => { const there = /export const SYMPTOM = (\/.+\/iu);/.exec(readFileSync(new URL("../../engine/agents/check.mjs", import.meta.url), "utf8"))[1]; assert.equal(String(ILL), there); });
test("the set: at least 30 sentences, every kind, and the words it expects were said", () => {
  assert.ok(SET.length >= 30); assert.equal(new Set(SET.map((c) => `${c.text} ${c.caller?.role ?? ""}`)).size, SET.length);
  for (const c of SET) if (c.want.report) assert.ok(c.draft ? corrected(c.want.report, c.text, c.draft) : spokenBy(c.want.report === true ? c.text : c.want.report, c.text), c.text);
});

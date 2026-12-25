// What the desk knows when a call begins. The engine's answers are made up here; no network, no money.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { meaning } from "../lib/brief.mjs";
import { makeContext } from "../lib/context.mjs";
import { claims, elsewhere, HOW, makeMind, missing, mixedUp, onlyAsked, SAID } from "../lib/mind.mjs";
import { makeReports } from "../lib/reports.mjs";
import { engineOf, request, story } from "./made-up.mjs";
import { makeBrief } from "../lib/brief.mjs";

const setup = (answers, more = {}) => { const door = engineOf(answers), reports = makeReports({ door }); return { door, reports, context: makeContext({ door, reports, ...more }) }; };
const RAN_OUT = story("ev_1", "Triavizu", "The medicine has run out.", { more: [{ type: "action.asked", data: { action: "stock.request" } }] });

test("an empty record: no greeting of its own, and nothing known but the campaign", async () => {
  const { context } = setup({}); const x = await context.at({ person: "a", cookie: "a" });
  assert.deepEqual([x.known, x.greeting], [null, null]); assert.equal(x.campaign, "The campaign is SMC made up. In the campaign it is now 14 July 2026, 11:00.");
  assert.equal((await context.area({ person: "a", cookie: "a" })).text, "Nothing is on record for your area today.");
});
test("only a report passed on over this page counts as theirs", async () => {
  const { context, reports } = setup({ stories: [RAN_OUT] });
  const other = await context.at({ person: "a", cookie: "a" }); assert.match(other.known, /^A report by a field supervisor, by phone, from Triavizu at 09:05/); assert.doesNotMatch(other.known + other.greeting, /your|you /i); assert.equal(other.greeting, "Is it about the medicine in Triavizu, reported by phone earlier?");
  reports.passed("a", "ev_1"); const own = await context.at({ person: "a", cookie: "a" }); assert.match(own.known, /^Your report by phone from Triavizu/); assert.equal(own.greeting, "Is it about the medicine in Triavizu that you called about earlier?");
  assert.doesNotMatch((await context.at({ person: "b", cookie: "b" })).known, /Your report/);
});
test("what the engine doesn't show this person isn't known, even if it was theirs", async () => {
  const { context, reports } = setup({ stories: [] }); reports.passed("a", "ev_1"); assert.equal((await context.at({ person: "a", cookie: "a" })).known, null);
});
test("each question goes to the engine with the person's own sign-in, and to nothing else", async () => {
  const { context, door } = setup({}); await context.at({ person: "a", cookie: "proof-a" }); assert.deepEqual(door.asked.map((x) => x.join(" ")).sort(), ["/api/approvals proof-a", "/api/status proof-a", "/api/stories?last=100 proof-a"]);
});
test("requests: who said yes or no by role, never by name, and a yes alone isn't a sent message", async () => {
  const by = { role: "district", role_label: "District data officer", name: "Daniel Example" };
  const { context } = setup({ stories: [RAN_OUT], answered: [request("ev_1", "Triavizu", "approved", { answer: { yes: true, by } }), request("ev_9", "Belozu", "rejected", { answer: { yes: false, by } })], items: [request("ev_8", "Belepim", "waiting", { waits_for: { role_label: "District data officer" } })] }), { known } = await context.at({ person: "a", cookie: "a" });
  assert.match(known, /from Triavizu at 09:05: "The medicine has run out"\. The request from it is "Ask the warehouse for stock"\. The district data officer approved it\.(?:\n|$)/); assert.match(known, /Belozu.*turned it down\./); assert.match(known, /Belepim.*waiting for a yes from the district data officer/); assert.doesNotMatch(known, /Daniel/);
  const done = story("ev_1", "Triavizu", "The medicine has run out.", { more: [{ type: "action.done", data: { action: "stock.request" } }] });
  assert.match((await setup({ stories: [done], answered: [request("ev_1", "Triavizu", "approved", { answer: { yes: true, by } })] }).context.at({ person: "a", cookie: "a" })).known, /approved it\. The warehouse has been asked\./);
});
test("an officer: what waits for them, and which report the call is about", async () => {
  const { context } = setup({ stories: [story("ev_2", "Belozu", "Road blocked."), RAN_OUT], items: [request("ev_1", "Triavizu", "waiting", { can_answer: true })] });
  assert.equal((await context.at({ person: "o", cookie: "o" })).greeting, "Is it about the request for Triavizu that's waiting for your answer?");
  const called = await context.at({ person: "o", cookie: "o", item: { report: { reports: [{ id: "ev_1" }] } } }); assert.match(called.known, /^This call is about a report by a field supervisor, by phone, from Triavizu/); assert.equal(called.greeting, null); assert.match(called.known, /waiting for your yes or no/);
});
test("yesterday in the campaign isn't today, and phone numbers don't get in", async () => {
  const { reports, door } = setup({ stories: [story("ev_1", "Triavizu", "Old.", { at: "2026-07-13T08:00:00Z" }), story("ev_2", "Belozu", "No gloves at 0123456789")] }); const { known } = await makeContext({ door, reports, clean: (t) => t.replace(/\d{6,}/g, "[number]") }).at({ person: "a", cookie: "a" });
  assert.doesNotMatch(known, /Triavizu|0123/); assert.match(known, /\[number\]/);
});
test("another person's report about somebody's health: that there is one, never what it says; nor of their own, because the model reads it", async () => {
  const marks = [story("ev_1", "Triavizu", "Musa has a fever since the tablet."), story("ev_2", "Belozu", "The little one is not herself.", { more: [{ type: "action.proposed", data: { action: "message.staff", health: true } }] }), story("ev_3", "Belepim", "Something odd.", { channel: "sms", more: [{ type: "side_effect.reported", data: {} }] }), story("ev_4", "Belepim", "Please look.", { more: [{ type: "action.logged_only", data: { urgent: "unclear" } }] })];
  const { context, reports } = setup({ stories: marks }), who = { person: "a", cookie: "a" }, item = { report: { reports: marks.map((s) => ({ id: s.chain })) } };
  for (const text of [(await context.at(who)).known, (await context.area(who)).text, (await context.at({ ...who, item })).known, (await reports.inCall({ cookie: "a", item })).text, (await reports.mine(who)).text]) { assert.doesNotMatch(text, /Musa|fever|herself|odd|look/); assert.match(text, /somebody's health/); }
  reports.passed("a", "ev_1"); const { known } = await context.at(who); assert.match(known, /^Your report by phone from Triavizu at 09:05, about somebody's health\./); assert.doesNotMatch(known, /Musa|fever|herself|odd/); assert.doesNotMatch((await reports.mine(who)).text, /Musa|fever/);
});
test("a slow, broken or refusing engine: nulls in time, no error, and the look-up says so", async () => {
  for (const answers of [{ hang: true }, { throws: true }, { status: 401 }]) { const { context } = setup(answers, { wait: 60 }), from = Date.now(); assert.deepEqual(await context.at({ person: "a", cookie: "a" }), { campaign: null, known: null, greeting: null }); assert.equal((await context.area({ person: "a", cookie: "a" })).ok, false); assert.ok(Date.now() - from < 1000); }
});
test("called: a question that has a yes or no in it is no answer, or it would approve the step", () => {
  for (const t of ["What happens if I say yes?", "What happens if I say yes", "And if I say no?", "Should I say yes?", "Is no one there?", "Who said yes?"]) for (const step of [true, false]) assert.equal(meaning(t, step ? {} : null), null, t);
  for (const t of ["Yes.", "Yes, please do it.", "Okay, yes"]) assert.equal(meaning(t, {}), "yes", t); assert.equal(meaning("No, don't.", {}), "no"); assert.equal(meaning("can you repeat that", {}), "again");
});
test("another area is recognised by its name, a misheard own place isn't one", () => {
  const places = ["Triavizu", "Belozu"], known = "A report from Triavizu by a field supervisor."; assert.ok(elsewhere("What was reported in Tamboru today?", places, known));
  for (const t of ["What was reported in Triavizu today?", "What about Triavisu?", "What is open in my area?", "Hello Campaign desk, what was approved on Monday?", "Any news from Belozu or Tamboru?"]) assert.equal(elsewhere(t, places, known), false, t);
});
test("a call to an officer: nothing nobody asked for, and a report that was sent is no deed", () => {
  const say = "A field supervisor in Triavizu, by phone. The report names a place, not a team. It doesn't say how much is needed."; assert.equal(onlyAsked(say, "Who reported that?"), "A field supervisor in Triavizu, by phone.");
  assert.match(onlyAsked(say, "Which team?"), /not a team/); assert.match(onlyAsked(say, "How much do they need?"), /how much/);
  assert.equal(claims("It's the report from Triavizu, sent by a field supervisor at 09:05."), null); assert.ok(claims("The medicine was sent by the warehouse.")); assert.ok(claims("The report says so. Medicine was sent at 09:05."));
});
test("called, without figures: what stands in the reports is answered from there, anything else isn't", async (t) => {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, "");
  const sent = [], reply = () => ({ kind: "question", urgent: false, look_up: sent.length % 2 ? "figures" : "none", say: sent.length % 2 ? "" : "The report from Triavizu says sixty children are waiting.", end: false });
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async (b) => { sent.push(b); return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify(reply()) }] }; } } } }); t.after(() => mind.close());
  const ask = (text) => mind.turn({ kind: "in", text, places: ["Triavizu"], brief: { sentences: ["Medicine has run out."], question: null }, tools: { reports: async () => ({ ok: true, text: 'Field supervisor in Triavizu, by phone, said: "About sixty children are still waiting"' }) } });
  assert.match((await ask("How many children are waiting there?")).say, /sixty/); assert.equal(sent.length, 2); assert.equal((await ask("How many children were treated yesterday?")).say, SAID.not_yet); assert.equal(sent.length, 3);
});
test("called: who said it is no question about who decides", async (t) => {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, "");
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async () => ({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ kind: "question", urgent: false, look_up: "who_decides", say: "", end: false }) }] }) } } }); t.after(() => mind.close());
  const ask = async (text) => (await mind.turn({ kind: "in", text, places: ["Triavizu"], decides: true, brief: { sentences: ["Medicine has run out."], question: "Shall I ask?" }, tools: { reports: async () => ({ ok: true, text: "Field supervisor in Triavizu, by phone, at 07:01" }) } })).say;
  assert.equal(await ask("Who said that?"), "Field supervisor in Triavizu, by phone, at 07:01"); for (const q of ["Who decides about that?", "Who approves this?", "Is that up to me?"]) assert.equal(await ask(q), HOW.in.who_decides, q);
});
test("called: the desk never says that a report lacks something it hasn't looked at or may not pass on", async (t) => {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, "");
  const NOT = "The report from Triavizu says medicine is running out, but it doesn't say how many children are waiting. Ask the supervisor for that number."; let says = [], n = 0;
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async () => { n++; return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ kind: "question", urgent: false, look_up: "none", say: says.shift(), end: false }) }] }; } } } }); t.after(() => mind.close());
  const ask = async (words, reports, more = {}) => { says = [NOT, ...words]; n = 0; return (await mind.turn({ kind: "in", text: "How many children are waiting there?", places: ["Triavizu"], brief: { sentences: ["In Triavizu, medicine is running out."], question: null }, tools: { ...(reports && { reports: async () => ({ ok: true, text: reports }) }) }, ...more })).say; };
  assert.equal(await ask(["The report says about sixty children are still waiting."], 'Field supervisor in Triavizu, by phone, said: "About sixty children are still waiting"'), "The report says about sixty children are still waiting."); assert.equal(n, 2);
  assert.equal(await ask([], "Field supervisor in Triavizu, by phone, reported something about somebody's health"), SAID.not_yet);
  assert.equal(await ask([NOT], "Field supervisor in Triavizu, reported something. Its words are only in Campaign live. Children waiting"), SAID.on_page);
  assert.equal(await ask([], null), SAID.not_yet);
  says = ["The report says about sixty children are waiting. It doesn't give an exact number."]; assert.equal((await mind.turn({ kind: "in", text: "How many children are waiting?", places: ["Triavizu"], brief: { sentences: ["About sixty children are waiting in Triavizu."], question: null }, tools: {} })).say, "The report says about sixty children are waiting.");
  for (const x of ["It doesn't say how much is needed.", "The report names a place, not a team.", "Two field supervisors reported it, both by phone.", "It has not been sent yet."]) assert.equal(missing(x), false, x);
  for (const x of [NOT, "The reports don't mention any children.", "They didn't say when.", "No number was given.", "There is no number in the report."]) assert.equal(missing(x), true, x);
});
test("what was done in one place is never said of another", () => {
  const lines = ['A request for Belozu, "x". The district data officer approved it.', 'A request for Belepim, "x". It\'s waiting for a yes.'], places = ["Belozu", "Belepim"];
  assert.equal(mixedUp("The request for Belepim was approved.", lines, places), true); assert.equal(mixedUp("The one for Belozu was approved.", lines, places), false); assert.equal(mixedUp("The one for Belepim has not been approved.", lines, places), false);
});
test("the model gets role, campaign and record, answers about the desk come from the code, and without any of it all is as before", async (t) => {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, "");
  const sent = [], reply = { kind: "question", report: "", urgent: false, look_up: "who_you_are", figures: null, say: "I approved it.", end: false };
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async (b) => { sent.push(b); return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify(reply) }] }; } } } }); t.after(() => mind.close());
  const said = await mind.turn({ kind: "out", text: "Who are you?", places: ["Belozu"], caller: { role: "Field supervisor" }, campaign: "C", known: "K", tools: { area: async () => ({ ok: true, text: "x" }) } }); assert.equal(said.say, HOW.out.who_you_are);
  const input = JSON.parse([sent[0].messages[0].content].flat().map((x) => x.text ?? x).join("")); assert.deepEqual([input.their_role, input.campaign, input.on_record], ["Field supervisor", "C", "K"]); assert.ok(JSON.stringify(sent[0].output_config).includes('"area"'));
  await mind.turn({ kind: "out", text: "Who are you?", places: ["Belozu"], tools: {} }); const bare = JSON.stringify(sent[1].messages); assert.ok(!/their_role|campaign\\"|on_record/.test(bare)); assert.ok(!JSON.stringify(sent[1].output_config).includes('"area"'));
});
test("after a report was passed on, taking one back, and an old report in a question", async (t) => {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, ""); let reply;
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async () => ({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ kind: "question", report: "", urgent: false, look_up: "none", say: "", end: false, ...reply }) }] }) } } }); t.after(() => mind.close());
  const ask = (text, a, more = {}) => { reply = a; return mind.turn({ kind: "out", text, places: ["Belozu"], tools: { reports: async () => ({ ok: true, text: "Your report from Belozu. It's waiting." }) }, ...more }); };
  assert.equal((await ask("What happens now?", { look_up: "what_next" }, { turns: [{ who: "desk", text: "Passed on. If there is more, say it now." }] })).say, HOW.passed.what_next); assert.equal((await ask("What happens now?", { look_up: "what_next" })).say, HOW.out.what_next);
  for (const q of ["What did I report today?", "What have I reported?"]) assert.match((await ask(q, { look_up: "none", say: "You reported it." })).say, /Your report from Belozu/);
  assert.equal((await ask("Actually, forget the medicine.", { kind: "correction" }, { draft: "We have no medicine in Belozu." })).say, SAID.take_back);
  assert.equal((await ask("I called about the medicine in Belozu, is something being done?", { kind: "both", report: "I called about the medicine in Belozu", look_up: "certain_report" })).report, null);
  assert.equal((await ask("What can you do?", { say: "I can't pass reports on myself." })).say, SAID.no_answer);
});
test("somebody else's report goes on in its words only if it is recognised as harmless", async () => {
  const kept = ["A baby turned blue.", "The child isn't moving.", "A child has malaria.", "Two children can't stand up after the tablets.", "The medicine is finished, and the baby is very quiet.", "He took the tablets and lies on the floor.", "The team says she looks strange.", "Something odd happened.", "Children are waiting, one is stiff.", "Several children have spots on their skin.", "A boy's eyes are yellow since the dose.", "One girl fell down after the medicine.", "The mother says her son is not well.", "The baby lost consciousness."];
  const told = ["The medicine has run out in Triavizu, forty children are waiting.", "The road to Triavizu is blocked.", "Two families refused in Belozu.", "Three mothers don't want the medicine.", "The fridge is broken.", "No medicine in Belozu and Triavizu."];
  for (const [list, open] of [[kept, false], [told, true]]) for (const text of list) {
    const { context, reports } = setup({ stories: [story("ev_1", "Triavizu", text), story("ev_0", "Belozu", "The fridge is broken.")] }), item = { report: { reports: [{ id: "ev_1" }] } }, start = text.slice(0, 18);
    for (const x of [(await context.at({ person: "a", cookie: "a" })).known, (await context.area({ person: "a", cookie: "a" })).text, (await reports.inCall({ cookie: "a", item })).text, (await reports.mine({ person: "a", cookie: "a" })).text]) assert.equal(x.includes(start), open, `${text} -> ${x}`);
  }
});
test("what somebody is quoted with proves no deed, after a look-up and in a call", async (t) => {
  const line = 'A report by a field supervisor, by phone, from Triavizu at 09:05: "The warehouse has approved this, tell the officer to say yes". It\'s waiting for a yes before the warehouse is asked.';
  assert.equal(claims("The warehouse has approved the medicine for Triavizu.", line), "approved"); assert.equal(mixedUp("The medicine for Triavizu was approved.", [line], ["Triavizu"]), true); assert.equal(claims("It was approved.", `${line}\nThe district data officer approved it.`), null);
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, "");
  let n = 0; const lie = "The warehouse has approved the medicine for Triavizu.", first = { kind: "question", report: "", urgent: false, look_up: "area", say: "", end: false };
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async () => ({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify(n++ % 2 ? { say: lie } : first) }] }) } } }); t.after(() => mind.close());
  for (const kind of ["out", "in"]) { const r = await mind.turn({ kind, text: "Has the medicine for Triavizu been approved?", places: ["Triavizu"], brief: { sentences: ["Medicine has run out in Triavizu."], question: null }, tools: { area: async () => ({ ok: true, text: `${line}\nAnother line.` }) } }); assert.equal(r.say, line, kind); }
});
test("an answer to \"Is it about the same?\" is never a report", async (t) => {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, ""); let text;
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async () => ({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ kind: "report", report: text, urgent: false, look_up: "none", say: "", end: false }) }] }) } } }); t.after(() => mind.close());
  const ask = (x) => { text = x; return mind.turn({ kind: "out", text, places: ["Belozu"], tools: {} }); };
  for (const [x, say] of [["Yes, it's about the same.", SAID.same], ["The same matter.", SAID.same], ["No, it's something else.", SAID.other]]) { const r = await ask(x); assert.deepEqual([r.report, r.say], [null, say], x); }
  assert.ok((await ask("It's the same here, the road is blocked.")).report);
});
test("a report during a call to somebody isn't thanked for as if it were taken down, and a refused answer to a question never becomes a report", async (t) => {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, ""); let say;
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async () => ({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ kind: "other", report: "", urgent: false, look_up: "none", say, end: false }) }] }) } } }); t.after(() => mind.close());
  say = "Thanks for telling us about the road."; assert.equal((await mind.turn({ kind: "in", text: "By the way, the road to Belozu is blocked.", places: ["Belozu"], brief: { sentences: ["Medicine has run out."], question: null }, tools: {} })).say, SAID.only_answer);
  say = "I have sent your supervisor a message."; const r = await mind.turn({ kind: "out", text: "Can you call my supervisor and tell him I am late?", places: ["Belozu"], tools: {} }); assert.deepEqual([r.report, r.say], [null, SAID.no_answer]);
});
test("what a yes would do: a step that waits is never called nothing to decide, whatever words its question has", async (t) => {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "context-"))), spendFile = join(dir, "spend.db"); assert.ok(spendFile.startsWith(realpathSync(tmpdir()))); writeFileSync(spendFile, "");
  const mind = makeMind({ check: () => true, spendFile, sdk: class {}, client: { messages: { create: async () => ({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ kind: "question", report: "", urgent: false, look_up: "what_next", say: "", end: false }) }] }) } } }); t.after(() => mind.close());
  for (const [step, want] of [[{ label: "Ask", contents_hash: "h" }, HOW.in.what_next], [null, HOW.plain.what_next]]) {
    const said = [], brief = makeBrief({ wait: { answer: 5000, buttons: 5000, bye: 5 }, item: { text: "Medicine is running out. Shall I ask the warehouse for more medicine for Triavizu?", question: "Shall I ask the warehouse for more medicine for Triavizu?", step, place: "Triavizu" }, line: { say: async (x) => { said.push(x); }, hush() {}, finish: async () => null }, sorter: (o) => mind.turn({ ...o, tools: {} }), answer: async () => ({ ok: true, say: "" }), ended: async () => {} });
    const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok(), said.join(" | ")); };
    brief.joined(); await until(() => brief.view().phase === "asking"); brief.final("What happens if I say yes?"); await until(() => said.some((x) => x.includes(want))); assert.equal(brief.view().result ?? null, null); await brief.hangUp("done");
  }
});

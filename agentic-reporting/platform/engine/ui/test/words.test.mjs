import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { busy, written, counts, setViewer, aboutHealth, healthOpen, areaLine, amount, step, steps, standing, story, joined, setLabels, factLabel, notForYou } from "../public/js/words.js";

let n = 0;
const ev = (type, data = {}, more = {}) => ({ id: "e" + ++n, chain: "c", type, at: "2026-07-14T09:00:00Z", place: "Z/Belepim/Belozu", data, ...more });
const act = (what, id = "a", data = {}) => ev("action." + what, { action_id: id, label: "Request stock", action: "stock.request", ...data });

test("not known is never 0", () => {
  assert.equal(amount({ value: null }), "Not known"); assert.equal(amount(undefined), "Not known");
  assert.equal(amount({ value: 0 }), "0"); assert.equal(amount({ value: null, under: 5 }), "Under 5"); assert.equal(amount({ value: 1284 }), "1,284");
});
test("every event type of the contract that can stand in a story has words", async () => {
  const text = await readFile(new URL("../../CONTRACT.md", import.meta.url), "utf8"), table = text.slice(text.indexOf("**Types in version 1**"), text.indexOf("An unknown type is refused"));
  const types = [...table.matchAll(/`([a-z_]+\.[a-z_]+)`/g)].map((m) => m[1]).filter((t) => !/^(engine|clock\.changed|rules\.)/.test(t));
  assert.ok(types.length > 35, `only ${types.length} types found`);
  for (const t of types) assert.doesNotMatch(step(ev(t)).text, /can't explain|undefined|null|NaN|\[object/, t);
});
test("the most pressing action decides where a story stands", () => {
  assert.equal(standing([act("done", "a"), act("asked", "b")]).word, "Waiting for an answer");
  assert.equal(standing([act("asked"), act("approved"), act("started"), act("done")]).word, "Warehouse asked");
  assert.equal(standing([act("done", "a", { action: "message.staff", to: { role_label: "X" }, connector: "sms" })]).word, "Message sent");
  assert.equal(standing([act("done", "a"), act("unsure", "b")]).word, "Not sure it arrived");
  assert.equal(standing([act("asked"), act("expired")]).word, "Nobody answered");
  assert.equal(standing([act("logged_only", "a", { limit_event: "x" })]).word, "Held back"); assert.equal(standing([act("logged_only")]).word, "Only written down");
  assert.equal(standing([ev("report.received")]).word, "Received"); assert.equal(standing([ev("side_effect.reported", {}, { trust: "untrusted" })]).word, "Not looked at yet");
  assert.equal(standing([act("done"), ev("follow_up.closed")]).word, "Solved");
  assert.equal(standing([act("unsure"), act("settled", "a", { result: "not_arrived" })]).word, "Not confirmed");
});
test("quiet steps show only while nothing followed", () => {
  const a = [ev("report.received", { text: "x" }), ev("rule.matched"), ev("agent.called", { agent_name: "Stock agent" })];
  assert.deepEqual(steps(a).map((s) => s.text).slice(1), ["Stock agent is checking it"]);
  assert.equal(steps([...a, ev("agent.answered", { agent_name: "Stock agent", finding: "It is real" })]).at(-1).text, "Stock agent: It is real.");
  assert.equal(steps([...a, ev("agent.answered", { purpose: "judge", answer: "yes" }), act("alerted")]).length, 2);
});
test("reported again: only the last count, and the repeat's own story leaves the list", () => {
  const s = new Map([["c", [ev("report.received"), ev("rule.skipped", { again: 1, report: "r1" }), ev("rule.skipped", { again: 2, report: "r2" })]], ["r1", [ev("report.received", {}, { chain: "r1" })]]]);
  assert.deepEqual(steps(s.get("c")).map((x) => x.text).slice(1), ["Reported again, 2 times"]);
  assert.deepEqual([...joined(s)], ["r1", "r2"]); assert.equal(story("c", s.get("c")).again, 2);
});
test("a step outside the area carries nothing and breaks nothing", () => {
  const s = story("c", [{ id: "x", chain: "c", foreign: true }, ev("report.received", { text: "hello" })]);
  assert.equal(step({ foreign: true }).text, "A step outside your area"); assert.equal(s.from, "2026-07-14T09:00:00Z");
  assert.equal(story("c", [{ id: "x", chain: "c", foreign: true }]).title, "Something outside your area");
});
test("areas in one line: all well, silent since when, or not known", () => {
  const at = "2026-07-14T09:00:00Z", a = (p, value) => ({ place: `Z/Belepim/${p}`, value }), ok = a("Belozu", "2026-07-14T08:30:00Z"), late = a("Triavizu", "2026-07-14T06:00:00Z"), dark = a("Mavimorno", null);
  assert.equal(areaLine([ok, { ...ok }], at), "All 2 wards sent data in the last hour");
  assert.equal(areaLine([ok, late], at), "1 of 2 wards sent nothing in the last hour: Triavizu (last on 14 Jul 2026, 06:00)");
  assert.equal(areaLine([ok, dark], at), "Not known when data last came from Mavimorno");
  assert.match(areaLine([late, late, late, ok], at), /^3 of 4 wards .* and 1 more$/); assert.equal(areaLine([], at), "");
});
test("in the evening all wards are silent, and only who stopped earlier stands out", () => {
  const at = "2026-07-14T19:00:00Z", a = (p, value) => ({ place: `Z/Belepim/${p}`, value }), x = a("Belozu", "2026-07-14T17:00:00Z"), y = a("Triavizu", "2026-07-14T16:30:00Z"), old = a("Mavimorno", "2026-07-13T15:00:00Z");
  assert.equal(areaLine([x, y], at), "No new records since 17:00"); assert.equal(areaLine([x, y, old], at), "No new records since 17:00. 1 stopped earlier: Mavimorno (last on 13 Jul 2026, 15:00)");
  assert.equal(areaLine([x, y], "2026-07-15T08:00:00Z"), "No new records since 14 Jul 2026, 17:00");
});
test("to the person themselves it says you", () => {
  const to = { role: "district", role_label: "District data officer", place: "Z/B" }, done = act("done", "a", { action: "message.staff", to, connector: "sms" });
  try { setViewer({ role: "district", place: "Z/B" }); assert.equal(step(done).text, "You got a message by SMS"); assert.equal(step(ev("report.seen", { by: to })).text, "You have seen this report"); assert.equal(step(ev("report.taken", { by: to })).text, "You are looking after this"); setViewer({ role: "district", place: "Z/C" }); assert.equal(step(done).text, "The district data officer in B got a message by SMS"); } finally { setViewer(null); }
});
test("a reason that only repeats the rule's title is left out", () => {
  const s = steps([ev("report.received"), ev("rule.matched", { title: "A place ran out" }), ev("agent.answered", { finding: "It is real", reason: "A place ran out" })]);
  assert.equal(s.at(-1).why, null);
});
test("a report read as solved stands out until somebody has seen it", () => {
  const a = act("alerted", "a", { text: "Please read it", told: { role: "district", role_label: "District data officer", place: "Z/Belepim" } });
  assert.equal(standing([a]).word, "To be read"); assert.match(step(a).text, /Nothing was sent/); assert.equal(standing([a, ev("report.seen", { by: {} })]).word, "Seen");
});
test("health stays open until its own message is answered", () => {
  const side = ev("side_effect.reported", {}, { id: "s" }), told = act("done", "h", { health: true }), other = act("done", "o"), reply = (cause) => ev("reply.received", {}, { causes: [cause] });
  assert.equal(healthOpen([side, told, other]), true); assert.equal(healthOpen([side, told, other, reply(other.id)]), true); assert.equal(healthOpen([side, told, reply(told.id)]), false); assert.equal(healthOpen([side, ev("report.seen")]), false);
  assert.equal(healthOpen([side, told, reply(told.id), act("proposed", "h2", { health: true })]), true); assert.equal(healthOpen([ev("stock.reported_out")]), false); assert.equal(healthOpen([side, told, reply(told.id), act("proposed", "h4", { health: true, own_answer: true })]), false);
  const me = { role: "district", place: "Z/B" }, mine = ev("reply.received", { by: me }, { causes: [told.id] });
  assert.equal(healthOpen([side, told, mine, act("proposed", "h3", { health: true, to: me })]), false); assert.equal(healthOpen([side, told, mine, act("proposed", "h3", { health: true, to: { role: "state", place: "Z" } })]), true);
});
test("not sent twice isn't called held back", () => {
  const to = { role_label: "District data officer", place: "Z/B" }, say = (more) => step(act("logged_only", "a", { to, decided_by: "limit", ...more })).text;
  assert.equal(say({ told_by: "x" }), "Not sent: the district data officer in B already got a message about this report");
  assert.match(say({ held_as: "health" }), /The district data officer in B finds the report under/); assert.match(say({}), /collected message/);
});
test("health: what a judge didn't confirm isn't claimed", () => {
  const side = ev("side_effect.reported", {}, { id: "s" }), done = act("done", "h", { rule: "r", health: true }), judged = (answer) => ev("agent.answered", { purpose: "judge", rule: "r", answer });
  assert.equal(aboutHealth([side]), "yes"); assert.equal(aboutHealth([done]), "unchecked"); assert.equal(aboutHealth([ev("rule.matched", { rule: "r", alert: true }), done]), "yes"); assert.equal(aboutHealth([judged("yes"), done]), "yes"); assert.equal(aboutHealth([judged("unsure"), done]), "maybe"); assert.equal(aboutHealth([ev("stock.reported_out")]), null);
  const failed = ev("agent.failed", { purpose: "judge", rule: "message-about-health", last: true }), skip = (why) => ev("rule.skipped", { rule: "message-about-health", why });
  assert.equal(aboutHealth([failed]), "unchecked"); assert.equal(aboutHealth([ev("agent.failed", { ...failed.data, last: false })]), null); assert.equal(aboutHealth([skip("unchecked")]), "unchecked"); assert.equal(aboutHealth([skip("unclear")]), "maybe"); assert.equal(aboutHealth([skip("conditions")]), null);
  assert.equal(aboutHealth([ev("rule.matched", { rule: "r", alert: true }), done, failed]), "yes"); assert.equal(healthOpen([skip("unchecked")]), true); assert.equal(healthOpen([skip("unchecked"), ev("report.seen")]), false);
});
test("a story that waits says for what and for whom", () => {
  const s = story("c", [ev("stock.reported_out", {}, { id: "c" }), act("asked", "a", { to: { role_label: "Warehouse keeper", place: "Z/Belepim" }, waits_for: { role_label: "District data officer", place: "Z/Belepim" } }), act("done", "b", { action: "followup.set" })]);
  assert.equal(s.latest, "Ask the warehouse keeper in Belepim for stock? The district data officer in Belepim has to answer.");
});
test("facts get their names from the server, codes never show", () => { setLabels([{ id: "stock.balance", label: "Doses left" }]); assert.equal(factLabel({ fact: "stock.balance" }), "Doses left"); assert.doesNotMatch(factLabel({ fact: "x.y" }), /x\.y/); });

test("a story that began with the clock is named after what was found, and where", () => {
  const e = (id, type, place, data = {}) => ({ id, type, place, data, at: "2026-07-04T16:00:00Z" }), hour = e("c", "clock.hour", null), silent = (id, p) => e(id, "rule.matched", p, { rule: "silent-place", title: "A ward has sent nothing up for a day" });
  const one = story("c", [hour, silent("1", "A/B/Pluarambo")]);
  assert.equal(one.title, "No records from Pluarambo"); assert.equal(one.place, "A/B/Pluarambo");
  const two = story("c", [hour, silent("1", "A/B/Pluarambo"), silent("2", "A/B/Belozu")]);
  assert.equal(two.title, "No records from Pluarambo and Belozu"); assert.equal(two.place, null);
  assert.equal(story("c", [hour, e("1", "rule.matched", "A/B/Belozu", { rule: "x", title: "Something else" })]).title, "Something else: Belozu");
  assert.equal(story("c", [hour]).title, "The hourly check");
});

test("an unconfirmed call is said only when the caller really didn't confirm", () => {
  const call = (more) => ({ id: "c", type: "report.received", place: "A/B/Belozu", at: "2026-07-04T16:00:00Z", data: { text: "No medicine", channel: "call", ...more } });
  assert.equal(step(call({ confirmed: false })).note, "Not confirmed by the caller"); assert.equal(story("c", [call({ confirmed: false })]).unconfirmed, true);
  for (const more of [{}, { confirmed: true }, { confirmed: null }, { confirmed: "false" }]) { assert.equal(step(call(more)).note, undefined); assert.equal(story("c", [call(more)]).unconfirmed, false); }
});

test("what a person wrote is shown whatever the type, and read as Core reads it", async () => {
  const { freeText } = await import("../../core/event.mjs");
  const all = [
    ["stock.received", { item: "SPAQ 1", doses: 200, unit: "doses" }, "feeder"], ["stock.received", { item: "SPAQ 1", doses: 200, note: "A child does not wake up" }, "capture"], ["visit.recorded_batch", { count: 4, remarks: ["fine", "one child vomited"] }, "connector"],
    ["stock.level", { item: "the child is sick", doses: 3 }, "feeder"], ["report.received", { text: "No medicine", channel: "sms" }, "capture"], ["reply.received", { text: "Yes", by: { role: "district", role_label: "District data officer" }, action_id: "a" }, "capture"], ["something.new", { comment: "vomiting" }, "connector"], ["sync.up", {}, "feeder"],
  ];
  for (const [type, data, source] of all) assert.equal(written(ev(type, data, { source })), freeText({ type, data, source }), type);
  assert.equal(written(ev("action.done", { text: "ours" }, { source: "gate" })), null);
  const odd = ev("stock.received", { doses: 200, note: "A child does not wake up" }); assert.equal(step(odd).quote, "A child does not wake up"); assert.equal(counts(odd), false); assert.equal(counts(ev("stock.received", { doses: 200 })), true);
  assert.equal(step(ev("something.new", { comment: "vomiting" })).quote, "vomiting"); assert.match(step(ev("something.new", { comment: "vomiting" })).text, /^Something was written in Belozu$/);
});

test("an unclear answer doesn't bring the red card back, a clear sign in it does", () => {
  const report = ev("report.received", { text: "A child vomited" }), match = ev("rule.matched", { rule: "message-about-health", health: true, alert: true, report: report.id }, { cause: report.id });
  const about = { action_id: "h", health: true, to: { role: "district", place: "Z/Belepim" } }, told = ev("action.proposed", about, { cause: match.id }), done = ev("action.done", about, { cause: told.id });
  const reply = ev("reply.received", { text: "A health worker is on the way", action_id: "h", by: about.to }, { cause: done.id }), again = ev("rule.matched", { rule: "reply-about-health", report: reply.id }, { cause: reply.id }), open = [report, match, told, done];
  assert.equal(healthOpen(open), true); assert.equal(healthOpen([...open, reply, again]), false);
  for (const why of ["unclear", "unchecked"]) { assert.equal(healthOpen([...open, reply, again, ev("rule.skipped", { why, report: reply.id }, { cause: again.id })]), false, why); assert.equal(healthOpen([...open, ev("rule.skipped", { why, report: report.id })]), true, why); }
  assert.equal(healthOpen([...open, reply, again, ev("agent.failed", { purpose: "judge", urgent: true, last: true }, { cause: again.id })]), false);
  // As the engine writes it: the failed look names the answer in `for`, and its cause is the call.
  assert.equal(healthOpen([...open, reply, ev("agent.failed", { purpose: "judge", urgent: true, last: true, for: reply.id }, { cause: "the-call" })]), false, "the model failed on the answer");
  assert.equal(healthOpen([...open, reply, ev("agent.failed", { purpose: "judge", urgent: true, last: true, for: "another-report" }, { cause: "the-call" })]), true, "it failed on a new report");
  assert.equal(healthOpen([...open, reply, again, ev("action.proposed", { action_id: "up", health: true, to: { role: "state", place: "Z" } }, { cause: again.id })]), true);
});

test("a story says what is going on, from the first second, and never claims work nobody does", () => {
  const T = Date.parse("2026-12-23T10:00:00Z"), at = (s, type, data = {}, more = {}) => ({ id: type + s, chain: "r", type, recorded_at: new Date(T + s * 1000).toISOString(), data, ...more }), is = (s, list, o) => busy(list, { now: T + s * 1000, ...o });
  const READ = "An agent is reading the message", STOCK = "Looking at the stock", report = at(0, "report.received", { text: "Empty", channel: "sms" }, { id: "r" }), judge = (s, rule, call, attempt = 1) => at(s, "agent.called", { purpose: "judge", rule, call, attempt }), said = (s, rule, call, answer) => at(s, "agent.answered", { purpose: "judge", rule, call, answer });
  const handle = (s, call, attempt = 1) => at(s, "agent.called", { purpose: "handle", kind: "stock", rule: "stock", agent: "a", call, attempt }), found = (s, call) => at(s, "agent.answered", { purpose: "handle", rule: "stock", agent: "a", call }), unneeded = (s, call) => at(s, "agent.failed", { purpose: "handle", rule: "stock", agent: "a", call, result: "not_needed", last: false });
  assert.equal(is(0.2, [report]), READ); assert.equal(is(0.2, [report], { stopped: true }), null); assert.equal(is(60, [report]), null, "nobody took it up"); assert.equal(is(1, [report, at(0.5, "rule.skipped", { why: "conditions" })]), null);
  const two = [report, judge(1, "health", "h"), judge(1, "shortage", "s"), said(3, "health", "h", "no")]; assert.equal(is(4, two), READ, "the other judge is still reading"); assert.equal(is(200, two), null, "the engine was killed");
  const both = [...two, said(5, "shortage", "s", "yes")]; assert.equal(is(5.2, both), READ, "no gap between two steps"); assert.equal(is(7, [...both, handle(6, "x")]), STOCK);
  const twice = [...both, handle(6, "x"), handle(12, "y", 2)]; assert.equal(is(13, twice), STOCK); assert.equal(is(15, [...twice, found(14, "y")]), null, "the spare call no longer counts"); assert.equal(is(15, [...twice, unneeded(14, "x")]), STOCK);
  assert.equal(is(4, [at(0, "clock.hour", {}, { id: "r" })]), null);
  const only = [report, unneeded(2, "x")]; assert.notEqual(standing(only).word, "Couldn't be checked"); assert.equal(steps(only).length, 1);
  const health = [...two, at(3.1, "action.done", { action_id: "m", action: "message.staff", health: true })]; assert.equal(is(4, health), READ);
});

test("a link to the newest shortage: only shortages, only that place, the answered one on wish", async () => {
  const { wish, pick } = await import("../public/js/latest.js");
  assert.deepEqual(wish("latest?place=Belozu&answered=1"), { place: "Belozu", answered: true }); assert.deepEqual(wish("latest?place=Zemebodor/Belepim/Belozu"), { place: "Belozu", answered: false }); assert.deepEqual(wish("latest"), { place: null, answered: false }); assert.equal(wish("ev_latest"), null); assert.equal(wish(undefined), null);
  const T = Date.parse("2026-12-23T10:00:00Z"), at = (s) => new Date(T + s * 1000).toISOString(), P = "Zemebodor/Belepim/", story = (chain, s, type, place, ...more) => [chain, [{ id: chain, chain, type, place: P + place, recorded_at: at(s), data: { text: "x" } }, ...more.map(([type, sec, data], i) => ({ id: chain + i, chain, type, place: P + place, recorded_at: at(sec), data }))]];
  const judge = (answer, s) => ["agent.answered", s, { purpose: "judge", rule: "message-about-shortage", answer }], yes = (s) => ["action.approved", s, { action_id: "a" }], now = (s) => ({ now: T + s * 1000 }), B = { place: "belozu", answered: false }, A = { ...B, answered: true };
  const list = [story("old", 0, "stock.reported_out", "Belozu", yes(90)), story("typed", 10, "stock.reported_out", "Belozu"), story("free", 20, "report.received", "Belozu", judge("yes", 21), ["action.rejected", 60, { action_id: "b" }]), story("ill", 30, "side_effect.reported", "Belozu", yes(95)), story("other", 31, "report.received", "Belozu", judge("no", 32)), story("far", 40, "stock.reported_out", "Triavizu"), story("silent", 50, "clock.hour", "Belozu", ["rule.matched", 51, { rule: "silent-place" }])];
  assert.deepEqual(pick(list, B, now(200)), { chain: "free" }); assert.deepEqual(pick(list, A, now(200)), { chain: "old" }, "the one answered last"); assert.deepEqual(pick(list.slice(3), B, now(200)), {}); assert.deepEqual(pick(list, { place: "Nowhere", answered: false }, now(200)), {});
  const fresh = [...list, story("new", 199, "report.received", "Belozu")]; assert.deepEqual(pick(fresh, B, now(200)), { reading: true }); assert.deepEqual(pick(fresh, B, now(400)), { chain: "free" }, "nobody reads it any more"); assert.deepEqual(pick(fresh, A, now(200)), { chain: "old" });
});

test("a report while a request waits points to it; simulated and demo limits are only said when the engine says so", async () => {
  const { joins } = await import("../public/js/words.js"), { howOften } = await import("../public/js/agents.js"), { pick } = await import("../public/js/latest.js"), { Book } = await import("../public/js/feed.js");
  const report = { id: "n", chain: "n", type: "stock.reported_out", place: "A/B/Belozu", recorded_at: "2026-12-23T10:00:00Z", data: { text: "Still empty" } }, skip = { id: "s", chain: "n", type: "rule.skipped", place: "A/B/Belozu", data: { reason: "A request for Belozu is already waiting.", joined: { chain: "o", request: "r", waiting: true } } };
  const s = steps([report, skip]).at(-1); assert.equal(s.text, "A request for Belozu is already waiting."); assert.equal(s.link.chain, "o"); assert.equal(joins([report, skip]), "o"); assert.equal(standing([report, skip]).word, "Joined an open request");
  assert.deepEqual(pick([["n", [report, skip]]], { place: "Belozu", answered: false }, { now: 0 }), { chain: "o" });
  assert.equal(steps([report, { ...skip, data: { reason: "x" } }]).at(-1).text, "Not followed up");
  const rule = { id: "a", once_per: { hours: 12, place: true } }; assert.equal(howOften(rule, {}), "Once in 12 hours for each place"); assert.match(howOften(rule, { demo_rules: [{ rule: "a", after_answer_minutes: 2 }] }), /again after 2 minutes \(shorter for the demo\)$/); assert.equal(howOften(rule, { demo_rules: [{ rule: "b", after_answer_minutes: 2 }] }), "Once in 12 hours for each place"); assert.equal(howOften({ id: "c" }, {}), "");
  const book = new Book(); book.whole("o", [{ id: "o", chain: "o", type: "stock.reported_out" }, report]); assert.equal(book.take(report), true, "it still arrives in its own story"); assert.equal(book.stories.get("o").length, 2);
});

test("a joined report is told once in each of the two stories, as the engine writes it", () => {
  const first = { id: "o", chain: "o", type: "report.received", place: "A/B/Belozu", data: { text: "Finished" } }, second = { id: "n", chain: "n", type: "report.received", place: "A/B/Belozu", data: { text: "No more" } };
  const skip = { id: "s", chain: "o", type: "rule.skipped", causes: ["o", "n"], place: "A/B/Belozu", data: { again: 1, report: "n", reason: "A request for Belozu is already waiting. Reported again, 1 time.", joined: { chain: "o", request: "r", waiting: true } } };
  const there = steps([first, second, skip]); assert.deepEqual(there.map((s) => s.event.id), ["o", "n"]); assert.equal(story("o", [first, second, skip]).again, 1);
  assert.equal(steps([first, skip]).at(-1).text, "Reported again, once", "without the report the count stays"); assert.notEqual(standing([first, second, skip]).word, "Joined an open request");
  const own = steps([second, skip]); assert.equal(own.at(-1).text, "A request for Belozu is already waiting."); assert.equal(story("n", [second, skip]).again, 0); assert.equal(standing([second, skip]).word, "Joined an open request");
});

test("after the yes the story says so; what else is open keeps its own name", async () => {
  const { decided, inVain, unanswered } = await import("../public/js/words.js"), you = { role: "district", role_label: "District data officer", place: "A/B" }; setViewer(you);
  try {
    const e = (id, type, data) => ({ id, chain: "o", type, place: "A/B/Belozu", at: "2026-07-05T17:20:00Z", data }), asked = e("a", "action.asked", { action_id: "r", waits_for: you }), yes = e("y", "action.approved", { action_id: "r", by: you }), told = e("t", "action.done", { action_id: "m", to: you }), ill = e("h", "action.done", { action_id: "n", to: you, health: true });
    const heads = (...list) => decided(list).map((o) => o.text), ev = (id, type, data) => e(id, type, { action_id: "r", ...data });
    assert.deepEqual(heads(asked), []); assert.deepEqual(heads(asked, yes), ["You said yes"]); assert.deepEqual(heads(asked, yes, ev("d", "action.done")), ["You said yes"]); assert.deepEqual(heads(asked, yes, e("a2", "action.asked", { action_id: "r2" })), [], "another request is still open"); assert.deepEqual(heads(asked, ev("n", "action.rejected", { by: you })), ["You said no"]);
    for (const [type, data, end, words] of [["action.refused", { reason: "Too many." }, "stopped", "was stopped and not sent"], ["action.logged_only", {}, "stopped", "was stopped and not sent"], ["action.failed", { reason: "No." }, "failed", "wasn't sent"], ["action.unsure", {}, "unsure", "nobody knows whether it was sent"]]) { const [o] = decided([asked, yes, ev("x", "action.started"), ev("y2", type, data)]); assert.equal(o.end, end, type); assert.match(o.text, new RegExp(`^You said yes, but (it )?${words}`), type); assert.equal(inVain([asked, yes, ev("y2", type, data)]).length, end === "unsure" ? 0 : 1); }
    const direct = [asked, ev("x", "action.refused", { yes: true, by: you, reason: "Limit reached." })]; assert.equal(decided(direct)[0].reason, "Limit reached."); assert.equal(standing([...direct, e("f", "action.done", { action_id: "f", action: "followup.set" })]).word, "Not done"); assert.deepEqual(decided([asked, ev("x", "action.refused", { reason: "The agent may not." })]), [], "nobody had answered");
    const unsure = [asked, yes, ev("u", "action.unsure")]; assert.equal(decided([...unsure, ev("s", "action.settled", { by: you, result: "arrived" })])[0].end, "sent"); assert.equal(decided([...unsure, ev("s", "action.settled", { by: you, result: "not_arrived" })])[0].end, "not_arrived"); assert.equal(decided([...unsure, ev("s", "action.settled", { by: you, result: "unknown" })])[0].end, "unsure");
    const later = { ...e("y3", "action.approved", { action_id: "r3", by: you }), at: "2026-07-05T18:20:00Z" }; assert.deepEqual(decided([asked, yes, ev("x", "action.refused", {}), later]).map((o) => o.end), ["stopped", "going"], "the one that didn't go out stays"); assert.equal(inVain([asked, yes, ev("x", "action.refused", {}), e("a3", "action.asked", { action_id: "r4" })]).length, 1, "also while another request is open");
    assert.deepEqual(unanswered([told, ill]).map((m) => m.name), ["Reply to the message about Belozu", "Reply to the message about somebody's health"]); assert.deepEqual(unanswered([told, ill, e("z", "reply.received", { action_id: "n" })]).map((m) => m.id), ["m"]);
  } finally { setViewer(null); }
});

test("an administrator isn't told that the finished reports are made for them; they can't open those either", () => {
  assert.match(notForYou({ role: "partner", role_label: "Partner" }), /finished reports are made for you/);
  const admin = notForYou({ role: "admin", role_label: "Access administrator" });
  assert.match(admin, /^As Access administrator .*shows no figures\.$/); assert.doesNotMatch(admin, /made for you/);
});

test("the same report shortly after a yes leads to the request that was already answered", () => {
  const skip = (joined) => step(ev("rule.skipped", { why: "again", again: 1, reason: "Reported again, 1 time.", ...(joined && { joined }) }));
  const s = skip({ chain: "old", request: "r", waiting: false }); assert.equal(s.text, "Reported again, once"); assert.deepEqual(s.link, { chain: "old", words: "See the request that was already answered" });
  assert.equal(skip(null).link, undefined); assert.equal(skip({ chain: "old", request: "r", waiting: true }).link.words, "See the request and its story");
});

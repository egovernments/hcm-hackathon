import test from "node:test";
import assert from "node:assert/strict";
import { freshness } from "../public/js/time.js";
import { fold, openLast } from "../public/js/story.js";
import { steps, story, setViewer, cameIn } from "../public/js/words.js";
import { needs, unansweredHealth, openFor, heldFor, health, modeWords } from "../public/js/live.js";

test("the first sentence: requests first, then reports, and not known is never fine", () => {
  assert.equal(needs({ waiting_for_me: 2, unseen_reports: 1 }).title, "2 requests need your answer"); assert.match(needs({ waiting_for_me: 2, unseen_reports: 1 }).text, /1 report is also there/);
  assert.equal(needs({ waiting_for_me: 0, unseen_reports: 1 }).title, "1 report is there for you to read");
  const old = { why: "nobody", event: { type: "report.received" } }; assert.equal(needs({ waiting_for_me: 0, unseen_reports: 1 }, null, undefined, [old]).text, "The engine did nothing about it."); assert.equal(needs({ waiting_for_me: 0, unseen_reports: 2 }, null, undefined, [old, old]).text, "The engine did nothing about them.");
  assert.equal(needs({ waiting_for_me: 0, unseen_reports: 0 }).title, "Nothing needs you now");
  assert.match(needs({ waiting_for_me: null, unseen_reports: 0 }).title, /Not known/); assert.match(needs({ waiting_for_me: 0, unseen_reports: null }).text, /isn't known/);
  assert.match(needs({ waiting_for_me: 0, unseen_reports: 0, log: { ok: false } }).title, /can't act/);
});
test("the collected message is found by the person it went to, for a day", () => {
  const me = { role: "district", place: "Z/B" }, e = { type: "action.done", at: "2026-07-05T10:00:00Z", data: { collected: ["a"], to: me } }, all = new Map([["c", [e]]]);
  assert.equal(heldFor(all, me, "2026-07-05T12:00:00Z"), e); assert.equal(heldFor(all, me, "2026-07-07T12:00:00Z"), null); assert.equal(heldFor(all, { role: "state", place: "Z" }, "2026-07-05T12:00:00Z"), null);
});
test("one open request is named by what waits for it", () => {
  const me = { role: "district", place: "Z/B" }, ask = { type: "action.asked", data: { action_id: "a", action: "stock.request", to: { role_label: "Warehouse keeper", place: "Z/B" }, waits_for: me } };
  const open = openFor(new Map([["c", [ask]]]), me); assert.equal(needs({ waiting_for_me: 1, unseen_reports: 0 }, open).text, "Until you answer, the warehouse keeper in B isn't asked.");
  assert.equal(openFor(new Map([["c", [ask, { type: "action.approved", data: { action_id: "a" } }]]]), me), null); assert.equal(openFor(new Map([["c", [ask]]]), { role: "state", place: "Z" }), null);
});
test("a part nobody has heard of is not known, and an unknown mode counts as stopped", () => {
  assert.equal(health([]).fine, false); assert.match(health([]).words, /Not known whether it works: New data, Rules/); assert.match(modeWords(null), /counts as stopped/);
  assert.equal(health(["feeder", "rules", "agents", "connectors", "approvals"].map((part) => ({ part, state: "ok" }))).fine, true);
});

test("nobody is asked to say yes to what their own message started", () => {
  const me = { role: "district", role_label: "District data officer", place: "Z/B" }, to = { role: "warehouse", role_label: "Warehouse keeper", place: "Z/B" }, at = "2026-07-05T10:00:00Z";
  const from = (role) => ({ id: "c", chain: "c", type: "stock.reported_out", at, place: "Z/B/W", actor: { kind: "person", role }, data: { text: "Empty" } }), ask = { id: "q", chain: "c", type: "action.asked", at, data: { action_id: "a", action: "stock.request", agent_name: "Stock agent", to, waits_for: me } };
  setViewer(me); try {
    assert.equal(openFor(new Map([["c", [from("district"), ask]]]), me), null); assert.ok(openFor(new Map([["c", [from("supervisor"), ask]]]), me));
    assert.match(story("c", [from("district"), ask]).latest, /Somebody else has to answer\.$/); assert.match(story("c", [from("supervisor"), ask]).latest, /You have to answer\.$/);
    const own = steps([from("district"), ask]).at(-1); assert.match(own.text, /asks for a yes/); assert.match(own.why, /your own message/); assert.match(steps([from("supervisor"), ask]).at(-1).text, /asks you for a yes/);
    setViewer({ role: "state", place: "Z" }); assert.match(steps([from("district"), ask]).at(-1).why, /a message from the district data officer in B/);
    const up = { ...ask, id: "u", type: "action.escalated", data: { ...ask.data, waits_for: { role: "state", role_label: "State manager", place: "Z" } } }; assert.match(story("c", [from("district"), ask, up]).latest, /You have to answer\.$/);
  } finally { setViewer(null); }
});

test("without a connection the list says from when it is", () => {
  assert.equal(freshness({ connected: true, lostAt: null }), "Up to date"); assert.equal(freshness({ connected: false, lostAt: null }), "Up to date"); // still connecting: just loaded
  const at = Date.parse("2026-12-23T10:08:00Z"); assert.match(freshness({ connected: false, lostAt: at }, at + 60000), /^As of \d\d:\d\d$/); assert.match(freshness({ connected: false, lostAt: at }, at + 3 * 86400000), /^As of 23 Dec 2026, /);
});
test("inner workings go into one line; findings, health, faults, limits and what is asked stay", () => {
  let n = 0; const e = (type, data = {}) => ({ id: "e" + ++n, chain: "e1", type, at: "2026-07-05T10:00:00Z", place: "Z/B/W", data }), to = { role: "district", role_label: "District data officer", place: "Z/B" };
  const m = (action, id, more) => ({ action_id: id, action, label: "Send a message to a colleague", to, connector: "whatsapp", text: "Text", ...more });
  const all = [e("report.received", { text: "Empty", channel: "sms" }), e("action.done", m("message.staff", "h", { health: true })), e("agent.answered", { purpose: "handle", finding: "It ran out" }), e("action.logged_only", m("message.staff", "b", { told_by: "h" })), e("action.done", m("followup.set", "f", { to: null })),
    e("action.proposed", m("message.staff", "w", { for_request: "q" })), e("action.done", m("message.staff", "w")), e("action.logged_only", m("message.staff", "l", { decided_by: "limit" })), e("action.failed", m("message.staff", "x", { for_request: "q" })), e("action.done", m("message.staff", "k", { health: true, for_request: "q" })), e("action.asked", m("stock.request", "q", { waits_for: to }))];
  const got = fold(openLast(steps(all), all), all), at = got.findIndex((x) => x.more);
  assert.deepEqual(got[at].more.map((x) => x.event.id), ["e4", "e5", "e7"]); assert.deepEqual(got.map((x) => x.event.id), ["e1", "e2", "e3", "more", "e8", "e9", "e10", "e11"]);
  const none = all.slice(0, 3); assert.equal(fold(steps(none), none).some((x) => x.more), false);
});
test("a story says how it came in, not that nobody has checked it", () => {
  const e = (type, data, more) => [{ id: "c", chain: "c", type, data, ...more }];
  assert.equal(cameIn(e("report.received", { text: "x", channel: "whatsapp" })), "A message that came in by WhatsApp"); assert.equal(cameIn(e("stock.reported_out", { text: "x", channel: "call" })), "A phone call that was written down");
  assert.equal(cameIn(e("stock.received", { note: "came late" })), "Something a person wrote"); assert.equal(cameIn(e("clock.hour", {})), null); assert.equal(cameIn([]), null);
});

test("a part that had nothing to do yet is no warning; an unknown one still is", async () => {
  const { health } = await import("../public/js/live.js"), ok = ["feeder", "rules", "agents", "approvals"].map((part) => ({ part, state: "ok" })), sending = (more) => health([...ok, { part: "connectors", state: "not_known", ...more }]);
  assert.deepEqual(sending({ unused: true, reason: "Nothing has been sent yet." }), { fine: true, words: "All parts in use report on time. Nothing has been sent yet." });
  assert.deepEqual(sending({ reason: "x" }), { fine: false, words: "Not known whether it works: Sending." }); assert.equal(health([...ok, { part: "connectors", state: "late", unused: true }]).fine, false); assert.equal(health([]).fine, false);
});

test("while a report about somebody's health is unanswered, nothing says that nothing needs anybody", () => {
  const calm = { waiting_for_me: 0, unseen_reports: 0 }, to = { role: "district", place: "Z/B" }, told = { id: "t", type: "action.done", data: { action_id: "m", health: true, rule: "health", to } }, prop = { id: "p", type: "action.proposed", data: { action_id: "m", health: true, rule: "health", to } }, said = (answer) => ({ id: "j", type: "agent.answered", data: { purpose: "judge", rule: "health", answer } }), reply = { id: "r", type: "reply.received", cause: "t", data: { by: to, asked: true, action_id: "m" } };
  const count = (...list) => unansweredHealth(list.map((events, i) => [String(i), events]));
  assert.deepEqual(count([said("unsure"), prop, told]), { sure: 0, maybe: 1 }); assert.deepEqual(count([said("yes"), prop, told]), { sure: 1, maybe: 0 }); assert.deepEqual(count([prop, told]), { sure: 0, maybe: 1 }, "nobody checked"); assert.deepEqual(count([said("unsure"), prop, told, reply]), { sure: 0, maybe: 0 });
  for (const h of [{ sure: 1, maybe: 0 }, { sure: 0, maybe: 1 }, { sure: 2, maybe: 3 }]) for (const s of [calm, { ...calm, unseen_reports: null }]) assert.match(needs(s, null, h).title, /unanswered$/); assert.match(needs(calm, null, { sure: 0, maybe: 1 }).text, /may be/); assert.equal(needs({ ...calm, waiting_for_me: 1 }, null, { sure: 0, maybe: 1 }).title, "1 request needs your answer"); assert.equal(needs(calm).title, "Nothing needs you now");
});

test("what isn't clear stays as urgent, and beside an answer nobody reads that nothing was done", () => {
  const s = (n) => ({ waiting_for_me: 0, unseen_reports: n }), field = { why: "nobody", event: { type: "report.received" } }, unclear = { why: "unclear", event: { type: "report.received" } }, answer = { why: "unclear", event: { type: "reply.received" } }, say = (...list) => needs(s(list.length), null, undefined, list);
  const one = say(unclear); assert.equal(one.title, "1 report is there for you to read"); assert.equal(one.text, "It isn't clear whether this is about a child's health. Please read it."); assert.equal(one.urgent, true); assert.match(say(unclear, unclear).text, /they are .* read them\.$/);
  assert.equal(say(field).text, "The engine did nothing about it."); for (const list of [[unclear, field], [answer], [answer, answer], [{ ...answer, why: "nobody" }], [answer, field], [{ ...field, answered: true }]]) assert.doesNotMatch(say(...list).text, /did nothing/);
  assert.doesNotMatch(needs(s(1), null).text, /did nothing/, "not known yet what stands there"); assert.equal(say(answer).title, "1 answer is there for you to read"); assert.match(say(answer).text, /its own words/); assert.equal(say(answer, field).title, "2 reports are there for you to read");
});
test("the total of visits says that it only counts up to now, so nobody takes it for the campaign's result", async () => {
  const { totalWords } = await import("../public/js/live.js");
  assert.equal(totalWords({ value: 5577 }), "5,577 since the campaign began"); assert.equal(totalWords(undefined), "Total not known");
});
test("a request that began with a person's own message isn't said to wait for that person", async () => {
  const { notYou } = await import("../public/js/waiting.js"), district = { role: "district", role_label: "District data officer", place: "Z/Belepim" }, r = { waits_for: district }, state = { role: "state", place: "Z" };
  const by = (role) => [{ id: "c", chain: "c", type: "report.received", actor: { kind: "person", role } }];
  assert.equal(notYou(r, state, by("supervisor")), "Only the district data officer in Belepim can answer.");
  assert.equal(notYou(r, state, by("district")), "It began with a message by the district data officer in Belepim, who can't answer it themselves. If nobody does in time, the next level up is asked.");
  assert.match(notYou(r, district, by("district")), /^It began with your own message/);
});
test("an answer the model found harmless is still there to be read, and nobody reads that it isn't clear", async () => {
  const { toReadTitle, becauseOf } = await import("../public/js/waiting.js"), answer = { why: "answer", event: { type: "reply.received" } }, field = { why: "nobody", event: { type: "report.received" } }, say = (...list) => needs({ waiting_for_me: 0, unseen_reports: list.length }, null, undefined, list);
  assert.equal(toReadTitle([answer]), "For you to read"); assert.equal(toReadTitle([field, answer]), "For you to read"); assert.equal(toReadTitle([field]), "Reports nobody has acted on"); assert.equal(becauseOf(answer), "An answer to a message");
  assert.equal(say(answer).title, "1 answer is there for you to read"); for (const list of [[answer], [answer, answer], [answer, field]]) assert.doesNotMatch(say(...list).text, /isn't clear|did nothing/);
});

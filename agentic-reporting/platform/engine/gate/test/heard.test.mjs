// Every report by a person ends with somebody (CONTRACT.md, 44).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { ROOM } from "../held.mjs";
import { languages, render } from "../../agents/patterns.mjs";
import { hasWord } from "../words.mjs";
import { createCore } from "../../core/core.mjs";
import { BELOZU, START, asked, people, world, helper } from "./world.mjs";

const person = { trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } };
const free = (w, text, more) => w.add("report.received", { text }, { ...person, ...more });
const again = (w) => w.all("rule.skipped").filter((e) => e.data.again);
const health = (w) => w.sent.filter((s) => /health/.test(s.body)), nobody = (w, who = people.district) => w.gate.unhandled(who).items.filter((x) => x.why === "nobody");

const WAITS = "A request is waiting for your yes. Please open Campaign live.", ALSO = "A request is also waiting for your yes.";
test("a free message joins an open story only when the judge says yes to it", async () => {
  for (const [said, joined, told, sent] of [["yes", 1, 0, 1], ["no", 0, 1, 1], ["unsure", 0, 0, 2], ["failed", 0, 0, 2]]) {
    let now = "yes"; const w = world({ judge: async (q) => (/health/.test(q) ? "no" : now) }); w.balance(12);
    free(w, "We ran out"); await w.rest(); now = said; const r = free(w, "The second message"); await w.rest();
    assert.equal(again(w).length, joined, said); assert.equal(w.gate.unhandled(people.district).items.filter((x) => x.event.id === r.id && x.why === "told").length, told, said); assert.equal(w.sent.length, sent, said); assert.equal(nobody(w).length, 0, said);
  }
});
test("3 reports from a place count for a rule in an hour, whatever follows from each; the fourth waits on the page and in the collected message", async () => {
  const w = world({ judge: async (q) => (/health/.test(q) ? "no" : "unsure") }); w.balance(12);
  for (let i = 0; i < 4; i++) free(w, `message ${i}`); await w.rest(); assert.equal(w.sent.length, 3); assert.equal(nobody(w).length, 1); assert.equal(nobody(w)[0].responsible.role, "district");
  await w.later(1); assert.match(w.sent.at(-1).body, /held back: 1 x/);
});
test("medicine that runs out again after the story was closed is a new story, and so is another medicine", async () => {
  const w = await asked(); w.yes(w.request()); await w.rest();
  w.add("reply.received", { text: "It arrived" }, { ...person, cause: w.of("stock.request", "action.done")[0].id }); await w.rest(); assert.equal(w.all("follow_up.closed").length, 1);
  await w.later(2); w.says("Empty again"); await w.rest(); assert.equal(again(w).length, 0); assert.equal(w.gate.waiting(people.district).items.length, 1);
  const v = world(); v.balance(12); v.add("stock.reported_out", { item: "SPAQ", text: "out" }, person); await v.rest(); await v.later(2); v.add("stock.level", { item: "ORS", value: 12, unit: "doses" }); v.add("stock.reported_out", { item: "ORS", text: "out" }, person); await v.rest();
  assert.equal(again(v).length, 0); assert.equal(v.gate.waiting(people.district).items.length, 2);
});
test("the word list works whatever the judge says or does, for every kind of report", async () => {
  for (const judge of [async () => "no", async () => "yes", async () => { throw new Error("off"); }, () => new Promise(() => {})]) {
    const w = world({ judge, agentLimitMs: 30 }); w.balance(12);
    for (const type of ["report.received", "reply.received", "stock.reported_out", "refusal.reported"]) w.add(type, { text: "bachche ko ulti ho rahi hai" }, { ...person, ...(type === "reply.received" && { cause: w.all("stock.level")[0].id }) });
    await w.rest(); assert.equal(health(w).filter((s) => /may be about/.test(s.body)).length, 4, String(judge)); assert.ok(health(w).every((s) => s.to === "district@Zemebodor/Belepim" && !/ulti/.test(s.body)));
  }
});
test("the word list knows the words in four ways of writing, and leaves plain stock messages alone", () => {
  const has = (text) => hasWord("health", { data: { text } });
  for (const t of ["A child vomited", "pikin dey VOMIT", "the boy has fever", "she threw  up", "He is ill.", "l'enfant a de la fièvre", "Il a VOMI", "effets secondaires", "बच्चे को उल्टी हुई", "उसे बुखार है", "बहुत कमज़ोर है", "bachche ko bukhar hai", "behosh ho gaya", "a child died"]) assert.ok(has(t), t);
  for (const t of ["We ran out of SPAQ this morning. Children are waiting.", "no more medicine", "Rupture de stock depuis ce matin", "दवा खत्म हो गई है, बच्चे इंतज़ार कर रहे हैं", "dawai khatam ho gayi hai subah se, jaldi bhejo", "we will still come", "Is there stock at the warehouse?"]) assert.ok(!has(t), t);
  assert.ok(!hasWord("health", { data: { count: 3 } }));
});
const minutes = async (w, n) => { w.core.setClock({ at: new Date(Date.parse(w.core.now().at) + n * 60_000).toISOString() }); w.gate.tick(); await w.rest(); };
const flood = (w, to) => w.sent.filter((s) => /children's health in the last hour/.test(s.body) && (!to || s.to === to)).map((s) => s.body);
test("20 messages about health go to a person in an hour; from the 21st on a number goes out at once, also one boss up, and again every 10 minutes while more arrive", async () => {
  const BOSS = "district@Zemebodor/Belepim", UP = "state@Zemebodor", MORE = "More than 20 reports about children's health in the last hour. Please open the page.";
  const w = world({ judge: async () => "no" }); w.balance(12); const vomits = (n) => { for (let i = 0; i < n; i++) free(w, `child ${i} vomited`, { place: i % 2 ? BELOZU : "Zemebodor/Belepim/Triavizu" }); return w.rest(); };
  await vomits(20); assert.equal(health(w).length, 20); assert.equal(flood(w).length, 0);
  await vomits(3); assert.deepEqual(w.sent.slice(20).map((s) => [s.to, s.body]), [[BOSS, MORE], [UP, MORE]]);
  const page = w.gate.unhandled(people.district).items; assert.deepEqual(page.slice(0, 3).map((x) => [x.why, x.health]), [["nobody", true], ["nobody", true], ["nobody", true]]);
  await minutes(w, 5); await vomits(2); assert.equal(flood(w, BOSS).length, 1, "not yet"); await minutes(w, 6); assert.match(flood(w, BOSS)[1], /^25 reports/); assert.match(flood(w, UP)[1], /^25 reports/);
  await minutes(w, 15); assert.equal(flood(w, BOSS).length, 2, "nothing more arrived"); await w.later(2); assert.equal(w.sent.filter((s) => /Held back/.test(s.body)).length, 0, "nothing about health is ever collected"); assert.equal(flood(w).length, 4);
  for (const e of w.all("action.proposed").filter((x) => x.data.flood)) assert.deepEqual([e.based_on_untrusted, e.data.health], [true, true]);
  await vomits(1); assert.equal(health(w).at(-1).to, BOSS); assert.doesNotMatch(health(w).at(-1).body, /last hour/, "the hour is over: single messages again");
});
test("a held-back message about health puts the report first on the page, even if something else was done about it", async () => {
  const w = world({ judge: async () => "yes" }); w.balance(12); for (let i = 0; i < 20; i++) w.add("side_effect.reported", { text: "x" }, person); await w.rest();
  const r = w.says("No medicine, and a child vomited"); await w.rest(); assert.equal(w.gate.waiting(people.district).items.length, 1); assert.deepEqual(w.gate.unhandled(people.district).items.map((x) => [x.event.id, x.why, x.health]), [[r.id, "nobody", true]]);
});
test("one report about somebody's health is one message to a person, and a rule about health must say that it is urgent", async () => {
  const again2 = (id, more = "") => `- { id: ${id}, title: ${id}, when: { type: side_effect.reported }, ${more} handle: none, as: { role: district, place: event.district }, actions: [{ do: message.staff, to: agent.reports_to, text: Something about health. }], if_unsure: [{ do: message.staff, to: agent.reports_to, text: Something about health. }] }`;
  const w = world({ rules: `${again2("one", "urgent: true,")}\n${again2("two", "urgent: true,")}` }); w.add("side_effect.reported", { text: "x" }, person); await w.rest(); assert.equal(w.sent.length, 1); assert.equal(nobody(w).length, 0);
  const second = w.all("action.logged_only")[0].data; assert.equal(second.told_by, w.all("action.started")[0].data.action_id); assert.equal(second.decided_by, "rule");
  assert.throws(() => world({ rules: again2("no-mark") }), /no-mark: this rule is about somebody's health, so it needs `urgent: true`/);
  assert.throws(() => world({ rules: again2("no-mark", "urgent: true, once_per: { place: true, hours: 2 },") }), /can't have `once_per`/);
  let broken = 0; const v = world({ rules: `${again2("one", "urgent: true,")}\n${again2("two", "urgent: true,")}`, send: async () => ({ ok: broken++ > 0 }) }); v.add("side_effect.reported", { text: "x" }, person); await v.rest(); assert.equal(nobody(v).length, 1, "the one message didn't arrive");
});
test("what no rule got to anybody waits on the page of the district, until it is marked as seen", async () => {
  const far = "- { id: other, title: t, when: { type: refusal.reported }, handle: none, as: { role: district, place: event.district }, actions: [{ do: task.create, text: x }], if_unsure: [{ do: task.create, text: x }] }";
  const w = world({ rules: far }), r = free(w, "The road is flooded"); await w.rest();
  assert.deepEqual(nobody(w).map((x) => x.event.id), [r.id]); for (const other of [people.other, people.partner, people.supervisor]) assert.equal(nobody(w, other).length, 0);
  w.gate.markSeen({ id: r.id, who: people.district }); assert.equal(nobody(w).length, 0);
  const v = world({ mode: "log_only" }); v.balance(12); v.says("ran out"); await v.rest(); assert.equal(v.sent.length, 0); assert.equal(nobody(v).length, 1, "only written down reaches nobody");
  const f = world({ send: async () => ({ ok: false, error: "no line" }) }); f.add("refusal.reported", { text: "they say no" }, person); await f.rest(); assert.equal(nobody(f).length, 1, "the message couldn't be delivered");
  const ok = await asked(); assert.equal(nobody(ok).length, 0);
});
test("a request says why, with the figures, and names places as people do", async () => {
  const w = await asked(), r = w.request(); assert.match(r.reason, /^A place reports that a medicine ran out\. Stock recorded, all medicines together: 12 doses\./);
  const v = world(); v.says("ran out"); await v.rest(); assert.match(v.sent[0].body, /at Belozu\./); assert.match(v.request().text, /The stock there is not known/); assert.doesNotMatch(v.sent[0].body, /\//);
  assert.ok(w.all("rule.matched").every((e) => !/conditions hold/.test(e.data.reason))); assert.equal(r.place, BELOZU);
});

test("the health question goes to every report with free text, beside the normal rule: yes, unsure and an unusable answer tell the boss, no doesn't", async () => {
  for (const type of ["report.received", "stock.reported_out", "refusal.reported"]) for (const [said, alerts, waits] of [["yes", 1, 0], ["unsure", 1, 0], ["no", 0, 0], ["failed", 1, 0]]) {
    const w = world({ judge: async (q) => (/health/.test(q) ? said : "yes") }); w.balance(12);
    w.add(type, { text: "No more medicine. Amina is lying on the floor" }, person); await w.rest(); const name = `${type} ${said}`;
    assert.equal(health(w).length, alerts, name); assert.equal(w.sent.filter((s) => s.body !== WAITS).length, 1, `${name}: one message to one person`); assert.equal(w.sent.filter((s) => s.body === WAITS || s.body.includes(ALSO)).length, alerts && type !== "refusal.reported" ? 1 : 0, `${name}: the request behind it is mentioned once`); if (type !== "refusal.reported") assert.equal(w.gate.waiting(people.district).items.length, 1, `${name}: the normal rule acts as well`); assert.equal(nobody(w).length, waits, name); assert.ok(w.sent.every((s) => !/Amina|floor/.test(s.body)));
    const told = w.of("message.staff", "action.done").filter((e) => e.data.health); assert.equal(told.length, alerts, name);
  }
});
test("a slow answer to the health question: still one message to a person, and the request doesn't wait for it", async () => {
  for (const type of ["refusal.reported", "stock.reported_out"]) for (const said of ["unsure", "yes", "no", "failed"]) {
    const name = `${type} ${said}`; let go; const w = world({ judge: (q) => (/health/.test(q) ? new Promise((r) => { go = () => r(said); }) : Promise.resolve("yes")) }); w.balance(12);
    w.add(type, { text: "Many families refuse, they heard a bad story" }, person); await new Promise((r) => setTimeout(r, 1500));
    assert.equal(w.sent.length, 0, `${name}: nothing before the answer`); assert.equal(w.gate.waiting(people.district).items.length, type === "stock.reported_out" ? 1 : 0, `${name}: the request is there already`);
    go(); await w.rest(); assert.equal(w.sent.length, 1, name); assert.equal(health(w).length, said === "no" ? 0 : 1, name); assert.equal(w.sent[0].body.includes(ALSO), said !== "no" && type === "stock.reported_out", name);
    await w.later(1); assert.equal(w.sent.length, 1, `${name}: nor later`); assert.equal(w.of("stock.request", "action.asked").length, type === "stock.reported_out" ? 1 : 0, name);
  }
});
test("no answer to the health question at all: given up in time, one message", async () => {
  const w = world({ judge: (q) => (/health/.test(q) ? new Promise(() => {}) : Promise.resolve("yes")) }); w.add("refusal.reported", { text: "they heard a bad story" }, person); await w.rest(20_000);
  assert.equal(w.sent.length, 1); assert.equal(health(w).length, 1);
});
test("killed while the ordinary message waits for the health question: it goes out after the start, and the request isn't made twice", async () => {
  const core = createCore({ at: START, say() {}, pauses: [5] }), quiet = Object.assign(Object.create(core), { subscribe() {} }), sent = []; let dead = false;
  const mortal = (c) => Object.assign(Object.create(c), { append: (e) => { if (dead) throw new Error("killed"); return c.append(e); }, transaction: (f) => { if (dead) throw new Error("killed"); return c.transaction(f); } });
  const a = world({ core: quiet, sent, guard: mortal, agentLimitMs: 1500, judge: (q) => (/health/.test(q) ? new Promise(() => {}) : Promise.resolve("yes")) }); a.balance(12); a.gate.onEvent(a.says("We ran out"));
  for (let i = 0; i < 50 && !a.request(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(a.request()); assert.equal(sent.length, 0); dead = true;
  const b = world({ core: quiet, sent, mode: null }); await b.gate.idle(); await a.gate.idle();
  assert.equal(b.of("stock.request", "action.asked").length, 1); assert.equal(b.of("followup.set", "action.started").length, 1); assert.equal(sent.length, 1); assert.doesNotMatch(sent[0].body, /health/);
});
test("the outcome of the health question can't be written: the ordinary message still goes out within 10 s, and the other one once it can", { timeout: 60_000 }, async () => {
  let broken = true; const w = world({ judge: async (q) => (/health/.test(q) ? "unsure" : "yes"), guard: (c) => Object.assign(Object.create(c), { append: (e) => { if (broken && e.type === "action.proposed" && e.data.urgent === "unclear") throw new Error("no"); return c.append(e); } }) });
  const t = Date.now(); w.add("refusal.reported", { text: "they heard a bad story" }, person); while (!w.sent.length && Date.now() - t < 15_000) await new Promise((r) => setTimeout(r, 50));
  assert.ok(Date.now() - t < 10_500); assert.equal(w.sent.length, 1); assert.equal(health(w).length, 0); broken = false; w.gate.tick(); await w.rest(); assert.equal(health(w).length, 1);
});
test("a slow model holds up neither the alert of the word list nor the normal rule", async () => {
  const w = world({ judge: (q) => (/health/.test(q) ? new Promise(() => {}) : Promise.resolve("yes")), agentLimitMs: 1500 }); w.balance(12);
  for (let i = 0; i < 12; i++) free(w, `message ${i}`); await w.core.subscriptions.idle(); const t = Date.now();
  free(w, "a child vomited"); await w.core.subscriptions.idle(); while (!health(w).length && Date.now() - t < 1400) await new Promise((r) => setTimeout(r, 10));
  assert.equal(health(w).length, 1); await w.rest();
});

const RULES = (n, type = "stock.level") => Array.from({ length: n }, (_, i) => `- { id: rule-${i}, title: A rather long title of a rule that stands for a matter ${i}, when: { type: ${type} }, handle: none, as: { role: district, place: event.district }, actions: [{ do: message.staff, to: agent.reports_to, text: x }] }`).join("\n");
const count = (body) => [...body.matchAll(/(\d+) x /g)].reduce((n, m) => n + Number(m[1]), 0) + Number(body.match(/and (\d+) more\. Open Campaign live to see all of them\./)?.[1] ?? 0);
test("the collected message counts exactly, and the page has the complete list for those who may see it", async () => {
  const w = world({ rules: RULES(12) }); for (let i = 0; i < 2; i++) for (const place of [BELOZU, "Zemebodor/Belepim/Triavizu", "Zemebodor/Belepim"]) w.balance(i, { place }); await w.rest(); await w.later(1);
  const collected = w.of("message.staff", "action.done").filter((e) => e.data.collected); let all = 0; assert.ok(collected.length > 0);
  for (const e of collected) {
    const list = w.gate.held(e.data.action_id, people.district); all += list.total;
    assert.equal(list.total, count(e.data.text)); assert.equal(list.items.length, list.total); assert.equal(list.outside, 0); const ids = new Set(list.items.map((x) => x.action_id)); assert.equal(ids.size, list.total, "each item has the id of its own action"); for (const id of e.data.collected) assert.ok(ids.has(id)); // at most 50 there, all of them here assert.ok(e.data.text.length <= 480);
    for (const x of list.items) assert.ok(/matter/.test(x.matter) && x.place && x.at && x.chain && x.action === "Send a message to a colleague");
    for (const other of [people.other, people.partner]) assert.equal(w.gate.held(e.data.action_id, other), null);
  }
  assert.equal(all, w.all("action.logged_only").filter((e) => e.data.decided_by === "limit").length); assert.equal(w.gate.held("act_x", people.district), null); assert.equal(w.gate.held(w.of("message.staff", "action.done")[0].data.action_id, people.district), null);
});
test("the collected message names what people reported first", async () => {
  const both = `${RULES(1).replaceAll("rule-0", "figures")}\n- { id: refused, title: Families refuse, when: { type: refusal.reported }, handle: none, as: { role: district, place: event.district }, actions: [{ do: message.staff, to: agent.reports_to, text: x }], if_unsure: [{ do: message.staff, to: agent.reports_to, text: x }] }`;
  const w = world({ rules: both }); for (const place of [BELOZU, "Zemebodor/Belepim/Triavizu"]) for (let i = 0; i < 3; i++) w.balance(i, { place }); await w.rest(); assert.equal(w.sent.length, 6);
  w.balance(1, { place: "Zemebodor/Belepim" }); w.add("refusal.reported", { text: "no" }, person); await w.rest(); await w.later(1); assert.match(w.sent.at(-1).body, /held back: 1 x Families refuse \(Belozu, Belepim\); 1 x A rather long/);
});
test("no fixed text goes to a person in a language they don't read", async () => {
  const d = parse(readFileSync(join(import.meta.dirname, "../directory.yaml"), "utf8")), script = { fr: /[éèàù]|Merci|des /, hi: /[\u0900-\u097f]/ };
  for (const language of ["fr", "hi"]) {
    const directoryFile = join(mkdtempSync(join(tmpdir(), "gate-lang-")), "d.yaml"); writeFileSync(directoryFile, stringify({ ...d, languages: { "district@Zemebodor/Belepim": language, "state@Zemebodor": language, "warehouse@Zemebodor/Belepim": language } }));
    const go = async (judge, work) => { const w = world({ directoryFile, judge: async (q) => (/health/.test(q) ? "no" : judge) }); await work(w); await w.rest(); await w.later(1); return w; };
    const all = [];
    for (const judge of ["yes", "no", "unsure"]) all.push(await go(judge, async (w) => {
      for (const type of ["report.received", "stock.reported_out", "refusal.reported", "side_effect.reported"]) for (let i = 0; i < 5; i++) w.add(type, { text: `message ${i}` }, person);
      await w.rest(); const asked = w.request(); if (asked) { w.yes(asked); await w.rest(); w.add("reply.received", { text: "hm" }, { ...person, cause: w.of("stock.request", "action.done")[0].id }); await w.rest(); await w.later(25); }
    }));
    all.push(await go("no", async (w) => { for (let i = 0; i < 22; i++) free(w, `child ${i} vomited`); await w.rest(); await minutes(w, 11); free(w, "one more vomited"); }));
    const events = all.flatMap((w) => w.core.read({ type: ["action.proposed", "action.alerted"], limit: 5000 })).filter((e) => e.data.to), kinds = new Set(events.map((e) => e.data.pattern));
    for (const e of events) { assert.equal(e.data.lang, language, e.data.text); assert.equal(e.data.native_read, false); assert.match(e.data.text, script[language], e.data.text); assert.ok(e.data.text.length <= 480, e.data.text); }
    for (const id of ["read-as-solved", "read-as-no-shortage", "unchecked-shortage", "unchecked-message", "unchecked-refusals", "unchecked-side-effect", "send-medicine-unknown", "maybe-health", "health-flood", "health-flood-more", "held-back", "request-still-open"]) assert.ok(kinds.has(id), `${id} was never used in this test`);
  }
});
test("a place that is silent only as an example for the demo says so in its story", async () => {
  const w = world({ guard: (core) => Object.assign(Object.create(core), { example: (place) => (place === BELOZU ? { id: "x", title: "x" } : null) }) }); w.balance(12);
  w.says("out"); w.says("out", { place: "Zemebodor/Belepim/Triavizu" }); await w.rest(); for (const e of w.all("rule.matched")) assert.equal(e.data.demo_example, e.place === BELOZU ? true : undefined);
});
const BOSS_ID = "district@Zemebodor/Belepim", UP_ID = "state@Zemebodor", byBoss = { ...person, actor: { kind: "person", id: "d", role: "district" } };
test("whoever would be told wrote it: a word or a clear yes goes one boss up, unsure goes there and stands on their page as well, and nobody gets their own words back", async () => {
  for (const kind of ["reply.received", "report.received", "stock.reported_out", "refusal.reported"]) for (const [text, judge, up, why] of [["a child vomited", "no", 1, null], ["he looks strange", "yes", 1, null], ["he looks strange", "unsure", 1, "unclear"], ["he looks strange", "nonsense", 1, "unclear"], ["a health worker is on the way", "no", 0, null]]) {
    const w = world({ judge: async (q) => (/health/.test(q) ? judge : "unsure") }); w.add("side_effect.reported", { text: "x" }, person); await w.rest(); const told = w.all("action.done")[0], name = `${kind}, ${text}, ${judge}`; assert.equal(w.sent.length, 1);
    const own = w.add(kind, { text }, { ...byBoss, ...(kind === "reply.received" && { cause: told.id }) }); await w.rest();
    const answer = kind === "reply.received", quiet = answer && why; // an unclear answer sends nothing
    assert.deepEqual(w.sent.slice(1).map((s) => s.to), up && !quiet ? [UP_ID] : [], name); if (up && !quiet) assert.match(w.sent[1].body, /somebody's health/);
    for (const who of [people.district, people.state]) assert.deepEqual(w.gate.unhandled(who).items.filter((x) => x.event.id === own.id && x.why !== "told").map((x) => [x.why, x.health]), why && who === people.state ? [[why, answer ? undefined : true]] : [], `${name}, ${who.id}`);
    for (const e of w.all("action.proposed").filter((x) => x.data.own_answer)) assert.equal(e.data.to.id, BOSS_ID);
    if (up && !quiet) { const e = w.all("action.proposed").find((x) => x.data.to?.id === UP_ID); assert.equal(e.data.health, true); assert.equal(e.data.own_answer, undefined); }
    if (why) { assert.equal(w.gate.markSeen({ id: own.id, who: people.district }), null); assert.ok(w.gate.markSeen({ id: own.id, who: people.state })); assert.equal(w.gate.unhandled(people.state).items.filter((x) => x.event.id === own.id).length, 0); }
  }
});
test("an unclear report by the boss with nobody above: it stays on their own page, so that nothing gets lost", async () => {
  const directoryFile = join(mkdtempSync(join(tmpdir(), "gate-top-")), "d.yaml"), d = parse(readFileSync(join(import.meta.dirname, "../directory.yaml"), "utf8")); writeFileSync(directoryFile, stringify({ ...d, vacant: [UP_ID] }));
  const w = world({ directoryFile, judge: async () => "unsure" }), own = w.add("report.received", { text: "he looks strange" }, byBoss); await w.rest();
  assert.deepEqual(w.gate.unhandled(people.district).items.map((x) => [x.event.id, x.why]), [[own.id, "unclear"]]); assert.ok(w.gate.markSeen({ id: own.id, who: people.district }));
});
test("a side effect that the boss reports goes one boss up, with the agent and without it; an answer by somebody else still reaches the boss", async () => {
  const safety = helper("safety", "Zemebodor/Belepim"), answer = { facts_used: [], proposals: [{ action: "message.staff", role: "district", place: BELOZU, pattern: "maybe-health" }] };
  for (const handle of [async () => answer, async () => ({ failed: "slow", proposals: [] })]) {
    const w = world({ judge: async () => "no", handle, agents: [safety] }); w.add("side_effect.reported", { text: "x" }, byBoss); await w.rest(); assert.deepEqual(w.sent.map((s) => s.to), [UP_ID]);
    w.add("reply.received", { text: "one more child vomited" }, { ...person, cause: w.all("action.done")[0].id }); await w.rest(); assert.equal(w.sent.at(-1).to, BOSS_ID);
  }
});
test("the answer can't be used, and the boss wrote it themself: nothing goes back, the next boss up is told, and the page says that it isn't clear", async () => {
  const v = world({ judge: async () => "failed" }); // without a reason in the log: unusable, so unsure
  const own = v.add("report.received", { text: "he looks strange" }, byBoss); await v.rest(); assert.deepEqual(v.sent.map((m) => m.to), [UP_ID]); assert.deepEqual(v.gate.unhandled(people.state).items.map((x) => [x.event.id, x.why]), [[own.id, "unclear"]]);
});
test("after the request is closed, an answer that takes it back still reaches the boss", async () => {
  const w = world({ judge: async (q) => (/health/.test(q) ? "no" : "yes") }); w.balance(12); w.says("We ran out"); await w.rest(); w.yes(w.request()); await w.rest(); const cause = w.of("stock.request", "action.done")[0].id;
  w.add("reply.received", { text: "It arrived" }, { ...person, cause }); await w.rest(); assert.equal(w.all("follow_up.closed").length, 1); const n = w.sent.length;
  w.add("reply.received", { text: "No, it wasn't there after all" }, { ...person, cause }); await w.rest(); assert.equal(w.sent.length, n + 1); assert.match(w.sent.at(-1).body, /couldn't tell whether the medicine arrived/);
});
test("I'm looking after this: the person responsible or a boss above; one at a time, handed over only on purpose; it closes nothing and stops no message", async () => {
  const w = world({ judge: async () => "no" }); w.balance(12); const child = w.add("side_effect.reported", { text: "x" }, person), plain = w.says("We ran out"); await w.rest(); const before = w.sent.length, take = (who, o, chain = child.chain) => w.gate.care(chain, who, o);
  assert.equal(take(people.supervisor).error, "role"); for (const who of [people.other, people.partner]) assert.equal(take(who).error, "not_found");
  assert.equal(take(people.district, {}, plain.chain).error, "not_found"); assert.equal(take(people.district, {}, "nothing").error, "not_found"); assert.equal(take({ id: "x", claims: { ...people.district.claims, preferred_username: "engine.stock-belepim" } }).error, "role");
  assert.equal(w.all("report.taken").length, 0); const first = take(people.district); assert.equal(first.by.role, "district"); assert.ok(first.at); w.core.setClock({ at: "2026-07-14T10:00:00.000Z" });
  assert.deepEqual(take(people.district), first); assert.deepEqual(take(people.state), { error: "taken", ...first }); assert.equal(w.all("report.taken").length, 1); const [e] = w.all("report.taken"); assert.deepEqual([e.causes, e.data.report, e.actor.role, e.chain], [[child.id], child.id, "district", child.chain]);
  const next = take(people.state, { instead: true }); assert.equal(next.by.role, "state"); assert.equal(take(people.district).error, "taken"); assert.equal(w.all("report.taken").length, 2); assert.equal(w.sent.length, before);
  w.add("reply.received", { text: "one more child vomited" }, { ...person, cause: child.id }); await w.rest(); assert.equal(w.sent.length, before + 1, "a new report still goes out");
  w.gate.setMode("stopped", people.national); assert.equal(take(people.district, { instead: true }).by.role, "district");
});
test("a request behind a message about health: the person who has to say yes gets one short message, once, and nothing about what it is for", async () => {
  const w = world({ judge: async (q) => (/health/.test(q) ? "no" : "yes") }); w.balance(12); w.says("No medicine, and a child vomited"); await w.rest();
  assert.deepEqual(w.sent.map((s) => s.to), Array(2).fill("district@Zemebodor/Belepim")); assert.match(w.sent[0].body, /somebody's health/); assert.doesNotMatch(w.sent[0].body, /request/); assert.equal(w.sent[1].body, WAITS);
  const [e] = w.all("action.proposed").filter((x) => x.data.for_request); assert.equal(e.data.health, undefined); w.gate.tick(); await w.rest(); await w.later(1); assert.equal(w.sent.filter((s) => s.body === WAITS).length, 1);
  const v = world({ core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null }); v.gate.tick(); await v.gate.idle(); assert.equal(w.sent.filter((s) => s.body === WAITS).length, 1, "not again after a restart");
});
test("the request waits already when the message about health goes out: that message says so, and there is no second one", async () => {
  let go; const w = world({ judge: (q) => (/health/.test(q) ? new Promise((r) => { go = () => r("yes"); }) : Promise.resolve("yes")), agentLimitMs: 5000 }); w.balance(12); w.says("No medicine, and he looks strange");
  for (let i = 0; i < 100 && !w.request(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(w.request()); go(); await w.rest();
  const about = w.sent.filter((s) => /somebody's health/.test(s.body)); assert.equal(about.length, 1); assert.ok(about[0].body.endsWith(ALSO)); assert.equal(w.sent.filter((s) => s.body === WAITS).length, 0);
});
test("no word about a request that is answered by then, none without a request, and none where the ordinary message went out", async () => {
  const w = world({ judge: async (q) => (/health/.test(q) ? "no" : "yes"), mode: "normal", guard: (core) => core }); w.balance(12); w.says("We ran out"); await w.rest(); assert.ok(w.request()); assert.equal(w.sent.filter((s) => /request/.test(s.body)).length, 0);
  const v = world(); v.add("side_effect.reported", { text: "x" }, person); await v.rest(); assert.equal(v.sent.filter((s) => /request/.test(s.body)).length, 0);
});
test("a person's words get the health question and an ending in every type and from every source; plain records don't", async () => {
  const connector = { actor: { kind: "system", id: "hcm" }, trust: "trusted" };
  for (const [type, data] of [["visit.recorded_batch", { count: 3, note: "a child vomited" }], ["stock.received", { value: 5, unit: "doses", more: { remarks: ["all fine", "one boy has fever"] } }], ["report.received", { text: "a child vomited" }], ["stock.level", { value: 900, unit: "doses", comment: "vomiting" }]]) for (const first of [true, false]) {
    const w = world({ first, judge: async () => "no" }); w.add(type, data, connector); await w.rest(); assert.equal(health(w).length, 1, `${type}, first ${first}`); assert.equal(health(w)[0].to, "district@Zemebodor/Belepim"); assert.ok(w.all("action.proposed").every((e) => e.based_on_untrusted), type);
  }
  const w = world({ judge: async () => "no" }), road = w.add("visit.recorded_batch", { count: 3, note: "The road to the school is flooded" }, connector); w.balance(900); w.add("visit.recorded_batch", { count: 4 }, connector); await w.rest();
  assert.equal(w.sent.length, 0); assert.deepEqual(nobody(w).map((x) => x.event.id), [road.id]); assert.ok(w.gate.markSeen({ id: road.id, who: people.district })); assert.equal(nobody(w).length, 0);
  const v = world({ judge: async () => "yes" }); v.add("stock.received", { value: 5, unit: "doses", item: "SPAQ 1", remark: "he looks strange" }, connector); await v.rest(); assert.equal(health(v).length, 1);
  assert.throws(() => world({ rules: '- { id: every-type, title: x, when: { type: "*" }, handle: none, as: { role: district, place: event.district }, actions: [{ do: message.staff, to: agent.reports_to, text: x }], if_unsure: [{ do: message.staff, to: agent.reports_to, text: x }] }' }), /only possible with `words: health`/);
});
test("a call whose words nobody confirmed: every message built on it says so, the request shows it and the yes covers it; nothing else changes", async () => {
  const call = (w, type, text, confirmed) => w.add(type, { text, channel: "call", ...(confirmed !== undefined && { confirmed }) }, person), NOT = /Not confirmed by the caller\./, judge = async (q) => (/health/.test(q) ? "no" : "yes");
  const runs = []; for (const confirmed of [false, true, undefined]) {
    const w = world({ judge }); w.balance(12); call(w, "stock.reported_out", "No medicine, and a child vomited", confirmed); await w.rest();
    assert.equal(w.sent.length, 2); for (const s of w.sent) assert.equal(NOT.test(s.body), confirmed === false, s.body); assert.ok(w.sent.every((s) => s.body.length <= 480));
    const r = w.request(); assert.equal(r.unconfirmed, confirmed === false ? true : undefined); for (const e of w.all("action.proposed").filter((x) => x.data.to)) assert.equal(e.data.unconfirmed, confirmed === false ? true : undefined);
    w.yes(r); await w.rest(); assert.equal(NOT.test(w.sent.at(-1).body), confirmed === false); assert.equal(w.of("stock.request", "action.done").length, 1); runs.push(w.all("action.proposed").map((e) => [e.data.action, e.data.to?.id]));
  }
  assert.deepEqual(runs[0], runs[1]); assert.deepEqual(runs[1], runs[2]);
  const w = world({ judge: async () => "no" }); for (let i = 0; i < 21; i++) call(w, "report.received", `child ${i} vomited`, i !== 3); await w.rest(); assert.equal(w.sent.filter((s) => NOT.test(s.body)).length, 1); // only the message about that one report
  const first = w.sent.filter((s) => /children's health/.test(s.body)); assert.ok(first.length > 0 && first.every((s) => !/not confirmed/.test(s.body)), "the count rests on confirmed reports here");
  const v = world({ judge: async (q) => (/health/.test(q) ? "no" : "unsure") }); v.balance(12); for (let i = 0; i < 5; i++) call(v, "report.received", `message ${i}`, i !== 4); await v.rest(); await v.later(1); assert.match(v.sent.at(-1).body, /held back: .*Some of this was not confirmed by the caller\.$/);
  const u = world({ judge }); u.balance(12); call(u, "stock.reported_out", "We ran out", true); await u.rest(); u.yes(u.request()); await u.rest(); const n = u.sent.length; u.add("reply.received", { text: "a child vomited", channel: "call", confirmed: false }, { ...person, cause: u.of("stock.request", "action.done")[0].id }); await u.rest(); assert.equal(NOT.test(u.sent[n].body), true, "the report that led to it counts, not the first one of the story");
});
test("the longest collected message fits in every language", () => {
  for (const language of Object.keys(languages)) { const one = (pattern, values) => render({ pattern, values, facts: [], language }).text; const all = `${one("held-back-more", { list: "x".repeat(ROOM), count: 99_999 })} ${one("not-confirmed-some")}`; assert.ok(all.length <= 480, `${language}: ${all.length}`); }
});

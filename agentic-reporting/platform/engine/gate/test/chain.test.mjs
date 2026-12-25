import { test } from "node:test";
import assert from "node:assert/strict";
import { BELOZU, TRIAVIZU, PLUARAMBO, asked, coordinator, helper, people, world } from "./world.mjs";

const dataAgents = { agents: ["Belepim", "Kelodor"].map((a) => helper("data", `Zemebodor/${a}`)), handle: async (event) => ({ facts_used: ["sync.last_up"], proposals: [["message.staff", "supervisor"], ["task.create", "district"]].map(([action, role]) => ({ action, role, place: event.place, pattern: "no-records-since", text: "Not used." })) }) };

test("a shortage goes from the report to the closed request", async () => {
  const w = await asked();
  assert.deepEqual(w.sent.map((s) => s.connector), ["whatsapp"]);
  assert.equal(w.sent[0].to, "district@Zemebodor/Belepim");
  const r = w.request(); assert.equal(r.action.id, "stock.request"); assert.equal(r.can_answer, true); assert.equal(r.based_on_untrusted, true);
  assert.equal(w.yes(r).type, "action.approved"); await w.rest();
  assert.deepEqual(w.sent[1].to, "warehouse@Zemebodor/Belepim");
  const done = w.of("stock.request", "action.done")[0];
  w.add("reply.received", { text: "It arrived" }, { trust: "untrusted", cause: done.id, actor: { kind: "person", id: "someone", role: "supervisor" } }); await w.rest();
  const closed = w.all("follow_up.closed"); assert.equal(closed.length, 1); assert.equal(closed[0].chain, r.chain);
  assert.equal(w.sent.length, 2); await w.later(30); assert.equal(w.all("follow_up.due").length, 0);
});
test("nobody answers whether it arrived: the follow-up tells the boss, once", async () => {
  const w = await asked(); w.yes(w.request()); await w.rest(); await w.later(25); w.gate.tick(); await w.rest();
  assert.equal(w.all("follow_up.due").length, 1); assert.match(w.sent.at(-1).body, /still open/); assert.equal(w.sent.length, 3);
});
test("a silent place, noticed by the clock and handled by the data agent", async () => {
  const w = world(dataAgents), ago = (h) => ({ at: new Date(Date.parse(w.core.now().at) - h * 3600_000).toISOString() });
  w.add("sync.up", { count: 4 }, { place: TRIAVIZU, ...ago(26) }); w.add("sync.up", { count: 4 }, { place: BELOZU, ...ago(2) }); w.add("sync.up", { count: 4 }, { place: PLUARAMBO, ...ago(23) });
  w.add("clock.hour", {}, { place: null }); await w.rest();
  assert.deepEqual(w.sent.map((s) => s.to), [`supervisor@${TRIAVIZU}`]); assert.match(w.sent[0].body, /^No records arrived from Triavizu since 13 July 2026, 08:00/);
  assert.equal(w.of("task.create", "action.done").filter((e) => e.place === TRIAVIZU).length, 1);
  assert.match(w.of("task.create", "action.done").find((e) => e.place.endsWith("Sarimbo")).data.text, /last ones: not known/);
  assert.equal(w.of("message.staff", "action.done")[0].data.by.kind, "agent");
  w.add("clock.hour", {}, { place: null }); await w.rest(); assert.equal(w.sent.length, 1, "once in 24 hours");
});
test("a silent ward whose supervisor reads French gets it in French, marked as unread by a native speaker", async () => {
  const w = world(dataAgents); w.add("sync.up", { count: 4 }, { place: PLUARAMBO, at: "2026-07-13T07:00:00Z" }); w.add("clock.hour", {}, { place: null }); await w.rest();
  assert.equal(w.sent[0].to, `supervisor@${PLUARAMBO}`); assert.match(w.sent[0].body, /^Aucune donnée reçue de Pluarambo depuis le 13 juillet 2026, 08:00/);
  const e = w.of("message.staff", "action.done")[0]; assert.equal(e.data.lang, "fr"); assert.equal(e.data.native_read, false);
});
test("a report that doesn't fit the figures, or can't be judged, still reaches the boss", async () => {
  for (const [o, balance, wanted] of [[{}, 900, /900 doses/], [{}, null, /couldn't check/], [{ judge: async (q) => (/health/.test(q) ? "no" : "unsure") }, 12, /couldn't check/], [{ judge: async (q) => { if (/health/.test(q)) return "no"; throw new Error("off"); } }, 12, /couldn't check/],
    [{ handle: async () => ({ failed: "slow", proposals: [] }) }, 12, /couldn't check/], [{ handle: async () => ({ facts_used: [], proposals: [] }) }, 12, /couldn't check/], [{ handle: () => new Promise(() => {}), agentLimitMs: 30 }, 12, /couldn't check/]]) {
    const w = world(o); if (balance !== null) w.balance(balance); w.says("ran out"); await w.rest();
    assert.equal(w.sent.length, 1, String(wanted)); assert.match(w.sent[0].body, wanted); assert.deepEqual(w.gate.waiting(people.district).items.map((r) => r.action.id), ["stock.request"], `${wanted}: the request waits in any case`); assert.match(w.request().text, balance === null ? /not known/ : new RegExp(`${balance} doses`), "the request carries the figure");
  }
});
test("a judge says no to a person's report: the boss sees it on the page with a true sentence, nothing is sent, and a later clear report still counts", async () => {
  let said = "no"; const w = world({ judge: async () => said }); w.balance(12); w.says("it was empty but is solved"); await w.rest();
  const told = w.all("action.alerted"); assert.equal(told.length, 1); assert.match(told[0].data.text, /read as already solved/); assert.doesNotMatch(told[0].data.text, /couldn't/); assert.equal(told[0].data.told.role, "district");
  assert.equal(w.sent.length, 0); assert.equal(w.all("action.started").length, 0); assert.equal(w.gate.waiting(people.district).items.length, 0);
  const [item] = w.gate.unhandled(people.district).items, id = item.event.id; assert.equal(item.why, "told"); assert.equal(item.text, told[0].data.text); assert.match(item.event.data.text, /it was empty/);
  for (const other of [people.state, people.national, people.supervisor, people.other]) { assert.equal(w.gate.unhandled(other).items.length, 0); assert.equal(w.gate.markSeen({ id, who: other }), null); }
  const seen = w.gate.markSeen({ id, who: people.district }); assert.equal(seen.type, "report.seen"); assert.equal(w.gate.markSeen({ id, who: people.district }).id, seen.id); assert.equal(w.gate.unhandled(people.district).items.length, 0);
  said = "yes"; w.says("We ran out"); await w.rest(); assert.equal(w.gate.waiting(people.district).items.length, 1);
});
test("no agent for the place: the boss of that district hears of it", async () => {
  const w = world(); w.says("ran out", { place: PLUARAMBO }); await w.rest();
  assert.equal(w.sent[0].to, "district@Zemebodor/Kelodor");
});
test("reported again joins the open story and does nothing twice", async () => {
  const w = await asked(); for (let i = 0; i < 3; i++) w.says("still nothing"); await w.rest();
  const again = w.all("rule.skipped").filter((e) => e.data.again); assert.deepEqual(again.map((e) => e.data.again), [1, 2, 3]);
  assert.equal(again[0].chain, w.request().chain); assert.deepEqual(again[0].causes, [w.all("rule.matched").find((e) => e.data.rule === "stock-out-reported").id, again[0].data.report]); assert.equal(w.sent.length, 1);
});
test("an unclear message doesn't silence a clear one that came meanwhile", async () => {
  let go; const first = new Promise((r) => { go = r; }); let n = 0;
  const w = world({ judge: async () => (n++ ? "yes" : (await first, "unsure")) });
  w.balance(12); w.says("???"); await w.core.subscriptions.idle(); w.says("We ran out"); await w.core.subscriptions.idle(); go(); await w.rest();
  assert.equal(w.gate.waiting(people.district).items.length, 1);
});
test("coordinator: numbers from the other agents' stored facts pass, a sentence without its fact doesn't go out", async () => {
  const boss = { role: "district", place: "Zemebodor/Belepim" }, agent = { id: "coordinator-belepim", kind: "coordinator", name: "Coordinator", ...boss, reports_to: boss, may: { "message.staff": "act" }, facts: [] };
  for (const [parts, count] of [[["stock-out-low"], 1], [["coverage-behind-today"], 0]]) {
    const w = world({ agents: [agent], rules: "- { id: join-it, title: t, when: { type: agent.answered }, handle: coordinator, actions: [{ do: message.staff, to: agent.reports_to, level: act }] }",
      handle: async (event, rule, facts, { cause }) => {
        const more = { facts: [{ fact: "stock.balance", as_of: event.at, value: 12, unit: "doses", place: BELOZU }] };
        w.add("agent.answered", { purpose: "handle", for: event.id, rule: rule.id, agent: agent.id, ...more }, { source: "agents", cause, actor: { kind: "agent", id: agent.id } });
        return { facts_used: ["stock.balance"], proposals: [{ action: "message.staff", role: "district", place: BELOZU, pattern: "joined", parts, text: "Not used." }] };
      } });
    const report = w.add("stock.level", { value: 12 }); w.add("agent.answered", {}, { source: "agents", cause: report.id, actor: { kind: "agent", id: "stock-belepim" } }); await w.rest();
    assert.equal(w.sent.length, count, parts[0]); assert.equal(w.all("rule.matched").length, 1, "its own answer doesn't start it again");
  }
});
test("a silent ward without an agent, or with one that doesn't answer, becomes a to-do with a true sentence", async () => {
  for (const o of [{}, { ...dataAgents, handle: async () => ({ failed: "slow", proposals: [] }) }]) {
    const w = world(o); w.add("sync.up", { count: 4 }, { place: TRIAVIZU, at: "2026-07-13T07:00:00Z" }); w.add("clock.hour", {}, { place: null }); await w.rest();
    assert.equal(w.sent.length, 0); assert.match(w.of("task.create", "action.done").find((e) => e.place === TRIAVIZU).data.text, /last ones: 26 hours\./);
  }
});
const person = { trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } };
test("every side effect goes to the boss at once, whatever the agent does, and without the symptom", async () => {
  const good = async (event) => ({ facts_used: ["side_effects.today"], proposals: [{ action: "message.staff", role: "district", place: event.place, pattern: "side-effect-counted", text: "vomiting" }] });
  for (const [o, count] of [[{ agents: [helper("safety", "Zemebodor/Belepim")], handle: good }, 2], [{ agents: [helper("safety", "Zemebodor/Belepim")], handle: async () => { throw new Error("off"); } }, 2], [{}, 2]]) {
    const w = world({ ...o, judge: async () => { throw new Error("no judge here"); } });
    for (let i = 0; i < 2; i++) w.add("side_effect.reported", { text: "vomiting after the medicine" }, person); await w.rest();
    assert.equal(w.sent.length, count); assert.ok(w.sent.every((s) => s.to === "district@Zemebodor/Belepim" && /health worker/.test(s.body) && !/vomit/.test(s.body)));
  }
});
test("refusals: a few in the records are nothing new, many reach the boss, and a person's report always does", async () => {
  const o = { agents: [helper("coverage", "Zemebodor/Belepim")], handle: async (event) => ({ facts_used: ["refusals.today"], proposals: [{ action: "message.staff", role: "district", place: event.place, pattern: "refusals-counted", text: "x" }] }) };
  const w = world(o); w.add("refusal.reported", { count: 2 }); await w.rest(); assert.equal(w.sent.length, 0);
  w.add("refusal.reported", { count: 9 }); w.add("refusal.reported", { count: 5 }); await w.rest(); assert.equal(w.sent.length, 1); assert.match(w.sent[0].body, /11 refusals|16 refusals/);
  const v = world(o); v.add("refusal.reported", { text: "they say no" }, person); await v.rest(); assert.equal(v.sent.length, 1); assert.match(v.sent[0].body, /Refusals were reported at Belozu\. I couldn't check it\./);
});
test("a joint answer brings its other stories and the untrusted mark along, also into a collected message", async () => {
  const rules = "- { id: join-it, title: t, when: { type: clock.hour, each: ward }, handle: coordinator, actions: [{ do: message.staff, to: agent.reports_to, level: act }] }";
  let report; const w = world({ agents: [coordinator], rules, handle: async (event, rule, facts, { cause }) => {
    if (event.place !== BELOZU) return { proposals: [] };
    w.add("agent.answered", { purpose: "handle", for: event.id, rule: rule.id, agent: coordinator.id, facts: [{ fact: "stock.balance", as_of: event.at, value: 12, unit: "doses", place: BELOZU }] }, { source: "agents", causes: [cause, report.id], actor: { kind: "agent", id: coordinator.id } });
    return { facts_used: ["stock.balance"], proposals: [{ action: "message.staff", role: "district", place: BELOZU, pattern: "joined", parts: ["stock-out-low"], text: "x" }] }; // no `answered`: the gate finds it by itself
  } });
  report = w.add("report.received", { text: "empty" }, person);
  for (let i = 0; i < 5; i++) { w.add("clock.hour", {}, { place: null }); await w.rest(); }
  const all = w.of("message.staff", "action.proposed"); assert.equal(all.length, 5);
  for (const e of all) { assert.equal(e.based_on_untrusted, true); assert.ok(e.chains.includes(report.chain)); assert.equal(w.core.get(e.cause).type, "rule.matched"); }
  assert.equal(w.sent.length, 3); await w.later(1); const last = w.of("message.staff", "action.proposed").at(-1);
  assert.match(last.data.text, /held back: 2 x/); assert.equal(last.based_on_untrusted, true); assert.equal(last.causes.length, 3);
});

test("between two rounds nobody is called silent, and days without work don't count", async () => {
  const days = ["2026-07-08", "2026-07-09", "2026-07-14", "2026-07-15"], silent = (w) => w.all("rule.matched").filter((e) => e.place === TRIAVIZU).length;
  const w = world({ ...dataAgents, guard: (core) => Object.assign(Object.create(core), { workDays: () => days }) });
  w.add("sync.up", { count: 4 }, { place: TRIAVIZU, at: "2026-07-09T16:00:00Z" }); w.add("clock.hour", {}, { place: null }); await w.rest();
  assert.equal(silent(w), 0, "the first morning of the new round"); assert.equal(w.gate.fact("sync.hours_since_up", { place: TRIAVIZU }).value, 17);
  await w.later(8); w.add("clock.hour", {}, { place: null, at: w.core.now().at }); await w.rest(); assert.equal(silent(w), 1);
  const v = world({ ...dataAgents, guard: (core) => Object.assign(Object.create(core), { workDays: () => ["2026-07-08", "2026-07-09"] }) });
  v.add("sync.up", { count: 4 }, { place: TRIAVIZU, at: "2026-07-07T16:00:00Z" }); v.add("clock.hour", {}, { place: null }); await v.rest(); assert.equal(v.all("rule.matched").length, 0);
});
test("the very first start only writes down, and a later start keeps the mode", () => {
  const w = world({ mode: null }); assert.equal(w.gate.mode(), "log_only"); w.gate.setMode("normal", people.national);
  assert.equal(world({ core: Object.assign(Object.create(w.core), { subscribe() {} }), mode: null }).gate.mode(), "normal"); assert.equal(w.all("engine.mode_changed").length, 2);
});

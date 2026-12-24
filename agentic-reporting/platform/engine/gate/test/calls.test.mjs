// Reports by call, the whole way inside the engine: the real log, gate, call line and agents (their stand-in model). No server and no page; `call` does what the page would do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "../../core/api.mjs";
import { makeCalls } from "../../core/calls.mjs";
import * as agents from "../../agents/api.mjs";
import * as gate from "../api.mjs";
import { createGate } from "../gate.mjs";
import { callArea } from "../calls.mjs";
import { createRights } from "../rights.mjs";
import { wantsFirst } from "../api.mjs";
import { BELOZU, PLACES, PLUARAMBO, START, TRIAVIZU, people, world } from "./world.mjs";

const DISTRICT = "Zemebodor/Belepim", SHORT = "We ran out of SPAQ", officer = { ...people.district, role: "district", place: DISTRICT };
async function engine(t, { env = {}, on = true, think = "stand-in", mode = "normal" } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const c = core.use(core.createCore({ at: START, say() {}, pauses: [1] })), state = mkdtempSync(join(tmpdir(), "gate-state-"));
  Object.assign(c.parts, { gate, agents, calls: on ? makeCalls(c) : undefined });
  await agents.start({ mode: () => gate.mode().mode, env: { ENGINE_THINK: think } });
  const begin = () => gate.start({ env: { ENGINE_STATE: state, ...env }, places: PLACES });
  begin(); gate.setMode(mode, people.national);
  c.subscribe("gate-first", gate.onFirst, { wants: wantsFirst }); c.subscribe("gate", gate.onEvent);
  let n = 0;
  const e = {
    c, begin,
    says: (caller, text, kind, more = {}) => core.append({ type: "report.received", source: "capture", key: `k${n++}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: caller, role: "supervisor" }, place: BELOZU, campaign: "SMC 2026", data: { text, channel: "call", confirmed: true, kind, ...more.data }, ...more.event }),
    async rest() { for (let before = -1; before !== c.log.last().seq;) { before = c.log.last().seq; await c.subscriptions.idle(20_000); await gate.idle(); gate.tick(); c.parts.calls?.tick(); await gate.idle(); } },
    async wait(seconds) { t.mock.timers.setTime(Date.now() + seconds * 1000); await e.rest(); },
    calls: () => core.read({ type: "call.collected" }), of: (action, type) => core.read({ type, limit: 5000 }).filter((x) => x.data.action === action),
    ringing: () => c.parts.calls.list(officer).calls, act: (id, b) => c.parts.calls.act(officer, id, b),
    async two() { e.says("anna", SHORT, "shortage"); e.says("ben", "The families here refuse", "refusal", { event: { place: TRIAVIZU } }); await e.rest(); },
  };
  t.after(() => { c.close(); agents.stop(); });
  return e;
}

test("two different callers within 15 minutes: the officer is rung once, without a yes, and hears about both", async (t) => {
  const e = await engine(t);
  e.says("anna", SHORT, "shortage"); await e.rest(); assert.equal(e.calls().length, 0);
  e.says("anna", "Still nothing here", "other"); await e.rest(); assert.equal(e.calls().length, 0, "the same person twice is one caller");
  await e.wait(14 * 60); e.says("ben", "The families here refuse", "refusal", { event: { place: TRIAVIZU } }); await e.rest();
  const [one, ...more] = e.calls(); assert.equal(more.length, 0); assert.equal(one.data.reports.length, 3); assert.equal(one.place, DISTRICT);
  const [call] = e.ringing(); assert.equal(call.state, "ringing"); assert.equal(call.text, one.data.text); assert.match(call.text, /Belozu/); assert.match(call.text, /Triavizu/); assert.ok(!call.text.includes("SPAQ"));
  assert.equal(e.of("call.staff", "action.started").length, 1); assert.equal(e.of("call.staff", "action.asked").length, 0);
  assert.equal(e.of("call.staff", "action.started")[0].data.to.id, `district@${DISTRICT}`);
  assert.ok(e.of("call.staff", "action.done")[0].data.also === undefined, "no email beside a call that rings");
  await e.wait(5); assert.equal(e.calls().length, 1);
});
test("two callers more than 15 minutes apart, or from two districts: nobody is rung", async (t) => {
  const e = await engine(t);
  e.says("anna", SHORT, "shortage"); await e.rest(); await e.wait(16 * 60);
  e.says("ben", SHORT, "shortage", { event: { place: PLUARAMBO } }); await e.rest(); await e.wait(30); assert.equal(e.calls().length, 0);
  e.says("cleo", "The app is broken", "data"); await e.rest(); await e.wait(30); assert.equal(e.calls().length, 0);
});
test("only the channel call counts, and SMS stays as it was", async (t) => {
  const e = await engine(t);
  for (const who of ["anna", "ben", "cleo"]) e.says(who, SHORT, undefined, { data: { channel: "sms", kind: undefined, confirmed: undefined } });
  await e.rest(); await e.wait(30); assert.equal(e.calls().length, 0); assert.equal(gate.waiting(people.district).items[0].action.id, "stock.request");
});
test("no second call about the same reports; new ones make the next, but only once the first call is over", async (t) => {
  const e = await engine(t); await e.two(); const [first] = e.ringing();
  e.act(first.id, { do: "picked_up" }); e.says("cleo", "The app is broken", "data"); e.says("dan", "The app is broken", "data"); await e.rest(); await e.wait(25);
  assert.equal(e.calls().length, 1); e.act(first.id, { do: "answered", answer: "understood", by: "voice" }); await e.rest();
  assert.equal(e.calls().length, 2); const [a, b] = e.calls(); assert.ok(b.data.reports.every((id) => !a.data.reports.includes(id))); assert.equal(b.data.reports.length, 2);
  e.act(e.ringing()[0].id, { do: "declined" }); await e.rest(); await e.wait(60); assert.equal(e.calls().length, 2);
});
test("a restart in between changes nothing: still one call", async (t) => {
  const e = await engine(t); await e.two(); assert.equal(e.calls().length, 1);
  e.begin(); await e.rest(); await e.wait(5); assert.equal(e.calls().length, 1); assert.equal(e.of("call.staff", "action.started").length, 1);
});
test("for the stage: ENGINE_CALLS_AFTER=1 rings after one report; anything but a whole number stops the start", async (t) => {
  const e = await engine(t, { env: { ENGINE_CALLS_AFTER: "1" } });
  e.says("anna", SHORT, "shortage"); await e.rest(); assert.equal(e.calls().length, 1); assert.deepEqual(gate.status().collecting_calls, { callers: 1, minutes: 15 });
  for (const bad of ["1.5", "21", "yes"]) assert.throws(() => gate.start({ env: { ENGINE_STATE: mkdtempSync(join(tmpdir(), "gate-state-")), ENGINE_CALLS_AFTER: bad }, places: PLACES }), /ENGINE_CALLS_AFTER/);
});
test("a sign of illness goes to a person at once and never waits for a second caller", async (t) => {
  const e = await engine(t); e.says("anna", "A child is vomiting after the dose", "health"); await e.rest();
  assert.equal(e.calls().length, 0); const urgent = () => { const ids = e.of("message.staff", "action.proposed").filter((x) => x.data.urgent === "health").map((x) => x.data.action_id); return e.of("message.staff", "action.started").filter((x) => ids.includes(x.data.action_id)); }, [m] = urgent(); assert.equal(m.data.to.id, `district@${DISTRICT}`);
  e.says("ben", SHORT, "shortage"); await e.rest(); assert.equal(urgent().length, 1);
  const [call] = e.ringing(); assert.ok(!/vomit/i.test(call.text));
});
test("the yes by voice is the button's yes: same request, same checks, counted once", async (t) => {
  const e = await engine(t); await e.two(); const [call] = e.ringing(), [r] = gate.waiting(people.district).items;
  assert.equal(call.step.asked, r.id); assert.equal(call.step.contents_hash, r.contents_hash); assert.equal(e.of("stock.request", "action.started").length, 0, "nothing before the yes");
  e.act(call.id, { do: "picked_up" });
  assert.throws(() => e.act(call.id, { do: "answered", answer: "yes", by: "voice", contents_hash: "x" }), { status: 409 }); assert.equal(e.of("stock.request", "action.approved").length, 0);
  assert.throws(() => e.c.parts.calls.act({ ...people.other, role: "district", place: "Zemebodor/Kelodor" }, call.id, { do: "answered", answer: "yes", by: "voice", contents_hash: r.contents_hash }), { status: 404 });
  e.act(call.id, { do: "answered", answer: "yes", by: "voice", contents_hash: r.contents_hash }); await e.rest();
  const [yes, ...twice] = e.of("stock.request", "action.approved"); assert.equal(twice.length, 0); assert.equal(yes.actor.id, "district"); assert.equal(e.of("stock.request", "action.started").length, 1);
  gate.answer({ asked: r.id, who: people.district, yes: true, contents_hash: r.contents_hash }); assert.equal(e.of("stock.request", "action.started").length, 1, "the button afterwards changes nothing");
});
test("a no by voice sends nothing to the warehouse", async (t) => {
  const e = await engine(t); await e.two(); const [call] = e.ringing(); e.act(call.id, { do: "picked_up" });
  e.act(call.id, { do: "answered", answer: "no", by: "voice", contents_hash: call.step.contents_hash }); await e.rest();
  assert.equal(e.of("stock.request", "action.rejected").length, 1); assert.equal(e.of("stock.request", "action.started").length, 0);
});
test("nobody picks up: the same words once as a message. Heard and hung up: no message", async (t) => {
  for (const [how, n] of [[(e) => e.wait(31), 1], [(e, id) => { e.act(id, { do: "declined" }); return e.rest(); }, 1], [(e, id) => { e.act(id, { do: "picked_up" }); e.act(id, { do: "ended" }); return e.rest(); }, 0]]) {
    t.mock.timers.reset(); const e = await engine(t); await e.two(); const [call] = e.ringing(); await how(e, call.id); await e.wait(5); await e.wait(60);
    const sent = e.of("message.staff", "action.started").filter((x) => x.data.action_id.endsWith("~missed")); assert.equal(sent.length, n);
    if (n) { assert.equal(sent[0].data.text, call.text); assert.equal(sent[0].data.to.id, `district@${DISTRICT}`); }
  }
});
test("what a caller didn't confirm is called unconfirmed, and the action says so", async (t) => {
  const e = await engine(t); e.says("anna", SHORT, "shortage", { data: { confirmed: false } }); e.says("ben", SHORT, "shortage", { event: { place: TRIAVIZU } }); await e.rest();
  assert.match(e.ringing()[0].text, /confirm/i); assert.equal(e.of("call.staff", "action.started")[0].data.unconfirmed, true);
});
test("the modes hold: stopped rings nobody, not even later; only writing down rings nobody", async (t) => {
  for (const mode of ["stopped", "log_only"]) { t.mock.timers.reset(); const e = await engine(t, { mode }); await e.two(); await e.wait(25); assert.equal(e.of("call.staff", "action.started").length, 0, mode); gate.setMode("normal", people.national); await e.wait(5); assert.equal(e.of("call.staff", "action.started").length, 0, mode); }
});
test("calls off: nothing of this exists, and a call stays something a person has to allow", async (t) => {
  const e = await engine(t, { on: false }); await e.two(); await e.wait(30);
  assert.equal(e.calls().length, 0); assert.equal(gate.status().collecting_calls, undefined); assert.equal(gate.status().channels.call, "preview"); assert.ok(!core.read({ type: "rules.changed" }).some((x) => x.data.file === "calls.yaml"));
});
test("only our own call page may ring, and the setting is checked at the start", () => {
  const w = world(), make = (o) => createGate({ core: w.core, agents: { agents: () => agents.agents(), handle() {}, judge() {} }, places: PLACES, say() {}, ...o });
  assert.throws(() => make({ calls: { stand_in: false, send() {} } }), { code: "CALL_LINE" });
  const line = { stand_in: false, own_page: true, send() {} }; assert.equal(make({ calls: line }).status().nobody_real, true); assert.equal(make({ calls: line }).status().channels.call, "own_page");
  const dir = mkdtempSync(join(tmpdir(), "gate-rules-")); writeFileSync(join(dir, "calls.yaml"), "callers: 0\nminutes: 15\n"); assert.throws(() => make({ calls: line, rulesDir: dir }), /calls\.yaml/);
});
test("a caller who names only a foreign place hears which area is theirs; a sign of illness is never refused", () => {
  const ask = (who, text) => callArea({ rights: createRights(), directory: { allPlaces: () => PLACES } }, who, text);
  const no = ask(people.supervisor, "We ran out in triavizu"); assert.equal(no.place, TRIAVIZU);
  assert.equal(no.say, "You can only report for Belozu, Belepim. Triavizu is outside your area, so this wasn't passed on.");
  for (const text of ["We ran out in Belozu", "We ran out", "Belozu and Triavizu ran out", "Here in Belepim we ran out", "A child in Triavizu is vomiting"]) assert.equal(ask(people.supervisor, text), null, text);
  assert.equal(ask(people.district, "Triavizu ran out"), null); assert.equal(ask(people.district, "Pluarambo ran out").place, PLUARAMBO); assert.equal(ask(people.national, "Pluarambo ran out"), null);
});
test("if the words can't be made, the officer gets a message instead, once, and nothing is lost", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }); // first: the gate keeps the clock it finds
  const c = core.use(core.createCore({ at: START, say() {} })), sent = [], calls = makeCalls(c); t.after(() => c.close());
  const g = createGate({ core: { ...core, callReport: calls.report }, agents: { ...agents, handle() {}, judge() {}, agents: () => agents.agents(), spokenReport() { throw new Error("no words"); } }, places: PLACES, say() {}, calls: calls.line, callsAfter: 1,
    connectors: Object.fromEntries(["sms", "whatsapp", "email", "hcm"].map((n) => [n, { stand_in: true, async send(m) { sent.push(m); return { ok: true, id: "x" }; } }])) });
  g.start(); g.setMode("normal", people.national);
  const e = core.append({ type: "report.received", source: "capture", key: "k", stand_in: true, trust: "untrusted", actor: { kind: "person", id: "anna", role: "supervisor" }, place: BELOZU, campaign: "SMC 2026", data: { text: SHORT, channel: "call", confirmed: true, kind: "shortage" } });
  t.mock.timers.setTime(Date.now() + 25_000); g.tick(); g.tick(); await g.idle();
  assert.equal(sent.length, 1, g.status().last_problem?.text); assert.match(sent[0].body, /Reports by call from Belepim/); assert.deepEqual(core.read({ type: "call.collected" })[0].data.reports, [e.id]); assert.equal(core.read({ type: "call.ringing" }).length, 0);
});

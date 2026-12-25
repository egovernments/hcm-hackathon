import { test } from "node:test";
import assert from "node:assert/strict";
import { BELOZU, PLUARAMBO, START, TRIAVIZU, asked, people, world } from "./world.mjs";
import { createCore } from "../../core/core.mjs";

/** A core whose process "dies" at the nth append: nothing after it is stored, and an open transaction is rolled back. */
function mortal(core, n) {
  let left = Infinity, dead = false;
  const die = () => { if (dead || --left < 0) { dead = true; throw new Error("killed"); } };
  return Object.assign(Object.create(core), { append: (e) => { die(); return core.append(e); }, transaction: (f) => { if (dead) throw new Error("killed"); return core.transaction(f); }, subscribe() {}, isDead: () => dead, arm() { left = n; } });
}
test("killed at any moment: nothing lost, nothing twice, unsure where it is unsure", async () => {
  let deaths = 0, unsure = 0;
  let last; for (let n = 0; n < 20; n++) {
    const core = createCore({ at: START, say() {}, pauses: [1] }), sent = [];
    let guard; const w = world({ core, sent, guard: (c) => (guard = mortal(c, n)) }); guard.arm();
    w.balance(12); w.says("ran out");
    const feed = async () => { for (const e of core.read({ limit: 5000 })) try { w.gate.onEvent(e); await w.gate.idle(); } catch { return; } };
    await feed(); await feed(); try { const r = w.request(); if (r) w.yes(r); } catch { /* died */ } await w.gate.idle(); await feed();
    last = guard.isDead(); if (last) deaths++;
    // A new process on the same log, and Core hands out every event again.
    const v = world({ core: Object.assign(Object.create(core), { subscribe() {} }), sent, mode: null }); if (v.gate.mode() !== "normal") v.gate.setMode("normal", people.national);
    for (let i = 0; i < 4; i++) { for (const e of core.read({ limit: 5000 })) v.gate.onEvent(e); await v.gate.idle(); }
    const r = v.gate.waiting(people.district).items.find((x) => x.kind === "ask"); if (r) v.yes(r); await v.gate.idle();
    const keys = sent.map((s) => s.key); assert.equal(new Set(keys).size, keys.length, `twice after ${n}`);
    unsure += core.read({ type: "action.unsure" }).length;
    for (const action of ["message.staff", "stock.request", "followup.set"]) assert.equal(core.read({ type: "action.started", limit: 5000 }).filter((e) => e.data.action === action).length, 1, `${action} after ${n}`);
    for (const s of core.read({ type: "action.started", limit: 5000 })) assert.equal(core.read({ type: ["action.done", "action.unsure", "action.failed"], limit: 5000 }).filter((e) => e.data.action_id === s.data.action_id).length, 1);
  }
  assert.ok(deaths >= 14 && !last && unsure > 0, `every step of the run was cut once: ${deaths} deaths, ${unsure} unsure, the last run ${last ? "died" : "went through"}`);
});
// The log itself refuses to be written, as with a full or read-only disk.
const lock = (core, on) => core.log.db.exec(`PRAGMA query_only = ${on ? "ON" : "OFF"}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), REPORTS = ["Belozu", "Triavizu"].map((p) => `Zemebodor/Belepim/${p}`).concat(PLUARAMBO);
const report = (w, place, i) => w.add("stock.reported_out", { text: `We ran out ${i}` }, { place, trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } });
const onceEach = (w, reports, name) => {
  for (const e of reports) for (const [action, type] of [["message.staff", "action.done"], ["stock.request", "action.asked"], ["followup.set", "action.done"]]) assert.equal(w.of(action, type).filter((x) => x.chain === e.chain).length, 1, `${name}: ${action} for ${e.place}`);
  assert.equal(w.sent.length, 3, name); assert.equal(new Set(w.sent.map((s) => s.key)).size, 3, name); assert.equal(w.all("rule.skipped").filter((e) => e.data.why === "stopped").length, 0, name);
};
const alive = (w) => w.core.append({ type: "engine.heartbeat", source: "core", key: `beat-${Math.random()}`, stand_in: true, trust: "trusted", actor: { kind: "system", id: "core" }, data: {} });
test("the log can't be written, 3 reports, it works again: nothing is sent meanwhile, and each is handled exactly once", { timeout: 120_000 }, async () => {
  // before the rules saw them; while the judge thinks; and with Core halting the gate, until a person sets the mode or the engine starts again
  for (const when of ["before", "thinking", "halted", "restarted"]) {
    let go; const locked = new Promise((r) => { go = r; }), w = world({ judge: async (q) => { await locked; await wait(50); return /health/.test(q) ? "no" : "yes"; } }); await w.rest();
    const reports = REPORTS.map((p, i) => report(w, p, i)); if (when === "thinking") await wait(150);
    const starts = () => w.all("action.started").map((e) => `${e.data.action} ${e.place}`), before = starts(); lock(w.core, true); assert.throws(() => alive(w), { code: "LOG_UNAVAILABLE" }); assert.equal(w.core.trustworthy().ok, false, when); assert.equal(w.gate.mode(), "stopped", when);
    if (["halted", "restarted"].includes(when)) w.gate.stop("The event log couldn't be written."); go();
    for (let i = 0; i < 8; i++) { await wait(100); try { w.gate.tick(); } catch { /* Core shows it */ } } assert.equal(w.sent.length, 0, when); assert.deepEqual(starts(), before, when); assert.ok(before.every((x) => x.startsWith("followup.set")), `${when}: ${before}`); // a reminder on our own list doesn't wait for the health question
    lock(w.core, false); alive(w); assert.equal(w.core.trustworthy().ok, true, when); let v = w;
    if (when === "halted") { await wait(6000); assert.equal(w.sent.length, 0, "it stays halted until a person decides"); w.gate.setMode("normal", people.national); }
    if (when === "restarted") { await wait(6000); v = world({ core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null }); }
    for (let i = 0; i < 80 && v.of("message.staff", "action.done").length < 3; i++) { await wait(100); v.gate.tick(); } await v.gate.idle(); await w.core.subscriptions.idle(20_000); v.gate.tick(); await v.gate.idle();
    onceEach(v, reports, when); assert.equal(w.core.subscriptions.parked().length, 0, when);
  }
});
test("the engine stopped itself and could write that down: reports that come afterwards wait for the person who starts it again, also over a restart", { timeout: 60_000 }, async () => {
  for (const restart of [false, true]) {
    const w = world(); w.gate.stop("no room"); const reports = REPORTS.map((p, i) => report(w, p, i)); await w.rest(); w.gate.tick(); await w.rest();
    assert.equal(w.sent.length, 0); assert.equal(w.all("engine.mode_changed").at(-1).data.reason, "no room"); assert.equal(w.gate.status().halted, "no room");
    const v = restart ? world({ core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null }) : w; if (restart) { assert.equal(v.gate.mode(), "stopped"); v.gate.tick(); await v.gate.idle(); assert.equal(w.sent.length, 0); }
    v.gate.setMode("normal", people.national); for (let i = 0; i < 40 && v.of("message.staff", "action.done").length < 3; i++) { v.gate.tick(); await wait(50); } await v.gate.idle(); onceEach(v, reports, `restart ${restart}`);
  }
});
test("a message has gone out and its result can't be written: it is stored later, and nothing is sent again", async () => {
  const w = world({ send: async () => { lock(w.core, true); return { ok: true, id: "x" }; } }); w.balance(12); w.says("ran out"); for (let i = 0; i < 100 && !w.sent.length; i++) await wait(20); await w.gate.idle();
  assert.equal(w.sent.length, 1); assert.equal(w.of("message.staff", "action.done").length, 0); assert.equal(w.core.trustworthy().ok, false); assert.throws(() => w.gate.tick());
  lock(w.core, false); w.gate.tick(); await w.gate.idle(); assert.equal(w.of("message.staff", "action.done").length, 1); assert.equal(w.core.trustworthy().ok, true); w.gate.tick(); await w.rest(20_000); assert.equal(w.sent.length, 1);
});
test("a connector that is slow, broken or says no", async () => {
  for (const [send, type] of [[() => new Promise(() => {}), "action.unsure"], [() => { throw new Error("x"); }, "action.unsure"], [() => ({ ok: false }), "action.failed"], [() => undefined, "action.unsure"]]) {
    const w = await asked({ send, sendLimitMs: 30 }); assert.equal(w.of("message.staff", type).length, 1); await w.later(1); assert.equal(w.sent.length, 1);
  }
});
test("stopped: reports are kept, start nothing now or later, and are listed until somebody has seen them", async () => {
  const w = world({ mode: "stopped" }); w.balance(12); const e = w.says("ran out"); await w.rest(); w.gate.setMode("normal", people.national); await w.rest(); await w.later(2);
  assert.equal(w.sent.length, 0); assert.deepEqual(w.gate.unhandled(people.district).items.map((x) => [x.event.id, x.why]), [[e.id, "stopped"]]); assert.equal(w.gate.unhandled(people.other).items.length, 0);
  assert.equal(w.gate.markSeen({ id: e.id, who: people.other }), null); const seen = w.gate.markSeen({ id: e.id, who: people.district }); assert.equal(w.gate.markSeen({ id: e.id, who: people.state }).id, seen.id); assert.equal(w.gate.unhandled(people.district).items.length, 0);
});
test("stopped while an agent is still thinking: its answer starts nothing", async () => {
  let go; const w = world({ handle: () => new Promise((r) => { go = r; }) }); w.balance(12); w.says("ran out"); await w.core.subscriptions.idle(); await new Promise((r) => setTimeout(r, 20));
  w.gate.setMode("stopped", people.national); go({ facts_used: [], proposals: [{ action: "message.staff", role: "district", place: BELOZU, text: "Little is left." }] }); await w.rest(); assert.equal(w.sent.length, 0);
  assert.equal(w.gate.unhandled(people.district).items.length, 1);
});
test("an untrustworthy log or a stop from Core means stopped", async () => {
  let ok = true; const w = world({ guard: (c) => Object.assign(Object.create(c), { trustworthy: () => ({ ok, reason: "damaged" }) }) }); ok = false; assert.equal(w.gate.mode(), "stopped"); assert.throws(() => w.gate.setMode("normal", people.national), { code: "HALTED" });
  ok = true; w.gate.stop("no room"); assert.equal(w.gate.mode(), "stopped"); w.gate.setMode("normal", people.national); assert.equal(w.gate.mode(), "normal");
});
test("events after a jump forward start no rule", async () => { const w = world(); w.balance(12); w.says("ran out", { data: { text: "x", catch_up: true } }); await w.rest(); assert.equal(w.sent.length, 0); assert.equal(w.gate.unhandled(people.district).items[0].why, "jump"); });
test("limits: 3 for a rule and place, 6 for a person, and the rest in one message", async () => {
  const w = world({ rules: `- { id: each-level, title: t, when: { type: stock.level }, handle: none, as: { role: district, place: event.district }, text: "Stock at {place}: {fact:stock.balance}.", actions: [{ do: message.staff, to: agent.reports_to, level: act }] }` });
  for (let i = 0; i < 5; i++) { w.balance(i); w.balance(i, { place: TRIAVIZU }); } await w.rest();
  assert.equal(w.sent.length, 6); assert.equal(w.all("action.logged_only").length, 4); const n = w.all("limit.reached").length; assert.ok(n <= 2 && n > 0);
  await w.later(1.5); assert.equal(w.sent.length, 6 + n); assert.match(w.sent.at(-1).body, /held back: \d x t \((Belozu|Triavizu), Belepim\)/); await w.later(2); assert.equal(w.sent.length, 6 + n);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createCore } from "../core.mjs";
import { makeFeeder } from "../feed/feeder.mjs";
import { demoPerson } from "../people.mjs";

test("an access policy that can't be used, and the gate's own errors, are shown at their part", () => {
  const c = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), said = { policy_problem: null, last_problem: null }; c.subscribe("gate", () => {});
  c.parts.gate = { mode: () => ({ mode: "normal", since: null }), status: () => said }; c.ticks.gate_at = new Date().toISOString(); const part = (name) => c.partsOf().find((p) => p.part === name);
  assert.equal(part("approvals").state, "ok"); assert.equal(part("rules").state, "ok"); assert.equal(c.policyProblem(), null);
  said.policy_problem = "The access policy can't be used."; said.last_problem = { at: new Date().toISOString(), text: "secret detail" };
  assert.deepEqual([part("approvals").state, part("approvals").reason], ["late", said.policy_problem]); assert.equal(part("rules").state, "late"); assert.doesNotMatch(JSON.stringify(c.partsOf()), /secret detail/);
  c.parts.gate.status = () => { throw new Error("x"); }; assert.equal(part("approvals").state, "late"); c.close();
});
test("workers who sent records: not known before the hour from which the data can say it, a number after it", () => {
  const event = (at, first) => ({ at, ms: Date.parse(at), type: "sync.up", place: "A/B/C", stand_in: false, data: { count: first, first_today: first } });
  const feed = { id: "x", campaign: "SMC", time_zone: "Africa/Lagos", from: "2026-07-03T00:00:00Z", to: "2026-07-05T00:00:00Z", work_days: ["2026-07-03"], places: ["A", "A/B", "A/B/C"], provides: ["sync.up"], known_from: { "sync.up": "17:00" }, events: [event("2026-07-03T16:00:00.000Z", 4)] };
  const c = createCore({ at: "2026-07-03T15:30:00Z", say() {} }), who = demoPerson("national"), workers = () => c.status(who).today.workers_sent; c.parts.feeder = makeFeeder(c, feed); c.parts.feeder.tick();
  assert.equal(workers().value, null); assert.match(workers().reason, /17:00/); assert.equal(c.status(who).today.records.value, null, "the data doesn't say anything about visits");
  c.setClock({ at: "2026-07-03T16:30:00Z" }); assert.equal(workers().value, 4); assert.equal(workers().stand_in, false); c.close();
});
test("days without planned work: said from the data's own list, and left out if it has none", () => {
  const feed = { id: "x", campaign: "SMC", time_zone: "Africa/Lagos", from: "2026-07-05T00:00:00Z", to: "2026-07-31T00:00:00Z", work_days: ["2026-07-06", "2026-07-30"], places: ["A", "A/B", "A/B/C"], provides: ["sync.up"], events: [] };
  const c = createCore({ at: "2026-07-06T09:00:00Z", say() {} }), who = demoPerson("national"), day = () => { const { work_day, next_work_day } = c.status(who).today; return [work_day, next_work_day]; }; c.parts.feeder = makeFeeder(c, feed);
  assert.deepEqual(day(), [true, "2026-07-30"]); c.setClock({ at: "2026-07-14T09:00:00Z" }); assert.deepEqual(day(), [false, "2026-07-30"]);
  c.setClock({ at: "2026-07-29T23:30:00Z" }); assert.deepEqual(day(), [true, null], "already the 30th in the campaign's time zone");
  delete feed.work_days; assert.deepEqual(Object.keys(c.status(who).today).filter((k) => /work_day/.test(k)), []); c.close();
});
test("rules that are behind are shown as late, with how many events wait and for how long", async () => {
  const c = createCore({ at: "2026-07-14T09:00:00Z", say() {} }); let go; const held = new Promise((r) => { go = r; }), rules = () => c.partsOf().find((p) => p.part === "rules"), real = Date.now; c.subscribe("gate", () => held);
  for (let i = 0; i < 3; i++) c.append({ type: "report.received", source: "test", key: `k${i}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: "p", role: "state" }, place: "A/B/C", data: { text: "x" } });
  try { assert.equal(rules().state, "ok"); Date.now = () => real() + 12_000; assert.equal(rules().state, "late"); assert.match(rules().reason, /^3 events are waiting for the rules, the oldest for 12 seconds/); } finally { Date.now = real; }
  go(); await c.subscriptions.idle(); assert.equal(rules().state, "ok");
  c.subscribe("gate-first", () => { throw new Error("no"); }, { types: ["report.received"] }); await new Promise((r) => setTimeout(r, 50)); assert.equal(rules().state, "late", "the line for reports about a child counts too"); c.close();
});

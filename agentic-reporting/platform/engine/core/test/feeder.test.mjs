import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCore } from "../core.mjs";
import { makeFeeder } from "../feed/feeder.mjs";
import { loadFeed, parseFeed, withScenario } from "../feed/file.mjs";
import { demoPerson } from "../people.mjs";
import * as api from "../api.mjs";
import { makeWaits } from "../waits.mjs";

const feed = loadFeed(new URL("../feed/sample.jsonl", import.meta.url));
const make = (at, more) => { const c = createCore({ at, say() {}, ...more }); c.begin(); c.parts.feeder = makeFeeder(c, feed, { say() {} }); return c; };
const all = (c) => { do c.parts.feeder.tick(); while (c.parts.feeder.state().catching_up); };
const fed = (c, o = {}) => c.read({ run: c.now().run, limit: 5000, ...o }).filter((e) => e.source === "feeder");

test("everything up to now comes once, marked as caught up; nothing from later", () => {
  const c = make("2026-07-05T10:30:00Z"); all(c); const got = fed(c), want = feed.events.filter((e) => e.ms <= Date.parse("2026-07-05T10:30:00Z"));
  assert.equal(got.length, want.length); assert.ok(got.every((e) => e.data.catch_up && e.at <= c.now().at));
  const hours = c.read({ type: "clock.hour", limit: 5000 }); assert.equal(hours.length, 3 * 24 + 11); assert.equal(new Set(hours.map((h) => h.key)).size, hours.length);
  all(c); assert.equal(fed(c).length, want.length); c.close();
});
test("a jump forward catches up, what comes later isn't marked, a jump back begins a new run", () => {
  const c = make("2026-07-03T07:00:00Z"); all(c); c.setClock({ at: "2026-07-04T07:00:00Z" }); all(c); assert.equal(c.now().run, 1); assert.ok(fed(c).every((e) => e.data.catch_up));
  c.clock.set({ ...c.now(), at: "2026-07-04T09:00:00Z" }); all(c); const later = fed(c).filter((e) => e.at > "2026-07-04T07:00:00.000Z"); assert.ok(later.length && later.every((e) => !e.data.catch_up));
  c.setClock({ at: "2026-07-02T09:00:00Z" }); all(c); assert.equal(c.now().run, 2); assert.equal(fed(c).length, feed.events.filter((e) => e.ms <= Date.parse("2026-07-02T09:00:00Z")).length); assert.equal(c.log.verify().ok, true); c.close();
});
test("a restart in the middle goes on exactly where the log ends", (t) => {
  const d = mkdtempSync(join(tmpdir(), "engine-")); t.after(() => rmSync(d, { recursive: true, force: true })); const file = join(d, "log.db");
  let c = make("2026-07-03T12:00:00Z", { file }); c.parts.feeder = makeFeeder(c, feed, { batch: 37 }); c.parts.feeder.tick(); assert.equal(c.now().held[0], "feeder"); c.close();
  c = make("2026-07-03T12:00:00Z", { file }); all(c);
  assert.deepEqual(fed(c).map((e) => e.key), feed.events.filter((e) => e.ms <= Date.parse("2026-07-03T12:00:00Z")).map((_, i) => `feed:${feed.id}:${i}`)); c.close();
});
test("a file in the wrong order or with an unknown type is refused", () => {
  const [h, a, b] = [{ ...feed, events: undefined, id: undefined }, { ...feed.events[0], ms: undefined }, { ...feed.events[900], ms: undefined }], text = (...x) => x.map((y) => JSON.stringify(y)).join("\n");
  assert.equal(parseFeed(text(h, a, b)).events.length, 2); assert.throws(() => parseFeed(text(h, b, a)), /order of time/); assert.throws(() => parseFeed(text(h, { ...a, type: "action.done" })), /unexpected type/);
});
test("above speed 1 time stands still while somebody has to answer", () => {
  const c = make("2026-07-03T12:00:00Z", { speed: 600 }), w = makeWaits(c), act = (type, cause) => c.append({ type, source: "gate", key: type, stand_in: true, trust: "trusted", actor: { kind: "system", id: "gate" }, cause, data: { action_id: "a1" } }); all(c);
  const e = c.append({ type: "report.received", source: "capture", key: "1", stand_in: true, actor: { kind: "person", id: "x" } }); act("action.asked", e.id); w.tick();
  assert.deepEqual(c.now().held, ["person"]); const at = c.now().at; for (const end = Date.now() + 20; Date.now() < end;); assert.equal(c.now().at, at);
  act("action.approved", e.id); w.tick(); assert.deepEqual(c.now().held, []); c.setClock({ speed: 1 }); act("action.escalated", e.id); w.tick(); assert.deepEqual(c.now().held, []); c.close();
});
test("a new speed never begins a new run, however slow the machine is at that moment", (t) => {
  const c = make("2026-07-03T12:00:00Z", { speed: 600 }); all(c); const at = c.now().at, real = performance.now.bind(performance); let late = 0;
  t.mock.method(performance, "now", () => real() + (late += 5)); // every look at the clock comes 5 ms after the one before
  c.setClock({ speed: 1 }); t.mock.restoreAll();
  assert.equal(c.now().run, 1); assert.ok(c.now().at >= at); assert.deepEqual(c.now().held, []); assert.equal(c.read({ type: "clock.changed", latest: true, limit: 1 })[0].data.jumped, false); c.close();
});
test("an example for the demo leaves out what one ward sent, says so, and touches nothing else", () => {
  const place = "Zemebodor/Kelodor/Pluarambo", from = "2026-07-03T09:30:00.000Z", to = "2026-07-04T23:00:00.000Z", text = JSON.stringify({ scenario: 1, title: "A ward falls silent", place, from, to, leave_out: ["sync.up", "visit.recorded_batch"] }), x = withScenario(feed, text);
  const gone = feed.events.filter((e) => !x.events.includes(e)); assert.ok(gone.length > 5); assert.ok(gone.every((e) => e.place === place && e.at >= from && e.at < to && ["sync.up", "visit.recorded_batch"].includes(e.type)));
  assert.ok(!x.events.some((e) => e.place === place && e.type === "sync.up" && e.at >= from && e.at < to)); assert.notEqual(x.id, feed.id); assert.equal(feed.example, undefined);
  for (const bad of [{ place: "Zemebodor/Nowhere/X" }, { leave_out: ["login2"] }, { from: to, to: from }, { from: "2026-07-01T00:00:00Z", to: "2026-07-01T01:00:00Z" }]) assert.throws(() => withScenario(feed, JSON.stringify({ ...JSON.parse(text), ...bad })));
  assert.throws(() => loadFeed(new URL("../feed/sample.jsonl", import.meta.url), "../sample"), /ENGINE_SCENARIO/);
  const c = api.use(createCore({ at: "2026-07-03T09:00:00Z", say() {} })); c.begin(); c.parts.feeder = makeFeeder(c, x); all(c); const said = (who) => c.status(demoPerson(who)).example;
  assert.equal(said("national"), undefined, "not begun, so no figure is lower yet"); assert.equal(api.example(place, "2026-07-03T09:00:00Z"), null);
  c.setClock({ at: "2026-07-04T12:00:00Z" }); all(c); assert.deepEqual(said("national"), { title: "A ward falls silent", place, from, to }); assert.ok(said("district-2")); assert.equal(said("district"), undefined, "another district"); assert.equal(said("analyst-2"), undefined);
  assert.deepEqual(api.example(place, "2026-07-04T12:00:00Z"), { title: "A ward falls silent" }); assert.equal(api.example("Zemebodor/Belepim/Belozu", "2026-07-04T12:00:00Z"), null);
  assert.ok(api.example(place, "2026-07-05T07:00:00Z"), "still silent until it sends again"); assert.equal(api.example(place, "2026-07-06T12:00:00Z"), null); c.close();
});

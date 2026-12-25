import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCore } from "../core.mjs";
import { append, read, use } from "../api.mjs";

const ev = (key) => ({ type: "sync.up", source: "test", key: String(key), stand_in: true, actor: { kind: "system", id: "t" } });
const make = (more) => createCore({ at: "2026-07-14T09:00:00Z", say() {}, pauses: [5, 5], ...more });

test("everybody gets every event once, in order, also what was there before", async () => {
  const c = make(), a = [], b = []; for (let i = 0; i < 20; i++) c.append(ev(i));
  c.subscribe("a", (e) => { a.push(e.seq); }); c.subscribe("b", async (e) => { await Promise.resolve(); b.push(e.seq); });
  for (let i = 20; i < 40; i++) c.append(ev(i)); await c.subscriptions.idle();
  const all = Array.from({ length: 40 }, (_, i) => i + 1); assert.deepEqual(a, all); assert.deepEqual(b, all);
  assert.throws(() => c.subscribe("a", () => {}), /already/); c.close();
});
test("one that throws is tried again, then the event is parked; the others go on", async () => {
  const c = make(), good = [], seen = []; for (let i = 0; i < 3; i++) c.append(ev(i));
  c.subscribe("good", (e) => { good.push(e.seq); }); c.subscribe("bad", (e) => { seen.push(e.seq); if (e.seq === 2) throw new Error("no"); });
  await c.subscriptions.idle(); assert.deepEqual(good, [1, 2, 3, 4]); assert.deepEqual(seen, [1, 2, 2, 2, 3, 4]);
  const note = c.read().at(-1); assert.equal(note.type, "handler.parked"); assert.deepEqual(note.data, { handler: "bad", event: c.read()[1].id, code: "Error" });
  assert.deepEqual(c.subscriptions.state().map((s) => [s.name, s.behind, s.parked]), [["good", 0, 0], ["bad", 0, 1]]); c.close();
});
test("a handler that never answers counts as failed", async () => {
  const c = make({ timeout: 10 }), after = []; c.append(ev(1)); c.append(ev(2));
  c.subscribe("hangs", (e) => e.seq === 1 ? new Promise(() => {}) : void after.push(e.seq)); await c.subscriptions.idle(); assert.deepEqual(after, [2, 3]); c.close();
});
test("a parked event is still there after a restart, and a person has it tried again or settles it", async (t) => {
  const d = mkdtempSync(join(tmpdir(), "engine-")); t.after(() => rmSync(d, { recursive: true, force: true }));
  const me = { kind: "person", id: "national", role: "national" }, file = join(d, "log.db"); let c = make({ file }), broken = true;
  const h = (e) => { if (e.type === "sync.up" && broken) throw new Error("x"); };
  const a = c.append(ev(1)), b = c.append(ev(2)); c.subscribe("h", h); await c.subscriptions.idle(); c.close();
  c = make({ file }); c.subscribe("h", h); assert.equal(c.subscriptions.parked().length, 2);
  assert.deepEqual(await c.subscriptions.resume("h", a.id, "retry", me), { ok: false, code: "Error" }); broken = false;
  assert.deepEqual(await c.subscriptions.resume("h", a.id, "retry", me), { ok: true }); assert.deepEqual(await c.subscriptions.resume("h", b.id, "settle", me), { ok: true });
  assert.equal(await c.subscriptions.resume("h", b.id, "settle", me), null); assert.equal(c.subscriptions.parked().length, 0);
  assert.deepEqual(c.read({ type: "handler.resumed" }).map((e) => e.data.result), ["retried", "settled"]); c.close();
});
test("after a restart it goes on after the last finished event", async (t) => {
  const d = mkdtempSync(join(tmpdir(), "engine-")); t.after(() => rmSync(d, { recursive: true, force: true }));
  const file = join(d, "log.db"); let c = make({ file }), seen = []; c.append(ev(1)); c.append(ev(2));
  c.subscribe("s", (e) => { seen.push(e.seq); }); await c.subscriptions.idle(); c.close();
  c = make({ file }); c.append(ev(3)); c.subscribe("s", (e) => { seen.push(e.seq); }); await c.subscriptions.idle(); assert.deepEqual(seen, [1, 2, 3]); c.close();
});
test("api.mjs works by itself, and on the core it is given", () => {
  append(ev("x")); assert.equal(read().length, 1); const c = use(make()); assert.equal(read().length, 0); append(ev("y")); assert.equal(c.read().length, 1); c.close();
});
test("the clock set back begins a new run, and a restart finds clock and run again", (t) => {
  const d = mkdtempSync(join(tmpdir(), "engine-")); t.after(() => rmSync(d, { recursive: true, force: true }));
  let c = make({ file: join(d, "log.db") }); c.append(ev(1)); c.setClock({ at: "2026-07-20T00:00:00Z" }); assert.equal(c.now().run, 1);
  c.setClock({ at: "2026-07-02T00:00:00Z", speed: 60 }); assert.deepEqual([c.now().run, c.now().speed], [2, 60]); assert.throws(() => c.setClock({ speed: 7 }), { code: "CLOCK" });
  const e = c.append(ev(2)); assert.equal(e.run, 2); assert.deepEqual(c.read({ run: 2 }).map((x) => x.id), [e.id]); assert.equal(c.get(e.id).seq, e.seq); c.close();
  c = make({ file: join(d, "log.db") }); assert.deepEqual([c.now().run, c.now().speed, c.now().at.slice(0, 10)], [2, 60, "2026-07-02"]); c.close();
});
test("a line for some types gets only those, isn't held up by another line, writes nothing for the rest, and goes on after a restart", async (t) => {
  const d = mkdtempSync(join(tmpdir(), "engine-")); t.after(() => rmSync(d, { recursive: true, force: true })); const file = join(d, "log.db"), report = (key) => ({ ...ev(key), type: "report.received", actor: { kind: "person", id: "p", role: "state" }, place: "A/B/C", data: { text: "x" } });
  let c = make({ file }), first = []; const spend = (ms) => { for (const end = performance.now() + ms; performance.now() < end;); };
  c.subscribe("gate", () => { spend(10); }); c.subscribe("gate-first", (e) => { first.push([e.key, performance.now()]); }, { types: ["report.received"] });
  for (let i = 0; i < 300; i++) c.append(ev(i)); const t0 = performance.now(); c.append(report("child")); await new Promise((r) => setTimeout(r, 400));
  assert.equal(first.length, 1); assert.ok(first[0][1] - t0 < 1000, `${first[0][1] - t0} ms`); assert.ok(c.subscriptions.state().find((s) => s.name === "gate").behind > 100, "the other line is still far behind"); assert.equal(c.subscriptions.state().find((s) => s.name === "gate-first").behind, 0);
  const stored = () => c.log.st("SELECT seq FROM positions WHERE name = 'gate-first'").get().seq; const was = stored(); c.append(ev("later")); await new Promise((r) => setTimeout(r, 50)); assert.equal(stored(), was); c.close();
  c = make({ file }); first = []; c.append(report("second")); c.subscribe("gate-first", (e) => { first.push([e.key]); }, { types: ["report.received"] }); await c.subscriptions.idle(); assert.deepEqual(first, [["second"]]); c.close();
});
test("a line for some types: one that throws is tried again and then parked, and the next one follows", async () => {
  const c = make(), seen = []; for (const k of ["x", 1, 2]) c.append(ev(k)); c.append({ ...ev(3), type: "login" }); c.append({ ...ev(4), type: "login" });
  c.subscribe("l", (e) => { seen.push(e.key); if (e.key === "3") throw new Error("no"); }, { types: ["login"] }); await c.subscriptions.idle(); assert.deepEqual(seen, ["3", "3", "3", "4"]); assert.equal(c.subscriptions.state()[0].parked, 1); c.close();
});

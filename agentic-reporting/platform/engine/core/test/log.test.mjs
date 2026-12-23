import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCore } from "../core.mjs";
import { TYPES, hashOf, masked } from "../event.mjs";
import { OWN_STEPS, openLog } from "../log.mjs";

const at = "2026-07-14T09:00:00Z";
export const ev = (key, more = {}) => ({ type: "stock.reported_out", source: "test", key, stand_in: true, actor: { kind: "person", id: "p_1", role: "supervisor" }, place: "Zemebodor/Belepim", ...more });
const quiet = { at, say() {} };
const folder = (t) => { const d = mkdtempSync(join(tmpdir(), "engine-")); t.after(() => rmSync(d, { recursive: true, force: true })); return join(d, "log.db"); };

test("an event gets its place in the chain, and the same key adds nothing", () => {
  const c = createCore(quiet), a = c.append(ev("1")), b = c.append(ev("2", { cause: a.id })), again = c.append(ev("1", { data: { other: 1 } }));
  assert.deepEqual([a.seq, a.depth, a.chain, b.depth, b.chain, b.prev], [1, 0, a.id, 1, a.id, a.hash]);
  assert.equal(b.hash, hashOf(b)); assert.deepEqual(again, a); assert.equal(c.read().length, 2); assert.equal(c.log.verify().ok, true);
  assert.equal(a.trust, "untrusted");
});
test("what doesn't fit is refused", () => {
  const c = createCore(quiet), code = (e) => { try { c.append(e); return "taken"; } catch (x) { return x.code; } };
  assert.equal(code(ev("a", { type: "nonsense" })), "UNKNOWN_TYPE");
  assert.equal(code(ev("b", { seq: 5 })), "FORM"); assert.equal(code(ev("")), "FORM"); assert.equal(code(ev("c", { stand_in: undefined })), "FORM");
  assert.equal(code(ev("d", { data: { text: "x".repeat(1001) } })), "TOO_LONG"); assert.equal(code(ev("e", { data: { a: "x".repeat(17000) } })), "TOO_BIG");
  assert.equal(code(ev("f", { at: "2026-08-01T00:00:00Z" })), "FUTURE"); assert.equal(code(ev("g", { cause: "ev_no" })), "UNKNOWN_CAUSE");
  assert.equal(code(ev("h", { data: { a: [{ phone: 1 }] } })), "PERSONAL"); assert.equal(c.read().length, 0);
  assert.equal(code(ev("i", { at: "2026-07-01T00:00:00Z" })), "taken", "a late event is fine");
});
test("phone numbers are left out of typed text, dates stay", () => {
  assert.equal(masked("call +234 803 123 4567 or a.b@x.org on 2026-07-14, 40 left"), "call [number removed] or [address removed] on 2026-07-14, 40 left");
});
test("reading by place takes what is inside it, not a namesake", () => {
  const c = createCore(quiet); c.append(ev("1")); c.append(ev("2", { place: "Zemebodor/Belepim/X" })); c.append(ev("3", { place: "Zemebodor/Belepimo" })); c.append(ev("4", { place: null }));
  assert.deepEqual(c.read({ place: "Zemebodor/Belepim" }).map((e) => e.key), ["1", "2"]);
  assert.deepEqual(c.read({ latest: true, limit: 1 }).map((e) => e.key), ["4"]);
});
test("the database refuses changes, and a change behind its back is found", (t) => {
  const file = folder(t), c = createCore({ ...quiet, file }); for (let i = 0; i < 5; i++) c.append(ev(String(i)));
  for (const sql of ["UPDATE events SET body = body", "DELETE FROM events", "INSERT OR REPLACE INTO events (seq, body) SELECT 3, body FROM events WHERE seq = 4"]) assert.throws(() => c.log.db.exec(sql), /append-only/);
  c.close();
  const raw = new DatabaseSync(file); raw.exec("DROP TRIGGER events_no_update; UPDATE events SET body = replace(body, 'Belepim', 'Kelodor') WHERE seq = 3"); raw.close();
  const d = createCore({ ...quiet, file }); t.after(() => d.close());
  assert.equal(d.log.verify().seq, 3); assert.equal(d.trustworthy().ok, false); assert.equal(d.read().length, 5); assert.equal(d.append(ev("new")).seq, 6);
});
test("a missing end of the log is found", (t) => {
  const file = folder(t), c = createCore({ ...quiet, file }); for (let i = 0; i < 3; i++) c.append(ev(String(i))); c.close();
  const raw = new DatabaseSync(file); raw.exec("DROP TRIGGER events_no_delete; DELETE FROM events WHERE seq = 3"); raw.close();
  const d = createCore({ ...quiet, file }); assert.match(d.trustworthy().reason, /ends at event 2/); d.close();
});
test("a log that can't be written says so, adds nothing, and recovers", () => {
  const c = createCore(quiet); c.append(ev("1"));
  const pages = c.log.db.prepare("PRAGMA page_count").get().page_count; c.log.db.exec(`PRAGMA max_page_count = ${pages}`); // like a full disk
  let n = 0; assert.throws(() => { for (;;) c.append(ev(`x${n++}`, { data: { a: "y".repeat(9000) } })); }, { code: "LOG_UNAVAILABLE" });
  assert.equal(c.trustworthy().ok, false); const had = c.read().length;
  c.log.db.exec("PRAGMA max_page_count = 100000"); c.append(ev("later")); assert.equal(c.read().length, had + 1); assert.equal(c.trustworthy().ok, true); assert.equal(c.log.verify().ok, true);
});
test("causes: the mark for untrusted is carried on, and an event can belong to several stories", () => {
  const c = createCore(quiet), sys = { trust: "trusted", actor: { kind: "agent", id: "a" } };
  const a = c.append(ev("1")), b = c.append(ev("2", { trust: "trusted" })), a2 = c.append(ev("3", { cause: a.id, ...sys })), b2 = c.append(ev("4", { cause: b.id, ...sys })), both = c.append(ev("5", { causes: [b2.id, a2.id], ...sys }));
  assert.deepEqual([a, b, a2, b2, both].map((e) => e.based_on_untrusted), [false, false, true, false, true]);
  assert.equal(both.cause, b2.id); assert.equal(both.chain, b.id); assert.equal(c.read({ chain: a.id }).at(-1).id, both.id); assert.equal(c.read({ chain: b.id }).length, 3);
  assert.throws(() => c.append(ev("6", sys)), { code: "NO_CAUSE" }); assert.throws(() => c.append(ev("7", { based_on_untrusted: false })), { code: "FORM" });
});
test("a transaction is stored whole or not at all, and is told only afterwards", async () => {
  const c = createCore(quiet), told = []; c.log.onAppend((e) => told.push(e.key));
  assert.throws(() => c.transaction(() => { c.append(ev("1")); throw new Error("changed my mind"); }), /mind/); assert.equal(c.read().length, 0);
  assert.throws(() => c.transaction(async () => {}), /can't wait/);
  assert.equal(c.transaction(() => { c.append(ev("2")); assert.deepEqual(told, []); return c.append(ev("3")).key; }), "3");
  await Promise.resolve(); assert.deepEqual(told, ["2", "3"]); assert.equal(c.log.verify().ok, true);
});
test("only the engine's own steps go on without waiting for the disk; what comes in, is asked, decided or sent waits, and so does every type nobody named", () => {
  const log = openLog(), waits = () => log.db.prepare("PRAGMA synchronous").get().synchronous === 2, add = (type, i) => log.append({ type, source: "test", key: `${type}${i}`, stand_in: true, trust: "trusted", actor: { kind: "system", id: "x" }, at: "2026-07-14T06:00:00Z", data: {}, ...(first && { cause: first.id }) });
  let first = null; first = add("clock.hour", 0);
  for (const type of TYPES) { add(type, 1); assert.equal(waits(), !OWN_STEPS.has(type), type); }
  assert.deepEqual([...OWN_STEPS].filter((t) => /report|reply|started|done|asked|approved|declined|settled|unsure|mode|taken|limit/.test(t)), []);
  add("rule.matched", 2); log.transaction(() => { add("rule.matched", 3); add("action.started", 3); }); assert.equal(waits(), true, "several in one step wait"); log.close();
});

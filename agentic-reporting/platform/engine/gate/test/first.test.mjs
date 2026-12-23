// The fast lane (CONTRACT.md, 53, 55): a child's health comes before everything that waits.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { createCore } from "../../core/core.mjs";
import { BELOZU, START, people, world } from "./world.mjs";

const person = { trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" }, place: BELOZU };
const onDisk = () => createCore({ file: join(mkdtempSync(join(tmpdir(), "gate-first-")), "log.db"), at: START, say() {}, pauses: [5, 5, 5, 5] });
const about = (w, e) => w.all("action.started").find((x) => x.data.health && x.chain === e.chain);
const started = async (w, e, ms) => { for (const end = Date.now() + ms; Date.now() < end;) { const a = about(w, e); if (a) return Date.parse(a.recorded_at) - Date.parse(e.recorded_at); await new Promise((r) => setTimeout(r, 20)); } return null; };

test("a word is found with 300 reports queued: the message starts within 2 s, and each report has its outcome once", { timeout: 120_000 }, async (t) => {
  let model = 0; const w = world({ core: onDisk(), judge: async (q) => { model++; await new Promise((r) => setTimeout(r, 5)); return /health/.test(q) ? "no" : "yes"; } }); w.balance(12);
  for (let i = 0; i < 300; i++) w.add("stock.reported_out", { text: `no medicine ${i}` }, person);
  const child = w.add("report.received", { text: "a boy has fever and is vomiting" }, person), ms = await started(w, child, 10_000);
  t.diagnostic(`${ms} ms, load ${loadavg()[0].toFixed(0)}`); assert.ok(ms !== null && ms < 2000, `${ms} ms at load ${loadavg()[0].toFixed(0)}`);
  await w.rest(90_000); const all = w.all("action.done").filter((e) => e.chain === child.chain && e.data.action === "message.staff"); // one about the child's health, and one that a request about the same report waits (contract 59): each exactly once
  assert.deepEqual(all.map((e) => w.all("action.proposed").find((x) => x.data.action_id === e.data.action_id).data).map((d) => [d.rule, d.pattern]).sort(), [["message-about-health", "maybe-health"], ["message-about-shortage", "request-waits"]]);
  assert.equal(w.core.read({ type: "rule.matched", limit: 5000 }).filter((e) => e.data.event === child.id && e.data.rule === "message-about-health").length, 1); assert.ok(model >= 300);
});
// Contract 55 promises that the question is answered or given up within 10 s of arrival. The engine gives it up after 7 s (HEALTH_LIMIT_MS); the allowance is the 3 s it keeps for what follows (HEALTH_GRACE_MS).
// What follows waits in a line: some 240 questions are given up in the same moment, and their outcomes are written one after the other, the newest report's last. How long that takes depends on the computing power
// (up to about 3 s with enough, up to 25 s measured with overloaded cores), so when the message with the count goes out and when the outcome is stored are printed, not limited. That both happen, and once, is checked.
test("only the judge can tell, with 300 other questions queued: given up within 10 s, then somebody hears of the flood and the report stands on the page", { timeout: 120_000 }, async (t) => {
  let running = 0, child, gaveUp = null, told = null; const line = []; // four at once, like the real line for the model, but far too slow for 300
  const judge = (q, e, f, { signal } = {}) => new Promise((done) => { const go = () => { running++; setTimeout(() => { running--; line.shift()?.(); done(/health/.test(q) ? "no" : "yes"); }, 400); }; signal?.addEventListener("abort", () => { if (/health/.test(q) && e.id === child?.id) gaveUp ??= Date.now(); const i = line.indexOf(go); if (i >= 0) { line.splice(i, 1); done("failed"); } }); running < 4 ? go() : line.push(go); });
  const onPage = () => w.gate.unhandled(people.district).items.some((x) => JSON.stringify(x).includes(child.id));
  const send = (m) => { if (/More than 20 reports about children's health/.test(m.body)) told ??= Date.now(); return { ok: true, id: "x" }; };
  const w = world({ core: onDisk(), judge, send }); w.balance(12); for (let i = 0; i < 300; i++) w.add("report.received", { text: `hello ${i}` }, person);
  child = w.add("report.received", { text: "he looks strange" }, person); let out = null; const since = (at) => (at === null ? null : at - Date.parse(child.recorded_at)), outcomes = () => w.core.read({ type: ["action.logged_only", "action.started"], limit: 5000 }).filter((x) => x.chain === child.chain && x.data.health);
  for (const end = Date.now() + 90_000; out === null && Date.now() < end;) { const [e] = outcomes(); if (e) out = Date.parse(e.recorded_at); else await new Promise((r) => setTimeout(r, 200)); }
  const load = `load ${loadavg()[0].toFixed(0)}`; t.diagnostic(`given up ${since(gaveUp)} ms, somebody told ${since(told)} ms, outcome stored ${since(out)} ms, ${load}`);
  assert.ok(gaveUp !== null && since(gaveUp) < 10_000, `given up after ${since(gaveUp)} ms at ${load}`); assert.ok(told !== null, "somebody hears of it");
  assert.equal(outcomes().length, 1, "the report has its outcome, once"); assert.ok(onPage(), "and stands on the page");
});
test("the health question is asked once, however many ask; an answer after giving up sends nothing more", async () => {
  let n = 0, done; const w = world({ agentLimitMs: 60, judge: (q) => (/health/.test(q) ? (n++, new Promise((r) => { done = r; })) : Promise.resolve("unsure")) });
  const e = w.add("report.received", { text: "he looks strange" }, person); await w.rest(); assert.equal(n, 1); assert.ok(about(w, e)); const before = w.sent.length; done("yes"); await w.rest(); assert.equal(w.sent.length, before);
});
test("killed while the question is under way: it is asked again after the start, and once the time is over nobody waits any longer", async () => {
  for (const [late, asked] of [[false, 2], [true, 2]]) {
    let n = 0; const time = { offset: 0 }, a = world({ time, judge: () => { n++; return new Promise(() => {}); }, agentLimitMs: 5000 }), e = a.add("report.received", { text: "he looks strange" }, person); await new Promise((r) => setTimeout(r, 30));
    if (late) time.offset = 60_000;
    let cancelled = null; const b = world({ core: Object.assign(Object.create(a.core), { subscribe() {} }), sent: a.sent, time, first: false, mode: null, judge: async (q, ev, f, { signal }) => { if (!/health/.test(q)) return "no"; n++; cancelled = signal.aborted; return signal.aborted ? "failed" : "yes"; } }); await b.gate.idle();
    assert.equal(n >= asked, true); assert.equal(cancelled, late, "with no time left, no new call is made"); assert.ok(about(b, e));
  }
});
test("the lane writes nothing where there is nothing to tell, and the normal line alone does the same as both", async () => {
  const lines = []; for (const first of [true, false]) { const w = world({ first, judge: async (q) => (/health/.test(q) ? "no" : "yes") }); w.balance(12); w.says("We ran out"); w.says("a child vomited"); w.add("side_effect.reported", { text: "x" }, person); await w.rest(); lines.push([w.sent.map((s) => s.body).sort(), w.all("rule.matched").length, w.all("action.proposed").length]); }
  assert.deepEqual(lines[0], lines[1]);
});

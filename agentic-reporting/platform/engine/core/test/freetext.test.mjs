// What counts as a person's free text, whatever the type and the way it came in (CONTRACT.md, 58).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { FREE_TEXT, createCore, freeText } from "../api.mjs";
import { loadFeed } from "../feed/file.mjs";

const event = (type, data, more = {}) => ({ type, source: "hcm", key: "k", stand_in: true, trust: "trusted", actor: { kind: "system", id: "feeder" }, place: "A/B/C", data, ...more });
test("our own data has no free text in it: no question and no 'Not looked at yet' for a count", (t) => {
  const files = [[new URL("../feed/sample.jsonl", import.meta.url).pathname], [new URL("../../state/prepared-3.jsonl", import.meta.url).pathname], [new URL("../../state/prepared-3.jsonl", import.meta.url).pathname, "pluarambo-silent"]].filter(([f]) => existsSync(f)); // the prepared data isn't in git
  for (const [file, scenario] of files) { const { events } = loadFeed(file, scenario); assert.ok(events.length > 1000); assert.deepEqual(events.filter((e) => freeText({ ...e, source: "feeder" }) !== null).slice(0, 3), []); t.diagnostic(`${events.length} events, ${scenario ?? file.split("/").at(-1)}`); }
});
test("found in every type, in nested fields and unknown ones, whoever delivers it", () => {
  for (const type of [...FREE_TEXT, "visit.recorded_batch", "stock.received", "sync.up", "login"]) assert.equal(freeText(event(type, { count: 3, text: "a boy is ill" })), "a boy is ill", type);
  assert.equal(freeText(event("visit.recorded_batch", { count: 3, extra: { notes: ["fine", { more: "a girl vomits" }] } })), "fine\na girl vomits"); assert.equal(freeText(event("stock.level", { value: 2, remark: "vomiting" })), "vomiting", "one word in a field we don't know");
  assert.equal(freeText(event("stock.level", { item: "a boy has fever since this morning", value: 2, unit: "doses" })), "a boy has fever since this morning", "a sentence in a known field");
  assert.equal(freeText(event("stock.level", { item: "SPAQ 3-11", value: 2, unit: "doses" })), null); assert.equal(freeText(event("stock.level", { item: "बच्चा बहुत बीमार है", value: 2 })), "बच्चा बहुत बीमार है"); assert.equal(freeText(event("sync.up", { count: 2, first_today: 1, text: "  " })), null); assert.equal(freeText(event("sync.up", {})), null);
});
test("a reply: only what was typed, not what Core writes beside it; elsewhere the same fields count", () => {
  const data = { text: "it arrived", action_id: "act_1", by: { role: "district", role_label: "District data officer", place: "A/B" } };
  assert.equal(freeText(event("reply.received", data, { source: "capture" })), "it arrived"); assert.match(freeText(event("reply.received", data)), /District data officer/); assert.equal(freeText(event("report.received", { channel: "sms", text: "hello" }, { source: "capture" })), "hello");
});
test("a proposal by hand: only what was typed, not who proposed it; elsewhere the same field counts, and so does anything else in it", () => {
  const data = { text: "please send more", proposed_by: { role: "district", role_label: "District data officer", place: "A/B" } }, hand = { source: "by-hand" };
  assert.equal(freeText(event("proposal.made", data, hand)), "please send more"); assert.equal(freeText(event("proposal.made", { ...data, note: "a boy is ill" }, hand)), "please send more\na boy is ill");
  assert.match(freeText(event("proposal.made", data)), /District data officer/); assert.match(freeText(event("report.received", data, hand)), /District data officer/);
});
test("the engine's own events never count, but what follows from free text is marked, also when it came as trusted", () => {
  for (const source of ["core", "gate", "agents"]) assert.equal(freeText(event("rule.matched", { reason: "a boy is ill" }, { source })), null);
  const c = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), note = c.append({ ...event("visit.recorded_batch", { count: 3, note: "a boy is ill" }), key: "n" }), plain = c.append({ ...event("visit.recorded_batch", { count: 3 }), key: "p" });
  const after = (cause) => c.append({ type: "rule.matched", source: "gate", key: `m${cause.key}`, stand_in: false, trust: "trusted", actor: { kind: "rule", id: "r" }, cause: cause.id, data: {} }); const first = after(note);
  assert.equal(first.based_on_untrusted, true); assert.equal(after(plain).based_on_untrusted, false); assert.equal(c.append({ type: "action.proposed", source: "gate", key: "x", stand_in: false, trust: "trusted", actor: { kind: "rule", id: "r" }, cause: first.id, data: {} }).based_on_untrusted, true, "and what follows from that"); c.close();
});
test("a line that wants only free text gets exactly that, of any type, and goes on after more has come", async () => {
  const c = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), got = []; let n = 0; const add = (type, data) => c.append({ ...event(type, data), key: `k${n++}` });
  for (let i = 0; i < 450; i++) add("sync.up", { count: 1 }); add("visit.recorded_batch", { count: 1, note: "first" }); c.subscribe("gate-first", (e) => { got.push(freeText(e)); }, { wants: (e) => freeText(e) !== null }); await c.subscriptions.idle();
  add("login", { count: 1 }); add("report.received", { text: "second" }); add("login", { count: 1 }); await c.subscriptions.idle(); assert.deepEqual(got, ["first", "second"]); assert.equal(c.subscriptions.state()[0].behind, 0); c.close();
});

// Whoever is responsible writes something unclear: the next boss up gets a message, once in each story (CONTRACT.md, 57). The medicine story sends what it always sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { people, world } from "./world.mjs";

const D = "district@Zemebodor/Belepim", S = "state@Zemebodor", W = "warehouse@Zemebodor/Belepim", BODY = "A message from Belozu may be about somebody's health. Please read it now in Campaign live.";
const by = (id) => ({ trust: "untrusted", actor: { kind: "person", id, role: id } }), unsure = async (q) => (/health/.test(q) ? "unsure" : "yes"), toState = (w) => w.sent.filter((m) => m.to === S), RULES = ["../rules", "../rules-demo"].map((d) => join(import.meta.dirname, d));

test("the district officer writes something unclear: the state manager gets one message, and it stands on their page", async () => {
  for (const rulesDir of RULES) for (const judge of [unsure, async (q) => (/health/.test(q) ? "failed" : "yes")]) {
    const w = world({ judge, rulesDir }), e = w.add("report.received", { text: "He looks strange" }, by("district")); await w.rest();
    assert.deepEqual(toState(w).map((m) => m.body), [BODY]); assert.deepEqual(w.gate.unhandled(people.state).items.map((x) => [x.event.id, x.why]), [[e.id, "unclear"]]); assert.equal(w.gate.unhandled(people.district).items.length, 0); assert.doesNotMatch(JSON.stringify(w.sent), /strange/);
  }
});
test("one for each story and person; another story has its own, and one that failed doesn't count", async () => {
  const w = world({ judge: unsure }), first = w.add("refusal.reported", { text: "They look strange" }, by("district")); await w.rest(); assert.equal(toState(w).filter((m) => m.body === BODY).length, 1);
  const cause = first.id; for (let i = 0; i < 3; i++) w.add("visit.recorded_batch", { text: `Still strange ${i}` }, { ...by("district"), cause }); await w.rest();
  assert.ok(w.all("visit.recorded_batch").every((e) => e.chain === first.chain)); assert.equal(toState(w).filter((m) => m.body === BODY).length, 1); assert.equal(w.gate.unhandled(people.state).items.length, 4, "all of them stand on the page");
  w.add("refusal.reported", { text: "Others look strange" }, by("district")); await w.rest(); assert.equal(toState(w).filter((m) => m.body === BODY).length, 2);
  let ok = false; const v = world({ judge: unsure, send: () => ({ ok }) }), one = v.add("report.received", { text: "He looks strange" }, by("district")); await v.rest(); ok = true; v.add("visit.recorded_batch", { text: "still strange" }, { ...by("district"), cause: one.id }); await v.rest(); assert.equal(toState(v).filter((m) => m.body === BODY).length, 2);
});
test("a clear sign in the same story still goes to the state manager, and 25 unclear stories don't hold it back", async () => {
  const w = world({ judge: unsure }); let last; for (let i = 0; i < 25; i++) last = w.add("visit.recorded_batch", { text: `Something is strange ${i}` }, by("district")); await w.rest(); assert.equal(toState(w).filter((m) => m.body === BODY).length, 20);
  w.add("visit.recorded_batch", { text: "a child vomited" }, { ...by("district"), cause: last.id }); await w.rest(); assert.equal(toState(w).filter((m) => m.body === BODY).length, 21);
});
test("a restart sends nothing twice; stopped or only writing down sends nothing; a supervisor's unclear message goes to the district as before", async () => {
  const w = world({ judge: unsure }); w.add("report.received", { text: "He looks strange" }, by("district")); await w.rest(); const n = w.sent.length, next = world({ core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null, judge: unsure }); next.gate.tick(); await next.rest(); assert.equal(w.sent.length, n);
  for (const mode of ["stopped", "log_only"]) { const v = world({ judge: unsure, mode }); v.add("report.received", { text: "He looks strange" }, by("district")); await v.rest(); assert.equal(v.sent.length, 0, mode); assert.equal(v.gate.unhandled(people.state).items.length, 1, mode); }
  const v = world({ judge: unsure }); v.add("refusal.reported", { text: "They look strange" }, by("supervisor")); await v.rest(); assert.ok(v.sent.length); assert.equal(toState(v).length, 0);
});
test("the medicine story as on stage: one email to the district officer, one message to the warehouse after the yes, nothing to the state", async () => {
  for (const rulesDir of RULES) {
    const mail = [], email = { stand_in: false, test_inbox: true, check() {}, async send(m) { mail.push(m); return { ok: true, id: "m" }; } }, w = world({ rulesDir, email, judge: async (q) => (/health/.test(q) ? "no" : "yes") });
    w.balance(1468); w.add("report.received", { text: "SPAQ is finished here", channel: "sms" }, by("supervisor")); await w.rest(); assert.equal(w.yes(w.request()).type, "action.approved"); await w.rest();
    assert.deepEqual(mail.map((m) => m.to), [D]); assert.deepEqual(w.sent.map((m) => m.to), [D, W]); assert.equal(w.gate.unhandled(people.state).items.length, 0);
  }
});

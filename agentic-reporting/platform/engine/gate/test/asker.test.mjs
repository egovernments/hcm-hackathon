// Whoever asks by hand has the answer on their own list until they have seen it, whoever else reads it and whatever is judged about it (CONTRACT.md, 57).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn } from "../../agents/standin.mjs";
import { BELOZU, people, world } from "./world.mjs";

const RULES = ["../rules", "../rules-demo"].map((d) => join(import.meta.dirname, d)), ODD = "I do not like how he looks", CLEAR = "the child is vomiting now";
const prepared = standIn(), judge = async (question, event) => (await prepared.ask({ purpose: "judge", input: { question, event, facts: {}, outside: JSON.stringify(event.data.text) } })).json.answer;
const claims = (id, role, area) => ({ id, claims: { tenant: "HCMDEMO", preferred_username: id, realm_access: { roles: [role] }, areas: [area], campaigns: ["*"] } });
const ALL = { ...people, analyst: claims("analyst", "analyst", "Zemebodor") }, by = (id) => ({ place: BELOZU, trust: "untrusted", actor: { kind: "person", id, role: id } });
const entry = (w, who, e, person = ALL[who]) => w.gate.unhandled(person).items.filter((x) => x.event.id === e.id).map((x) => [x.why, x.health]), seen = (w, who, e) => w.gate.markSeen({ id: e.id, who: ALL[who] });
let n = 0;
/** Somebody asks the ward supervisor, in the story of `about` if there is one. */
async function ask(w, who, about) {
  const r = w.gate.proposeByHand(ALL[who], { action: "message.staff", place: BELOZU, to: { role: "supervisor", place: BELOZU }, text: "How is he now?", key: `ask-${n++}-key`, ...(about && { chain: about.chain }) }, { campaign: "SMC 2026" }); await w.rest();
  const told = w.all("action.done").find((e) => e.data.action_id === r.action_id); assert.ok(told, `${who}'s message went out`); return told;
}
async function answer(w, told, text = ODD, who = "supervisor") { const e = w.add("reply.received", { text, action_id: told.data.action_id, asked: told.data.to.role === who }, { ...by(who), cause: told.id }); await w.rest(); return e; }

test("somebody else's Seen doesn't take the answer from whoever asked, nor theirs from anybody else; each mark is stored once and says that it was only read", async () => {
  for (const rulesDir of RULES) for (const first of ["state", "district"]) {
    const w = world({ rulesDir, judge }), e = await answer(w, await ask(w, "district")), second = first === "state" ? "district" : "state"; assert.deepEqual([entry(w, "district", e), entry(w, "state", e)], [[["unclear", undefined]], [["unclear", undefined]]]);
    const mark = seen(w, first, e); assert.deepEqual([entry(w, first, e), entry(w, second, e)], [[], [["unclear", undefined]]], first); assert.equal(mark.data.read_only, true); assert.equal(seen(w, first, e).id, mark.id);
    const next = world({ rulesDir, judge, core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null }); assert.equal(entry(next, second, e).length, 1, "after a restart");
    assert.ok(seen(w, second, e)); assert.deepEqual(entry(w, second, e), []); assert.equal(w.all("report.seen").length, 2);
  }
});
test("an answer about the first report doesn't take away the answer to another question in the same story", async () => {
  const w = world({ judge }), report = w.add("report.received", { text: "He looks strange" }, by("supervisor")); await w.rest(); const told = w.all("action.done").find((e) => e.data.health);
  const e = await answer(w, await ask(w, "district", report)); assert.equal(e.chain, report.chain); await answer(w, told, "I am on my way", "district"); assert.deepEqual(entry(w, "district", e), [["unclear", undefined]]);
  const v = world({ judge }), own = v.add("report.received", { text: "He looks strange" }, by("district")); await v.rest(); const asked = v.all("action.done").find((x) => x.data.health), later = v.add("visit.recorded_batch", { text: "She looks strange, too" }, { ...by("district"), cause: own.id }); await v.rest();
  await answer(v, asked, "OK", "state"); assert.deepEqual([entry(v, "state", own), entry(v, "state", later)], [[], [["unclear", true]]], "only the report the message was about");
});
test("national and the analyst have the answer to their own question, too, whatever the judge says; nobody gets their own answer, and no message goes out", async () => {
  for (const said of ["unsure", "no", "failed"]) for (const who of ["national", "analyst", "state", "district"]) {
    const w = world({ judge: async (q, e) => (e.type === "reply.received" && /health/.test(q) ? said : judge(q, e)) }), told = await ask(w, who), before = w.sent.length, e = await answer(w, told); assert.equal(w.sent.length, before, `${who}, ${said}`);
    assert.deepEqual(entry(w, who, e), [[said === "no" ? "answer" : "unclear", undefined]], `${who}, ${said}`); assert.deepEqual(entry(w, "supervisor", e), []);
    if (who !== "national") assert.deepEqual(entry(w, "national", e), [], "only whoever asked");
    const mark = seen(w, who, e); assert.equal(mark.data.read_only, true); assert.deepEqual(entry(w, who, e), []); if (said !== "no" && who !== "district") assert.equal(entry(w, "district", e).length, 1, "still with the person responsible");
  }
  const w = world({ judge }), told = await ask(w, "district"), own = await answer(w, told, ODD, "district"); assert.deepEqual(entry(w, "district", own), []); assert.equal(entry(w, "state", own).length, 1);
});
test("whoever asked and has lost the place, the role or the campaign gets nothing and can't mark it; nor does an unknown account, a colleague or anybody else", async () => {
  for (const who of ["analyst", "national"]) {
    const w = world({ judge }), e = await answer(w, await ask(w, who)), role = who; assert.equal(entry(w, who, e).length, 1);
    const as = (more) => ({ id: who, claims: { ...ALL[who].claims, ...more } }), others = { place: as({ realm_access: { roles: ["analyst"] }, areas: ["Kelerizu"] }), role: as({ realm_access: { roles: [] } }), campaign: as({ campaigns: [] }), unknown: { id: who, claims: {} }, colleague: { ...ALL[who], id: "colleague", claims: { ...ALL[who].claims, preferred_username: "colleague" } } };
    for (const [name, x] of Object.entries(others)) { assert.deepEqual(entry(w, who, e, x), [], `${role}, ${name}`); assert.equal(w.gate.markSeen({ id: e.id, who: x }), null, name); }
    assert.equal(w.gate.markSeen({ id: e.id, who: people.other }), null); assert.equal(w.all("report.seen").length, 0); assert.equal(entry(w, who, e).length, 1); assert.equal(entry(w, "district", e).length, 1);
  }
});
test("with rules that can't be read, whoever asked gets nothing", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "gate-asker-")), "policy.yaml"); copyFileSync(join(import.meta.dirname, "../../../access/policy.yaml"), file); assert.ok(realpathSync(file).startsWith(realpathSync(tmpdir()))); chmodSync(file, 0o600);
  const w = world({ judge, policyFile: file }), e = await answer(w, await ask(w, "national")); assert.equal(entry(w, "national", e).length, 1); const next = world({ judge, policyFile: file, core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null }); assert.equal(entry(next, "national", e).length, 1);
  writeFileSync(file, "roles: ["); const broken = () => { try { return entry(next, "national", e); } catch { return []; } }; for (let i = 0; i < 3 && broken().length; i++) await new Promise((r) => setTimeout(r, 1100)); assert.deepEqual(broken(), []);
});
test("a question about somebody's health stays on the list after a Seen on an answer, also after a restart", async () => {
  const w = world({ judge }), own = w.add("report.received", { text: "He looks strange" }, by("district")); await w.rest(); const e = await answer(w, await ask(w, "state", own)); assert.equal(e.chain, own.chain); assert.ok(seen(w, "state", e).data.read_only);
  for (const x of [w, world({ judge, core: Object.assign(Object.create(w.core), { subscribe() {} }), sent: w.sent, mode: null })]) { assert.deepEqual(entry(x, "state", e), []); assert.deepEqual(entry(x, "state", own), [["unclear", true]]); }
});
test("a clear sign in the answer goes out at once; if its message fails, the mark for health stays, and Seen on it is no mere reading", async () => {
  const w = world({ judge }), e = await answer(w, await ask(w, "district"), CLEAR); assert.ok(w.all("action.done").some((x) => x.data.health && x.data.to.role === "district")); assert.deepEqual(entry(w, "district", e), [["answer", undefined]]);
  let ok = true; const v = world({ judge, send: () => ({ ok }) }), told = await ask(v, "district"); ok = false; const lost = await answer(v, told, CLEAR); assert.deepEqual(entry(v, "district", lost), [["nobody", true]]); assert.equal(seen(v, "district", lost).data.read_only, undefined);
});
test("Seen on an ordinary report is as before: one for everybody, without the mark; an answer to the engine's own message stays with the same people", async () => {
  const w = world({ judge }), report = w.add("report.received", { text: "He looks strange" }, by("district")); await w.rest(); const mark = seen(w, "state", report); assert.equal(mark.data.read_only, undefined); assert.equal(mark.key, `seen:${report.id}`); assert.equal(seen(w, "state", report).id, mark.id);
  const v = world({ judge }), r = v.add("report.received", { text: "He looks strange" }, by("supervisor")); await v.rest(); const e = await answer(v, v.all("action.done").find((x) => x.data.health), ODD, "district"); assert.deepEqual([entry(v, "district", e), entry(v, "state", e), entry(v, "national", e)], [[], [["unclear", undefined]], []]); assert.equal(e.chain, r.chain);
});
test("an answer to the engine's own message that two people should read: each has a Seen of their own, and no later answer takes it away", async () => {
  const w = world({ judge }); w.add("report.received", { text: "He looks strange" }, by("supervisor")); await w.rest(); const told = w.all("action.done").find((x) => x.data.health), e = await answer(w, told); await answer(w, told, "I am on my way", "district");
  assert.deepEqual([entry(w, "district", e).length, entry(w, "state", e).length], [1, 1]); assert.ok(seen(w, "state", e)); assert.deepEqual([entry(w, "district", e).length, entry(w, "state", e).length], [1, 0]); assert.ok(seen(w, "district", e)); assert.equal(entry(w, "district", e).length, 0);
});

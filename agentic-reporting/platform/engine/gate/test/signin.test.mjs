// People who really signed in: the id is "<tenant>:<sub>", role and place come from the claims alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAgent } from "../rights.mjs";
import { BELOZU, world } from "./world.mjs";

const signedIn = (sub, name, role, area, more = {}) => ({ id: `HCMDEMO:${sub}`, role, place: area === "*" ? null : area, access: {},
  claims: { tenant: "HCMDEMO", sub, preferred_username: name, realm_access: { roles: [role, "offline_access", "default-roles-hcm"] }, areas: [area], campaigns: ["*"], ...more } });
const ID = (n) => `0b9d6c1e-7a52-4f0e-9d53-00000000000${n}`, DISTRICT = "Zemebodor/Belepim";
const officer = signedIn(ID(1), "amara", "district", DISTRICT), colleague = signedIn(ID(2), "bola", "district", DISTRICT), above = signedIn(ID(3), "chidi", "state", "Zemebodor");
const elsewhere = signedIn(ID(4), "dayo", "district", "Zemebodor/Kelodor"), top = signedIn(ID(5), "efe", "national", "*"), ward = signedIn(ID(6), "femi", "supervisor", BELOZU);
const by = (who) => ({ trust: "untrusted", actor: { kind: "person", id: who.id, role: who.role }, place: who.place });
const code = (e) => { assert.equal(e.type, "answer.refused"); return e.data.code; };
const noId = (w, ...shown) => { for (const x of [...w.sent, ...shown]) assert.doesNotMatch(JSON.stringify(x), /HCMDEMO:|0b9d6c1e/); };

test("signed in: a request is answered by the right person, never by whoever started it, whatever they are called", async () => {
  const w = world(); w.balance(12); w.says("ran out", by(ward)); await w.rest(); const r = w.request(officer); assert.equal(r.can_answer, true);
  assert.equal(code(w.yes(r, elsewhere)), "area"); assert.equal(code(w.yes(r, above)), "role"); assert.equal(code(w.yes(r, signedIn(ID(7), "gate", "district", DISTRICT, { tenant: "OTHER" }))), "role");
  const yes = w.yes(r, officer); assert.equal(yes.type, "action.approved"); assert.equal(yes.actor.id, officer.id); assert.equal(w.yes(r, officer).id, yes.id, "twice is once"); assert.equal(code(w.yes(r, colleague)), "answered"); await w.rest(); noId(w, r, w.gate.waiting(officer));
  const v = world(); v.balance(12); v.says("ran out", by(officer)); await v.rest(); const own = v.request(officer);
  assert.equal(own.can_answer, false); assert.equal(code(v.yes(own, officer)), "own"); assert.equal(code(v.yes(own, { ...officer, claims: { ...officer.claims, preferred_username: "renamed" } })), "own", "a new user name changes nothing");
  assert.equal(v.yes(own, signedIn(ID(8), "amara", "district", DISTRICT)).type, "action.approved", "the same user name, given to somebody else, is somebody else"); noId(v, own);
});
test("signed in: I'm looking after this, for one person at a time", async () => {
  const w = world(), e = w.add("report.received", { text: "a child vomited" }, by(ward)); await w.rest();
  const mine = w.gate.care(e.chain, officer); assert.equal(w.all("report.taken")[0].actor.id, officer.id); assert.deepEqual(w.gate.care(e.chain, officer), mine);
  let taken; try { taken = w.gate.care(e.chain, colleague); } catch (x) { taken = x; } assert.ok(taken.code === "taken" || taken.error === "taken"); assert.equal(w.all("report.taken").length, 1); w.gate.care(e.chain, colleague, { instead: true }); assert.equal(w.all("report.taken").length, 2); noId(w, mine, { by: taken.by, at: taken.at });
});
test("signed in: what isn't clear stands with the right person, and only they mark it as seen", async () => {
  const w = world({ judge: async () => "unsure" }), e = w.add("report.received", { text: "he looks strange" }, by(officer)); await w.rest(); const has = (who) => w.gate.unhandled(who).items.map((x) => x.event.id);
  assert.deepEqual([officer, elsewhere, above].map(has), [[], [], [e.id]]); assert.equal(w.gate.markSeen({ id: e.id, who: officer }), null); assert.equal(w.gate.markSeen({ id: e.id, who: above }).actor.id, above.id); assert.deepEqual(has(above), []);
  noId(w, w.all("report.seen")[0].data);
});
test("signed in: the mode is changed by those who may, and an agent's account is no person", async () => {
  const w = world(); for (const who of [officer, ward]) assert.throws(() => w.gate.setMode("stopped", who), { code: "ROLE" });
  const e = w.gate.setMode("stopped", top); assert.equal(e.actor.id, top.id); noId(w, e.data); assert.equal(w.gate.mode(), "stopped");
  const agent = signedIn(ID(9), "engine.stock-belepim", "national", "*"); assert.equal(isAgent(agent), true); assert.equal(isAgent(top), false); assert.throws(() => w.gate.setMode("normal", agent), { code: "ROLE" });
});

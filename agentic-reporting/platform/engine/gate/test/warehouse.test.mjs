// The officer in charge has the warehouse asked: in the desk's call to them, and in their own call. Always their clear yes, never the desk's.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as core from "../../core/api.mjs";
import * as gate from "../api.mjs";
import { DISTRICT, SHORT, engine } from "./calls-world.mjs";
import { BELOZU, PLUARAMBO, TRIAVIZU, people } from "./world.mjs";

const W = gate.warehouse, at = { campaign: "SMC 2026" }, claims = (id, role, area, tenant = "HCMDEMO") => ({ id, claims: { tenant, preferred_username: id, realm_access: { roles: [role] }, areas: [area], campaigns: ["*"] } });
const requests = (e, type = "action.asked") => e.of("stock.request", type), length = (e) => e.c.log.last().seq;
const refused = (work, code) => assert.throws(work, (x) => { assert.equal(x.code, code, x.message); return true; });
let n = 0;
/** What the page does: check, speak the question, and after a clear yes the real thing. */
const ask = (who, body) => { const c = W.check(who, body); return { c, ...W.ask(who, { ...body, key: `key-${++n}-0000`, by: "voice", contents_hash: c.contents_hash }, at) }; };
/** The planned scene up to the officer's yes. */
async function shown(t) { const e = await engine(t); await e.two(); const [call] = e.ringing(); e.act(call.id, { do: "picked_up", key: "window-one" }); const a = e.act(call.id, { do: "answered", answer: "yes", by: "voice", contents_hash: call.step.contents_hash }); await e.rest(); return { e, call, a }; }

test("the planned scene is word for word what it was: the agent's own request, the question and the answer", async (t) => {
  const { e, call, a } = await shown(t);
  assert.equal(call.text, "This is the campaign desk with a report for Belepim. Two supervisors have called. In Belozu, medicine is running out. In Triavizu, families are refusing. Shall I ask the warehouse for more medicine for Belozu?");
  assert.equal(a.say, "Thank you. I'm asking the warehouse for more medicine for Belozu now. Goodbye."); assert.equal(call.step.again, undefined);
  assert.deepEqual([requests(e).length, requests(e, "action.done").length, core.read({ type: "warehouse.wanted" }).length], [1, 1, 0]); assert.equal(requests(e)[0].data.by.kind, "agent");
});

test("already asked: the next call says how long ago and offers it again; without a clear yes nothing is even proposed", async (t) => {
  const { e } = await shown(t); await e.wait(5 * 60);
  e.says("anna", SHORT, "shortage"); e.says("ben", "The families here refuse", "refusal", { event: { place: TRIAVIZU } }); await e.rest(); await e.wait(21);
  const [call] = e.ringing(); assert.match(call.text, /The warehouse was asked for Belozu five minutes ago\. Shall I ask again\?$/); assert.equal(call.step.again, true); assert.equal(requests(e).length, 1, "the question alone asks nobody");
  e.act(call.id, { do: "picked_up", key: "window-one" });
  assert.throws(() => e.act(call.id, { do: "answered", answer: "yes", by: "voice", contents_hash: "something else" }), (x) => x.status === 409); assert.equal(requests(e).length, 1);
  const a = e.act(call.id, { do: "answered", answer: "yes", by: "voice", contents_hash: call.step.contents_hash }); await e.rest();
  assert.equal(a.say, "Thank you. I'm asking the warehouse for more medicine for Belozu now. The message is simulated. Goodbye."); assert.equal(a.call.step, null);
  const [first, second, ...more] = requests(e); assert.equal(more.length, 0); assert.equal(second.data.repeat, true); assert.equal(second.data.repeat_of, first.data.action_id); assert.equal(first.data.repeat, undefined);
  assert.match(second.data.text, /^Belozu still needs medicine\. You were asked before; this is a new request\./); assert.equal(second.data.connector, "sms"); assert.equal(second.data.stand_in_connector, true);
  assert.equal(requests(e, "action.approved")[1].actor.id, "district"); assert.equal(requests(e, "action.done").length, 2);
  e.act(call.id, { do: "answered", answer: "yes", by: "voice", contents_hash: call.step.contents_hash }); await e.rest(); assert.equal(requests(e).length, 2, "the same answer again is one request");
});

test("a no to asking again leaves nothing behind, and the desk confirms it", async (t) => {
  const { e } = await shown(t); await e.wait(5 * 60); e.says("anna", SHORT, "shortage"); e.says("ben", "The families here refuse", "refusal", { event: { place: TRIAVIZU } }); await e.rest(); await e.wait(21);
  const [call] = e.ringing(); e.act(call.id, { do: "picked_up", key: "window-one" }); const a = e.act(call.id, { do: "answered", answer: "no", by: "button" }); await e.rest();
  assert.match(a.say, /I won't ask the warehouse/); assert.equal(requests(e).length, 1); assert.equal(gate.waiting(people.district).items.length, 0);
});

test("the officer's own call: with somebody else's report their yes is enough, and the message has only the fixed sentence, medicine and amount", async (t) => {
  const { e } = await shown(t); await e.wait(60);
  refused(() => W.ask(people.district, { place: BELOZU, key: "key-again-1", by: "voice", contents_hash: W.check(people.district, { place: BELOZU }).contents_hash }, at), "already"); assert.equal(requests(e).length, 1);
  const x = ask(people.district, { place: BELOZU, medicine: "spaq", quantity: "60 doses", again: true }); await e.rest();
  assert.equal(x.c.question, "The warehouse was asked for Belozu one minute ago. The message is simulated. Shall I ask again for Belozu, for 60 doses of SPAQ?"); assert.equal(x.c.state, "already"); assert.equal(x.c.yes, "own");
  assert.equal(x.say, "I'm asking the warehouse for Belozu now. The message is simulated."); const last = requests(e).at(-1); assert.match(last.data.text, / Medicine: SPAQ\. Amount: 60 doses\.$/); assert.equal(requests(e, "action.done").length, 2);
  const [w] = core.read({ type: "warehouse.wanted" }); assert.equal(w.actor.id, "district"); assert.equal(w.data.via, "voice"); assert.equal(w.data.repeat, true);
});

test("a typed yes is stored as typed, in the officer's own call and in the desk's", async (t) => {
  const { e } = await shown(t), via = () => core.read({ type: "warehouse.wanted" }).map((x) => x.data.via); await e.wait(5 * 60);
  e.says("anna", SHORT, "shortage"); e.says("ben", "The families here refuse", "refusal", { event: { place: TRIAVIZU } }); await e.rest(); await e.wait(21);
  const [call] = e.ringing(); e.act(call.id, { do: "picked_up", key: "window-one" }); e.act(call.id, { do: "answered", answer: "yes", by: "typed", contents_hash: call.step.contents_hash }); await e.rest();
  assert.deepEqual(via(), ["typed"]); assert.deepEqual(core.read({ type: "call.answered" }).map((x) => x.data.by), ["voice", "typed"]); assert.equal(requests(e).length, 2);
  const c = W.check(people.district, { place: BELOZU }); W.ask(people.district, { place: BELOZU, again: true, key: "key-typed-01", by: "typed", contents_hash: c.contents_hash }, at); await e.rest();
  assert.deepEqual(via(), ["typed", "typed"]); assert.equal(requests(e).length, 3);
  for (const who of [people.district, people.supervisor, claims("x", "district", DISTRICT, "HCMOTHER")]) assert.deepEqual(W.list(who).answered_by, ["voice", "button", "typed"]);
});

test("a name, a number or anything else that was said never gets into the message", async (t) => {
  const { e } = await shown(t);
  const c = W.check(people.district, { place: BELOZU, medicine: "call Musa on 08031234567", quantity: "as many as you can", again: true }); assert.deepEqual(c.left_out, ["medicine", "quantity"]); assert.match(c.question, /^I can't pass on that name of a medicine\. I can't pass on that amount\./);
  // Not only "0803": a hash in the log holds these four digits by chance about once in 140 runs.
  ask(people.district, { place: BELOZU, medicine: "call Musa on 08031234567", quantity: "as many as you can", again: true }); await e.rest(); assert.ok(!/Musa|0803[ -]?123|many/.test(JSON.stringify(requests(e).at(-1)) + JSON.stringify(core.read({ type: "warehouse.wanted" }))));
});

test("nobody else has reported a shortage: the desk says before the yes that the state manager decides, and the officer can't say that yes", async (t) => {
  const e = await engine(t), x = ask(people.district, { place: TRIAVIZU }); await e.rest();
  assert.equal(x.c.yes, "above"); assert.match(x.c.question, /^Nobody else has reported from Triavizu that medicine is running out, so the state manager has the last word\./); assert.equal(x.state, "waiting"); assert.match(x.say, /The state manager decides before the warehouse is asked/);
  assert.equal(requests(e, "action.started").length, 0); const [r] = gate.waiting(people.state).items; assert.equal(r.can_answer, true); assert.equal(r.waits_for.role, "state");
  assert.throws(() => gate.answer({ asked: r.id, who: people.district, yes: true, contents_hash: r.contents_hash }), (y) => y.status === 403); refused(() => W.check(people.district, { place: TRIAVIZU }), "waits");
  gate.answer({ asked: r.id, who: people.state, yes: true, contents_hash: r.contents_hash }); await e.rest(); assert.equal(requests(e, "action.done").length, 1);
});
test("the officer's own report is nobody else's: it doesn't make their yes enough", async (t) => {
  const e = await engine(t); e.says("district", SHORT, "shortage", { event: { actor: { kind: "person", id: "district", role: "district" } } }); await e.rest();
  const w = gate.waiting(people.district).items.find((i) => i.place === BELOZU); assert.ok(!w?.can_answer); try { assert.notEqual(W.check(people.district, { place: BELOZU }).yes, "own"); } catch (x) { assert.equal(x.code, "waits"); }
});

test("a request that already waits for the officer is the one their yes sends, not a second one", async (t) => {
  const e = await engine(t); e.says("anna", SHORT, "shortage"); await e.rest(); assert.equal(requests(e).length, 1);
  const x = ask(people.district, { place: BELOZU }); await e.rest(); assert.equal(x.c.state, "waiting"); assert.match(x.c.question, /already waiting for your answer/); assert.deepEqual([requests(e).length, requests(e, "action.done").length], [1, 1]);
});

test("rights: other areas, partner, supervisor, analyst, the levels above, another organisation and the engine's own accounts", async (t) => {
  const e = await engine(t); e.says("anna", SHORT, "shortage"); await e.rest(); const hash = W.check(people.district, { place: BELOZU }).contents_hash, before = length(e);
  const tries = [[people.supervisor, BELOZU, "role"], [people.supervisor, TRIAVIZU, "place"], [people.partner, BELOZU, "place"], [people.other, BELOZU, "place"], [people.district, PLUARAMBO, "place"], [people.district, "Nowhere", "place"], [people.state, BELOZU, "role"], [people.national, BELOZU, "role"],
    [claims("analyst", "analyst", "Zemebodor"), BELOZU, "role"], [claims("x", "district", DISTRICT, "HCMOTHER"), BELOZU, "role"], [claims("engine.stock-belepim", "district", DISTRICT), BELOZU, "role"]];
  for (const [who, place, code] of tries) { refused(() => W.check(who, { place }), code); refused(() => W.ask(who, { place, key: "key-rights-1", by: "voice", contents_hash: hash, again: true }, at), code); }
  for (const body of [{ place: BELOZU, key: "short" }, { place: BELOZU, key: "key-form-01", by: "sms" }]) refused(() => W.ask(people.district, { contents_hash: hash, by: "voice", ...body }, at), "form");
  refused(() => W.ask(people.district, { place: BELOZU, key: "key-form-02", by: "voice", contents_hash: "x" }, at), "changed"); assert.equal(length(e), before, "nothing was written");
  const may = (who) => W.list(who).may; assert.deepEqual([people.district, people.supervisor, people.state, people.partner].map(may), ["ask", "report", "no", "no"]);
  assert.deepEqual(W.list(people.other).places.map((p) => p.place), [PLUARAMBO]); assert.deepEqual(W.list(people.supervisor).places.map((p) => p.place), [BELOZU]); assert.deepEqual(W.list(people.partner).places, []);
});

test("how it stands: none, waiting, done, who by role and when, a repeat; without a name or a person's id", async (t) => {
  const e = await engine(t), of = (who = people.district) => W.list(who).places.find((p) => p.place === BELOZU); assert.equal(of().state, "none"); assert.equal(of().yes, "above");
  await e.two(); assert.equal(of().state, "waiting"); assert.equal(of().yes, "own"); assert.match(of().say, /waiting for the district officer's answer/);
  ask(people.district, { place: BELOZU }); await e.rest(); await e.wait(120); ask(people.district, { place: BELOZU, again: true }); await e.rest();
  const now = of(people.supervisor); assert.equal(now.state, "done"); assert.match(now.say, /The message is simulated\.$/); assert.deepEqual(now.requests.map((r) => r.repeat), [true, false]); assert.ok(now.requests.every((r) => r.by_role === "District data officer" && r.asked_at && r.approved_at && r.done_at));
  assert.ok(!/"district"|person_|act_/.test(JSON.stringify(W.list(people.supervisor))));
});

test("one yes, one request: the same key twice, another content under it, and an engine that is stopped or only writes down", async (t) => {
  const { e } = await shown(t), c = W.check(people.district, { place: BELOZU }), body = { place: BELOZU, key: "key-twice-1", by: "button", contents_hash: c.contents_hash, again: true };
  const one = W.ask(people.district, body, at), two = W.ask(people.district, body, at); assert.equal(one.id, two.id); await e.rest(); assert.equal(requests(e).length, 2);
  refused(() => W.ask(people.district, { ...body, contents_hash: "other" }, at), "key");
  const next = () => ({ place: BELOZU, key: `key-mode-${++n}`, by: "voice", again: true, contents_hash: W.check(people.district, { place: BELOZU }).contents_hash });
  for (const [mode, code] of [["stopped", "stopped"], ["log_only", "refused"]]) { gate.setMode(mode, people.national); const before = length(e); refused(() => W.ask(people.district, next(), at), code); assert.equal(length(e), before); }
});

test("a request resting on the officer's own message: the refusal doesn't claim that it waits for the state manager", async (t) => {
  const e = await engine(t, { on: false }); e.says("district", SHORT, "shortage", { event: { actor: { kind: "person", id: "district", role: "district" } } }); await e.rest();
  const [a] = requests(e); assert.ok(a, "the agent asked"); assert.equal(a.data.waits_for.role, "district");
  assert.throws(() => W.check(people.district, { place: BELOZU }), (x) => { assert.equal(x.code, "waits"); assert.equal(x.message, "A request for Belozu is waiting for the district officer's answer."); return true; });
  assert.equal(W.list(people.district).places.find((x) => x.place === BELOZU).say, "A request for Belozu is waiting for the district officer's answer.");
});

// Calls in both directions, with a gate and words made up for the test: only what Core itself does.
import test from "node:test";
import assert from "node:assert/strict";
import { createCore } from "../core.mjs";
import { callsOn, makeCalls } from "../calls.mjs";
import { freeText } from "../event.mjs";
import { makeWriting } from "../http/writing.mjs";
import { demoPerson } from "../people.mjs";

const HOME = "Zemebodor/Belepim/Belozu", AREA = "Zemebodor/Belepim", boss = demoPerson("district"), other = demoPerson("state"), caller = demoPerson("supervisor-3");
const TO = { id: "x", role: "district", role_label: "District manager", place: AREA };
function world() {
  const time = { skip: 0 }, core = createCore({ at: "2026-07-14T09:00:00Z", say() {} }), given = [];
  core.parts.calls = makeCalls(core, { seconds: () => Date.now() + time.skip });
  core.parts.agents = { kindOfCall: (t) => /fever/.test(t) ? "health" : /finished/.test(t) ? "shortage" : "other", spokenReply: (a) => ({ text: `say ${a}` }) };
  core.parts.gate = { waiting: () => ({ items: given.length ? [] : [{ id: "ask1", can_answer: true, contents_hash: "h", action: { label: "Ask the warehouse" } }] }), callArea: (who, t) => /Kelodor/.test(t) && !/fever/.test(t) ? { place: "Kelodor", say: "That isn't in your area." } : null,
    answer: (a) => { if (a.contents_hash !== "h") throw Object.assign(new Error("It has changed."), { status: 409, code: "changed" }); given.push(a); return {}; } };
  const w = makeWriting(core, { places: () => [HOME] }), capture = (text, more) => core.get(w.capture(caller, { channel: "call", place: HOME, text, key: text, confirmed: true, ...more }).event.id);
  const gate = (type, key, cause, data) => core.append({ type, source: "gate", key, stand_in: false, trust: "trusted", actor: { kind: "system", id: "gate" }, place: AREA, ...(cause && { cause }), data });
  async function ring(step = { asked: "ask1", action: "stock.request", place: AREA }) {
    const open = core.parts.calls.report({ place: AREA, open: true }).reports.map((r) => r.id), n = core.read({ type: "call.collected" }).length;
    const c = gate("call.collected", `c${n}`, open[0], { reports: open, to: { role: TO.role, place: TO.place }, text: "Two calls. Shall I ask?", question: "Shall I ask?", step });
    gate("action.started", `started:a${n}`, c.id, { action_id: `a${n}`, to: TO, text: "Two calls. Shall I ask?" });
    return (await core.parts.calls.line.send({ key: `a${n}` })).id;
  }
  const act = (id, what, more, who = boss) => core.parts.calls.act(who, id, { do: what, ...more });
  return { core, time, capture, ring, act, given, calls: core.parts.calls, last: () => core.read({ latest: true, limit: 1 })[0] };
}
const over = (work) => assert.throws(work, (e) => e.status === 409 && e.code === "over");

test("only the exact word turns calls on", () => {
  assert.equal(callsOn({}), false); assert.equal(callsOn({ ENGINE_CALLS: "off" }), false); assert.equal(callsOn({ ENGINE_CALLS: "on" }), true); assert.throws(() => callsOn({ ENGINE_CALLS: "yes" }));
});
test("the collected report counts only calls, and holds no word of a caller", () => {
  const { core, capture, calls } = world(); capture("the medicine is finished"); capture("the tablet is broken", { confirmed: false }); capture("the medicine is finished here too", { channel: "sms", confirmed: undefined });
  const r = calls.report({ place: AREA }); assert.deepEqual([r.count, r.confirmed, r.unconfirmed], [2, 1, 1]); assert.deepEqual(r.places, [{ place: HOME, count: 2 }]); assert.deepEqual(r.kinds.map((k) => [k.id, k.count]), [["shortage", 1], ["other", 1]]);
  assert.doesNotMatch(JSON.stringify(r), /finished|tablet/); assert.equal(calls.report({ place: "Kelodor" }).count, 0); core.close();
});
test("the kind: health from the words wins over what the caller chose, and never counts as something they said", () => {
  const { core, capture } = world(), e = capture("a child has fever", { kind: "data" });
  assert.equal(e.data.kind, "health"); assert.equal(freeText(e), "a child has fever"); assert.equal(capture("nobody opens the door", { kind: "refusal" }).data.kind, "refusal");
  assert.match(freeText({ ...e, source: "feed" }), /health/, "from anywhere else an unknown field still counts"); assert.throws(() => capture("x", { kind: "vomiting" }), (e) => e.status === 400); core.close();
});
test("what the agents understood corrects the kind, for the call and in the log alike, once", () => {
  const { core, capture, calls } = world(), read = (e, kind, answer) => core.append({ type: "agent.answered", source: "agents", key: `${e.id}:${kind}`, stand_in: false, trust: "trusted", actor: { kind: "agent", id: kind }, place: HOME, cause: e.id, data: { purpose: "judge", for: e.id, kind, answer } });
  const left = capture("We have no SPAQ left"), no = capture("they say no", { kind: "refusal" }), sick = capture("he looks strange"), odd = capture("it isn't going well");
  read(left, "stock", "yes"); read(left, "judge", "no"); read(no, "stock", "yes"); read(sick, "judge", "yes"); read(sick, "stock", "yes"); read(odd, "judge", "unsure"); read(odd, "stock", "unsure");
  const kinds = calls.report({ place: AREA }).reports.map((r) => r.kind); assert.deepEqual(kinds, ["shortage", "refusal", "health", "other"]);
  calls.tick(); calls.tick(); assert.deepEqual(core.read({ type: "call.sorted" }).map((e) => [e.data.report, e.data.kind]), [[left.id, "shortage"], [sick.id, "health"]]); core.close();
});
test("a place outside the area is refused and noted without the words; what may be about health is taken", () => {
  const { core, capture } = world(); assert.throws(() => capture("no medicine in Kelodor", { key: "call-0001" }), (e) => e.status === 422 && e.code === "outside_area" && /area/.test(e.message));
  assert.equal(core.read({ type: "report.received" }).length, 0); const [r] = core.read({ type: "call.refused" }); assert.doesNotMatch(JSON.stringify(r), /Kelodor/); assert.equal(capture("fever in Kelodor").data.kind, "health"); core.close();
});
test("with calls off, a kind that was sent is stored and nothing else happens", () => {
  const { core, capture } = world(); core.parts.calls = null; assert.equal("kind" in capture("no medicine in Kelodor").data, false); assert.equal(capture("finished", { kind: "shortage" }).data.kind, "shortage"); core.close();
});
test("an answer in a call can be typed, and the page can ask which ways the engine knows", async () => {
  const { core, capture, ring, act, calls } = world(); capture("the medicine is finished"); const id = await ring();
  assert.deepEqual(calls.list(boss).answered_by, ["voice", "button", "typed"]); act(id, "picked_up");
  assert.throws(() => act(id, "answered", { answer: "yes", by: "sms", contents_hash: "h" }), (e) => e.status === 400); assert.equal(core.read({ type: "call.answered" }).length, 0);
  assert.equal(act(id, "answered", { answer: "yes", by: "typed", contents_hash: "h" }).say, "say yes"); assert.equal(core.read({ type: "call.answered" })[0].data.by, "typed"); core.close();
});
test("it rings only for that post, is picked up once, and yes goes through the gate's door before it's written", async () => {
  const { core, capture, ring, act, calls, given } = world(); capture("the medicine is finished"); const id = await ring();
  assert.equal(calls.list(other).calls.length, 0); assert.throws(() => act(id, "picked_up", {}, other), (e) => e.status === 404);
  const [c] = calls.list(boss).calls; assert.equal(c.state, "ringing"); assert.equal(c.question, "Shall I ask?"); assert.equal(c.report.count, 1); assert.equal("caller" in c.report.reports[0], false); assert.deepEqual(c.step, { asked: "ask1", contents_hash: "h", label: "Ask the warehouse" });
  over(() => act(id, "answered", { answer: "yes", by: "voice", contents_hash: "h" })); act(id, "picked_up", { key: "window-1" }); act(id, "picked_up", { key: "window-1" }); over(() => act(id, "picked_up", { key: "window-2" }));
  over(() => act(id, "answered", { answer: "yes", by: "voice", contents_hash: "old" })); assert.equal(core.read({ type: "call.answered" }).length, 0);
  assert.equal(act(id, "answered", { answer: "yes", by: "voice", contents_hash: "h" }).say, "say yes"); assert.equal(act(id, "answered", { answer: "yes", by: "voice", contents_hash: "h" }).say, "say yes"); assert.equal(given.length, 1);
  over(() => act(id, "answered", { answer: "no", by: "button", contents_hash: "h" })); assert.equal(calls.list(boss).calls.length, 0); assert.equal(calls.report({ place: AREA, open: true }).count, 0, "told once"); core.close();
});
test("nobody picks up: 30 seconds, then it's written down once, with whether they were there", async () => {
  const { core, capture, ring, calls, time, act, last } = world(); capture("finished 1"); let id = await ring(); calls.tick(); assert.equal(calls.list(other).calls.length, 0);
  time.skip = 30_001; calls.tick(); calls.tick(); assert.equal(last().type, "call.missed"); assert.equal(last().data.reason, "not_signed_in"); over(() => act(id, "picked_up")); assert.equal(core.read({ type: "call.missed" }).length, 1);
  time.skip = 0; capture("finished 2"); id = await ring(); calls.list(boss); time.skip = 30_001; calls.tick(); assert.equal(last().data.reason, "time"); core.close();
});
test("busy rings on, at most five minutes, and stands in the log once", async () => {
  const { core, capture, ring, calls, time, act, last } = world(); capture("finished"); const id = await ring(); act(id, "busy"); time.skip = 25_000; act(id, "busy"); time.skip = 50_000; calls.tick(); assert.equal(calls.list(boss).calls.length, 1); assert.equal(core.read({ type: "call.busy" }).length, 1);
  time.skip = 50_000; act(id, "busy"); for (let t = 60_000; t <= 280_000; t += 20_000) { time.skip = t; act(id, "busy"); } time.skip = 300_001; calls.tick(); assert.equal(last().type, "call.missed"); core.close();
});
test("declined, hung up without an answer, and ten silent minutes", async () => {
  const { core, capture, ring, calls, time, act, last } = world(); capture("finished 1"); let id = await ring(); act(id, "declined"); act(id, "declined"); assert.deepEqual([last().type, last().data.reason], ["call.missed", "declined"]);
  capture("finished 2"); id = await ring(null); assert.equal(calls.list(boss).calls[0].step, null); act(id, "picked_up"); assert.throws(() => act(id, "answered", { answer: "yes", by: "voice" }), (e) => e.status === 400); act(id, "ended"); assert.deepEqual([last().type, last().data.reason], ["call.not_answered", "ended"]);
  capture("finished 3"); id = await ring(); act(id, "picked_up"); time.skip = 600_001; calls.tick(); assert.deepEqual([last().type, last().data.reason], ["call.not_answered", "time"]); core.close();
});
test("after a restart a call that was ringing is still written down as not picked up", async () => {
  const { core, capture, ring, last } = world(); capture("finished"); await ring(); makeCalls(core, { seconds: () => Date.now() + 40_000 }).tick(); assert.equal(last().type, "call.missed"); core.close();
});

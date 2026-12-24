// The desk calls somebody: telling the report, taking one answer, and what happens without one. Then the same through the call server, with the engine's side played by fake-ring.mjs.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { ASIDE, makeBrief, meaning, sentences } from "../lib/brief.mjs";
import { REPORT } from "./fake-ring.mjs";
import { call, engine, until } from "./world.mjs";

const soon = (ms = 5) => new Promise((r) => setTimeout(r, ms)), QUESTION = "Shall I ask the warehouse for more medicine for Belozu?";
function start({ step = { label: "Ask", contents_hash: "h" }, reply = { ok: true, say: "Thank you. I'm asking the warehouse now." }, hold = false, wait = { answer: 40, buttons: 200, bye: 5 } } = {}) {
  const said = [], did = []; let free = () => {};
  const brief = makeBrief({ wait, item: { text: REPORT, question: QUESTION, step, place: "Zemebodor/Belepim" }, line: { say: (t) => { said.push(t); return hold ? new Promise((r) => { free = r; }) : Promise.resolve(); }, hush() { free(); }, finish: async () => null }, answer: async (a, by) => { did.push(`${a} by ${by}`); return typeof reply === "function" ? reply() : reply; }, ended: async () => { did.push("ended"); } });
  return { brief, said, did, next: () => free() };
}
test("our fixed sentences are the agents' own", async () => {
  const { FIXED } = await import("../../engine/agents/spoken.mjs").catch(() => ({})); if (!FIXED) return; // not on this branch yet
  assert.deepEqual([ASIDE.again_brief, ASIDE.unclear, ASIDE.unclear_plain, ASIDE.silent_step, ASIDE.silent_plain], [FIXED.again, FIXED.unclear, FIXED.unclear_plain, FIXED.silent, FIXED.silent_plain]);
});
test("what counts as an answer: a step needs a clear yes", () => {
  for (const [t, step, plain] of [["Yes.", "yes", "understood"], ["Yes, please do that.", "yes", "understood"], ["No.", "no", null], ["No, not now.", "no", null], ["Yes, no, wait.", null, null], ["Okay.", null, "understood"], ["Understood.", "understood", "understood"], ["Say it again.", "again", "again"], ["Could you repeat that, please?", "again", "again"], ["Hello?", null, null], ["Medicine", null, null], ["We have no medicine since Monday and nobody came", null, null]]) { assert.equal(meaning(t, true), step, t); assert.equal(meaning(t, false), plain, t); }
});
test("sentence by sentence, then the question, a spoken yes, and only then the engine's thanks", async () => {
  const { brief, said, did } = start(); brief.joined(); await soon(); assert.deepEqual(said, sentences(REPORT)); assert.equal(brief.view().phase, "asking"); await soon(); brief.final("Hm, one moment"); await soon(); assert.equal(said.at(-1), ASIDE.unclear); assert.deepEqual(did, []);
  brief.final("Yes, please."); await soon(30); assert.deepEqual(did, ["yes by voice"]); assert.deepEqual(said.slice(-2), ["Thank you.", "I'm asking the warehouse now."]); await until(() => brief.view().phase === "over"); assert.equal(brief.view().result.answer, "yes"); assert.deepEqual(did, ["yes by voice"]);
});
test("a yes before the question answers nothing; the desk's own voice doesn't either; again tells it from the start", async () => {
  const { brief, said, did, next } = start({ hold: true }); brief.joined(); await soon(); assert.equal(brief.view().phase, "telling"); brief.final("Yes."); await soon(); assert.deepEqual(did, []);
  brief.final("Say it again."); await soon(); assert.equal(said.at(-1), ASIDE.again_brief); for (let i = 0; i < 5; i++) { next(); await soon(); } assert.equal(said.at(-1), QUESTION); assert.equal(brief.view().phase, "asking"); brief.final("ask the warehouse for more medicine"); await soon(); assert.deepEqual(did, []); assert.equal(said.at(-1), QUESTION); brief.no(); await soon(); assert.deepEqual(did, ["no by button"]); await brief.hangUp("caller");
});
test("no answer: asked once more, then goodbye, and the engine hears that there was none", async () => { const { brief, said, did } = start(); brief.joined(); await until(() => brief.view().phase === "over"); assert.deepEqual(said.slice(-3), [QUESTION, QUESTION, ASIDE.silent_step]); assert.deepEqual(did, ["ended"]); assert.equal(brief.view().ended, "silent"); });
test("the answer doesn't get through: said, the buttons stay, nothing is claimed; pressing twice is one answer", async () => {
  let n = 0; const { brief, said, did } = start({ reply: () => (++n === 1 ? { ok: false, later: true, reason: "Not now." } : { ok: true, say: "Thank you." }) }); brief.joined(); await soon(); brief.yes(); await soon(); assert.equal(brief.view().error, "Not now."); assert.equal(brief.view().phase, "asking"); assert.ok(!said.includes("Thank you."));
  brief.yes(); brief.yes(); await soon(); assert.deepEqual(did, ["yes by button", "yes by button"]); assert.equal(brief.view().result.answer, "yes"); await until(() => brief.view().phase === "over"); assert.ok(!did.includes("ended"));
});
test("the whole conversation stays readable: the desk's sentences and the listener's own words", async () => {
  const { brief } = start(); brief.joined(); await soon(); brief.partial("Hm, may"); assert.equal(brief.view().partial, "Hm, may"); brief.final("Hm, maybe later."); await soon(); brief.final("No."); await soon(30);
  const { said } = brief.view(); assert.deepEqual(said.filter((s) => s.who === "caller").map((s) => s.text), ["Hm, maybe later.", "No."]); assert.deepEqual(said.slice(0, sentences(REPORT).length).map((s) => s.text), sentences(REPORT)); assert.equal(said.at(-1).who, "desk");
});
test("already answered elsewhere: the desk says so", async () => { const { brief, said } = start({ reply: { ok: false, later: false, reason: "This call is over." } }); brief.joined(); await soon(); brief.yes(); await soon(); assert.equal(said.at(-1), "This call is over."); assert.equal(brief.view().result.answer, undefined); await brief.hangUp("done"); });
test("nothing to decide: one button, and yes or no can't be sent", async () => { const { brief, did } = start({ step: null }); assert.deepEqual(brief.view().choices, ["understood"]); brief.joined(); await soon(); brief.yes(); await soon(); assert.deepEqual(did, []); brief.final("Okay, thank you."); await soon(); assert.deepEqual(did, ["understood by voice"]); await brief.hangUp("done"); });

let door, desk; before(async () => { door = await engine(); desk = await call(door, { CALL_RING_MS: "60" }); }); after(async () => { await desk?.close(); await door?.close(); });
async function page(person) {
  const c = await desk.client().as(person), stop = new AbortController(), me = { ...c, now: null, seen: [], close: () => stop.abort() }, r = await fetch(`${desk.base}/api/ring`, { headers: { cookie: c.cookie }, signal: stop.signal }); assert.equal(r.status, 200);
  (async () => { let rest = ""; try { for await (const b of r.body.pipeThrough(new TextDecoderStream())) { rest += b; const m = rest.split("\n\n"); rest = m.pop(); for (const x of m) if (x.startsWith("data: ")) { me.now = JSON.parse(x.slice(6)); me.seen.push(me.now); } } } catch { /* closed */ } })();
  me.follow = async (hold) => { const v = { view: null }, s = await fetch(`${desk.base}/api/calls/${hold}/stream`, { headers: { cookie: c.cookie }, signal: stop.signal }); (async () => { let rest = ""; try { for await (const b of s.body.pipeThrough(new TextDecoderStream())) { rest += b; const m = rest.split("\n\n"); rest = m.pop(); for (const x of m) if (x.startsWith("data: ")) v.view = JSON.parse(x.slice(6)); } } catch { /* closed */ } })(); return v; }; me.cookie = c.cookie; return me;
}
const KEY = "tab-one-1234", up = (p, id, key = KEY) => p.post(`/api/ring/${id}`, { do: "picked_up", key, typing: true });
test("it rings only for the person who is called; picked up, read, answered by button, once", async () => {
  const daniel = await page("district"), bintu = await page("supervisor-3"), boss = await page("state"); const id = door.ring.start("district"); await until(() => daniel.now?.calls.length === 1); await soon(200);
  for (const other of [bintu, boss]) { assert.ok(other.seen.every((x) => !x.calls.length)); assert.equal((await up(other, id)).status, 409); } assert.deepEqual(Object.keys(daniel.now.calls[0]).sort(), ["id", "place", "since"]);
  const s = await up(daniel, id); assert.equal(s.status, 201); assert.equal((await up(daniel, id, "tab-two-5678")).status, 409); const v = await daniel.follow(s.json.call); await until(() => v.view?.phase === "asking"); await until(() => daniel.now.calls.length === 0); assert.deepEqual(v.view.choices, ["yes", "no"]); assert.ok(!JSON.stringify(v.view).includes("h1"));
  assert.equal((await bintu.post(`/api/calls/${s.json.call}`, { do: "yes" })).status, 404); await daniel.post(`/api/calls/${s.json.call}`, { do: "yes" }); await until(() => v.view.phase === "over"); assert.equal(v.view.result.say, "Thank you. I'm asking the warehouse now."); assert.deepEqual(door.ring.did, ["picked_up", "yes by button"]); for (const p of [daniel, bintu, boss]) p.close();
});
test("called while in a call: the engine is told, and it rings after hanging up", async () => {
  const p = await page("district"), own = await p.post("/api/calls", { place: "Zemebodor/Belepim", typing: true }); assert.equal(own.status, 201); const id = door.ring.start("district"); await until(() => door.ring.did.includes("busy")); await until(() => p.now?.busy && p.now.calls.length === 1); assert.equal((await up(p, id)).json.error.code, "in_call");
  await p.post(`/api/calls/${own.json.call}`, { do: "hang_up" }); await until(() => p.now.busy === false && p.now.calls.length === 1); const s = await up(p, id); assert.equal(s.status, 201); await p.post(`/api/calls/${s.json.call}`, { do: "hang_up" }); await until(() => door.ring.did.includes("ended")); p.close();
});
test("not now, not picked up, and switched off", async () => {
  const p = await page("district"); let id = door.ring.start("district"); await until(() => p.now?.calls.length === 1); assert.equal((await p.post(`/api/ring/${id}`, { do: "declined", key: KEY })).status, 200); assert.deepEqual(door.ring.did, ["declined"]); await until(() => !p.now.calls.length);
  id = door.ring.start("district", { ms: 300 }); await until(() => p.now.calls.length === 1); await until(() => !p.now.calls.length); assert.equal((await up(p, id)).status, 409); p.close(); door.ring.on = false; const q = await page("district"); await soon(200); const n = door.ring.asked; await soon(300); assert.equal(q.now.on, false); assert.equal(door.ring.asked, n); door.ring.on = true; q.close();
});
test("the page closes during the call: the engine hears that nobody answered", async () => { const p = await page("district"), quick = p, id = door.ring.start("district"); await until(() => p.now?.calls.length === 1); const s = await up(quick, id); await p.post(`/api/calls/${s.json.call}`, { do: "hang_up" }); await until(() => door.ring.did.includes("ended")); assert.deepEqual(door.ring.did, ["picked_up", "ended"]); p.close(); });
test("an engine without calls: nothing rings, and calling in works as before", async () => {
  door.old = true; const p = await page("supervisor-3"); await soon(300); assert.equal(p.now.on, false); const s = await p.post("/api/calls", { place: "Zemebodor/Belepim/Belozu", typing: true }); assert.equal(s.status, 201); const v = await p.follow(s.json.call); await until(() => v.view?.phase === "listening"); await p.post(`/api/calls/${s.json.call}`, { do: "say", text: "Many parents refuse in Belozu" }); await until(() => v.view.phase === "confirming"); await p.post(`/api/calls/${s.json.call}`, { do: "yes" }); await until(() => v.view.phase === "passed"); await p.post(`/api/calls/${s.json.call}`, { do: "hang_up" }); door.old = false; p.close();
});
test("nobody signed in: nothing rings, nothing can be picked up", async () => { const c = desk.client(); assert.equal((await c.get("/api/ring")).status, 401); assert.equal((await c.post("/api/ring/x", { do: "picked_up", key: KEY })).status, 401); });
test("four calls at once; a place outside the area is refused aloud and not kept", async () => {
  door.outside = "Pluarambo"; const p = await desk.client().as("supervisor-3"), s = await p.post("/api/calls", { place: "Zemebodor/Belepim/Belozu", typing: true }), v = { view: null }; const st = await fetch(`${desk.base}/api/calls/${s.json.call}/stream`, { headers: { cookie: p.cookie } }); (async () => { let rest = ""; for await (const b of st.body.pipeThrough(new TextDecoderStream())) { rest += b; const m = rest.split("\n\n"); rest = m.pop(); for (const x of m) if (x.startsWith("data: ")) v.view = JSON.parse(x.slice(6)); } })().catch(() => {});
  await until(() => v.view?.phase === "listening"); await p.post(`/api/calls/${s.json.call}`, { do: "say", text: "People in Pluarambo refuse, not in Belozu" }); await until(() => v.view.phase === "confirming"); await p.post(`/api/calls/${s.json.call}`, { do: "yes" }); await until(() => v.view.phase === "passed"); assert.match(v.view.said.at(-1).text, /isn't in your area/); await p.post(`/api/calls/${s.json.call}`, { do: "hang_up" }); await until(() => v.view.phase === "over"); assert.equal((await p.get("/api/desk")).json.waiting, 0); door.outside = null;
  const all = []; for (let i = 0; i < 5; i++) all.push(await p.post("/api/calls", { place: "Zemebodor/Belepim/Belozu" })); assert.deepEqual(all.map((x) => x.status), [201, 201, 201, 201, 429]); assert.equal((await p.get("/api/desk")).json.idle, false); for (const x of all.slice(0, 4)) await p.post(`/api/calls/${x.json.call}`, { do: "hang_up" }); await until(async () => (await p.get("/api/desk")).json.idle);
});
test("somebody with the whole country says the place", async () => {
  const p = await desk.client().as("national"), s = await p.post("/api/calls", { place: "", typing: true }); assert.equal(s.status, 201); const path = `/api/calls/${s.json.call}`; await until(async () => (await p.post(path, { do: "say", text: "Medicine has run out in Belozu" })).status === 200); await soon(100); await p.post(path, { do: "yes" }); await until(() => door.seen.some((b) => b.text === "Medicine has run out in Belozu")); assert.equal(door.seen.at(-1).place, "Zemebodor/Belepim/Belozu"); await p.post(path, { do: "hang_up" });
});
test("listening without a stream: complete answers, only for the person called, over a restart of the engine, and the log says who listens", async () => {
  const c = await desk.client().as("district"), b = await desk.client().as("supervisor-3"), now = async (p, known = "") => (await p.get(`/api/ring/now?known=${known}`)).json;
  const first = await now(c); assert.equal(first.now.state, "ready"); assert.deepEqual(first.now.calls, []); const wait = now(c, first.seen); assert.equal(await Promise.race([wait, soon(400).then(() => "waits")]), "waits");
  const id = door.ring.start("district"), rang = await wait; assert.deepEqual(rang.now.calls.map((x) => x.id), [id]); assert.deepEqual((await now(b)).now.calls, []); assert.equal((await desk.client().get("/api/ring/now")).status, 401);
  const s = await up(c, id); assert.equal(s.status, 201); const path = `/api/calls/${s.json.call}/now`, told = await now2(c, path); assert.ok(told.now.phase); assert.equal((await b.get(path)).status, 404); assert.equal((await desk.client().get(path)).status, 404); await c.post(`/api/calls/${s.json.call}`, { do: "hang_up" });
  await door.off(); await soon(200); assert.notEqual((await c.get("/api/ring/now")).json?.now?.state, "ready"); await door.on(); const again = door.ring.start("district"); let got; await until(async () => (got = await now(c))?.now?.calls.some((x) => x.id === again)); assert.equal(got.now.state, "ready");
  assert.match(desk.server.out, /"what":"listens","role":"[a-z_]+"/); assert.doesNotMatch(desk.server.out, /"what":"listens"[^}]*(person|name|cookie)/);
});
const now2 = async (p, path) => (await p.get(path)).json;

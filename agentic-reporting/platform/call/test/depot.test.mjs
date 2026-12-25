// "Contact the warehouse" through the call server: who may do it is asked from the engine each time, with the sign-in of the person who is calling.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { call, engine, until } from "./world.mjs";

let door, desk; before(async () => { door = await engine(); desk = await call(door); }); after(async () => { await desk?.close(); await door?.close(); });
const T = "Zemebodor/Belepim/Triavizu", begin = (c, more) => c.post("/api/calls", { about: "warehouse", typing: true, ...more });
async function on(c, id) { const me = { v: null, act: (what, text) => c.post(`/api/calls/${id}`, { do: what, text }) }; let known = "", over = false; (async () => { while (!over) { const r = await c.get(`/api/calls/${id}/now?known=${known}`); if (r.status !== 200) return; known = r.json.seen; me.v = r.json.now; over = me.v.phase === "over"; } })().catch(() => {}); me.until = (f) => until(() => me.v && f(me.v)); return me; }

test("the officer: place, question, yes, once, and the state afterwards; the second time the desk says that it was asked", async () => {
  const c = await desk.client().as("district"), s = await begin(c); assert.equal(s.status, 201); const me = await on(c, s.json.call); await me.until((v) => v.warehouse?.step === "place"); assert.ok(me.v.warehouse.places.includes(T)); await me.act("warehouse", T); await me.until((v) => v.warehouse.step === "yes"); assert.equal(me.v.warehouse.question, "Shall I ask the warehouse for more medicine for Triavizu?"); assert.equal(door.warehouse.asked.length, 0);
  assert.equal((await me.act("yes")).status, 409); const ref = me.v.warehouse.ref; await me.act("yes", ref); assert.equal((await me.act("yes", ref)).status, 409); await me.until((v) => v.warehouse.step === "over"); assert.equal(door.warehouse.asked.length, 1); assert.equal(door.warehouse.asked[0].by, "button"); assert.match(me.v.warehouse.result, /simulated/); await me.act("hang_up"); await me.until((v) => v.phase === "over"); assert.equal(me.v.sent.length, 0);
  assert.equal((await c.get("/api/warehouse")).json.warehouse.places.find((p) => p.place === T).state, "approved"); const t = await begin(c, { place: T }), two = await on(c, t.json.call); await two.until((v) => v.warehouse?.step === "yes"); assert.match(two.v.warehouse.question, /Shall I ask again\?$/); await two.act("yes", two.v.warehouse.ref); await two.until((v) => v.warehouse.step === "over"); assert.equal(door.warehouse.asked.at(-1).again, true); await two.act("hang_up");
});
test("nobody else: no button, no call for it, and an engine that doesn't know it", async () => {
  const b = await desk.client().as("supervisor-3"); assert.equal((await b.get("/api/warehouse")).json.warehouse, null); assert.equal((await begin(b, { place: T })).status, 403); assert.equal((await desk.client().get("/api/warehouse")).status, 401); assert.equal((await begin(desk.client())).status, 401);
  door.warehouse.old = true; const c = await desk.client().as("district"); assert.equal((await c.get("/api/warehouse")).json.warehouse, null); assert.equal((await begin(c)).status, 403); door.warehouse.old = false;
});
test("another place than the officer's own is refused by the engine, in its words, and nothing is asked", async () => {
  const c = await desk.client().as("district"), n = door.warehouse.asked.length, s = await begin(c, { place: "Zemebodor/Pluarambo/Mavi" }), me = await on(c, s.json.call); await me.until((v) => v.warehouse?.step === "place"); await me.act("hang_up"); assert.equal(door.warehouse.asked.length, n);
});

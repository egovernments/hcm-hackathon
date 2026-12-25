// "Contact the warehouse" through the server, with every part of the engine: what the unit tests of gate/warehouse.mjs can't see is how the server calls it.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../engine.mjs";
import { pick } from "./port.mjs";

const TRIAVIZU = "Zemebodor/Belepim/Triavizu", BELOZU = "Zemebodor/Belepim/Belozu";
test("the officer asks the warehouse: alone it waits for the state manager, with a supervisor's report their yes is enough", async (t) => {
  const port = await pick(), BASE = `http://127.0.0.1:${port}`; process.env.ENGINE_THINK = "stand-in"; const state = mkdtempSync(join(tmpdir(), "engine-")), e = await start({ port, state, say() {} }), cookies = {}; let n = 0;
  t.after(async () => { await e.stop(); rmSync(state, { recursive: true, force: true }); });
  const send = (path, body, cookie) => fetch(BASE + path, { method: body ? "POST" : "GET", headers: { ...(cookie && { cookie }), ...(body && { origin: BASE, "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const call = async (who, path, body) => { cookies[who] ??= (await send("/api/sign-in", { person: who })).headers.get("set-cookie").split(";")[0]; const r = await send(path, body, cookies[who]); return { status: r.status, json: await r.json() }; };
  const until = async (work) => { for (let i = 0; i < 200; i++) { const x = await work(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } assert.fail("not within 10 seconds"); };
  const stands = async (place) => (await call("district", "/api/warehouse")).json.places.find((p) => p.place === place);
  const ask = async (body) => { const c = await call("district", "/api/warehouse/check", body); assert.equal(c.status, 200, JSON.stringify(c.json)); return { c: c.json, ...(await call("district", "/api/warehouse", { ...body, key: `key-http-${++n}`, by: "button", contents_hash: c.json.contents_hash })) }; };
  await call("national", "/api/mode", { mode: "normal" });

  const own = await ask({ place: TRIAVIZU }); assert.equal(own.c.yes, "above"); assert.equal(own.status, 200, JSON.stringify(own.json)); assert.equal(own.json.state, "waiting"); assert.match(own.json.say, /state manager/);
  const asked = (await call("district", "/api/approvals")).json.items.find((x) => x.place === TRIAVIZU); assert.ok(asked && !asked.can_answer);
  assert.equal((await call("district", `/api/approvals/${asked.id}`, { yes: true, contents_hash: asked.contents_hash })).status, 403, "not their own");
  assert.equal((await call("state", `/api/approvals/${asked.id}`, { yes: true, contents_hash: asked.contents_hash })).status, 200); await until(async () => (await stands(TRIAVIZU)).state === "done"); assert.equal((await stands(TRIAVIZU)).requests[0].by_role, "State programme manager");

  await call("state", "/api/capture", { channel: "sms", place: BELOZU, text: "SPAQ has run out here today, no doses left", key: "m1" }); await until(async () => (await stands(BELOZU)).state === "waiting");
  const first = await ask({ place: BELOZU }); assert.equal(first.c.state, "waiting"); assert.equal(first.status, 200); await until(async () => (await stands(BELOZU)).state === "done");
  const again = await ask({ place: BELOZU, again: true, quantity: "60 doses" }); assert.equal(again.c.yes, "own"); assert.equal(again.status, 200, JSON.stringify(again.json)); await until(async () => (await stands(BELOZU)).requests.filter((r) => r.state === "done").length === 2);
  assert.equal((await call("district", "/api/warehouse/check", { place: BELOZU, text: "x" })).status, 400); assert.equal((await call("state", "/api/warehouse/check", { place: BELOZU })).status, 403);
});

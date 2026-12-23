// All parts together, with the stand-in model: a typed message, the agent, permission, the simulated request, the reply, closed.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../engine.mjs";
import { pick } from "./port.mjs";

const HOME = new URL("../../", import.meta.url).pathname, ready = ["gate/api.mjs", "agents/api.mjs"].every((f) => existsSync(HOME + f));
test("from the message to the closed follow-up, each effect once", { skip: !ready && "gate or agents aren't there yet" }, async (t) => {
  const port = await pick(), BASE = `http://127.0.0.1:${port}`; process.env.ENGINE_THINK = "stand-in"; const state = mkdtempSync(join(tmpdir(), "engine-")), e = await start({ port, state, say() {} }), cookies = {};
  const t0 = performance.now(), lap = (n) => t.diagnostic(`${n}: ${Math.round(performance.now() - t0)} ms`);
  t.after(async () => { await e.stop(); rmSync(state, { recursive: true, force: true }); });
  const send = (path, body, cookie) => fetch(BASE + path, { method: body ? "POST" : "GET", headers: { ...(cookie && { cookie }), ...(body && { origin: BASE, "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const call = async (who, path, body) => { cookies[who] ??= (await send("/api/sign-in", { person: who })).headers.get("set-cookie").split(";")[0]; const r = await send(path, body, cookies[who]); return { status: r.status, json: await r.json() }; };
  const until = async (work) => { for (let i = 0; i < 100; i++) { const x = await work(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } assert.fail("not within 5 seconds"); };
  // Counted by action, because the same report may also bring other messages, for example about somebody's health.
  const events = async (chain) => (await call("district", `/api/chain/${chain}`)).json.events, idOf = (x) => x.data?.action_id;
  const requests = async () => { const all = await events(sent.chain), ids = new Set(all.filter((x) => x.type === "action.started" && x.data.action === "stock.request").map(idOf)); return { ids: [...ids], done: all.filter((x) => x.type === "action.done" && ids.has(idOf(x))) }; };

  assert.equal((await call("national", "/api/mode", { mode: "normal" })).json.mode, "normal");
  const sent = (await call("state", "/api/capture", { channel: "sms", place: "Zemebodor/Belepim/Belozu", text: "SPAQ has run out here today, no doses left", key: "m1" })).json.event;
  const asked = await until(async () => (await call("district", "/api/approvals")).json.items.find((x) => x.action.id === "stock.request"));
  lap("asked");
  assert.equal((await call("national", `/api/approvals/${asked.id}`, { yes: true, contents_hash: asked.contents_hash })).status, 403, "it waits for somebody else");
  assert.equal((await call("district", `/api/approvals/${asked.id}`, { yes: true, contents_hash: "changed" })).status, 409);
  for (let i = 0; i < 3; i++) assert.equal((await call("district", `/api/approvals/${asked.id}`, { yes: true, contents_hash: asked.contents_hash })).status, 200);
  const { ids: [reply] } = await until(async () => { const x = await requests(); return x.done.length > 0 && x; });
  assert.ok((await call("district", `/api/chain/${sent.chain}`)).json.can_reply.includes(reply)); assert.equal((await call("district", "/api/reply", { action_id: reply, text: "The medicine has arrived", key: "r1" })).status, 202);
  await until(async () => (await events(sent.chain)).some((x) => x.type === "follow_up.closed"));
  lap("closed");
  // Everything that happened, not one message too many. Both health questions (the report's, the reply's) must have their answer first.
  const health = (x) => String(x.data?.rule).endsWith("-about-health"), answered = (all) => new Set(all.filter((x) => health(x) && ["rule.skipped", "action.proposed"].includes(x.type)).map((x) => x.data.rule)).size;
  const all = await until(async () => { const x = await events(sent.chain); return answered(x) === 2 && x; });
  assert.deepEqual(all.filter((x) => health(x) && x.type.startsWith("action.")).map((x) => `${x.type} ${x.data.rule}`), [], "no health message in a story about medicine");
  assert.deepEqual(all.filter((x) => x.type === "action.done").map((x) => x.data.action).sort(), ["followup.close", "followup.set", "message.staff", "stock.request"]);
  const lines = readFileSync(join(state, "outbox.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); assert.equal(lines.length, 2, "one message to the boss, one request to the warehouse"); assert.equal(new Set(lines.map((x) => x.key)).size, 2); assert.equal(lines.filter((x) => x.action_id === reply).length, 1);
});

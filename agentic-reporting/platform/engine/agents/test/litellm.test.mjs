// The way through LiteLLM, which holds the budget: against a small server on this machine that imitates it. Nothing leaves the machine.
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { append, createCore, read, use } from "../../core/api.mjs";
import { handle, judge, start, stop } from "../api.mjs";

const rule = { id: "stock-out-reported", title: "A place reports that a medicine ran out", handle: "stock", actions: [{ do: "message.staff", to: "agent.reports_to", level: "act" }] };
const facts = { "stock.balance": { value: 12, unit: "doses", as_of: "2026-07-14T08:00:00Z" } };
const report = (key) => append({ type: "stock.reported_out", source: "test", key, stand_in: true, actor: { kind: "person", id: "p_1" }, place: "Zemebodor/Belepim/Belozu", data: { text: "no more medicine" } });
const yes = { status: 200, body: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", content: [{ type: "text", text: '{"answer":"yes"}' }], usage: { input_tokens: 100, output_tokens: 20 } } };
const failure = (status, type, message) => ({ status, body: { type: "error", error: { type, message } } });

async function setUp(t, model = "claude-sonnet-5-5") {
  const seen = [], way = { next: yes };
  const server = createServer(async (q, r) => { let b = ""; for await (const c of q) b += c; seen.push({ url: q.url, keys: [q.headers["x-api-key"], q.headers.authorization?.replace("Bearer ", "")].filter(Boolean), model: JSON.parse(b).model }); r.writeHead(way.next.status, { "content-type": "application/json" }); r.end(JSON.stringify(way.next.body)); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  use(createCore({ at: "2026-07-14T09:00:00Z" }));
  const away = () => { server.closeAllConnections(); return new Promise((done) => server.close(done)); };
  t.after(() => { stop(); server.closeAllConnections(); server.close(); });
  await start({ mode: () => "normal", env: { ENGINE_REAL_MODEL: model, ENGINE_MODEL_URL: `http://127.0.0.1:${server.address().port}`, ENGINE_MODEL_KEY: "key-for-litellm" } });
  return { seen, way, away };
}

test("calls go to LiteLLM with its own key, without a record of costs of ours, and the price still stands in the log", async (t) => {
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) { const old = process.env[name]; process.env[name] = "key-for-anthropic"; t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; }); }
  const { seen } = await setUp(t);
  assert.equal(await judge("Is it a shortage?", report("a"), facts, { rule }), "yes");
  assert.deepEqual(seen, [{ url: "/v1/messages", keys: ["key-for-litellm"], model: "claude-sonnet-5-5" }]);
  assert.equal(read({ type: "agent.answered" })[0].data.usd, 0.0004);
});
test("LiteLLM's budget is used up: asked once, the boss gets the fixed message, and the story and the page say why", async (t) => {
  const { seen, way } = await setUp(t);
  for (const [i, next] of [failure(400, "budget_exceeded", "Budget has been exceeded! Current cost: 5.01, Max budget: 5.0"), failure(429, "budget_exceeded", "x"), failure(403, "permission_error", "ExceededBudget: over budget for this key")].entries()) {
    way.next = next; const before = seen.length, a = await handle(report(`b${i}`), rule, facts);
    assert.deepEqual([a.failed, a.proposals.length, seen.length - before], ["budget", 1, 1]);
  }
  assert.ok(read({ type: "agent.failed" }).every((e) => e.data.reason === "Today's budget for the model is used up."), "nothing of the service's own words");
  assert.equal(read({ type: "limit.reached" }).length, 1, "said once a day");
});
test("other refusals of LiteLLM aren't taken for an empty budget", async (t) => {
  const { way } = await setUp(t);
  for (const [i, [status, type, code]] of [[401, "token_not_found_in_db", "key"], [403, "key_model_access_denied", "key"], [429, "rate_limit_error", "busy"]].entries()) { way.next = failure(status, type, "x"); assert.equal((await handle(report(`c${i}`), rule, facts)).failed, code); }
});
test("LiteLLM is away: the boss gets the fixed message, and the log says that the model could not be reached", async (t) => {
  const { way, away } = await setUp(t);
  way.next = failure(502, "x", "x"); assert.equal((await handle(report("d"), rule, facts)).failed, "unavailable");
  await away();
  const a = await handle(report("e"), rule, facts);
  assert.deepEqual([a.failed, a.proposals.length], ["unavailable", 1]);
  assert.match(read({ type: "agent.failed" }).at(-1).data.reason, /could not be reached \(ECONNREFUSED\)/);
});
test("LiteLLM's settings: no open connection, a key of its own, one budget only", async () => {
  const mode = () => "normal", good = { ENGINE_REAL_MODEL: "claude-sonnet-5-6", ENGINE_MODEL_URL: "https://made-up.test", ENGINE_MODEL_KEY: "k" };
  for (const wrong of [{ ENGINE_MODEL_URL: "http://made-up.test" }, { ENGINE_MODEL_URL: "made-up" }, { ENGINE_MODEL_KEY: undefined }, { ENGINE_SPEND_FILE: "/nowhere" }, { ENGINE_REAL_MODEL: "claude-opus-5-5" }])
    await assert.rejects(start({ mode, env: { ...good, ...wrong } }), Error, JSON.stringify(wrong));
  await assert.rejects(start({ mode, env: { ENGINE_REAL_MODEL: "claude-sonnet-5-5", ENGINE_SPEND_FILE: "/nowhere" } }), /can only be claude-sonnet-5-6\./);
});

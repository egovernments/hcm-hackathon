// The real SDK against a small server on this machine: right request, right error classes, no hidden repeats. Nothing leaves the machine.
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { test } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import { createServer } from "node:http";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { once } from "node:events";
import Anthropic from "@anthropic-ai/sdk";
import { claude } from "../claude.mjs";
import { SCHEMA } from "../prompt.mjs";

test("the real SDK: request, answer and errors", async (t) => {
  const seen = []; let next;
  const server = createServer(async (q, r) => { let b = ""; for await (const c of q) b += c; seen.push({ url: q.url, body: JSON.parse(b) }); if (next.hang) return; r.writeHead(next.status, { "content-type": "application/json" }); r.end(JSON.stringify(next.body)); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const client = new Anthropic({ apiKey: "not-a-key", baseURL: `http://127.0.0.1:${server.address().port}`, maxRetries: 0 });
  const model = await claude({ client });
  const ask = (signal = AbortSignal.timeout(5000)) => model.ask({ system: "s", content: "c", schema: SCHEMA.judge, maxTokens: 1500, signal });
  next = { status: 200, body: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", stop_reason: "end_turn", content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: '{"answer":"no"}' }], usage: { input_tokens: 100, output_tokens: 20 } } };
  assert.deepEqual(await ask(), { json: { answer: "no" }, use: { tokens_in: 100, tokens_out: 20, usd: 0.0004 } });
  assert.equal(seen[0].url, "/v1/messages");
  assert.deepEqual(Object.keys(seen[0].body).sort(), ["max_tokens", "messages", "model", "output_config", "system"]);
  for (const [status, code] of [[400, "refused_call"], [401, "key"], [403, "key"], [429, "busy"], [500, "unavailable"], [529, "unavailable"]]) {
    next = { status, body: { type: "error", error: { type: "x", message: "words of the service" } } };
    const before = seen.length;
    await assert.rejects(ask(), (e) => e.code === code && !/words of the service/.test(e.message));
    assert.equal(seen.length, before + 1, "asked only once");
  }
  next = { hang: true };
  await assert.rejects(ask(AbortSignal.timeout(100)), { code: "slow" });
});
test("a process that waits for the processor doesn't lose a good connection to an address that refuses it", async (t) => {
  const server = createServer((q, r) => { q.resume(); r.writeHead(200, { "content-type": "application/json", connection: "close" }); r.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", stop_reason: "end_turn", content: [{ type: "text", text: '{"answer":"no"}' }], usage: { input_tokens: 1, output_tokens: 1 } })); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const real = dns.lookup, all = [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }];     // the second one refuses, as the service's IPv6 address does from here
  dns.lookup = (host, o, cb) => (host !== "made-up.test" ? real(host, o, cb) : setImmediate(() => { cb(null, all); const end = performance.now() + 400; while (performance.now() < end); }));
  t.after(() => { dns.lookup = real; server.closeAllConnections(); server.close(); });
  const model = await claude({ client: new Anthropic({ apiKey: "not-a-key", baseURL: `http://made-up.test:${server.address().port}`, maxRetries: 0 }) });
  const ask = () => model.ask({ system: "s", content: "c", schema: SCHEMA.judge, maxTokens: 1500, signal: AbortSignal.timeout(5000) });
  for (let i = 0; i < 3; i++) assert.deepEqual((await ask()).json, { answer: "no" });
  setDefaultAutoSelectFamilyAttemptTimeout(250); let broken = 0; for (let i = 0; i < 3; i++) await ask().catch((e) => { assert.equal(e.code, "unavailable"); assert.match(e.message, /ECONNREFUSED|ETIMEDOUT/); broken++; });
  setDefaultAutoSelectFamilyAttemptTimeout(2000); assert.ok(broken > 0, "with Node's own 250 ms it breaks");
});

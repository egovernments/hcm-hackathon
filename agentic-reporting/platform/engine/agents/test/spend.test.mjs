import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { claude, MODEL } from "../claude.mjs";
import { DAILY_USD, openSpend, price } from "../spend.mjs";
import { letThrough } from "../keep.mjs";
import { makeThink } from "../think.mjs";

function file(t) { const dir = mkdtempSync(join(tmpdir(), "spend-")); t.after(() => rmSync(dir, { recursive: true })); const f = join(dir, "spend.db"); writeFileSync(f, ""); return f; }
// Error classes shaped like the SDK's. The SDK itself isn't needed for these tests, and nothing here can reach the web.
class APIError extends Error { constructor(status) { super("secret words of the service"); this.status = status; } }
const sdk = { APIError }; for (const [k, of] of [["APIConnectionError", "APIError"], ["APIConnectionTimeoutError", "APIConnectionError"], ["APIUserAbortError", "APIError"], ["AuthenticationError", "APIError"], ["PermissionDeniedError", "APIError"], ["RateLimitError", "APIError"]]) sdk[k] = class extends sdk[of] {};
const usage = { input_tokens: 1000, output_tokens: 200 };
const reply = (text = '{"answer":"yes"}', stop_reason = "end_turn") => ({ stop_reason, usage, content: [{ type: "thinking", thinking: "" }, { type: "text", text }] });
const prompt = { system: "s", content: "c", schema: {}, maxTokens: 1500 };
async function call(f, create) {
  const spend = openSpend(f), sent = [];
  const provider = await claude({ sdk, client: { messages: { create: async (...a) => { sent.push(a); return create(); } } } });
  const think = makeThink({ provider, spend, mode: () => "normal" });
  let r; try { r = await think({ purpose: "judge", prompt, input: letThrough({}), signal: AbortSignal.timeout(20_000) }); } catch (e) { r = e; }
  const spent = spend.spent(); spend.close();
  return { r, spent, sent };
}

test("a paid call is recorded with its real price, and stays recorded after a restart", async (t) => {
  const f = file(t), { r, spent, sent } = await call(f, () => reply());
  assert.deepEqual(r.json, { answer: "yes" });
  assert.equal(spent, price(MODEL, usage));
  const again = openSpend(f); assert.equal(again.spent(), spent); again.close();
  assert.equal(sent[0][0].model, "claude-sonnet-5-6"); assert.equal(sent[0][1].maxRetries, 0);
  assert.equal(sent[0][0].thinking, undefined); assert.equal(sent[0][0].output_config.effort, "low");
});
test("what may have been billed stays at the highest price; what was refused at the door costs nothing", async (t) => {
  for (const [error, code, free] of [[new sdk.APIConnectionTimeoutError(), "slow", false], [new sdk.APIError(529), "unavailable", false], [new sdk.AuthenticationError(401), "key", true], [new sdk.RateLimitError(429), "busy", true], [new sdk.APIError(400), "refused_call", true]]) {
    const { r, spent } = await call(file(t), () => { throw error; });
    assert.equal(r.code, code); assert.equal(spent === 0, free, code); assert.doesNotMatch(r.message, /secret/);
  }
});
test("a broken connection says which network code it was, and nothing else of the message", async (t) => {
  const broken = (cause) => Object.assign(new sdk.APIConnectionError(), { cause });
  for (const [cause, said] of [[Object.assign(new TypeError("fetch failed for sk-made-up"), { cause: Object.assign(new Error("127.0.0.1"), { code: "ECONNRESET" }) }), "The model could not be reached (ECONNRESET)."],
    [Object.assign(new AggregateError([Object.assign(new Error("x"), { code: "ETIMEDOUT" })])), "The model could not be reached (ETIMEDOUT)."], [Object.assign(new Error("x"), { code: "key: sk-made-up" }), "The model could not be reached."], [undefined, "The model could not be reached."]]) {
    const { r } = await call(file(t), () => { throw broken(cause); }); assert.equal(r.message, said);
  }
});
test("a cut or refused answer is never read, but paid", async (t) => {
  for (const [a, code] of [[reply('{"answer":"yes"}', "schema_enforcement_failed"), "nonsense"], [reply('{"answer":"yes"}', "max_tokens"), "nonsense"], [reply("", "refusal"), "refused"], [reply("no json"), "nonsense"]]) {
    const { r, spent } = await call(file(t), () => a);
    assert.equal(r.code, code); assert.equal(spent, price(MODEL, usage));
  }
});
test("nothing is sent once the day's limit could be passed, and a new day begins at zero", async (t) => {
  const f = file(t); let day = "2026-12-23"; const s = openSpend(f, { day: () => day });
  s.reserve(MODEL, DAILY_USD - 0.01);
  assert.throws(() => s.reserve(MODEL, 0.02), { code: "budget" });
  day = "2026-12-24"; s.reserve(MODEL, 0.02); s.close();
  const g = file(t), full = openSpend(g); full.reserve(MODEL, DAILY_USD); full.close();
  const { r, sent } = await call(g, () => reply());
  assert.equal(r.code, "budget"); assert.equal(r.because, undefined); assert.match(r.message, /^Today's limit is/); assert.equal(sent.length, 0);
});
test("without a usable record there are no paid calls", async (t) => {
  t.mock.method(console, "error", () => {});
  for (const f of [undefined, "", "relative.db", "/nowhere/spend.db", tmpdir()]) assert.throws(() => openSpend(f), { code: "budget", because: "no_record" });
  assert.doesNotMatch(console.error.mock.calls.map((c) => c.arguments[0]).join("\n"), /nowhere|relative/, "no paths, not even in the log");
  const think = makeThink({ provider: { name: MODEL, paid: true, ask: () => assert.fail("was called") }, spend: null, mode: () => "normal" });
  await assert.rejects(think({ purpose: "judge", prompt, input: letThrough({}), signal: AbortSignal.timeout(20_000) }), { code: "budget" });
  const s = openSpend(file(t)); for (const x of [-1, NaN, Infinity]) assert.throws(() => s.reserve(MODEL, x), { code: "budget" }); s.close();
});
test("two processes together can't pass the limit", async (t) => {
  const f = file(t), script = join(import.meta.dirname, "reserve-many.mjs");
  const out = await Promise.all([1, 2, 3].map(() => promisify(execFile)(process.execPath, [script, f])));
  const got = out.reduce((n, o) => n + Number(o.stdout), 0);
  assert.equal(got, DAILY_USD * 10); // each takes 0.10 USD
  const s = openSpend(f); assert.ok(s.spent() <= DAILY_USD + 1e-9); s.close();
});
test("a process killed right after reserving leaves its call behind, and writing doesn't wait for the disk", (t) => {
  const f = file(t), code = `const { openSpend } = await import(${JSON.stringify(new URL("../spend.mjs", import.meta.url).href)}); openSpend(process.argv[1]).reserve("claude-sonnet-5-6", 0.5); process.kill(process.pid, "SIGKILL");`;
  assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", code, f]).signal, "SIGKILL");
  const s = openSpend(f); assert.equal(s.spent(), 0.5); s.close();
  const db = new DatabaseSync(f); assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "wal"); db.close();
});
test("a record that stays locked: no paid call, a clear reason, and an answer already there is kept", async (t) => {
  const f = file(t), s = openSpend(f), id = s.reserve(MODEL, 0.01), other = new DatabaseSync(f);
  t.mock.method(console, "error", () => {});
  other.exec("BEGIN IMMEDIATE");
  assert.throws(() => s.reserve(MODEL, 0.01), { code: "budget", because: "no_record", message: "The AI model can't be used at the moment." });
  assert.match(console.error.mock.calls.at(-1).arguments[0], /can't be written.*locked/);
  s.settle(id, 0.001);
  other.exec("COMMIT"); other.close();
  assert.equal(s.spent(), 0.01); s.close();
});

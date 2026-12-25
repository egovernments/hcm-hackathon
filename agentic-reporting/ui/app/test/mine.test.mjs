// Whose unfinished work is shown, and who may write it: node --test test/mine.test.mjs     Made-up people, a folder of its own, no other service.
import { test, after } from "node:test"; import assert from "node:assert/strict"; import http from "node:http"; import fs from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
const DIR = fs.mkdtempSync(path.join(tmpdir(), "mine-test-")), old = path.join(DIR, "old.json"), young = path.join(DIR, "young.json"), days = (n) => Date.now() / 1000 - n * 86400;
fs.chmodSync(DIR, 0o755); for (const [f, n] of [[old, 91], [young, 89]]) { fs.writeFileSync(f, "{}"); fs.utimesSync(f, days(n), days(n)); }
process.env.MINE = DIR; const { idOf, mine, draftOf } = await import("../server/mine.mjs");
const A = { tenant: "HCMDEMO", sub: "one" }, B = { tenant: "HCMDEMO", sub: "two" }, A2 = { tenant: "OTHER", sub: "one" };
// The sign-in puts the person on the request. Here the test does, in its place.
let who = null; const server = http.createServer((q, s) => { q.person = who; mine(q, s, q.url.slice(1)); }).listen(0, "127.0.0.1"); await new Promise((k) => server.once("listening", k));
after(() => { server.close(); fs.rmSync(DIR, { recursive: true, force: true }); });
const at = `http://127.0.0.1:${server.address().port}/`, get = async (p) => { who = p; const r = await fetch(at); return { s: r.status, cache: r.headers.get("cache-control"), ...(await r.json()) }; };
const put = async (p, key, value, { page = p, headers = {}, body } = {}) => { who = p; const r = await fetch(at + key, { method: "PUT", headers: { "content-type": "application/json", ...(page ? { "x-mine-for": idOf(page) } : {}), ...headers }, body: body ?? JSON.stringify({ value }) }); return { s: r.status, ...(await r.json()) }; };
/** One thing this person keeps, as their page gets it. */
const mineOf = async (p, key) => (await get(p)).values?.[key];
const files = () => fs.readdirSync(DIR).filter((f) => !["young.json", "old.json"].includes(f));

test("each person gets their own and nobody else's, also with the same number in another programme", async () => {
  assert.equal((await put(A, "draft", "of A")).s, 200); assert.equal((await put(B, "draft", "of B")).s, 200); assert.equal((await put(A2, "draft", "of A2")).s, 200);
  for (const [p, v] of [[A, "of A"], [B, "of B"], [A2, "of A2"]]) { const r = await get(p); assert.deepEqual(r.values, { draft: v }); assert.equal(r.person, idOf(p)); assert.equal(await mineOf(p, "draft"), v); assert.equal(r.cache, "no-store"); }
});
test("nobody signed in: nothing to read, nothing to write", async () => {
  const r = await get(null); assert.equal(r.person, null); assert.ok(!("values" in r)); const n = files().length; assert.equal((await put(null, "draft", "x", { page: A })).s, 401); assert.equal(files().length, n);
  for (const p of [null, {}, { tenant: "HCMDEMO" }, { sub: "one" }]) await assert.rejects(async () => draftOf(p), /no person/);
});
test("a tab the last person left open can't write into the next one's work", async () => {
  for (const page of [A, null]) assert.equal((await put(B, "draft", "of A, late", { page })).s, 409); assert.equal(await mineOf(B, "draft"), "of B"); assert.equal(await mineOf(A, "draft"), "of A");
});
test("another site can't write, nor a plain form", async () => {
  for (const headers of [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "content-type": "text/plain" }]) assert.equal((await put(A, "draft", "x", { headers })).s, 403, JSON.stringify(headers)); assert.equal(await mineOf(A, "draft"), "of A");
});
test("only the few things this app keeps", async () => { for (const k of ["other", "__proto__", "constructor", "draft/x", "..%2fx"]) assert.equal((await put(A, k, "x")).s, 404, k); assert.deepEqual(Object.keys((await get(A)).values), ["draft"]); });
test("one thing changes, the others stay; null takes it away", async () => { await put(A, "turns", [1]); assert.deepEqual((await get(A)).values, { draft: "of A", turns: [1] }); await put(A, "turns", null); assert.deepEqual((await get(A)).values, { draft: "of A" }); });
test("two tabs at once: neither undoes the other", async () => { const all = ["draft", "saved", "turns", "chat.talks", "chat.draft", "ss.waiting"]; who = B; await Promise.all(all.map((k) => put(B, k, "new " + k))); assert.deepEqual((await get(B)).values, Object.fromEntries(all.map((k) => [k, "new " + k]))); });
test("what can't be read is said, and what was there stays", async () => { for (const body of ["{", "[]", "null", "{}"]) assert.equal((await put(A, "draft", 0, { body })).s, 400, body); assert.equal(await mineOf(A, "draft"), "of A"); });
test("too big is refused, and what was there stays", async () => { assert.equal((await put(A, "draft", "x".repeat(6e6))).s, 413); for (const k of ["saved", "turns"]) assert.equal((await put(A, k, "x".repeat(5.9e6))).s, 200); assert.equal((await put(A, "chat.talks", "x".repeat(5.9e6))).s, 413); assert.equal(await mineOf(A, "draft"), "of A"); for (const k of ["saved", "turns"]) await put(A, k, null); });
test("a damaged file is a fault, not an empty desk, and is never written over", async () => {
  const P = { tenant: "HCMDEMO", sub: "three" }, before = files(); await put(P, "draft", "x"); const f = path.join(DIR, files().find((n) => !before.includes(n))); fs.writeFileSync(f, "{ half"); const log = console.error; console.error = () => {};
  try { const r = await get(P); assert.equal(r.s, 500); assert.ok(!("values" in r)); assert.equal((await put(P, "draft", "y")).s, 500); assert.equal(fs.readFileSync(f, "utf8"), "{ half"); await assert.rejects(() => draftOf(P)); fs.rmSync(f); fs.mkdirSync(f); assert.equal((await get(P)).s, 500, "there, but can't be opened"); await assert.rejects(() => draftOf(P)); fs.rmdirSync(f); fs.writeFileSync(f, "{ half", { mode: 0o600 }); } finally { console.error = log; }
});
test("the files are open to this server only, and their names tell nobody", () => { assert.equal(fs.statSync(DIR).mode & 0o777, 0o700); for (const f of files()) { assert.match(f, /^[0-9a-f]{64}\.json$/); assert.equal(fs.statSync(path.join(DIR, f)).mode & 0o777, 0o600); } });
test("unfinished work goes after three months, not before", async () => { for (let i = 0; i < 50 && fs.existsSync(old); i++) await new Promise((k) => setTimeout(k, 20)); assert.ok(!fs.existsSync(old)); assert.ok(fs.existsSync(young)); });

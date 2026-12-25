import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addressOnly, nameOnly } from "../public/address.js";
import { apart } from "../public/find.js";
import { makeServer } from "../server.mjs";
import { makeStore } from "../store.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), OURS = "https://reports.example", spot = { page: "/one/r/smc-2026", at: "#main", tag: "h1", name: "Belepim reached 89.6% of its target", x: 0.5, y: 0.5 };
const folder = () => mkdtempSync(path.join(tmpdir(), "feedback-"));
async function service(t, more = {}) {
  const dir = folder(), s = makeServer({ store: makeStore(dir), origins: [OURS], ...more }); await new Promise((r) => s.listen(0, "127.0.0.1", r)); t.after(() => s.close()); const base = `http://127.0.0.1:${s.address().port}`;
  const ask = async (p, { as, body, headers = {}, method = body === undefined ? "GET" : "POST" } = {}) => { const r = await fetch(base + p, { method, headers: { ...(as && { "x-feedback-github": as }), ...(body !== undefined && { "content-type": "application/json", origin: OURS }), ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }); return { status: r.status, head: r.headers, body: await r.json().catch(() => null) }; };
  return { dir, ask, C: "/feedback/api/comments" };
}

test("without the gate nothing comes out and nothing gets in", async (t) => {
  const { ask, C, dir } = await service(t);
  for (const p of ["/feedback/", "/feedback/app.js", "/feedback/tokens.css", C]) assert.equal((await ask(p)).status, 403, p);
  for (const as of ["", "two words", "a,b", "<b>", "x".repeat(60)]) assert.equal((await ask(C, { as })).status, 403, as);
  assert.equal((await ask(C, { body: { text: "x", spot } })).status, 403); assert.throws(() => statSync(path.join(dir, "comments.jsonl")));
  assert.equal((await ask(C, { as: "writer" })).status, 200); assert.equal((await ask("/", { as: "writer" })).status, 404);
});
test("the writer is who the gate names, whatever the message says; a copy never listens to the header", async (t) => {
  const { ask, C } = await service(t), r = await ask(C, { as: "writer", body: { text: "Hello", spot, by: "reader", me: "reader", id: "F9", state: "done" } });
  assert.equal(r.status, 201); assert.equal(r.body.by, "writer"); assert.equal(r.body.id, "F1"); assert.equal(r.body.state, "new");
  const copy = await service(t, { standIn: "tester" }); assert.equal((await copy.ask(C, { as: "writer", body: { text: "Hello", spot } })).body.by, "tester");
});
test("only the writer changes or takes back a comment, and everybody reads it", async (t) => {
  const { ask, C } = await service(t); await ask(C, { as: "writer", body: { text: "One", spot } });
  assert.equal((await ask(`${C}/F1`, { as: "reader", body: { text: "Two" } })).status, 403); assert.equal((await ask(`${C}/F1`, { as: "reader", body: { back: true } })).status, 403);
  const [c] = (await ask(C, { as: "reader" })).body.comments; assert.equal(c.text, "One"); assert.equal(c.mine, false);
  assert.equal((await ask(`${C}/F1`, { as: "writer", body: { text: "Two" } })).body.text, "Two"); assert.equal((await ask(`${C}/F1`, { as: "writer", body: { back: true } })).status, 200);
  assert.equal((await ask(C, { as: "writer" })).body.comments.length, 0); assert.equal((await ask(`${C}/F1`, { as: "writer", body: { text: "x" } })).status, 404);
});
test("no other site can write, and nothing but our own kind of message", async (t) => {
  const { ask, C } = await service(t), body = { text: "x", spot };
  for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { origin: `${OURS}.evil.example` }, { "content-type": "text/plain" }, { "sec-fetch-site": "cross-site" }]) assert.equal((await ask(C, { as: "writer", body, headers })).status, 403, JSON.stringify(headers));
  assert.equal((await ask(C, { as: "writer", body: "{" })).status, 400); assert.equal((await ask(C, { as: "writer", body: { text: "x".repeat(20000), spot } })).status, 413);
  for (const text of ["", "  ", 5, null, "x".repeat(2001)]) assert.equal((await ask(C, { as: "writer", body: { text, spot } })).status, 400);
  const p = await ask("/feedback/", { as: "writer" }); assert.match(p.head.get("content-security-policy"), /script-src 'self';.*frame-src 'self';.*frame-ancestors 'none'/); assert.equal(p.head.get("access-control-allow-origin"), null);
});
test("a comment with code in it stays text, and the page has no way to turn text into code", async (t) => {
  const { ask, C } = await service(t), text = '<script>alert(1)</script><img src=x onerror="alert(1)">'; assert.equal((await ask(C, { as: "writer", body: { text, spot } })).body.text, text);
  assert.match((await ask(C, { as: "writer" })).head.get("content-type"), /^application\/json/);
  for (const f of ["app.js", "find.js"]) assert.doesNotMatch(readFileSync(path.join(HERE, "../public", f), "utf8"), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function|srcdoc/, f);
});
test("only the named fields are kept, without figures, typed questions or signs of a sign-in", async (t) => {
  const { ask, C, dir } = await service(t); await ask(C, { as: "writer", body: { text: "x", spot: { ...spot, page: "/one/r/smc-2026?place=Z/B&q=who+is+ill&code=secret1&state=secret2", html: "<p>85.2%</p>", cookie: "secret3", x: 9, y: "a" } } });
  const t1 = readFileSync(path.join(dir, "comments.jsonl"), "utf8"), s = JSON.parse(t1).spot; assert.doesNotMatch(t1, /secret|ill|85\.2|89\.6/); assert.equal(s.page, "/one/r/smc-2026?place=Z%2FB"); assert.equal(s.name, "Belepim reached # of its target"); assert.equal(s.x, 1); assert.equal(s.y, 0);
  assert.equal(statSync(path.join(dir, "comments.jsonl")).mode & 0o077, 0);
});
test("an address never leads to another site, to signing in or out, or to this page itself", async (t) => {
  const { ask, C } = await service(t);
  for (const v of ["//evil.test", "/.//evil.test/x", "/a/..//evil.test", "/\\evil.test", "/%5Cevil.test", "/a/%2e%2e//evil.test", "/%2F/evil.test", "https://evil.test/", "javascript:alert(1)", "", null, "/one/auth/logout", "/auth/logout", "/auth/login?next=/", "/one/AUTH/logout", "/one/%61uth/logout", "/x/../auth/logout", "/one/auth", "/feedback/", "/feedback", "/%E0%A4%A"]) {
    assert.equal(addressOnly(v), null, String(v)); assert.equal((await ask(C, { as: "writer", body: { text: "x", spot: { ...spot, page: v } } })).status, 400, String(v)); }
  assert.equal(addressOnly("/one/#access_token=abc"), "/one/"); assert.equal(addressOnly("/one/#/edit?token=abc&report=r_1"), "/one/#/edit?report=r_1"); assert.equal(addressOnly("/one/#/x=abc"), "/one/");
  for (const v of ["/one/", "/one/#/reports", "/one/#/edit/draft-ab12", "/one/r/smc-2026#days", "/"]) assert.equal(addressOnly(addressOnly(v)), v);
});
test("the number of comments is limited for each person", () => {
  let at = Date.parse("2026-12-24T10:00:00Z"); const s = makeStore(folder(), { now: () => new Date(at) }); for (let i = 0; i < 20; i++) s.write("writer", `Number ${i}`, spot);
  assert.throws(() => s.write("writer", "one more", spot), /wait a minute/); s.write("reader", "mine", spot); at += 61000; s.write("writer", "later", spot);
});
test("states come from the command line, and the list only ever grows", () => {
  const dir = folder(), s = makeStore(dir); s.write("writer", "Too small", spot); const before = readFileSync(path.join(dir, "comments.jsonl"), "utf8"), run = (...a) => execFileSync("node", [path.join(HERE, "../feedback.mjs"), ...a], { env: { ...process.env, STATE: dir }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  assert.match(run("list"), /F1 {2}New {2}writer/); run("take", "F1"); assert.equal(s.list()[0].state, "work"); assert.throws(() => run("done", "F1")); run("done", "F1", "Bigger now", "abc1234"); const [c] = s.list(); assert.deepEqual([c.state, c.note, c.version], ["done", "Bigger now", "abc1234"]);
  assert.match(run("list"), /Nothing open/); assert.throws(() => run("no", "F2", "x")); assert.ok(readFileSync(path.join(dir, "comments.jsonl"), "utf8").startsWith(before));
});
test("a line that was cut off doesn't take the next one with it", () => { const dir = folder(), s = makeStore(dir); s.write("writer", "One", spot); appendFileSync(path.join(dir, "comments.jsonl"), '{"op":"new","id":"F'); s.write("writer", "Two", spot); assert.deepEqual(makeStore(dir).list().map((c) => c.text), ["One", "Two"]); });
test("it only starts with a clear setting: behind the gate on 127.0.0.1 with its list in a named folder, or as a copy", () => {
  const run = (env) => { try { execFileSync("node", [path.join(HERE, "../server.mjs")], { env: { PATH: process.env.PATH, PORT: "0", ...env }, stdio: "pipe", timeout: 1500 }); return ""; } catch (e) { return String(e.stderr); } }, ok = { ORIGINS: OURS, STATE: folder() };
  assert.match(run(ok), /exactly one/); assert.match(run({ ...ok, GATE: "1", STAND_IN: "x" }), /exactly one/); assert.match(run({ ...ok, GATE: "1", HOST: "0.0.0.0" }), /only listens on 127/); assert.match(run({ GATE: "1", STATE: ok.STATE }), /ORIGINS/); assert.match(run({ GATE: "1", ORIGINS: OURS }), /STATE/); assert.equal(run({ ...ok, GATE: "1" }), "");
});
test("names lose every number", () => { assert.equal(nameOnly("From 91.4% in cycle 1 to 1,284 of ٣"), "From # in cycle # to # of #"); });
test("comments from the copy are brought over once, and nobody counts as their writer", async (t) => {
  const a = folder(), b = folder(); makeStore(a).write("copy-tester", "From the copy", spot); const run = () => execFileSync("node", [path.join(HERE, "../feedback.mjs"), "bring", a], { env: { ...process.env, STATE: b }, encoding: "utf8" });
  assert.match(run(), /From the copy/); assert.equal(run(), ""); const s = makeStore(b), [c] = s.list(); assert.equal(c.by, "somebody, on the copy"); for (const by of ["copy-tester", "writer"]) assert.throws(() => s.change("F1", by, "x"), /Only the writer/);
});
test("the frame may pass through the sign-in's host, and through no other", async (t) => {
  const S = "https://signin.example", { ask } = await service(t, { signIn: S }), rule = (await ask("/feedback/", { as: "writer" })).head.get("content-security-policy");
  assert.match(rule, /frame-src 'self' https:\/\/signin\.example; /); assert.equal(rule.split(S).length, 2); assert.match(rule, /connect-src 'self';.*frame-ancestors 'none'$/);
  for (const signIn of ["https://*", "http://signin.example", "https://a.example https://b.example", "https://a.example; script-src *", "https:", "https://a.example/x"]) assert.throws(() => makeServer({ store: makeStore(folder()), origins: [OURS], signIn }), /SIGN_IN/, signIn);
});
test("pins on one spot stand side by side, and a pin alone stays exactly where it was set", () => {
  const taken = []; for (let i = 0; i < 4; i++) taken.push(apart({ x: 100, y: 50 }, taken)); assert.deepEqual(taken[0], { x: 100, y: 50 });
  for (const [i, a] of taken.entries()) for (const b of taken.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= 26); assert.deepEqual(apart({ x: 100, y: 90 }, taken), { x: 100, y: 90 });
});

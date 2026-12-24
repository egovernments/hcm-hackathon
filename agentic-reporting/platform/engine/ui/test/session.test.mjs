import test from "node:test";
import assert from "node:assert/strict";
import { inside, signInLink, mayGo, leave, comeBack, entered, offer, GONE } from "../public/js/session.js";
import { call, whenEnded } from "../public/js/api.js";
import { serve } from "../dev/mock.mjs";

const shelf = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
test("the way to sign in stays on this server", () => {
  assert.equal(signInLink("/auth/login"), "/auth/login?next=/");
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "", null, undefined]) { assert.equal(signInLink(bad), "/auth/login?next=/"); assert.equal(inside(bad, "/x"), "/x"); }
});
test("the page and typed text come back once, and the text only to the same person", () => {
  const s = shelf(); leave({ hash: "#/send", person: "a", draft: { text: "x" } }, s); leave({ hash: "", person: undefined }, s);
  assert.deepEqual(comeBack("a", s), { hash: "#/send", draft: { text: "x" } }); assert.deepEqual(comeBack("a", s), { hash: null, draft: null });
  leave({ hash: "#/send", person: "a", draft: { text: "x" } }, s); assert.deepEqual(comeBack("b", s), { hash: null, draft: null }, "somebody else gets nothing");
  leave({ hash: "#/live", person: undefined }, s); assert.equal(comeBack("b", s).hash, "#/live", "a link opened before anybody signed in");
  leave({ hash: "javascript:x", person: "a" }, s); assert.equal(comeBack("a", s).hash, null); assert.deepEqual(comeBack("a", null), { hash: null, draft: null });
});
test("a choice without a text is kept too, and a form as it was opened holds nobody up", () => {
  const first = { text: "", action: "a", place: "p", to: "", hours: "", key: "1" };
  assert.equal(entered({ ...first }, first), null); assert.equal(entered({ ...first, key: "2" }, first), null, "a new key alone is nothing a person entered");
  for (const more of [{ action: "b" }, { place: "q" }, { text: "x" }, { hours: "4" }]) assert.deepEqual(entered({ ...first, ...more }, first), { ...first, ...more });
  assert.deepEqual(entered({ ...first }, null), first, "what came back once is kept again");
});
test("a kept choice that isn't on offer any more leaves the field empty and never becomes the first in the list", () => {
  assert.equal(offer(["a", "b"], "b", "a"), "b"); assert.equal(offer(["a", "b"], "gone", "a"), "", "not a, which nobody chose"); assert.equal(offer(["a", "b"], "gone"), "");
  assert.equal(offer(["a", "b"], undefined, "b"), "b"); assert.equal(offer(["a", "b"], "", "gone"), "a", "without a kept choice it stays as it was"); assert.equal(offer([], "gone"), ""); assert.match(GONE, /choose again/);
});
test("going to sign in by itself can't become a loop", () => {
  const s = shelf(); assert.equal(mayGo(s, 1e6), true); assert.equal(mayGo(s, 1e6 + 1000), false); assert.equal(mayGo(s, 1e6 + 299000), false); assert.equal(mayGo(s, 1e6 + 300001), true); assert.equal(mayGo(null, 1), false);
  assert.equal(mayGo({ getItem: () => null, setItem() {} }, 1e6), false, "a store that keeps nothing");
});
test("a 401 with real accounts says that the sign-in has ended; without them the old sentence stays", async () => {
  const fetcher = async () => new Response(JSON.stringify({}), { status: 401 }); let n = 0;
  await assert.rejects(call("/x", undefined, { fetcher }), /Choose who you are again/);
  whenEnded(() => n++); try { await assert.rejects(call("/x", undefined, { fetcher }), /sign-in has ended/); assert.equal(n, 1); } finally { whenEnded(null); }
});
test("the mock knows both ways of signing in", async () => {
  const s = await serve({ port: 0, pace: 0, signIn: "token" }), base = `http://127.0.0.1:${s.port}`; try {
    assert.deepEqual(await (await fetch(base + "/api/people")).json(), { simulated: false, people: [], sign_in: "/auth/login" });
    const r = await fetch(base + "/api/status"); assert.equal(r.status, 401); assert.equal((await r.json()).error.code, "sign_in");
    const cookie = (await fetch(base + "/auth/login?next=/", { redirect: "manual" })).headers.get("set-cookie").split(";")[0], me = await (await fetch(base + "/api/me", { headers: { cookie } })).json();
    assert.equal(me.simulated, false); assert.equal(me.sign_out, "/auth/logout"); assert.ok(me.person.name);
    assert.notEqual((await fetch(base + "/api/sign-in", { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ person: "p_national" }) })).status, 200);
  } finally { await s.close(); }
});

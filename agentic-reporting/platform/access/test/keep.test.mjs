import assert from "node:assert/strict"; import { test } from "node:test";
import { Kept, Servers, changingWords, names, rightsKey } from "../data-service/keep.mjs"; import { visitMeasures } from "../data-service/hours.mjs"; import { claimsOf, loadPolicy } from "../lib/policy.mjs"; import { headersFor } from "../lib/tool-lenspack.mjs";
const P = loadPolicy(), who = (role, areas, tenant = "HCMDEMO", campaigns = ["*"], username = "x") => headersFor(P, claimsOf({ tenant, username, roles: [role], areas, campaigns }, tenant)), key = (as, o = {}) => rightsKey(o.tenant ?? as["x-hcm-tenant"], o.version ?? "internal", as, o.kind ?? "person", o.policy ?? "p1", o.data ?? "d1");
test("a kept answer's rights: every difference makes another key, the name doesn't", () => {
  const base = key(who("district", ["Zemebodor/Belepim"]));
  assert.equal(base, key(who("district", ["Zemebodor/Belepim"], "HCMDEMO", ["*"], "somebody else")));
  const others = { area: key(who("district", ["Zemebodor/Kelodor"])), role: key(who("supervisor", ["Zemebodor/Belepim/Triavizu"])), state: key(who("state", ["Zemebodor"])), tenant: key(who("district", ["Zemebodor/Belepim"], "HCMOTHER")), campaigns: key(who("district", ["Zemebodor/Belepim"], "HCMDEMO", ["SMC 2026"])), version: key(who("district", ["Zemebodor/Belepim"]), { version: "partner" }), kind: key(who("district", ["Zemebodor/Belepim"]), { kind: "ticket" }), policy: key(who("district", ["Zemebodor/Belepim"]), { policy: "p2" }), data: key(who("district", ["Zemebodor/Belepim"]), { data: "d2" }) };
  assert.equal(new Set([base, ...Object.values(others)]).size, 10); assert.equal(rightsKey("HCMDEMO", "internal", {}, "person", "p", "d"), null);
});
const ok = (v) => ({ ok: true, v });
test("one question for everyone with the same rights at the same moment, and never for others", async () => {
  const k = new Kept(), calls = [], ask = (r) => async (q) => { calls.push(r); await new Promise((x) => setTimeout(x, 20)); return { results: Object.fromEntries(Object.keys(q).map((id) => [id, ok(r)])) }; }, q = { a: { kind: "value" } };
  const got = await Promise.all(["A", "A", "B", "A", "B"].map((r) => k.answers(r, "/p", null, q, ask(r)))); assert.deepEqual(got.map((x) => JSON.parse(x.out[0][1]).v), ["A", "A", "B", "A", "B"]); assert.deepEqual(calls.sort(), ["A", "B"]);
  await k.answers("A", "/other", null, q, ask("A2")); await k.answers("A", "/p", "2026-09-02T00:00:00Z", q, ask("A3")); assert.equal(calls.length, 4, "another page or another clock is another question");
});
test("refusals are not kept, a failed question is asked again, and the memory has a limit", async () => {
  const k = new Kept(400); let n = 0; const no = async (q) => { n++; return { results: Object.fromEntries(Object.keys(q).map((id) => [id, { ok: false, code: "X" }])) }; };
  await k.answers("A", "/p", null, { a: 1 }, no); await k.answers("A", "/p", null, { a: 1 }, no); assert.equal(n, 2);
  await assert.rejects(k.answers("A", "/p", null, { b: 1 }, async () => { throw new Error("down"); })); assert.equal(JSON.parse((await k.answers("A", "/p", null, { b: 1 }, async () => ({ results: { b: ok(1) } }))).out[0][1]).v, 1);
  const bad = await k.answers("A", "/p", null, { c: 2 }, async () => ({ status: 503, head: {}, text: "x" })); assert.equal(bad.other.status, 503);
  const slow = new Kept(); let first = true; const flaky = async (q) => { await new Promise((x) => setTimeout(x, 10)); if (first) { first = false; throw new Error("down"); } return { results: { a: ok(2) } }; }; const [x, y] = await Promise.allSettled([slow.answers("A", "/p", null, { a: 1 }, flaky), slow.answers("A", "/p", null, { a: 1 }, flaky)]); assert.equal(x.status, "rejected"); assert.equal(JSON.parse(y.value.out[0][1]).v, 2);
  for (let i = 0; i < 50; i++) k.put(`k${i}`, "x".repeat(20)); assert.equal(k.get("k0"), undefined); assert.ok(k.get("k49"));
});
test("the server with the least to do is asked", () => { const s = new Servers([1, 2]), a = s.take(), b = s.take(); assert.notEqual(a.port, b.port); a.free(); a.free(); assert.equal(s.take().port, a.port); assert.equal(new Set([s.take().port, s.take().port]).size, 2); });
test("an answer about a table that changes while the service runs is never kept; the others are", async () => {
  const pack = { entities: { call_reports: { source: "fact_call_report" }, visits: { source: "fact_task" } }, measures: [{ key: "calls", entity: "call_reports" }, { key: "open_share", entity: "call_reports", derived: "x / calls" }, { key: "tasks", entity: "visits" }] }, words = changingWords(pack, visitMeasures), live = (q) => names(words, q);
  assert.deepEqual([...words].sort(), ["call_reports", "calls", "open_share"]);
  const k = new Kept(); let n = 0; const count = async (q) => ({ results: Object.fromEntries(Object.keys(q).map((id) => [id, ok(++n)])) }), get = async (q) => JSON.parse((await k.answers("A", "/p", null, { a: q }, count, live)).out[0][1]).v;
  assert.deepEqual([await get({ kind: "value", measure: "calls" }), await get({ kind: "value", measure: "calls" }), await get({ kind: "breakdown", measures: ["tasks", "open_share"] }), await get({ kind: "breakdown", measures: ["tasks", "open_share"] })], [1, 2, 3, 4]);
  assert.deepEqual([await get({ kind: "value", measure: "tasks" }), await get({ kind: "value", measure: "tasks" })], [5, 5]);
});

// "Do all tools agree right now?": on 24 December the page said in red that Superset differs, because of a test made with older rules.
import assert from "node:assert/strict"; import { test } from "node:test";
import { toolState } from "../console/state.mjs"; import { refusedAsShut } from "../matrix/superset.mjs"; import { needsCopy, tooMuch } from "../matrix/run.mjs";
const x = (changes = [], more = {}) => ({ changes, ...more }), y = (more = {}) => ({ policy: "new", failed: 0, ...more }), is = (a, b, want) => assert.equal(toolState(a, b, "new").state, want);
test("only today's rules count: an old test is called old, whether its answers were right or wrong", () => {
  is(x(), y(), "ok"); is(x(), y({ failed: 4 }), "wrong"); is(x(), y({ failed: 4, policy: "before" }), "old"); is(x(), y({ policy: "before" }), "old"); is(x(), { failed: 0 }, "old"); is(x(), y({ policy: "before", down: "away" }), "old"); is(x(), y({ down: "away" }), "down");
});
test("a setting that differs is always wrong, however old the test is or if there is none", () => {
  is(x([{ do: "change" }]), y(), "wrong"); is(x([{ do: "add" }]), y({ policy: "before" }), "wrong"); is(x([{ do: "remove" }]), undefined, "wrong"); is(x([{ do: "report" }]), y(), "look"); is(x([{ do: "report" }]), y({ policy: "before" }), "old"); is(x([], { down: "away" }), y(), "down"); is(undefined, y(), "unknown"); is(x(), undefined, "unknown");
});
test("where partners are shut out, only a refusal is right: no rows, an error or a missing dataset is wrong", () => {
  assert.equal(refusedAsShut({ refused: "403 Forbidden" }), null); for (const r of [{ rows: [] }, { rows: [{ v: 1 }] }, { refused: "500 Internal error" }, { refused: "there is no such dataset" }, { refused: "4030 rows" }]) assert.ok(refusedAsShut(r), JSON.stringify(r));
});
test("the run on a running tool stops when somebody got too much, not when somebody was refused", () => {
  const r = (got, more = {}) => tooMuch({ ok: false, got, ...more });
  for (const got of ["6 rows", "0 rows", "something", "it answered", "12345", "something else"]) assert.equal(r(got), true, got);
  for (const got of ["refused", "refused (403 x)", "status 500", "no answer (502)"]) assert.equal(r(got), false, got);
  assert.equal(r("the total is shown", { known: true }), false); assert.equal(tooMuch({ ok: true, got: "6 rows" }), false);
});
test("attempts that go further than asking never have the live tools to fall back on", () => {
  for (const k of ["clickhouse", "superset", "lenspack", "storage", "share"]) { assert.ok(needsCopy(k, true), k); assert.equal(needsCopy(k, false), null, k); }
});

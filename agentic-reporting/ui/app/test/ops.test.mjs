// The named changes to a report's parts: what each one gives back, and that none of them alters what it was given.
import assert from "node:assert/strict"; import test from "node:test";
import { after, run } from "../src/ops.ts";
const spec = (ids) => Object.freeze({ title: "R", sections: Object.freeze([...ids].map((id) => Object.freeze({ id }))) }), ids = (s) => s.sections.map((x) => x.id).join("");
test("move: in front of a part, to the end, and nowhere", () => {
  const s = spec("abcd"); assert.equal(ids(run(s, { op: "move", id: "c", before: "a" })), "cabd"); assert.equal(ids(run(s, { op: "move", id: "a", before: null })), "bcda");
  for (const o of [{ id: "b", before: "b" }, { id: "b", before: "c" }, { id: "d", before: null }, { id: "x", before: "a" }]) assert.equal(run(s, { op: "move", ...o }), s, "no step for Undo");
});
test("step: one place up or down, never past an end", () => { const s = spec("abc"); assert.equal(ids(run(s, { op: "step", id: "b", by: 1 })), "acb"); assert.equal(run(s, { op: "step", id: "a", by: -1 }), s); assert.equal(run(s, { op: "step", id: "c", by: 1 }), s); });
test("add: in front of a part, or at the end when that part is gone", () => { const s = spec("ab"), part = { id: "n" }; assert.equal(ids(run(s, { op: "add", part, before: "b" })), "anb"); assert.equal(ids(run(s, { op: "add", part, before: null })), "abn"); assert.equal(ids(run(s, { op: "add", part, before: "gone" })), "abn"); });
test("remove takes one part and leaves the rest as they are", () => { const s = spec("abc"), n = run(s, { op: "remove", id: "b" }); assert.equal(ids(n), "ac"); assert.equal(n.sections[0], s.sections[0]); assert.equal(run(s, { op: "remove", id: "x" }), s); });
test("after: the next part, or the end", () => { const s = spec("ab"); assert.equal(after(s, "a"), "b"); assert.equal(after(s, "b"), null); assert.equal(after(s, "x"), null); });

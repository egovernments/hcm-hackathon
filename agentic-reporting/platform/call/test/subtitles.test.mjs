import assert from "node:assert/strict";
import { test } from "node:test";
import { SAY } from "../lib/words.mjs";
import { at, past, pieces, ROOM } from "../public/js/pieces.js";

const LONG = `I heard: ${"In Belozu the team has given out all its medicine and the children are waiting at the school since this morning. ".repeat(3)}Please send more. Is that right?`;
test("subtitles: every piece can be read at a glance, and together they are what was said", () => {
  for (const t of [...Object.values(SAY).filter((s) => typeof s === "string"), LONG, "x".repeat(300), "Yes."]) { const p = pieces(t); assert.ok(p.every((x) => x && x.length <= ROOM), t); assert.equal(p.join("").replaceAll(" ", ""), t.replaceAll(" ", "")); }
  assert.deepEqual(pieces("Two supervisors have called. In Triavizu, medicine is running out."), ["Two supervisors have called. In Triavizu, medicine is running out."]);
});
test("subtitles: they go with the sound, from the first piece to the last, never backwards", () => {
  const cut = pieces(LONG); let was = 0; assert.equal(at(cut, 0, null), 0);
  for (let s = 0; s <= 30; s += 0.1) { const i = at(cut, s, 30); assert.ok(i === was || i === was + 1); was = i; } assert.equal(was, cut.length - 1);
  assert.equal(at(cut, 999, null), cut.length - 1); assert.equal(at([], 3, null), 0);
});
test("a running sentence stands in the subtitles only, and moves into the list when the desk begins the next one", () => {
  const d = (text) => ({ who: "desk", text }), c = (text) => ({ who: "caller", text }); assert.equal(past([]), 0); assert.equal(past([d("a")]), 0); assert.equal(past([d("a"), c("b"), c("c")]), 0); assert.equal(past([d("a"), c("b"), d("e")]), 2);
});

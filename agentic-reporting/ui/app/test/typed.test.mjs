// Before typed numbers go to somebody who sees less, the writer is asked: which texts count, and which readers.
import assert from "node:assert/strict"; import test from "node:test";
import { someSeeLess, typedIn, whoReads } from "../src/edit/typed.ts";
const pack = { reports: [{ key: "k", title: "K", answers: "?", sections: [{ title: "Under 80%", note: "The target is 95%." }] }] };
const spec = (x, s = {}) => ({ title: "R", subtitle: "", basedOn: "k", sections: [{ id: "a", title: "Under 80%", note: "The target is 95%.", show: "bar", ...s }], ...x });
test("words that came with the report don't count, typed ones do", () => {
  assert.deepEqual(typedIn(pack, spec({})), []); assert.deepEqual(typedIn(pack, spec({ subtitle: "We reached 4,812 children" })), ["We reached 4,812 children"]);
  assert.deepEqual(typedIn(pack, spec({}, { note: "Only 12 left", auto: false, title: "Down by 7" })), ["Down by 7", "Only 12 left"]);
});
test("a number inside {{ }} counts as typed: nothing fills it in", () => assert.deepEqual(typedIn(pack, spec({}, { note: "{{81 left|a}}" })), ["{{81 left|a}}"]));
test("dates and cycles are no figures, nor is a heading the app wrote", () => assert.deepEqual(typedIn(pack, spec({ subtitle: "Cycle 2, 30 July to 3 August 2026" }, { title: "Top 10", auto: true })), []));
test("readers above are fine; below, beside and unknown ones are asked about", () => {
  const r = (code, inReport = true) => ({ inReport, area: { code } });
  assert.equal(someSeeLess("S|A", [r("*"), r("S"), r("S|A")]), false); assert.equal(someSeeLess("*", [r("*")]), false);
  for (const x of [r("S|B"), r("S|A|w"), undefined, r(undefined)]) assert.equal(someSeeLess("S|A", [r("*"), x]), true); assert.equal(someSeeLess("S|A", [r("S|B", false)]), false); assert.equal(someSeeLess("*", [r("S")]), true);
});
test("who reads the words: everyone, but partners only what is marked for them", () => {
  assert.match(whoReads({ audience: "internal" }, {}), /^Everyone who gets/); assert.match(whoReads({ audience: "partner" }, { internalOnly: false }), /^Everyone who gets/);
  assert.match(whoReads({ audience: "partner" }, {}), /don't get this text/); assert.match(whoReads({ audience: "partner" }, { show: "text" }), /don't get this part/);
});

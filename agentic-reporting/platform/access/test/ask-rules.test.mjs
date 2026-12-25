import { test } from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { NO_RULES, askAge, newWordsInAddress, readAskRules, splitsByListOnly, withNewWords } from "../data-service/ask-rules.mjs";
const R = { oldValues: { level: { Old: "New" } }, listOnly: ["visit_time"] }, f = (dimension, value, op = "eq") => ({ dimension, op, value });
test("old words in filters, wherever they stand; nothing else changes", () => {
  const q = { title: "Old", queries: { a: { kind: "value", measure: "m", filters: [f("level", "Old"), f("level", ["Old", "New"], "in"), f("place", "Old")] } } }, before = JSON.stringify(q), n = withNewWords(R, q); assert.equal(JSON.stringify(q), before); assert.deepEqual(n.queries.a.filters.map((x) => x.value), ["New", ["New"], "Old"]); assert.equal(n.title, "Old");
  for (const x of [f("constructor", "name"), f("level", "constructor"), f("level", null), null, 3, []]) assert.deepEqual(withNewWords(R, x), x);
});
test("the same in an address", () => {
  const u = new URL(`http://x/a?q=${encodeURIComponent(JSON.stringify({ kind: "value", filters: [f("level", "Old")] }))}&f_level=Old,Other&f_place=Old&title=Old`); newWordsInAddress(R, u); assert.equal(JSON.parse(u.searchParams.get("q")).filters[0].value, "New"); assert.deepEqual([u.searchParams.get("f_level"), u.searchParams.get("f_place"), u.searchParams.get("title")], ["New,Other", "Old", "Old"]);
  const v = new URL("http://x/a?q=%7B%22b%22%3A1%7D&w=a%20b"), s = v.search; newWordsInAddress(R, v); assert.equal(v.search, s);
});
test("a list-only key: in a list or a filter only", () => {
  for (const q of [{ kind: "breakdown", dimension: "visit_time" }, { kind: "series", by: "visit_time" }, { kind: "points", color: "visit_time" }, { kind: "points", label: "visit_time" }, { kind: "breakdown", dimension: "lga", something: { new: ["visit_time"] } }, { dimension: "visit_time" }]) assert.equal(splitsByListOnly(R, q), "visit_time");
  for (const q of [{ kind: "rows", columns: ["visit_time"], orderBy: { key: "visit_time" } }, { kind: "value", measure: "m", filters: [f("visit_time", "x")] }, null, undefined, "visit_time"]) assert.equal(splitsByListOnly(R, q), null); assert.equal(splitsByListOnly(NO_RULES, { dimension: "visit_time" }), null);
});
test("no file: no rules. A broken or unknown one: an error, never a guess", () => {
  const d = mkdtempSync(join(tmpdir(), "ask-")), p = join(d, "pack.yaml"), w = (x) => writeFileSync(join(d, "ask-rules.json"), x); assert.deepEqual(readAskRules(p), NO_RULES); assert.equal(askAge(p), "none"); w(JSON.stringify({ $note: "x", ...R })); assert.deepEqual(readAskRules(p), R); assert.notEqual(askAge(p), "none");
  for (const x of ["{", "[]", "null", '{"listOnly":"a"}', '{"listOnly":[1]}', '{"oldValues":{"a":["b"]}}', '{"oldValues":{"a":{"b":1}}}', '{"other":1}']) { w(x); assert.throws(() => readAskRules(p), x); } rmSync(d, { recursive: true });
});
test("true and false in a filter mean the word that is stored", () => {
  const B = { oldValues: { seen: { true: "Yes", false: "No" } }, listOnly: [] };
  assert.deepEqual([withNewWords(B, f("seen", true)), withNewWords(B, f("seen", [true, false], "in")), withNewWords(B, f("other", true))], [f("seen", "Yes"), f("seen", ["Yes", "No"], "in"), f("other", true)]);
});

// "Send a message": the person says what it is about. Nothing is chosen for them, and each choice is a kind the engine really takes and has a rule for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ABOUT, EXAMPLES, missingIn, sparedOf } from "../public/js/capture.js";

test("nothing goes out before the person has said what it is about, and nothing is chosen for them", () => {
  assert.equal(missingIn({ type: null, text: "We have none left" }).field, "type");
  assert.equal(missingIn({ type: "something", text: "We have none left" }).field, "type");
  assert.equal(missingIn({ type: "report.received", text: "  " }).field, "text");
  assert.match(missingIn({ type: "report.received", text: "x".repeat(1003) }).text, /by 3 characters/);
  for (const [type] of ABOUT) assert.equal(missingIn({ type, text: "x" }), null);
});
test("every example says what it is about, and only a report of a child that felt ill is kept from the model", () => {
  const kinds = ABOUT.map(([k]) => k);
  for (const [label, , type] of EXAMPLES) assert.ok(kinds.includes(type), label);
  assert.deepEqual(kinds.filter(sparedOf), ["side_effect.reported"]);
});
test("the engine takes every kind that is offered, and has a rule for it", async () => {
  const door = await readFile(new URL("../../core/http/writing.mjs", import.meta.url), "utf8"), takes = /KINDS = (\[[^\]]+\])/.exec(door)[1];
  const rules = (await Promise.all(["stock-out", "side-effect", "health"].map((f) => readFile(new URL(`../../gate/rules/${f}.yaml`, import.meta.url), "utf8")))).join("\n");
  for (const [type] of ABOUT) { assert.ok(JSON.parse(takes).includes(type), type); assert.ok(rules.includes(`type: ${type} `), type); }
});

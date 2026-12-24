// "Look closer at this figure" stands under the figure it opens, not between the title and the facts of the report.
import { test } from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import vm from "node:vm";
import { drawBlocks } from "../src/read/blocks.mjs";

const script = readFileSync(new URL("../src/read/drill-page.js", import.meta.url), "utf8");
const where = (page) => { let got; const at = (n) => ({ after: (b) => { got = [n, b.textContent]; } });
  vm.runInNewContext(script, { document: { addEventListener() {}, createElement: () => ({}), querySelector: (q) => q === "[data-drill]" ? { dataset: { drill: "/r/x", at: "[]" } } : q.split(", ").map((x) => page.includes(x) && at(x)).find(Boolean) || null } }); return got; };

test("the button stands under the main figure, and at the top only when the report has none", () => {
  assert.match(drawBlocks({ blocks: [{ type: "answer", line: "Target achievement 85.2%.", places: [] }] }, { map: () => "" }), /<section class="rb-answer"><p class="rd-lead">/);
  assert.deepEqual(where([".rb-answer .rd-lead", "[data-closer]"]), [".rb-answer .rd-lead", "Look closer at this figure"]);
  assert.deepEqual(where([".rd-verdict"]), [".rd-verdict", "Look closer at this figure"]);
  assert.deepEqual(where(["[data-closer]"]), ["[data-closer]", "Look closer"]);
});

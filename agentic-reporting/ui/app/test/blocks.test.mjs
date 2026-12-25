// The page draws the file service's own blocks: every word and figure of them, in their order, and nothing typed reaches the page as markup. blocks.json is what services/export/tests/test_layout.py builds.
import assert from "node:assert/strict"; import test from "node:test"; import { readFileSync } from "node:fs";
import { drawBlocks } from "../src/read/blocks.mjs";
const report = JSON.parse(readFileSync(new URL("blocks.json", import.meta.url), "utf8")), flat = (h) => h.replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_m, c) => String.fromCharCode(c)).replace(/\s+/g, " ");
test("every title, finding and table cell of the blocks is on the page, in order", () => {
  const t = flat(drawBlocks(report)); let at = 0, n = 0;
  for (const b of report.blocks) if (b.title) { const i = t.indexOf(b.title, at); assert.ok(i >= at, b.title); at = i; n++; }
  for (const b of report.blocks) for (const x of [b.finding, b.note, b.below, b.notice?.why, ...(b.table?.rows.flat() ?? []), ...(b.tiles ?? []).flatMap((y) => [y.title, y.value])]) if (x) { assert.ok(t.includes(x.replace(/\s+/g, " ")), x); n++; }
  assert.ok(n > 40, String(n));
});
test("nothing somebody typed becomes markup", () => {
  const bad = '<img src=x onerror="alert(1)">', x = structuredClone(report), swap = (o) => { for (const k of Object.keys(o)) if (["title", "note", "label", "line", "name", "finding"].includes(k) && typeof o[k] === "string") o[k] = bad; else if (o[k] && typeof o[k] === "object") swap(o[k]); }; swap(x.blocks);
  x.blocks.find((b) => b.text).text = [{ item: true, bits: [[bad, true]] }]; const h = drawBlocks(x); assert.ok(!h.includes("<img")); assert.ok(h.includes("&#60;img"));
});
test("a list closes before the next paragraph", () => { const b = structuredClone(report.blocks.find((x) => x.type === "part")); b.text = [{ item: false, bits: [["a", false]] }, { item: true, bits: [["b", false]] }, { item: false, bits: [["c", false]] }]; assert.match(drawBlocks({ blocks: [b] }), /<p>a<\/p><ul class="rd-list"><li>b<\/li><\/ul><p>c<\/p>/); });
test("maps and closer looks come from the page, under their own part", () => { const b = { ...report.blocks.find((x) => x.type === "part"), id: "m", chart: { kind: "map" }, table: null }; const h = drawBlocks({ blocks: [b] }, { map: (id) => `[map ${id}]`, under: (id) => `[closer ${id}]` }); assert.match(h, /\[map m\][\s\S]*\[closer m\]<\/section>/); });
test("a block this page doesn't know is an error, never left out silently", () => assert.throws(() => drawBlocks({ blocks: [{ type: "new" }] }), /Unknown block/));

// The same mark stands in front of the name in the tools' pages too, and nowhere an empty box "Logo".
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import test from "node:test";
import { MARK } from "../src/frame/frame.mjs";
const lines = (s) => [...s.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
for (const f of ["warehouse/sqlpage/web/index.html", "storage/web/index.html", "access/console/ui/app.js"]) test(`${f} shows the mark of the reports app`, () => {
  const page = readFileSync(new URL("../../../platform/" + f, import.meta.url), "utf8"), mark = page.match(/<svg class="mark[^>]*>.*?<\/svg>/)?.[0];
  assert.ok(mark, "no mark"); assert.deepEqual(lines(mark), lines(MARK)); assert.doesNotMatch(page, />Logo<\/span>/);
});

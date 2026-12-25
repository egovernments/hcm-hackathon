// The mark stands in the header, and no empty box "Logo".
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import test from "node:test";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
test("Report setup takes the mark from the reports app", () => { const src = read("../src/Shell.tsx"); assert.match(src, /import \{ MARK\b/); assert.doesNotMatch(src, /Logo<\/span>/); });

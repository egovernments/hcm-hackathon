// The mark of the reports app stands in the header, and no empty box "Logo". Built page included, because that is what people get.
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import test from "node:test"; import { MARK } from "../../app/src/frame/frame.mjs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
test("Report setup takes the mark from the reports app", () => { const src = read("../src/app.tsx"); assert.match(src, /import \{ MARK \}/); assert.doesNotMatch(src, /Logo<\/span>/); });
test("the built page has it", () => { const js = read("../web/app.js"); assert.ok(js.includes(MARK.match(/<path.*(?=<\/svg>)/)[0])); assert.ok(!js.includes("dg-logo-slot")); });

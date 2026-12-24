// A saved report opened with changes that were never saved: the page says so and leads back. The old reports app said "Changed since version N".
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { shelf } from "../src/report/shelf.ts";
const src = (f) => readFileSync(new URL(`../src/setup/${f}`, import.meta.url), "utf8"), page = src("setup.tsx"), line = src("unsaved.tsx");
const saved = { title: "T", audience: "internal", range: { last: 7 }, sections: [] };
test("the saved report's address opens the draft of that report, never the draft of another one or of a new one", () => {
  const s = shelf(() => {}); s.write("draft-a", { ...saved, audience: "partner", range: undefined }, { id: "r_1", version: 1 }); s.write("draft-b", { ...saved, id: "" }, null);
  assert.equal(s.ofSaved("r_1").id, "draft-a"); assert.equal(s.ofSaved("r_2"), null);
});
test("a draft turned into the partner version counts as changed: audience and dates are both compared", () => {
  assert.match(page, /const texts = \(s: Spec\) => \{ const \{ id: _i, sections, \.\.\.x \}/); assert.match(page, /texts\(d\.spec\) !== texts\(base\.current\)/);
});
test("the line stands on the page, with since when, and the way back asks first and can be undone", () => {
  assert.match(page, /\{found && saved && partsChanged && <Unsaved at=\{found\.at\}/); assert.match(page, /if \(confirm\("Go back to the saved version\?[^"]*"\)\) change\(base\.current!\)/);
  assert.match(line, /Unsaved changes\{at && ` from \$\{since\(at\)\}`\}/); assert.match(line, /You see your changes, not the saved report\. Saving or sending uses them\./); assert.match(line, />Back to the Saved Version</);
});
test("beside the buttons it says which version was changed, as the old app did", () => assert.match(page, /here && saved && partsChanged && `Changed since version \$\{saved\.version\}\. `/));
test("every way of saving moves the saved version along, so the way back never leads to an older one", () => assert.equal(page.match(/setKept\((?:asIs|texts\(x\.saved\.spec as Spec\))\);[^\n]{0,20}base\.current = |setKept\(asIs\); setNote\(""\); base\.current = /g)?.length, 3));

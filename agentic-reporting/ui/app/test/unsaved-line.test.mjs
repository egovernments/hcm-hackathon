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
  assert.match(page, /\{found && \(saved \? partsChanged : theirs && asIs !== texts\(base\.current!\)\) && <Unsaved at=\{found\.at\} shared=\{!saved\}/); assert.match(page, /if \(confirm\("Go back to the saved version\?[^"]*"\)\) change\(base\.current!\)/);
  assert.match(line, /Unsaved changes\{at && ` from \$\{since\(at\)\}`\}/); assert.match(line, /You see your changes, not the \{shared \? "report that was shared with you" : "saved report"\}\. Saving or sending uses them\./); assert.match(line, /"Back to the Saved Version"/);
});
test("beside the buttons it says which version was changed, as the old app did", () => assert.match(page, /here && !!saved\?\.version && partsChanged && `Changed since version \$\{saved\.version\}\. `/));
test("every way of saving moves the saved version along, so the way back never leads to an older one", () => assert.equal(page.match(/setKept\((?:asIs|texts\(x\.saved\.spec as Spec\))\);[^\n]{0,20}base\.current = |setKept\(texts\(n\)\); setNote\(""\); base\.current = /g)?.length, 3));
const main = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
test("unfinished work on a report somebody else shared says so too, and the way to the shared one leaves the work where it is", () => {
  assert.match(page, /\(d\.saved \|\| \(theirs && drafts\.get\(here\.draftId\)\)\)/, "without unfinished work nothing is claimed"); assert.match(page, /back=\{!saved \? here!\.onOriginal :/); assert.match(main, /onOriginal=\{\(\) => open\.saved && edit\(open\.saved\.spec, open\.saved, false\)\}/, "a new place to keep, so the other isn't written over"); assert.match(line, /They also stay under Reports\./);
});
test("the partner version is named by itself, and its parts aren't called empty", () => { assert.match(page, /spec\.audience === "partner" && !d\.can\.partnerOnly && !d\.quiet && <p class="q su-theirs">This is the partner version\./); assert.match(readFileSync(new URL("../src/edit/PdfDesk.tsx", import.meta.url), "utf8"), /spec\.audience === "partner" \? "Partners don't get them, or get them under another title\."/); });
test("work brought over from the old app belongs to the report whose number it carries, never to one that only looks like it", () => {
  assert.match(main, /const of = d\.saved\?\.id \?\? \(\/\^r_\/\.test\(d\.spec\.id \?\? ""\) \? d\.spec\.id : ""\); if \(!of\) edit\(d\.spec, null, false, at\)/); assert.match(main, /The report this belongs to can't be opened now\. Your unfinished work is here\./);
  const s = shelf(() => {}); s.write("moved-1", { ...saved, id: "r_9", audience: "partner" }, null); s.write("moved-2", { ...saved, id: "" }, null); assert.equal(s.ofSaved("r_9").id, "moved-1"); assert.equal(s.ofSaved("r_8"), null);
});

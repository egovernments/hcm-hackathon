// Two editors became one page. Whatever the first one shows or asks for has a place on the new page, or behind its button "More Settings".
// A new component, menu entry or dialog in src/Editor.tsx fails here until somebody has written down where it is on the new page.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8"), old = src("Editor.tsx"), page = src("setup/setup.tsx"), words = src("setup/unlike.tsx"), line = src("superset/index.tsx");
/** Shown by itself, without a click: on the new page it has to stand there by itself too, because nobody looks for it behind a button. */
const BY_ITSELF = { DraftLine: [page, /!deep && !d\.quiet && <DraftLine spec=/], ClaimGate: [page, /ownWords\(pack, spec as AppSpec\) && <OwnWords spec=/], DatesBar: [page, /<Who d=\{d\}/], Page: [page, /<Preview spec=/] };
/** Behind a click before, and behind "More Settings" now, which opens the first editor over the page. */
const BEHIND = new Set(["ChangePanel", "CountedPanel", "SuppliedCounted", "ReportPanel", "Borrow", "SaveDialog", "Versions", "SendDialog", "ToSuperset", "Pop", "Picture", "Starts", "Icon"]);
test("every component of the first editor has a place", () => {
  const used = [...new Set([...old.matchAll(/<([A-Z]\w+)[\s/>]/g)].map((m) => m[1]))].filter((n) => !["HTMLElement", "HTMLDivElement", "HTMLInputElement", "Focus", "Saved", "Spec", "Partial", "Record", "Set", "Map"].includes(n));
  assert.deepEqual(used.filter((n) => !BY_ITSELF[n] && !BEHIND.has(n)), [], "write down where these are on the new page"); for (const [n, [t, r]] of Object.entries(BY_ITSELF)) assert.match(t, r, n);
});
test("the first editor opens from the new page, with the report as it stands", () => { assert.match(page, /setDeep\(\{ spec: own\.withPlan\(pack, spec as AppSpec, plan\.last\), saved: whole\(\) \?\? theirs \}\)/); assert.match(page, /<OldEditor key="more" within start=\{deep\.spec\}/); });
test("a report from a dashboard: what changed, and the update", () => {
  assert.match(line, /changed\/\$\{encodeURIComponent\(dash\)\}\?since=/); assert.match(line, /listed\.then\(\(\) => get\(`changed/, "after the list of dashboards, because the bridge takes two questions at a time"); assert.match(line, />See what changed</); assert.match(line, /The dashboard has changed\. Update the report\?/); assert.match(line, /onClick=\{redo\}/);
  // Only the report waits while the browser is at Superset: changes to who gets it are saved before that.
  assert.match(page, /first=\{d\.can\.may && JSON\.stringify\(plan\) !== was/); assert.match(line, /if \(first\) \{ setErr\(first\); return; \}/);
});
test("words that don't match the figures are named before anything is sent", () => { assert.match(words, /useClaimCheck\(spec, scoped\?\.spec, !!scoped\?\.pending, go\)/); assert.match(words, /<ClaimSummary \/>/); });
test("somebody else's report says so, and the reading page's Send leads to who gets it", () => { assert.match(page, /Saving makes your own report\./); assert.match(page, /here\?\.send \? 2 : 0/); });
test("a preview whose pages can't be read says so instead of updating for ever", () => { const t = src("setup/preview.tsx");
  assert.match(t, /await load\(m, c\.signal\);[^\n]*?\}\)\.catch\(\(e\) => \{ if \(!c\.signal\.aborted[^\n]*?setErr\(e\); setBusy\(false\)/); });
test("a report somebody else shared keeps its history under More Settings, and is never the one saved over", () => {
  assert.match(page, /\[theirs\] = useState\(\(\) => \(here\?\.savedStart\?\.right === "view" \? here\.savedStart : null\)\)/); assert.match(page, /right: theirs \? "own" :/, "what they save themselves is theirs"); assert.match(page, /\{theirs && !saved && <p class="q su-theirs">/); assert.match(page, /ownOnly = \(v: KeptReport \| null\) => \(v\?\.right === "view" \? null : v\)/);
  assert.match(page, /onDraft=\{\(s, v\) => here\?\.onDraft\(s, ownOnly\(v\) \?\? theirs\)\}/); assert.match(page, /here\.onKeep\(spec as AppSpec, whole\(\) \?\? theirs\)/); assert.match(page, /here\.onDraft\(partsChanged \? spec as AppSpec : null, whole\(\) \?\? theirs\)/); assert.match(page, /after1\.current = \{ spec: s, saved: ownOnly\(v\) \}/); assert.match(old, /disabled=\{!saved\}[^\n]*?<b>History<\/b>/);
});
test("what the sharing service says about the list of versions stands under it", () => {
  assert.match(src("store.ts"), /note: d\.note \?\? "" \};/); assert.match(src("History.tsx"), /\[h\.missing \?\? h\.note, v\.note\]\.filter\(Boolean\)/);
});

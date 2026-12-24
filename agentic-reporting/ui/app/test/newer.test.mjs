// Unfinished work saved over a newer version: the page asks, and nothing is saved over in silence.
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import test from "node:test"; import { beganFrom } from "../src/setup/began.ts";
const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8"), page = src("setup/setup.tsx"), main = src("main.tsx"), ask = src("setup/newer.tsx");
test("work that doesn't say where it began never counts as begun from the newest version", () => {
  assert.equal(beganFrom(undefined, { version: 4, right: "own" }), 0, "no report has version 0: the sharing service refuses it"); assert.equal(beganFrom(3, { version: 4, right: "own" }), 3); assert.equal(beganFrom(0, { version: 4, right: "own" }), 0, "also when it was kept once more");
  assert.equal(beganFrom(undefined, { version: 1, right: "own" }), 1, "the first version can't have been passed"); assert.equal(beganFrom(undefined, { version: 4, right: "view" }), 4, "a shared report is never saved over");
});
test("both ways into unfinished work use that rule", () => { assert.equal(main.match(/version: beganFrom\(d\.saved\?\.version, s\)/g)?.length, 2); assert.doesNotMatch(main, /d\.saved\?\.version \?\? s\.version/); });
test("a refusal because of a newer version leads to the question, for every way of saving", () => {
  assert.match(page, /r\.code === "CHANGED_SINCE" && saved\) \{ newer\.ask\(\(\) => doing\(what, f\)\)/); assert.match(page, /saved: newer\.over\.now === undefined \? saved : newer\.over\.now/); assert.match(page, /newer\.over\.now = undefined; setBusy\(""\);\n  \}/, "the answer holds for one saving only");
  for (const w of ["Save on Top", "Save as a New Report", "See the Saved Report", "Not Now"]) assert.ok(ask.includes(w), w);
});
test("a new report takes neither the plan nor the title of the first one", () => { assert.match(page, /newer\.over\.now !== null && \{ scheduleId: s0\?\.id \}/); assert.match(page, /partnerSend: newer\.over\.now !== null && p0 && \{/); assert.match(page, /title: freeTitle\(spec\.title, \[spec\.title\]\)/); });

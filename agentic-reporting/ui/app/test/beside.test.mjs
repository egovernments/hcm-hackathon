// The line "still being checked" stands only while the screens from before can be reached.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { beside } from "../src/frame/beside.ts";
test("both screens, one of them, none", () => {
  const both = { app: "https://a.org/", setup: "https://s.org/" };
  assert.deepEqual(beside(both, false), [["https://a.org/", "Reports as before"], ["https://s.org/", "Report setup as before"]]);
  assert.deepEqual(beside(both, true), [["https://s.org/", "Report setup as before"]]); assert.deepEqual(beside({ app: "", setup: "" }, false), []);
});
test("without the old screens the whole line is gone", () => assert.match(readFileSync(new URL("../src/Shell.tsx", import.meta.url), "utf8"), /\{old\.length > 0 && <p className="being-checked">/));

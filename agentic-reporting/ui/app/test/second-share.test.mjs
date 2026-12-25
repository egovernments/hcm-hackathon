// The share where the campaign has started stands at the top only where it explains the first figure. 85.2% with 85.5% under it only made people ask which is right.
import test from "node:test"; import assert from "node:assert/strict";
import { whereStarted } from "../src/read/started.mjs";
const left = { postponed: 200, waiting: 300 }, cycle = "Cycle 3", at = (whole, last) => whereStarted({ whole, last, left, cycle });
test("close together: nothing at the top, both figures in the detail", () => {
  const x = at({ overall: .852, started: .855 }, { overall: .807, started: .816 });
  assert.equal(x.short, ""); assert.match(x.line, /85\.2% of the whole target; 85\.5% where/); assert.equal(x.word, "");
});
test("far apart, or another status: it stays at the top", () => {
  assert.equal(at({ overall: .62, started: .93 }, { overall: .1, started: .9 }).short, "Where the campaign has started, it reached 93.0%.");
  assert.equal(at({ overall: .69, started: .71 }, { overall: .6, started: .7 }).short, "Where the campaign has started, it reached 71.0%.");
});
test("a report about one cycle follows the same rule", () => {
  assert.equal(at(null, { overall: .807, started: .816 }).short, ""); assert.match(at(null, { overall: .807, started: .816 }).line, /81\.6%/);
  assert.equal(at(null, { overall: .6, started: .9 }).short, "Where cycle 3 has started, it reached 90.0%.");
});
test("a cycle that has not started is still said", () => assert.equal(at({ overall: .62, started: .93 }, { overall: 0, started: null }).short, "Cycle 3 has not started here."));

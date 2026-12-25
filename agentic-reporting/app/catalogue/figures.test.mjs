import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { define } from "./definitions.mjs";
import { PERCENT, percent, percentValue, spokenPercent } from "./figures.mjs";

const read = (f) => JSON.parse(readFileSync(join(import.meta.dirname, f), "utf8"));
test("a share has one decimal, halves go up, and it never rounds up to a limit", () => {
  for (const [x, t] of [[0.8519994632313473, "85.2%"], [0.9, "90.0%"], [0.8505, "85.1%"], [0.6996, "69.9%"], [0.7, "70.0%"], [0.9496, "94.9%"], [0.9997, "99.9%"], [1, "100.0%"], [1.0004, "100.0%"], [0, "0.0%"], [-0.0568, "-5.7%"]]) assert.equal(percent(x), t, `${x}`);
});
test("said aloud, only a .0 may go; the value never changes", () => { for (const [x, t] of [[0.95, "95%"], [0.9496, "94.9%"], [0.6996, "69.9%"], [1, "100%"], [0, "0%"], [0.3166, "31.7%"], [0.1004, "10%"], [null, "No records"]]) { assert.equal(spokenPercent(x), t, `${x}`); if (x !== null) assert.equal(parseFloat(t), percentValue(x)); } });
test("no figure is not 0%", () => { assert.equal(percent(null), "No records"); assert.equal(percent(undefined, "No target"), "No target"); assert.equal(percentValue(0 / 0), null); });
test("the code and the pack folder name the same decimals and limits", () => { const { decimals, limits } = read("../packs/campaign/formats.json").formats.percent; assert.deepEqual(PERCENT, { decimals, limits }); });
test("definitions.json is what the pack says today", () => assert.deepEqual(read("definitions.json"), define()));
test("every share a report is measured by has one name, and no two measures share one", () => {
  const { measures } = define(), by = Map.groupBy(Object.entries(measures), ([, m]) => m.name);
  assert.equal(measures.target_achievement.name, "Target achievement"); assert.equal(measures.target_achievement.format, "percent");
  assert.deepEqual([...by].filter(([, l]) => l.length > 1).map(([n, l]) => `${n}: ${l.map(([k]) => k).join(", ")}`), []);
});
test("a share of the target is empty where nothing was recorded, never 0%", () => {
  const { measures } = define(), goals = /\/ (target|target_nets|target_households|target_people|target_whole|target_nets_whole|target_cycle_\d)\b/;
  const shares = Object.entries(measures).filter(([k, m]) => m.format === "percent" && goals.test(m.formula ?? "") && !k.startsWith("past_"));
  assert.ok(shares.length >= 10);
  for (const [k, m] of shares) {
    const zero = Object.fromEntries(m.parts.map((p) => [p, p.startsWith("target") ? 100 : 0])), v = Number(new Function(...Object.keys(zero), `return ${m.formula}`)(...Object.values(zero)));
    assert.ok(!Number.isFinite(v), `${k} gives ${v} where there are no records`);
  }
});

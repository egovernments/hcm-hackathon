// "Cycle summary" is about one cycle: its card, its dates and its page say which. Before, the card gave cycle 3's share as the whole target's.
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
import { cycleWords, firstSaid } from "../src/cardWords.ts";
import { aboutCycle } from "../src/untimed.mjs";
const T = { ...cycleWords.en, reached: (v) => `${v} of the target was reached.`, reachedBy: (x, v) => `${x} reached ${v} of its target.`, one: (l, v) => `${l}: ${v}.` };
const C3 = [{ dimension: "cycle", op: "eq", value: "Cycle 3" }], share = { label: null, area: "", shown: "85.7%" };
const reports = JSON.parse(fs.readFileSync(new URL("../../../app/catalogue/catalogue.json", import.meta.url))).reports, of = (k) => reports.find((r) => r.key === k);
test("the card names the cycle", () => {
  assert.equal(firstSaid(T, { filters: C3 }, share), "Cycle 3 reached 85.7% of its target.");
  assert.equal(firstSaid(T, { filters: C3 }, { ...share, area: "Zemebodor" }), "Cycle 3 reached 85.7% of its target in Zemebodor.");
  assert.equal(firstSaid(T, { filters: C3 }, { ...share, area: "Zemebodor", large: true }), "Cycle 3 reached 85.7% of its target in Zemebodor.");
  assert.equal(firstSaid(T, { filters: C3 }, { label: "Treated", area: "", shown: "1,234" }), "Treated in cycle 3: 1,234.");
  assert.equal(firstSaid({ ...T, ...cycleWords.fr }, { filters: C3 }, share), "Le cycle 3 a atteint 85.7% de son objectif.");
});
test("a card about the whole campaign stays as it was", () => {
  assert.equal(firstSaid(T, {}, { ...share, area: "Zemebodor" }), "85.7% of the target was reached."); assert.equal(firstSaid(T, {}, { ...share, area: "Zemebodor", large: true }), "Zemebodor reached 85.7% of its target.");
  for (const q of [{}, { filters: [{ dimension: "state", op: "eq", value: "Zemebodor" }] }]) assert.equal(firstSaid(T, q, share), "85.7% of the target was reached.");
  assert.equal(firstSaid(T, {}, { label: "Lost from cycle 1 to 2", area: "", shown: "3.0%" }), "Lost from cycle 1 to 2: 3.0%.");
});
test("Cycle summary is about cycle 3, though one list has every cycle; the other reports are not", () => {
  assert.equal(aboutCycle(of("cycle-summary")), "Cycle 3");
  for (const r of reports.filter((r) => r.key !== "cycle-summary")) assert.equal(aboutCycle({ sections: r.sections ?? [] }), null, r.key);
});
test("one part about another cycle, or about all of them: no cycle for the whole report", () => {
  const s = (filters, dimension) => ({ show: "kpi", query: { kind: "value", measure: "treated", filters, dimension } });
  assert.equal(aboutCycle({ sections: [s(C3), s([])] }), null); assert.equal(aboutCycle({ sections: [s([], "cycle")] }), null); assert.equal(aboutCycle({ sections: [] }), null);
});

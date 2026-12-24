// A share is written the same in the gate, in a message and on the page: one decimal, and never rounded up to a limit it hasn't reached.
import { test } from "node:test";
import assert from "node:assert/strict";
import { render } from "../../agents/patterns.mjs";
import { measured } from "../../ui/public/js/words.js";
import { BELOZU, world } from "./world.mjs";

for (const [count, value, text] of [[9500, 95, "95.0%"], [9496, 94.9, "94.9%"], [6996, 69.9, "69.9%"], [9996, 99.9, "99.9%"], [8520, 85.2, "85.2%"], [0, 0, "0.0%"], [10400, 104, "104.0%"]])
  test(`${count} of 10,000 is ${text}, in the gate, in a message and on the page`, async () => {
    const w = world({ targets: { [BELOZU]: { day: 10_000, campaign: 10_000 } } });
    w.add("delivery.recorded_batch", { count, unit: "treatments" }); await w.rest();
    for (const name of ["coverage.today", "coverage.campaign"]) {
      const f = w.gate.fact(name, { place: BELOZU }); assert.equal(f.value, value, name); assert.equal(measured(f), text, name);
    }
    const f = (name) => w.gate.fact(name, { place: BELOZU });
    assert.match(render({ pattern: "coverage-behind-today", place: BELOZU, facts: [f("coverage.today"), f("coverage.campaign")] }).text, new RegExp(`(^|[^\\d.])${text.replace(".", "\\.")}`));
  });
test("not known stays not known, and other figures keep their form", () => {
  assert.equal(measured({ value: null, unit: "percent" }), "Not known"); assert.equal(measured({ value: null, under: 5, unit: "percent" }), "Under 5%"); assert.equal(measured({ value: 1284, unit: "doses" }), "1,284 doses");
});

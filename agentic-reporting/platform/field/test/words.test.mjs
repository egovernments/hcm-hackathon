import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, clock, lasting, later, often, range, short, tenth, whole } from "../public/js/words.js";
const s = (low, middle, high) => ({ ours: { treated: { low, middle, high } } });
test("the middle first, then the range; and plainly when nothing is gained", () => {
  assert.equal(answer(s(-2, 33, 109)), "On top of HCM on phones, about 33 more children treated in four days, of 4,436 planned visits. In 8 of 10 rounds: between 2 fewer and 109 more.");
  assert.match(answer(s(0, 37.2, 124)), /about 37 more .* between 0 and 124 more\.$/); assert.match(answer(s(-50, 0.4, 3)), /adds nothing to HCM on phones\. In 8 of 10 rounds: between 50 fewer and 3 more\.$/);
  assert.match(answer(s(-50, -4, 0)), /adds nothing to HCM on phones: about 4 fewer children treated\. .* between 50 fewer and none\.$/); assert.equal(short(s(0, 33, 1)), "The engine adds about 33 children."); assert.equal(short(s(0, 0, 1)), "The engine adds nothing.");
});
test("numbers and times", () => {
  assert.deepEqual([whole(-0.4), whole(1234.5), whole(-12), tenth(-0.01), clock(545), lasting(107), lasting(60), lasting(5)], ["0", "1,235", "−12", "0.0", "09:05", "1 h 47 min", "1 h", "5 min"]);
  assert.deepEqual([later(0), later(1), later(2), range({ low: 0, high: 0.2 })], ["the same evening", "1 day later", "2 days later", "0"]); assert.match(often({ more: 83, same: 10, fewer: 7 }, 100), /83 end with more .* 10 with the same number and 7 with fewer/);
});

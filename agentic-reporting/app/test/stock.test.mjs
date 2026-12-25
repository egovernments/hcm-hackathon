// scripts/lib/stock.mjs: stock on its way from the national store to a household. Worked out by hand for three facilities (F1 to F3) and six with bed nets.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chance } from "./tiny.mjs";
const { simulate } = await import("../scripts/lib/stock.mjs");

const SPAQ = "PVAR-SPAQ-12-59", NET = "PVAR-ITN", C1 = "SMC-2026-C1", C3 = "SMC-2026-C3", ITN = "ITN-2026-C1";
const use = (localitycode, dayid, used, product = SPAQ) => ({ localitycode, dayid, product, used });
// What the field used. The server knows of 10 fewer on day 2 of cycle 1: that phone never sent them.
const FIELD = [use("A", `${C1}-D1`, 100), use("A", `${C1}-D2`, 50), use("A", `${C3}-D1`, 10), use("B", `${C3}-D1`, 30), use("B", `${C3}-D2`, 10), use("B", `${C3}-D3`, 5), use("N", `${ITN}-D1`, 10, NET)];
const KNOWN = FIELD.map((u) => (u.localitycode === "A" && u.dayid === `${C1}-D2` ? { ...u, used: 40 } : u));
chance.next = 0.5; // half of the largest spare amount (6%), and no loss anywhere
const run = simulate(FIELD, KNOWN);
const count = (r, node, cycle) => { const b = r.balance.find((x) => x.node === node && x.cycleid === cycle); return b && [b.opening, b.received, b.returned_in, b.issued, b.used, b.returned_out, b.lost, b.expected, b.counted]; };
const legs = (r, leg, cycle) => r.movement.filter((m) => m.leg.startsWith(leg) && m.cycleid === cycle).map((m) => `${m.date} ${m.fromnode} > ${m.tonode}: ${m.sent} sent, ${m.received} received, ${m.lost} lost, ${m.intransit} on the way`);

// F1 needs 100 + 6 and 50 + 3 = 159; 159 x 1.15 = 182.85, so 183, and 20 more = 203. F2 and F3 need nothing and get 20.
// District: 243 x 1.05 = 255.15, so 256. State: 256 x 1.05 = 268.8, so 269.
test("each store gets what those below it need, and a little more, before the campaign", () => {
  assert.deepEqual(legs(run, "1", C1), ["2026-06-12 National store > State 1 state warehouse: 269 sent, 269 received, 0 lost, 0 on the way"]);
  assert.deepEqual(legs(run, "2", C1), ["2026-06-20 State 1 state warehouse > Hill LGA store: 256 sent, 256 received, 0 lost, 0 on the way"]);
  assert.deepEqual(legs(run, "3", C1), [["F1", 203], ["F2", 20], ["F3", 20]].map(([f, n]) => `2026-06-27 Hill LGA store > ${f}: ${n} sent, ${n} received, 0 lost, 0 on the way`));
});

test("a distributor gets the day's need and a spare, and brings the spare back", () => assert.deepEqual([...legs(run, "4", C1), ...legs(run, "5", C1), ...legs(run, "6", C1)], [
  "2026-07-02 F1 > CDD-A: 106 sent, 106 received, 0 lost, 0 on the way", "2026-07-03 F1 > CDD-A: 53 sent, 53 received, 0 lost, 0 on the way", "2026-07-02 CDD-A > Households: 100 sent, 100 received, 0 lost, 0 on the way", "2026-07-03 CDD-A > Households: 40 sent, 40 received, 0 lost, 0 on the way",
  "2026-07-02 CDD-A > F1: 6 sent, 6 received, 0 lost, 0 on the way", "2026-07-03 CDD-A > F1: 3 sent, 3 received, 0 lost, 0 on the way"]));

// opening, received, returned in, issued, used, returned out, lost, expected, counted
test("at the end of a cycle every place adds up, and what a phone never sent shows as missing", () => {
  assert.deepEqual(count(run, "ST1", C1), [0, 269, 0, 256, 0, 0, 0, 13, 13]);
  assert.deepEqual(count(run, "ST1_L1", C1), [0, 256, 0, 243, 0, 0, 0, 13, 13]);
  assert.deepEqual(count(run, "F1", C1), [0, 203, 9, 159, 0, 0, 0, 53, 53]);
  assert.deepEqual(count(run, "A", C1), [0, 159, 0, 0, 140, 9, 0, 10, 0]); // 10 given out that nobody recorded
});

test("the facility of the story counts only 30% of what it should have", () => assert.deepEqual(count(run, "F3", C1), [0, 20, 0, 0, 0, 0, 0, 20, 6]));

// F1 opens with 53 and needs 11, so nothing is sent. F3 opens with the 6 it counted. District: 25 + 14 = 39, 40.95 so 41, less its own 13 = 28. State: 29.4 so 30, less 13 = 17.
test("a cycle opens with what was counted at the end of the one before, and only the rest is sent", () => {
  assert.deepEqual(count(run, "F1", C3), [53, 0, 1, 11, 0, 0, 0, 43, 43]);
  assert.deepEqual(count(run, "F3", C3), [6, 14, 0, 0, 0, 0, 0, 20, 6]);
  assert.deepEqual(count(run, "ST1_L1", C3), [13, 28, 0, 39, 0, 0, 0, 2, 2]);
  assert.deepEqual(count(run, "ST1", C3), [13, 17, 0, 28, 0, 0, 0, 2, 2]);
});

const left = (node, cycle) => run.daily.filter((d) => d.node === node && d.cycleid === cycle).sort((a, b) => (a.date < b.date ? -1 : 1)).map((d) => `${d.date.slice(5)} ${d.closing}`);
test("the facility of the stock-out has nothing left after its last day", () => assert.deepEqual(left("F2", C3), ["08-22 45", "08-27 15", "08-28 5", "08-29 0"]));

test("a facility keeps its stock on days on which nothing moved", () => assert.deepEqual(left("F1", C3), ["08-27 43", "08-28 43", "08-29 43"]));

// G1 needs 11: 11.88 so 12, and 20 more = 32. The others get 20. Top-up: a tenth, rounded down.
test("bed nets get a top-up near the end, and one delivery was never confirmed", () => {
  assert.deepEqual(legs(run, "3", ITN).filter((l) => l.startsWith("2026-08-29")), ["G1: 3 sent, 3 received, 0 lost, 0", "G2: 2 sent, 2 received, 0 lost, 0", "G3: 2 sent, 2 received, 0 lost, 0", "G4: 2 sent, 2 received, 0 lost, 0", "G5: 2 sent, 2 received, 0 lost, 0", "G6: 2 sent, 0 received, 0 lost, 2"].map((l) => `2026-08-29 Plain LGA store > ${l} on the way`));
  assert.deepEqual(count(run, "G1", ITN), [0, 35, 1, 11, 0, 0, 0, 25, 25]);
  assert.deepEqual(count(run, "G6", ITN), [0, 20, 0, 0, 0, 0, 0, 20, 20]);
});

// Every draw 0.01: 1 spare, and that one is lost; each delivery loses 1%, rounded up; a count of more than 50 is 1% short.
// F1: 501 x 1.15 = 576.15 so 577, and 20 more = 597, of which 6 are lost on the road.
test("what is lost on the road stays on the waybill, what a distributor loses is booked there, and a count can be 1% short", () => {
  chance.next = 0.01; const r = simulate([use("A", `${C1}-D1`, 500)], [use("A", `${C1}-D1`, 500)]);
  assert.deepEqual(legs(r, "3", C1), ["F1: 597 sent, 591 received, 6 lost", "F2: 20 sent, 19 received, 1 lost", "F3: 20 sent, 19 received, 1 lost"].map((l) => `2026-06-27 Hill LGA store > ${l}, 0 on the way`));
  assert.deepEqual(count(r, "A", C1), [0, 501, 0, 0, 500, 0, 1, 0, 0]);
  assert.deepEqual(count(r, "F1", C1), [0, 591, 0, 501, 0, 0, 0, 90, 89]);
  assert.deepEqual(count(r, "F2", C1), [0, 19, 0, 0, 0, 0, 0, 19, 19]);
});

test("more given out than there was stops the build", () => { chance.next = 0.5; assert.throws(() => simulate([use("A", `${C1}-D1`, 100)], [use("A", `${C1}-D1`, 200)]), /negative stock at CDD-A/); });

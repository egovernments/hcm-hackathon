// Empty figures and who is left out of a list, on their own: node --test test/missing.test.mjs
import { test } from "node:test"; import assert from "node:assert/strict"; import { lowActivityOf, lowNames, withRecords, withoutZeros } from "../server/missing.mjs";
const C = { dimension: "campaign", op: "eq", value: "SMC 2026" }, N = { dimension: "cycles_compared", op: "neq", value: "Low activity in a cycle" }, ask = (q, rows) => { const s = withRecords(q); return withoutZeros(q, s.added, { ok: true, data: { rows } }).data; };
test("the question for the places left out", () => {
  const q = { kind: "breakdown", dimension: "facility", measure: "achievement_change", sort: "asc", limit: 25, filters: [C, N] };
  assert.deepEqual(lowActivityOf(q), { kind: "breakdown", dimension: "facility", measure: "records", sortBy: "group", sort: "asc", limit: 500, filters: [C, { ...N, op: "eq" }] });
  assert.equal(lowActivityOf({ ...q, filters: [C, { ...N, dimension: "children_cycles_compared" }] }).measure, "children_enrolled");
  for (const x of [{ ...q, filters: [C] }, { ...q, filters: undefined }, { ...q, kind: "value" }, { ...q, filters: [{ ...N, op: "eq" }] }, { ...q, filters: [{ ...N, value: "else" }] }, undefined]) assert.equal(lowActivityOf(x), null);
  assert.deepEqual(lowNames({ ok: true, data: { rows: [{ group: "B", count: 1 }, { group: "A", count: 2 }, { group: "C", count: 0 }, { group: null, count: 3 }] } }), ["A", "B"]); assert.deepEqual(lowNames({ ok: false }), []); assert.deepEqual(lowNames(undefined), []);
});
test("a change is empty for want of records or of a target, and says which", () => {
  const v = (a, b, c) => ({ treated_cycle_1: a, treated_cycle_2: b, treated_cycle_3: c }), d = ask({ kind: "breakdown", dimension: "facility", measure: "achievement_change", sort: "asc", limit: 1, filters: [C, N] }, [{ group: "Fell", value: -.4, values: v(9, 9, 5) }, { group: "Silent", value: null, values: v(9, 9, null) }, { group: "Aimless", value: null, values: v(9, 9, 9) }]);
  assert.deepEqual(d.rows.map((r) => r.group), ["Fell"]); assert.deepEqual(d.silent, ["Silent"]);
  const all = ask({ kind: "breakdown", dimension: "facility", measure: "achievement_change", limit: 500 }, [{ group: "Silent", value: null, values: v(9, 9, null) }, { group: "Aimless", value: null, values: v(9, 9, 9) }, { group: "Fell", value: -.4, values: v(9, 9, 5) }]);
  assert.deepEqual(all.rows.map((r) => r.blank), [{ achievement_change: "records" }, { achievement_change: "target" }, undefined]); assert.ok(all.rows.every((r) => !r.values || !("treated_cycle_1" in r.values)));
});
test("losses: highest first, places without records at the end and named", () => {
  const d = ask({ kind: "breakdown", dimension: "facility", measure: "dropoff_1_to_3", measures: ["children_lost_1_to_3"], limit: 2 }, [{ group: "S", value: null, values: { children_lost_1_to_3: null } }, { group: "A", value: .4, values: { children_lost_1_to_3: 4 } }, { group: "B", value: .3, values: { children_lost_1_to_3: 3 } }, { group: "C", value: 0, values: { children_lost_1_to_3: 0 } }]);
  assert.deepEqual(d.rows.map((r) => r.group), ["A", "B"]); assert.deepEqual(d.silent, ["S"]);
  assert.deepEqual(ask({ kind: "breakdown", dimension: "facility", measure: "tasks", measures: ["full_course_rate"], limit: 9 }, [{ group: "S", value: 5, values: { full_course_rate: null } }]).rows[0].blank, { full_course_rate: "records" });
});
test("a real 0 stays 0, and a figure we know nothing about stays bare", () => {
  const d = ask({ kind: "breakdown", dimension: "lga", measure: "target_achievement", limit: 50 }, [{ group: "Z", value: 0, values: { records: 7 } }, { group: "N", value: 0, values: { records: 0 } }, { group: "T", value: null, values: { records: 7 } }]);
  assert.deepEqual(d.rows.map((r) => [r.value, r.blank?.target_achievement]), [[0, undefined], [null, "records"], [null, "target"]]);
  assert.equal(ask({ kind: "breakdown", dimension: "lga", measure: "tasks", measures: ["refusal_rate", "target_achievement"], limit: 50 }, [{ group: "Z", value: 1, values: { refusal_rate: null, target_achievement: .5, records: 3 } }]).rows[0].blank, undefined);
});

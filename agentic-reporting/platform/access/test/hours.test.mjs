import { test } from "node:test"; import assert from "node:assert/strict"; import { NO_HOUR, NO_UPTO, asksForAnHour, byHour, canShowHours, dataUpTo, visitMeasures } from "../data-service/hours.mjs";
test("visits by the hour of one day: noticed, whatever way it is asked", () => {
  const pack = { entities: { tasks: { source: "fact_task" }, homes: { source: "fact_home" } }, measures: [{ key: "tasks", entity: "tasks" }, { key: "homes", entity: "homes" }, { key: "share", entity: "homes", derived: "tasks / homes" }, { key: "twice", entity: "homes", derived: "share * 2" }] }, v = visitMeasures(pack, ["fact_task"]);
  assert.deepEqual([...v].sort(), ["share", "tasks", "twice"]);
  for (const q of [{ kind: "series", measure: "tasks", grain: "hour" }, { kind: "series", measure: "twice", grain: "hour" }, { kind: "value", measure: "tasks", compute: { grain: "hour", steps: [] } }, { kind: "value", measure: "tasks", time: { last: "6h" } }, { kind: "value", measure: "homes", measures: ["tasks"], time: { last: "36H" } }]) assert.equal(asksForAnHour(v, q), true, JSON.stringify(q));
  for (const q of [{ kind: "series", measure: "tasks", grain: "day", time: { last: "14d" } }, { kind: "series", measure: "homes", grain: "hour" }, { kind: "breakdown", measure: "tasks", dimension: "capture_hour" }, null, "tasks"]) assert.equal(asksForAnHour(v, q), false, JSON.stringify(q));
});
const H = "Hour not shown", yes = (rows, more = {}) => ({ ok: true, data: { rows, total: rows.reduce((a, r) => a + r.value, 0), ...more }, describes: "Tasks, per day." }), row = (group, value, series) => ({ group, value, count: value, ...(series ? { series } : {}) });
test("a plain series only", () => {
  for (const q of [{ kind: "series", measure: "t", grain: "hour" }, { kind: "series", measure: "t", grain: "hour", time: { last: "14d" }, filters: [] }]) assert.equal(canShowHours(q), true);
  for (const x of [{ by: "lga" }, { compute: { steps: [] } }, { time: { last: "6h" } }, { filters: {} }, { filters: Array(20).fill({}) }, { grain: "day" }, { kind: "value" }]) assert.equal(canShowHours({ kind: "series", measure: "t", grain: "hour", ...x }), false, JSON.stringify(x)); assert.equal(canShowHours(null), false);
});
test("hours for visits that may show theirs, the others beside them, never at midnight", async () => {
  const f = { dimension: "campaign", op: "eq", value: "A" }, ask = async (q) => { for (const x of Object.values(q)) assert.deepEqual(x.filters[0], f); return { whole: yes([row("2026-08-30", 5), row("2026-08-31", 4)]), early: yes([row("2026-08-31", 1, "09:00"), row("2026-08-30", 4, "07:00")]), late: yes([row("2026-08-31", 1, "16:00")]), rest: yes([row("tasks", 3)]) }; };
  const a = await byHour(ask, H, { kind: "series", measure: "t", grain: "hour", filters: [f] }); assert.deepEqual(a.data.rows.map((r) => [r.group, r.value]), [["2026-08-30T07:00", 4], ["2026-08-31T09:00", 1], ["2026-08-31T16:00", 1]]); assert.deepEqual(a.data.hourNotShown, { label: H, value: 3, count: 3 }); assert.equal(a.data.total, 9); assert.match(a.describes, /per hour\. 3 more are counted for the day only/);
  const no = { ok: false, code: "X" }; assert.equal(await byHour(async () => ({ whole: no }), H, { kind: "series" }), no); assert.equal(await byHour(async () => ({ whole: yes([]), early: no, late: no, rest: no }), H, {}), NO_HOUR); assert.equal(await byHour(async () => ({ whole: yes([]), early: yes([row("2026-08-31", 1, H)]), late: yes([]), rest: yes([]) }), H, {}), NO_HOUR);
});
test("how far the data goes: a campaign and a place only; without an hour when none may be shown", async () => {
  const by = (hours) => async (q) => (q.days ? { days: yes([row("2026-08-30", 5), row("2026-08-31", 2), row("2026-09-01", 0)]) } : { hours: yes(hours) }), q = { kind: "data_up_to" };
  assert.deepEqual((await dataUpTo(by([row("16:00", 1), row(H, 1), row("09:00", 1)]), ["lga"], q)).data, { day: "2026-08-31", hour: "16:00", from: "2026-08-31T16:00", to: "2026-08-31T17:00" }); assert.deepEqual((await dataUpTo(by([row(H, 2)]), ["lga"], q)).data, { day: "2026-08-31", hour: null, from: null, to: null });
  assert.equal((await dataUpTo(by([row("23:00", 1)]), ["lga"], q)).data.to, "2026-09-01T00:00"); assert.equal((await dataUpTo(async () => ({ days: yes([]) }), ["lga"], q)).data.day, null);
  for (const x of [{ filters: [{ dimension: "outcome", op: "eq", value: "Died" }] }, { filters: [{ dimension: "lga", op: "neq", value: "A" }] }, { filters: "x" }, { filters: [null] }, { time: { last: "1d" } }]) assert.equal(await dataUpTo(by([]), ["lga"], { ...q, ...x }), NO_UPTO, JSON.stringify(x));
});

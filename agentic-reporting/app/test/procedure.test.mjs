// scripts/lib/procedure.mjs: how fast, where and when records were captured. A result is a reason to ask, so a mistake here points at somebody who did nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse, metres, speed } from "../scripts/lib/procedure.mjs";

const settings = {
  limits: { fast_window_seconds: 60, fast_check: 3, fast_check_times: 2, fast_impossible: 4, spot_over: 3, spot_minutes: 15, spot_share: 0.5, min_records: 10, common_point_days: 3, no_location_share: 0.2, outside_hours_share: 0.2 },
  radii: [{ metres: 5, used_for_flags: true }, { metres: 10, used_for_flags: false }], hours: [{ campaignid: "UTC", starts_at: 7, ends_at: 17, utc_offset_hours: 0 }, { campaignid: "EAST", starts_at: 7, ends_at: 17, utc_offset_hours: 3 }] };
const M = 1 / 111194.93; // one metre to the north, in degrees
let n = 0;
/** One record: time of day, metres north of the village's middle (null: no location), household. */
const rec = (time, north, household, { day = 1, who = "D1", cycle = "C1", campaign = "UTC" } = {}) => { const p = time.split(":").map(Number); return { id: `R${++n}`, distributor: who, cycleid: cycle, campaignid: campaign, dayid: `${cycle}-${day}`, t: Date.UTC(2026, 6, day, p[0], p[1], p[2] ?? 0), lat: north === null ? null : 10 + north * M, lon: north === null ? null : 7, accuracy: 4, household: household ?? `H${n}` }; };
const list = (count, f) => Array.from({ length: count }, (_, i) => f(i));
/** Ordinary work: one household every 20 minutes from 08:00, 100 m apart. */
const calm = (count, o = {}, from = 0) => list(count, (i) => rec(`${8 + Math.floor((i + from) / 3)}:${((i + from) % 3) * 20}`, 100 * (i + from + 1), null, o));
const judge = (rows) => { const r = analyse(rows, settings); return { ...r, found: r.findings.map((f) => `${f.check}: ${f.level}`), worker: r.workers[0] }; };

test("ordinary work gives nothing to check", () => { const r = judge(calm(12)); assert.deepEqual(r.found, []); assert.deepEqual([r.worker.level, r.worker.reason, r.worker.records, r.worker.followed], ["Nothing to check", "Nothing unusual", 12, 12]); });

test("a window is 60 seconds: a record a full minute later isn't in it", () => {
  const at = (...s) => speed(s.map((x) => ({ t: x * 1000 })), 60000, 3);
  assert.equal(at(0, 30, 59).max, 3); assert.equal(at(0, 30, 60).max, 2);
  assert.deepEqual(at(0, 20, 40, 200, 210, 220), { max: 3, events: [{ t: 0, n: 3 }, { t: 200000, n: 3 }], busiest: [3, 3, 3, 3, 3, 3] });
  assert.equal(at(0, 10, 20, 30, 40).events.length, 1); assert.deepEqual(at(0, 200).busiest, [1, 1]);
});

const three = (hour) => list(3, (i) => rec(`${hour}:00:${i * 20}`, 5000 + hour * 100 + i * 30));
test("three in a minute counts from the second occasion in the round; four count at once", () => {
  assert.deepEqual(judge([...calm(6), ...three(12)]).found, []);
  assert.deepEqual(judge([...calm(6), ...three(12), ...three(13)]).found, ["Too fast: Worth checking"]);
  assert.deepEqual(judge([...calm(6), ...list(4, (i) => rec(`12:00:${i * 15}`, 5000 + i * 30))]).found, ["Too fast: Not possible live"]);
});

test("a day is judged by its whole round, so both days of two occasions show it", () => {
  const next = three(12).map((r) => ({ ...r, id: `${r.id}b`, dayid: "C1-2", t: r.t + 864e5 })), r = judge([...three(12), ...next]);
  assert.deepEqual(r.days.map((d) => [d.dayid, d.level, d.fast_times]), [["C1-1", "Worth checking", 1], ["C1-2", "Worth checking", 1]]); assert.equal(r.worker.fast_times, 2);
});

test("working hours are from 07:00 to just before 17:00, by the phone's own clock", () => {
  const hours = (campaign, ...times) => judge(times.map((t) => rec(t, 0, null, { campaign }))).records.map((r) => r.capture_hours);
  assert.deepEqual(hours("UTC", "06:59:59", "07:00", "16:59:59", "17:00"), ["Before working hours", "In working hours", "In working hours", "After working hours"]);
  assert.deepEqual(hours("EAST", "03:59", "04:00", "13:59", "14:00", "22:00"), ["Before working hours", "In working hours", "In working hours", "After working hours", "Before working hours"]);
});

test("a fifth of the records outside working hours or without a location is worth checking, from ten records on", () => {
  const late = (many) => list(many, (i) => rec(`18:${i * 5}`, 9000 + i * 100)), blind = (many) => list(many, (i) => rec(`13:${i * 5}`, null));
  assert.deepEqual(judge([...calm(8), ...late(2)]).found, ["Outside working hours: Worth checking"]); assert.deepEqual(judge([...calm(9), ...late(1)]).found, []); assert.deepEqual(judge([...calm(7), ...late(2)]).found, []);
  assert.deepEqual(judge([...calm(8), ...blind(2)]).found, ["No location: Worth checking"]); assert.deepEqual(judge([...calm(9), ...blind(1)]).found, []);
  assert.equal(judge([...calm(8), ...blind(2)]).worker.reason, "2 of 10 records (20%) have no location: GPS off, or no signal");
});

test("many records in one minute outside working hours look copied from paper", () => assert.deepEqual(judge([...calm(8), ...list(4, (i) => rec(`20:00:${i * 10}`, 9000 + i * 100))]).found, ["Too fast: Not possible live", "Entered in a batch: Not possible live", "Outside working hours: Worth checking"]));

test("distance: the neighbours of a record, by the same distributor, on the same day, and by anyone in the cycle", () => {
  assert.equal(Math.round(metres(10, 7, 10 + 100 * M, 7)), 100); assert.equal(Math.round(metres(60, 7, 60, 7 + 100 * M)), 50);
  const a = rec("08:00", 0), b = rec("09:00", 4.9), c = rec("10:00", 9.8), d = rec("08:00", 0, null, { day: 2 }), e = rec("08:00", 0, null, { who: "D2" }), other = rec("08:00", 0, null, { cycle: "C2" });
  const of = (r) => analyse([a, b, c, d, e, other], settings).records.find((x) => x.id === r.id);
  assert.deepEqual([of(a).near_5, of(a).near_10, of(a).near_5_day, of(a).near_10_day, of(a).near_5_anyone, of(a).near_10_anyone], [2, 3, 1, 2, 3, 4]); assert.equal(of(other).near_5_anyone, 0);
});

const spot = (many, o) => list(many, (i) => rec(`${8 + i}:00`, 0, `S${i}`, o));
test("half of the records at one spot is only a note at a normal pace, and nothing for one family", () => {
  assert.deepEqual(judge([...spot(5), ...calm(5, {}, 15)]).found, ["Same place: Note only"]); assert.deepEqual(judge([...spot(4), ...calm(6, {}, 15)]).found, []);
  assert.deepEqual(judge([...spot(5).map((r) => ({ ...r, household: "ONE" })), ...calm(5, {}, 15)]).found, []);
});

test("the same spot on three days looks like a shared handover point; two days don't", () => {
  const visits = (days) => list(6, (i) => rec(`${8 + i}:00`, 0, `S${i}`, { day: (i % days) + 1 }));
  assert.deepEqual(judge([...visits(3), ...calm(4, {}, 15)]).found, ["Possible shared handover point: Worth checking"]); assert.deepEqual(judge([...visits(2), ...calm(4, {}, 15)]).found, ["Same place: Note only"]);
});

test("fast and at one spot: place and speed agree", () => assert.deepEqual(judge([...list(6, (i) => rec(`12:00:${i * 5}`, 0, `S${i}`)), ...calm(4)]).found, ["Too fast: Not possible live", "Same place: Not possible live"]));

test("more than three records of two households at one spot within 15 minutes is a note", () => {
  const camp = (many, step) => list(many, (i) => rec(`12:${i * step}`, 9000, `S${i % 2}`));
  assert.deepEqual(judge([...calm(10), ...camp(4, 4)]).found, ["Same place: Note only"]); assert.deepEqual(judge([...calm(10), ...camp(3, 4)]).found, []); assert.deepEqual(judge([...calm(10), ...camp(4, 5)]).found, []);
});

test("followed: with a location, in working hours, and not one of four in a minute", () => assert.equal(judge([...calm(5), rec("13:00", null), rec("18:00", 9000), ...list(4, (i) => rec(`14:00:${i * 10}`, 7000 + i * 100))]).worker.followed, 5));

test("each distributor and each round is judged alone", () => { const r = judge([...calm(3), ...calm(3, { who: "D2" }), ...calm(3, { cycle: "C2" })]); assert.deepEqual(r.workers.map((w) => `${w.distributor}/${w.cycleid} ${w.records}`), ["D1/C1 3", "D2/C1 3", "D1/C2 3"]); });

import test from "node:test";
import assert from "node:assert/strict";
import { setZone, zoneNote, moment, range, days, left, length } from "../public/js/time.js";

test("a range names the day once, and one moment stays one moment", () => {
  setZone("Africa/Lagos");
  assert.equal(range("2026-07-13T23:00:00Z", "2026-07-14T09:12:00Z"), "14 Jul 2026, 00:00 to 10:12");
  assert.equal(range("2026-07-14T22:50:00Z", "2026-07-14T23:10:00Z"), "14 Jul 2026, 23:50 to 15 Jul 2026, 00:10");
  assert.equal(range("2026-07-14T09:12:10Z", "2026-07-14T09:12:40Z"), "14 Jul 2026, 10:12");
  assert.equal(days("2026-07-02", "2026-08-31"), "2 Jul to 31 Aug 2026");
});
test("without a time zone it is UTC and says so", () => { setZone(null); assert.equal(moment("2026-07-14T09:12:00Z"), "14 Jul 2026, 09:12"); assert.equal(zoneNote(), " UTC"); setZone("Nowhere/Land"); assert.equal(zoneNote(), " UTC"); });
test("a missing time is not known, never 1970", () => { assert.equal(moment(null), "time not known"); assert.equal(moment("rubbish"), "time not known"); assert.equal(left(null), null); });
test("time left", () => {
  const now = Date.parse("2026-12-23T08:00:00Z");
  assert.deepEqual(left("2026-12-23T08:29:30Z", now), { over: false, text: "29 minutes left to answer" });
  assert.equal(left("2026-12-23T08:00:30Z", now).text, "Less than a minute left to answer");
  assert.equal(left("2026-12-23T08:00:00Z", now).over, true);
  assert.equal(length(61 * 60000), "1 hour 1 minute");
});

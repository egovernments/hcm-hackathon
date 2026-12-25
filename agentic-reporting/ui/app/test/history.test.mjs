// The list behind "History": node --test test/history.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { historyRows } from "../src/historyRows.mjs";

const e = (at, plain, version = null, line = "State officer") => ({ at, what: "x", plain, version, by: { name: null, line } }), v = (n, at, note = "") => ({ n, at, note });

test("a version stands on the line that made it, once, newest first", () => {
  const rows = historyRows([e("2026-12-22T06:00:00Z", "sent it to 3 people"), e("2026-12-21T09:00:00Z", "saved version 2", 2), e("2026-12-20T09:00:00Z", "made it", 1)], [v(2, "2026-12-21T09:00:00Z", "Added refusals"), v(1, "2026-12-20T09:00:00Z")]);
  assert.deepEqual(rows.map((r) => [r.who, r.plain, r.version?.n ?? null, r.note]), [["State officer", "sent it to 3 people", null, ""], ["State officer", "saved version 2", 2, "Added refusals"], ["State officer", "made it", 1, ""]]);
});
test("without a history every version is still there to bring back; so is one older than a cut history", () => {
  assert.deepEqual(historyRows([], [v(2, "2026-12-21T09:00:00Z", "b"), v(1, "2026-12-20T09:00:00Z")]).map((r) => [r.who, r.plain, r.version.n]), [["", "Version 2", 2], ["", "Version 1", 1]]);
  assert.deepEqual(historyRows([e("2026-12-21T09:00:00Z", "saved version 2", 2)], [v(1, "2026-12-20T09:00:00Z"), v(2, "2026-12-21T09:00:00Z")]).map((r) => r.version.n), [2, 1]);
});

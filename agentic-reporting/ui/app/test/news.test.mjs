// "The dashboard has changed" only after a change since the report was made: node --test test/news.test.mjs
import { test } from "node:test"; import assert from "node:assert/strict"; import { newsSince } from "../src/superset/draft.ts";
test("asked since the dashboard was read, not since the dashboard's own last change", () => assert.equal(newsSince({ changedAt: "2026-12-23T18:08:41.213497", readAt: "2026-12-23T18:19:28.839Z" }), "2026-12-23T18:19:28.839"));
test("a chart changed while the report was being read is news", () => assert.equal(newsSince({ changedAt: "2026-12-23T18:19:30.1", readAt: "2026-12-23T18:19:28.839Z" }), "2026-12-23T18:19:28.839"));
test("without a time of reading, as before", () => { for (const readAt of [undefined, ""]) assert.equal(newsSince({ changedAt: "2026-12-23T18:08:41.2", readAt }), "2026-12-23T18:08:41.2"); });
test("a report that isn't from Superset asks nothing", () => { assert.equal(newsSince(null), ""); assert.equal(newsSince({ changedAt: "", readAt: "2026-12-23T18:00:00Z" }), ""); });
test("charts saved 2 to 5 seconds after their dashboard: no bar; changed later: the bar", () => { const d = { changedAt: "2026-12-23T18:08:41.213497", readAt: "2026-12-23T18:19:28.839Z" }, bar = (now) => now > newsSince(d); // the bridge compares as text
  for (const same of ["2026-12-23T18:08:43.069357", "2026-12-23T18:08:45.957562"]) assert.equal(bar(same), false); for (const later of ["2026-12-23T18:19:28.839001", "2026-12-23T18:20:00", "2026-12-24T05:00:00.1"]) assert.equal(bar(later), true); });

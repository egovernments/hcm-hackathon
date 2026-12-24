// Report setup reads the catalogue with the app's own reader: a file that breaks while the app runs leaves the last whole one in use, closed to partners.
import test from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "setup-catalogue-"))), file = join(dir, "catalogue.json"); test.after(() => rmSync(dir, { recursive: true }));
const whole = { measures: [{ key: "treated", label: "Treated", partnerSafe: true }], entities: [], reports: [], periods: [{ campaign: "C", from: "2026-07-02", to: "2026-07-06" }] };
writeFileSync(file, JSON.stringify(whole)); process.env.CATALOGUE = file; delete process.env.TOTALS_ONLY;
const { catalogue, lastDayOf, roundsOf } = await import("../server/setup/dates.mjs"), shared = await import("../server/settings.mjs");
test("one reader for the whole app", () => { assert.equal(catalogue, shared.catalogue); assert.doesNotMatch(readFileSync(new URL("../server/setup/dates.mjs", import.meta.url), "utf8"), /readFileSync|JSON\.parse/); });
test("broken while it runs: setup keeps the dates it had, and nothing is open to partners", (t) => {
  t.mock.method(console, "error", () => {}); assert.equal(lastDayOf("C"), "2026-07-06"); assert.equal(catalogue().measures[0].partnerSafe, true);
  writeFileSync(file, "{ half"); assert.equal(lastDayOf("C"), "2026-07-06"); assert.equal(roundsOf("C").length, 1); assert.equal(catalogue().measures[0].partnerSafe, false);
  writeFileSync(file, JSON.stringify({ ...whole, periods: [{ campaign: "C", from: "2026-07-02", to: "2026-07-09" }] })); assert.equal(lastDayOf("C"), "2026-07-09"); assert.equal(catalogue().measures[0].partnerSafe, true);
});

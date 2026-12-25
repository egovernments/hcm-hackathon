// Checks three templates over a three-day range against the tables themselves, asked a different way: node --test ranges.test.mjs
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { base, NOW } from "./lib.mjs";
import { applyRange, periodOf, rangeRules } from "./ranges.mjs";
const { DuckDBInstance } = createRequire(new URL("../../lenspack/packages/sources/sql/package.json", import.meta.url))("@duckdb/node-api");
const cat = JSON.parse(readFileSync(new URL("catalogue.json", import.meta.url), "utf8")), CAMP = "SMC 2026", range = { from: "2026-08-28", to: "2026-08-30" };
const dir = mkdtempSync(join(tmpdir(), "ranges-")); copyFileSync(new URL("../data/reporting.duckdb", import.meta.url), join(dir, "d.duckdb"));
const con = await (await DuckDBInstance.create(join(dir, "d.duckdb"), { access_mode: "READ_ONLY" })).connect(); after(() => { con.closeSync(); rmSync(dir, { recursive: true }); });
const sql = async (q) => (await con.runAndReadAll(q)).getRowObjectsJson();
const section = (report, title) => cat.reports.find((r) => r.key === report).sections.find((s) => s.title === title && s.campaignTypes.includes("SMC"));
const ask = async (s) => { const q = applyRange(s.query, s.overRange, range, cat.periods, CAMP), r = await (await fetch(`${base}/query`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now: NOW, queries: { q: { ...q, filters: [...(q.filters ?? []), { dimension: s.campaignFilter, op: "eq", value: CAMP }] } } }) })).json(); assert.ok(r.results?.q.ok, r.results?.q.error ?? r.error); return r.results.q.data.rows; };
it("every measure and every section that runs has a rule for dates", () => { for (const m of cat.measures) assert.ok(rangeRules[m.overRange], m.key); for (const r of cat.reports) for (const s of r.sections) if (s.query?.kind) assert.ok(rangeRules[s.overRange], `${r.key} / ${s.title}`); });

const D = "date BETWEEN DATE '2026-08-28' AND DATE '2026-08-30' AND campaign = 'SMC 2026'";
const near = (a, b, what) => assert.ok(Math.abs(Number(a) - Number(b)) < 1e-9, `${what}: ${a} is not ${b}`);
it("Performance by LGA over three days: treated counted from the visit records, target from the plan", async () => {
  const s = section("daily-progress", "Performance by LGA"), got = await ask(s); assert.equal(s.overRange, "dates");
  // Coverage leaves out treatments at a facility with no target in that cycle (treated_in_coverage), so count those apart from all treatments.
  const want = await sql(`WITH aimed AS (SELECT DISTINCT campaign, cycle, lga, ward, facility FROM fact_performance WHERE target > 0)
    SELECT p.lga, p.target, t.treated, t.in_coverage FROM (SELECT lga, sum(target) AS target FROM fact_performance WHERE ${D} GROUP BY 1) p JOIN (SELECT v.lga, count(*) AS treated, count(a.facility) AS in_coverage
      FROM fact_task v LEFT JOIN aimed a USING (campaign, cycle, lga, ward, facility) WHERE v.outcome = 'Treated' AND strftime(epoch_ms(v.clientcreatedtime), '%Y-%m-%d') BETWEEN '2026-08-28' AND '2026-08-30' AND campaign = 'SMC 2026' GROUP BY 1) t USING (lga)`);
  assert.equal(got.length, want.length); for (const w of want) { const g = got.find((x) => x.group === w.lga); near(g.values.treated, w.treated, w.lga); near(g.value, w.in_coverage / w.target, w.lga); }
});
it("Coverage of the whole target so far: from the first day of the cycle to the end date", async () => {
  const s = section("daily-progress", "Coverage of the whole campaign's target so far"), [g] = await ask(s); assert.equal(s.overRange, "to-end");
  const [w] = await sql("SELECT sum(treated) FILTER (date <= DATE '2026-08-30' AND facility IN (SELECT facility FROM fact_performance WHERE campaign = 'SMC 2026' AND cycle = 'Cycle 3' AND target > 0)) / sum(target) AS v FROM fact_performance WHERE campaign = 'SMC 2026' AND cycle = 'Cycle 3'"); near(g.value, w.v, "coverage");
});
it("Sync by LGA over three days", async () => {
  const s = section("daily-progress", "Sync by LGA"), got = await ask(s), want = await sql(`SELECT lga, count(*) FILTER (synced = 'Y' OR synced = 'Yes' OR synced = 'true') AS y, count(*) AS n FROM fact_sync_day WHERE ${D} GROUP BY 1`);
  for (const w of want) { const g = got.find((x) => x.group === w.lga); near(g.values.sync_days_due, w.n, w.lga); near(g.values.days_synced, w.y, w.lga); }
});
it("a report on a finished campaign opens on the whole campaign, a daily one on its last three days", () => { for (const r of cat.reports) for (const [camp, d] of Object.entries(r.rangeDefault)) { const mine = cat.periods.filter((p) => p.campaign === camp), z = mine.at(-1), back = new Date(Date.parse(z.to) - 2 * 864e5).toISOString().slice(0, 10); assert.deepEqual(d, { from: r.when !== "daily" ? mine[0].from : back < z.from ? z.from : back, to: z.to }, r.key); } });
it("the whole campaign as dates asks what Home asks, and one day less does not", () => {
  const mine = cat.periods.filter((p) => p.campaign === CAMP), all = { from: mine[0].from, to: mine.at(-1).to }, q = { kind: "value", measure: "treated", filters: [{ dimension: "campaign", op: "eq", value: CAMP }] };
  for (const o of ["dates", "cycle", "none"]) assert.deepEqual(applyRange(q, o, all, cat.periods, CAMP), q); const less = { ...all, from: "2026-07-03" };
  assert.equal(applyRange(q, "dates", less, cat.periods, CAMP).time.from, "2026-07-03T00:00:00Z"); assert.equal(applyRange(q, "cycle", less, cat.periods, CAMP).filters.at(-1).value, periodOf(cat.periods, CAMP, all.to).cycle);
  for (const one of [{ kind: "points", entity: "facility_cycles" }, { kind: "value", measure: "places" }, { kind: "breakdown", measure: "distributors", dimension: "sync_status" }]) assert.equal(applyRange(one, "cycle", all, cat.periods, CAMP).filters.at(-1).value, periodOf(cat.periods, CAMP, all.to).cycle, "one pin, one count per place");
  assert.equal(applyRange(q, "end-day", all, cat.periods, CAMP).time.from, `${all.to}T00:00:00Z`); // stock in hand is still one day, never a sum
});

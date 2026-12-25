// Every measure in the campaign pack, for each campaign and state and for the total: DuckDB (the source) against ClickHouse.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open } from "../../storage/lib/duck.mjs";
import { getText } from "../../storage/lib/s3.mjs";
import yaml from "../../access/node_modules/yaml/dist/index.js";
import { rows as ch } from "../ch.mjs";

const root = join(import.meta.dirname, "../../.."), pack = yaml.parse(readFileSync(join(root, "app/packs/campaign/pack.yaml"), "utf8")), manifest = JSON.parse(await getText("datasets", "ng.state/manifest.json"));
const dir = mkdtempSync(join(tmpdir(), "hack-same-")), file = process.env.SOURCE_DUCKDB ?? join(root, "app/data/reporting.duckdb");
copyFileSync(file, join(dir, "x.duckdb"));
const db = await open(join(dir, "x.duckdb"), { readOnly: true });
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const agg = { duck: { count: () => "count(*)", sum: (x) => `sum(${x})`, avg: (x) => `avg(${x})`, max: (x) => `max(${x})`, min: (x) => `min(${x})`, count_distinct: (x) => `count(DISTINCT ${x})`, median: (x) => `quantile_cont(${x}, 0.5)`, p90: (x) => `quantile_cont(${x}, 0.9)` } };
agg.ch = { ...agg.duck, count: () => "count()", count_distinct: (x) => `uniqExact(${x})`, median: (x) => `quantileExactInclusive(0.5)(${x})`, p90: (x) => `quantileExactInclusive(0.9)(${x})` };
const has = (source, words) => { const cols = new Set(manifest.tables.find((t) => t.name === source)?.columns.map((c) => c.name)); return !/mobilenumber/.test(words) && cols.size > 0; };

test("the warehouse was loaded from this data file", () => {
  assert.equal(createHash("sha256").update(readFileSync(join(dir, "x.duckdb"))).digest("hex"), manifest.source_sha256, "The data file has changed since the last export. Run platform/warehouse/refresh.sh");
});

test("row counts are the same in the source, the manifest and ClickHouse", async () => {
  for (const t of manifest.tables) {
    const [a, b] = await Promise.all([db.rows(`SELECT count(*) AS n FROM ${t.name}`), ch(`SELECT count() FROM campaign.${t.name}`)]);
    assert.deepEqual([t.rows, b.data[0][0]], [a[0].n, a[0].n], t.name);
  }
});

const measures = pack.measures.filter((m) => m.agg), left = [];
let compared = 0, figures = 0, exact = 0, worst = 0;
test("every stored measure is the same by campaign and state, and in total", async () => {
  for (const m of measures) {
    const source = pack.entities[m.entity].source, x = m.field ?? m.sql ?? "1", where = m.where ?? m.filter;
    if (!has(source, x)) { left.push(m.key); continue; }
    const C = manifest.tables.find((t) => t.name === source).columns.some((c) => c.name === "campaign") ? "campaign" : "past_campaign";
    // `per`: first one value for each community or place, then the sum of those. In the total, each is counted once over all campaigns.
    const sql = (e) => { const from = `${e === "ch" ? "campaign." : ""}${source}${where ? ` WHERE ${where}` : ""}`, A = agg[e];
      if (!m.per) return `SELECT ${C} AS campaign, state, ${A[m.agg](x)} AS v FROM ${from} GROUP BY GROUPING SETS ((${C}, state), ())`;
      const one = `${A[m.per.agg](m.per.field)} AS one`; return `SELECT campaign, state, ${A[m.agg]("one")} AS v FROM (SELECT ${C} AS campaign, state, ${m.per.key} AS k, ${one} FROM ${from} GROUP BY ${C}, state, ${m.per.key}) AS a GROUP BY campaign, state UNION ALL SELECT NULL, NULL, ${A[m.agg]("one")} FROM (SELECT ${m.per.key} AS k, ${one} FROM ${from} GROUP BY ${m.per.key}) AS b`; };
    const key = (c, s) => `${c ?? "-"} / ${s ?? "-"}`;
    const a = Object.fromEntries((await db.rows(sql("duck"))).map((r) => [key(r.campaign, r.state), r.v]));
    const b = Object.fromEntries((await ch(sql("ch"), { settings: { group_by_use_nulls: "1", database: "campaign" } })).data.map(([c, s, v]) => [key(c, s), v]));
    assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), m.key);
    for (const k in a) {
      figures++;
      const [p, q] = [a[k], b[k]].map((v) => v === null ? null : Number(v));
      if (p === q) { exact++; continue; }
      const off = Math.abs(p - q) / Math.max(1, Math.abs(p)); worst = Math.max(worst, off);
      assert.ok(p !== null && q !== null && off < 1e-12, `${m.key} for ${k}: DuckDB ${p}, ClickHouse ${q}`);
    }
    compared++;
  }
  assert.ok(compared >= 20);
  console.log(`${compared} measures, ${figures} figures: ${exact} identical to the last bit, ${figures - exact} within ${worst.toExponential(1)} (order of adding decimals). Left out: ${left.join(", ") || "none"}`);
});

test("the derived measures (coverage and so on) follow from the same parts", () => {
  const known = new Set([...measures.map((m) => m.key), ...pack.measures.filter((m) => m.derived).map((m) => m.key)]);
  for (const m of pack.measures.filter((m) => m.derived)) for (const w of m.derived.match(/[a-z_][a-z0-9_]*/g)) assert.ok(known.has(w), `${m.key} uses ${w}`);
});

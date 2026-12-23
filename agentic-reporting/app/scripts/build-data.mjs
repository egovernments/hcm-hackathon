// Builds the made-up campaign data into data/reporting.new.duckdb (about half a minute), and checks the planted stories.
//   node scripts/build-data.mjs           build and check; hack-reporting keeps running on the old file
//   scripts/release.sh                    puts it live with the commits it belongs to (see docs/data/DEFINITIONS.md)
// Same code and DuckDB version, same data: nothing depends on the clock.
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as g from "./lib/geography.mjs";
import { app, open } from "./lib/db.mjs";
import { simulate } from "./lib/stock.mjs";
import { analyse } from "./lib/procedure.mjs";
import { procedureRows, procedureSettings } from "./lib/db.mjs";
import { check } from "./check-stories.mjs";
import { addPast } from "./lib/past.mjs";
import { addStarts } from "./lib/starts.mjs";
import { compare, VERSION } from "./lib/version.mjs";

const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? app + "data/reporting.new.duckdb", t0 = Date.now();
const say = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s  ${s}`);
for (const f of [out, out + ".wal"]) rmSync(f, { force: true });
const tmp = mkdtempSync(join(tmpdir(), "hack-data-"));
const db = await open(out, { memory_limit: "6GB", threads: process.env.THREADS ?? "8" });
// Sessions in the database use UTC, whatever this machine uses.
await db.run("SET TimeZone = 'UTC'");
async function load(name, rows, temp = true) {
  const f = join(tmp, name + ".json");
  writeFileSync(f, rows.map((r) => JSON.stringify(r)).join("\n"));
  await db.run(`CREATE ${temp ? "TEMP " : ""}TABLE ${name} AS SELECT * FROM read_json('${f}', format = 'newline_delimited', sample_size = -1, maximum_object_size = 33554432)`);
}
try {
  for (const [name, rows] of Object.entries({ g_campaigns: g.campaigns, g_cycles: g.cycles, g_days: g.days, g_products: g.products, g_places: g.places, g_facilities: g.facilities, g_communities: g.communities, g_settings: g.settings })) await load(name, rows);
  await db.script("sql/generate.sql", true);
  say("registry");
  const used = await db.rows("SELECT * FROM field_use");
  const recorded = await db.rows(`SELECT code AS localitycode, dayid, product, sum(qty)::INTEGER AS used FROM v4 WHERE copy = 0 AND status = 'ADMINISTRATION_SUCCESS' GROUP BY ALL`);
  const s = simulate(used, recorded);
  const tenant = (rows) => rows.map((r) => ({ tenantid: g.TENANT, ...r }));
  await load("stock_movement", tenant(s.movement), false);
  await load("stock_day", tenant(s.daily), false);
  await load("stock_balance", tenant(s.balance), false);
  // HCM's own stock table: one row when stock leaves, one when it arrives
  await db.run(`CREATE TABLE stock AS
    SELECT id || '-D' AS id, tenantid, fromcode AS facilityid, product AS productvariantid, sent AS quantity, waybill AS waybillnumber, 'DISPATCHED' AS transactiontype, CASE WHEN leg LIKE '6%' THEN 'RETURNED' END AS transactionreason, fromcode AS senderid, tocode AS receiverid, epoch_ms(date::TIMESTAMP) + 28800000 AS dateofentry, false AS isdeleted FROM stock_movement WHERE leg NOT LIKE '5%'
    UNION ALL SELECT id || '-R', tenantid, tocode, product, received, waybill, 'RECEIVED', CASE WHEN leg LIKE '6%' THEN 'RETURNED' ELSE 'RECEIVED' END, fromcode, tocode, epoch_ms(date::TIMESTAMP) + 36000000, false FROM stock_movement WHERE leg NOT LIKE '5%' AND intransit = 0
    UNION ALL SELECT id || '-L', tenantid, tocode, product, lost, waybill, 'DISPATCHED', 'LOST_IN_TRANSIT', fromcode, tocode, epoch_ms(date::TIMESTAMP) + 36000000, false FROM stock_movement WHERE lost > 0`);
  say("stock");
  await db.script("sql/facts.sql", true);
  await db.script("sql/procedure-settings.sql");
  const checked = analyse(await procedureRows(db), await procedureSettings(db));
  for (const [name, rows] of Object.entries({ p_record: checked.records, p_worker: checked.workers, p_day: checked.days, p_finding: checked.findings })) await load(name, rows);
  await db.script("sql/procedure-checks.sql", true);
  say("procedure checks");
  await db.script("sql/area-checks.sql", true);
  await db.script("sql/issues.sql", true);
  await addStarts(db);
  await load("p_past", await addPast(db));
  await db.run("CREATE TABLE fact_past_day AS SELECT * REPLACE (date::DATE AS date) FROM p_past ORDER BY id");
  await db.run(`CREATE TABLE dataset_info AS SELECT 'Made-up data' AS title, 'All places, people, codes and numbers are invented. Coordinates are a random scatter and do not show real villages or facilities.' AS note, '${VERSION}' AS version, TIMESTAMP '2026-09-01 00:00:00' AS as_of`);
  await db.run("CHECKPOINT");
  say("reporting tables");
  const steady = await compare(db, process.argv.includes("--accept"));
  const ok = (await check(db)) && steady;
  console.table(await db.rows("SELECT table_name, estimated_size::INTEGER AS n FROM duckdb_tables() WHERE NOT temporary ORDER BY 1"));
  say(`${out}: ${(statSync(out).size / 1e6).toFixed(0)} MB`);
  if (!ok) { console.error("CHECK FAILED: do not put this file live"); process.exitCode = 1; }
} finally { db.close(); rmSync(tmp, { recursive: true, force: true }); }

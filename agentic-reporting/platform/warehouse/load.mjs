// Parquet in SeaweedFS -> ClickHouse tables, straight from the bucket.   node load.mjs [table ...]
// Each table is built in `staging`, its row count is checked against the manifest, then it is swapped in, so readers never see half a table
// and the row policies on campaign.<table> stay in place.
import { ch, rows } from "./ch.mjs";
import { getText, list } from "../storage/lib/s3.mjs";

const T0 = Date.now(), only = process.argv.slice(2), q = (s) => `\`${s}\``, lit = (s) => `'${String(s).replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const TYPES = { BIGINT: "Int64", INTEGER: "Int32", DOUBLE: "Float64", BOOLEAN: "Bool", DATE: "Date32", TIMESTAMP: "DateTime64(6, 'UTC')", VARCHAR: "String", FLOAT: "Float32", TINYINT: "Int8", SMALLINT: "Int16", UTINYINT: "UInt8", USMALLINT: "UInt16", UINTEGER: "UInt32", UBIGINT: "UInt64", "TIMESTAMP WITH TIME ZONE": "DateTime64(6, 'UTC')" };
const FEW = new Set("tenantid campaign past_campaign check_share_band check_share_band_campaign place_state campaignid campaign_type cycle cycleid campaign_day dayid country state lga ward facility community localitycode wardcode city area boundary distributor team performance_status day_status status outcome gender child_age householdtype doses product productvariantid reasonifnotdelivered codeentry net_code_entry recipienttype reason symptoms issue severity theme priority check_name result sync_status synced_yn last_sync stock_level stock_check stock_place entry_speed capture_hour capture_hours level procedure_check known_day state_at_end next_step lga_status lga_day_status lga_status_to_date leg movement_status from_place to_place projectid".split(" "));
const manifests = [];
for await (const o of list("datasets", "")) if (/^[^/]+\/manifest\.json$/.test(o.Key)) manifests.push(JSON.parse(await getText("datasets", o.Key)));
const odd = manifests[0].tables.flatMap((t) => t.columns.filter((c) => !TYPES[c.type]).map((c) => `${t.name}.${c.name} ${c.type}`));
if (odd.length) throw new Error(`No ClickHouse type for: ${odd.join(", ")}. Nothing was loaded.`);
let total = 0;
for (const t of manifests[0].tables) {
  if (only.length && !only.includes(t.name)) continue;
  const t0 = Date.now(), want = manifests.reduce((a, m) => a + (m.tables.find((x) => x.name === t.name)?.rows ?? 0), 0);
  const type = (c) => { const b = TYPES[c.type]; if (!b) throw new Error(`${t.name}.${c.name}: no ClickHouse type for ${c.type}`); return FEW.has(c.name) && b === "String" ? "LowCardinality(Nullable(String))" : `Nullable(${b})`; };
  const names = t.columns.map((c) => c.name), order = ["tenantid", "campaign", "past_campaign", "state", "lga", "ward", "facility", "date", ...(t.mixed ? [] : ["id"])].filter((c) => names.includes(c)); // mixed: see storage/export.mjs. The id would put the visits back in order
  await ch(`DROP TABLE IF EXISTS staging.${q(t.name)}`);
  await ch(`CREATE TABLE staging.${q(t.name)} (${t.columns.map((c) => `${q(c.name)} ${type(c)} COMMENT ${lit(c.plain + (c.unit ? ` (${c.unit})` : ""))}`).join(", ")})
    ENGINE = MergeTree ORDER BY (${order.map(q).join(", ")}) SETTINGS allow_nullable_key = 1 COMMENT ${lit(`${t.label}. ${t.one_row_is ?? ""} Made-up data.`)}`);
  await ch(`INSERT INTO staging.${q(t.name)} (${names.map(q).join(", ")}) SELECT ${names.map(q).join(", ")} FROM s3(datasets, filename = ${lit(`{${manifests.flatMap((m) => { const x = m.tables.find((x) => x.name === t.name); return (x?.warehouse_files ?? x?.files ?? []).map((f) => f.key); }).join(",")}}`)}) SETTINGS use_hive_partitioning = 0`);
  const got = (await rows(`SELECT count() FROM staging.${q(t.name)}`)).data[0][0];
  if (got !== want) throw new Error(`${t.name}: loaded ${got} rows, the manifest says ${want}. The old table is still in place.`);
  await ch(`CREATE TABLE IF NOT EXISTS campaign.${q(t.name)} AS staging.${q(t.name)}`);
  await ch(`EXCHANGE TABLES staging.${q(t.name)} AND campaign.${q(t.name)}`);
  await ch(`DROP TABLE staging.${q(t.name)}`);
  total += got; console.log(`${String(Date.now() - t0).padStart(6)} ms  ${t.name.padEnd(22)} ${got.toLocaleString("en")} rows`);
}
console.log(`${((Date.now() - T0) / 1000).toFixed(1)} s, ${total.toLocaleString("en")} rows`);

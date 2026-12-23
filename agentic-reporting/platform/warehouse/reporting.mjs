// The finished campaign data -> the database `reporting` in ClickHouse, for reports.   node reporting.mjs FILE.duckdb   |   node reporting.mjs back
// Built beside the old one and renamed into its place, so readers never see half of it; the one before stays as `reporting_before`. Personal details stay
// behind: two harmless columns take their place. Reads the file, never locks it: give it a copy.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
/** Loaded when needed: it reads the password. */
const ch = async (...a) => (await import("./ch.mjs")).ch(...a);

const PERSONAL = ["mobilenumber", "dateofbirth", "doorno", "landmark", "givenname", "familyname"];
/** Single visits: stored in random order, because the order they were made in would tell their time. Everything else keeps its order. */
const VISITS = ["fact_task", "fact_resource", "fact_side_effect", "fact_referral", "fact_quality_issue"];
/** Fractions that are added up: as decimals the sum is exact, so equal days stay equal. */
const EXACT = ["fact_performance.target_people", "fact_past_day.target_nets"];
const years = "date_diff('day', dateofbirth, epoch_ms(createdtime)::DATE) / 365.25";
const IN_PLACE = { fact_individual: {
  has_mobile: ["Bool", "mobilenumber IS NOT NULL"],
  age_band: ["String", `CASE WHEN dateofbirth IS NULL THEN 'unknown' WHEN ${years} < 5 THEN '0-4' WHEN ${years} < 15 THEN '5-14' WHEN ${years} < 50 THEN '15-49' ELSE '50+' END`],
} };
const TYPES = { VARCHAR: "String", BIGINT: "Int64", HUGEINT: "Int64", INTEGER: "Int32", DOUBLE: "Float64", BOOLEAN: "Bool", DATE: "Date", TIMESTAMP: "DateTime64(3, 'UTC')" };
const KEYS = process.env.HCM_CLICKHOUSE_KEYS ?? join(import.meta.dirname, ".env.data-service"), sha = (x) => createHash("sha256").update(x).digest("hex");
const has = async (db) => Number(await ch(`SELECT count() FROM system.databases WHERE name = '${db}'`)) === 1;

/** One table: { columns for CREATE, what to select, how to sort }. */
export function shape(table, columns, word) {
  const keep = columns.filter((c) => !PERSONAL.includes(c.name)), own = Object.entries(IN_PLACE[table] ?? {}), exact = (c) => EXACT.includes(`${table}.${c.name}`), odd = keep.filter((c) => !TYPES[c.type]);
  if (odd.length) throw new Error(`No ClickHouse type for ${odd.map((c) => `${table}.${c.name} ${c.type}`).join(", ")}. Nothing was changed.`);
  return {
    create: [...keep.map((c) => `"${c.name}" Nullable(${exact(c) ? "Decimal(18, 6)" : TYPES[c.type]})`), ...own.map(([k, [type]]) => `"${k}" Nullable(${type})`)].join(", "),
    select: [...keep.map((c) => (exact(c) ? `CAST("${c.name}" AS DECIMAL(18, 6)) AS "${c.name}"` : c.type === "HUGEINT" ? `CAST("${c.name}" AS BIGINT) AS "${c.name}"` : `"${c.name}"`)), ...own.map(([k, [, sql]]) => `${sql} AS "${k}"`)].join(", "),
    order: VISITS.includes(table) ? ` ORDER BY md5(CAST(id AS VARCHAR) || '${word}')` : "",
  };
}
/** Two accounts of the data service, their passwords made once: one reads, one may also make the tables that depend on the policy, in `serving`. */
async function accounts() {
  if (!existsSync(KEYS)) writeFileSync(KEYS, ["READER", "BUILDER"].map((k) => `${k}=${randomBytes(24).toString("hex")}\n`).join(""), { mode: 0o600 });
  const key = Object.fromEntries(readFileSync(KEYS, "utf8").trim().split("\n").map((l) => l.split("=")));
  for (const [user, k] of [["data_service", "READER"], ["data_service_builder", "BUILDER"]]) await ch(`CREATE USER OR REPLACE ${user} IDENTIFIED WITH sha256_hash BY '${sha(key[k])}' HOST IP '172.16.0.0/12', IP '192.168.0.0/16', IP '127.0.0.1' SETTINGS max_memory_usage = 800000000 MAX 1000000000, max_memory_usage_for_user = 2000000000, max_threads = 2 MAX 4`);
  await ch("GRANT SELECT ON reporting.* TO data_service, data_service_builder");
  // serving_try: for a second service beside the live one. Each empties its own at the start, so two must never share one.
  for (const db of ["serving", "serving_try"]) { await ch(`CREATE DATABASE IF NOT EXISTS ${db}`); await ch(`GRANT SELECT ON ${db}.* TO data_service`); await ch(`GRANT SELECT, INSERT, CREATE TABLE, DROP TABLE ON ${db}.* TO data_service_builder`); }
}
async function load(file) {
  const { DuckDBInstance } = createRequire(new URL("../access/package.json", import.meta.url))("@duckdb/node-api"), dir = mkdtempSync(join(tmpdir(), "hack-reporting-")), word = randomBytes(16).toString("hex");
  const db = await DuckDBInstance.create(file, { access_mode: "READ_ONLY", memory_limit: "700MB", threads: "2" }), c = await db.connect(), all = async (sql) => (await c.runAndReadAll(sql)).getRowObjectsJson(); let total = 0;
  try {
    await ch("DROP DATABASE IF EXISTS reporting_next"); await ch("CREATE DATABASE reporting_next");
    const tables = Object.groupBy(await all("SELECT table_name, column_name AS name, data_type AS type FROM information_schema.columns WHERE table_name LIKE 'fact_%' OR table_name = 'dataset_info' ORDER BY table_name, ordinal_position"), (r) => r.table_name);
    for (const [t, columns] of Object.entries(tables)) {
      const s = shape(t, columns, word), f = join(dir, "t.parquet"); await c.run(`COPY (SELECT ${s.select} FROM ${t}${s.order}) TO '${f}' (FORMAT PARQUET)`);
      await ch(`CREATE TABLE reporting_next.${t} (${s.create}) ENGINE = MergeTree ORDER BY tuple()`);
      await ch(Buffer.concat([Buffer.from(`INSERT INTO reporting_next.${t} SETTINGS max_insert_threads = 1, max_threads = 1 FORMAT Parquet\n`), readFileSync(f)]));
      const got = Number(await ch(`SELECT count() FROM reporting_next.${t}`)), want = Number((await all(`SELECT count(*) AS n FROM ${t}`))[0].n); if (got !== want) throw new Error(`${t}: ${got} rows arrived, not ${want}. The old data is still in place.`); total += got;
    }
    await ch(`CREATE TABLE reporting_next.loaded ENGINE = MergeTree ORDER BY tuple() AS SELECT toInt64(${Math.trunc(statSync(file).mtimeMs)}) AS stamp, '${sha(readFileSync(file))}' AS sha256`);
    if (await has("reporting")) { await ch("DROP DATABASE IF EXISTS reporting_before"); await ch("RENAME DATABASE reporting TO reporting_before"); }
    await ch("RENAME DATABASE reporting_next TO reporting"); await accounts(); console.log(`${Object.keys(tables).length} tables, ${total.toLocaleString("en")} rows are in place`);
  } finally { c.closeSync(); db.closeSync(); rmSync(dir, { recursive: true, force: true }); }
}
async function back() {
  if (!await has("reporting_before")) throw new Error("There is no earlier data.");
  for (const [from, to] of [["reporting", "reporting_next"], ["reporting_before", "reporting"], ["reporting_next", "reporting_before"]]) await ch(`RENAME DATABASE ${from} TO ${to}`); console.log("The data from before is in place again");
}
if (process.argv[1] === import.meta.filename) { const what = process.argv[2]; if (!what) { console.error("node reporting.mjs FILE.duckdb | back"); process.exit(2); } await (what === "back" ? back() : load(what)); }

// Makes a big made-up file: one campaign table copied until it has about N million rows, each copy with its own ids and shifted days.   node test/scale.mjs OUT.parquet [millions]
import { mkdirSync, rmSync, statSync } from "node:fs";
import { getText } from "../lib/s3.mjs"; import { open, lit } from "../lib/duck.mjs";
const [out, mil = "30", table = "fact_task"] = process.argv.slice(2), m = JSON.parse(await getText("datasets", "ng.state/manifest.json")).tables.find((t) => t.name === table);
const db = await open(":memory:", { s3: true, memory: "3GB", threads: 6 }), src = `read_parquet([${m.files.map((f) => lit(`s3://datasets/${f.key}`)).join(",")}], hive_partitioning = false, union_by_name = true)`;
await db.run(`CREATE TABLE t AS SELECT * FROM ${src}`); const n = Number((await db.rows("SELECT count(*) AS n FROM t"))[0].n), k = Math.ceil(mil * 1e6 / n);
const cols = await db.rows("DESCRIBE t"), ids = cols.filter((c) => /(^|_)id$/.test(c.column_name) && c.column_type === "VARCHAR").map((c) => c.column_name);
const ms = cols.filter((c) => c.column_type === "BIGINT" && /time|created|modified|_at$|ms$/i.test(c.column_name)).map((c) => c.column_name), t0 = performance.now(), dir = `${out}.parts`;
// Whole copies one after another, new ids (random-looking, so they compress no better than real ones) and shifted times. Copies side by side would shrink to almost nothing.
const over = [...ids.map((c) => `substr(md5("${c}" || $i), 1, 16) AS "${c}"`), ...ms.map((c) => `"${c}" + (hash("${c}", $i) % 3600000)::BIGINT AS "${c}"`)];
mkdirSync(dir, { recursive: true });
for (let i = 0; i < k; i++) await db.run(`COPY (SELECT * ${over.length ? `REPLACE (${over.join(", ").replaceAll("$i", i)})` : ""} FROM t) TO ${lit(`${dir}/${String(i).padStart(4, "0")}.parquet`)} (FORMAT parquet, COMPRESSION snappy)`);
await db.run(`COPY (SELECT * FROM read_parquet(${lit(`${dir}/*.parquet`)}, hive_partitioning = false)) TO ${lit(out)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 122880)`); rmSync(dir, { recursive: true });
console.log(JSON.stringify({ table, source: n, copies: k, rows: n * k, columns: cols.length, MB: Math.round(statSync(out).size / 1e6), seconds: +((performance.now() - t0) / 1000).toFixed(1) })); db.close();

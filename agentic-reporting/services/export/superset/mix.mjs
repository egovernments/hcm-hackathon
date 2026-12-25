// A copy of the campaign database in which the rows of single visits stand in no order of time.   node mix.mjs FROM.duckdb TO.duckdb
//   node mix.mjs --check FROM.duckdb COPY.duckdb     says whether COPY holds the same rows, whatever their order, and no order of time. Changes nothing
// Visits are stored in the order they were made, so their order would give away the time that the access policy closes (columns > visit_tables).
// Written as a new file, so nothing of the old order stays in unused blocks. Every table must hold exactly the same rows, or no file is left.
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
const { DuckDBInstance } = createRequire(new URL("../../../platform/access/package.json", import.meta.url))("@duckdb/node-api");
const VISITS = ["fact_task", "fact_resource", "fact_side_effect", "fact_referral", "fact_quality_issue"];
const check = process.argv[2] === "--check", [from, to] = process.argv.slice(check ? 3 : 2); if (!from || !to) { console.error("node mix.mjs FROM.duckdb TO.duckdb"); process.exit(2); }
if (existsSync(from + ".wal")) throw new Error("The data file is being written (it has a .wal). Try again when the build has finished.");
const dir = mkdtempSync(join(check ? tmpdir() : dirname(to), ".mix-")), t0 = Date.now(), word = randomBytes(24).toString("hex");
try {
  copyFileSync(from, join(dir, "in.duckdb")); if (check) copyFileSync(to, join(dir, "out.duckdb"));
  const inst = await DuckDBInstance.create(":memory:", { memory_limit: "1500MB", threads: "4", temp_directory: dir }), c = await inst.connect(), rows = async (q) => (await c.runAndReadAll(q)).getRowObjects();
  await c.run(`ATTACH '${join(dir, "in.duckdb")}' AS a (READ_ONLY)`); await c.run(`ATTACH '${join(dir, "out.duckdb")}' AS b${check ? " (READ_ONLY)" : ""}`); if (!check) await c.run("COPY FROM DATABASE a TO b (SCHEMA)");
  const tables = (await rows("SELECT table_name AS t FROM duckdb_tables() WHERE database_name = 'a' ORDER BY 1")).map((r) => r.t), missing = VISITS.filter((t) => !tables.includes(t));
  if (missing.length) throw new Error(`No such table: ${missing.join(", ")}. Say in VISITS which tables hold single visits.`);
  const shape = async (d) => JSON.stringify((await rows(`SELECT table_name, column_name, data_type FROM duckdb_columns() WHERE database_name = '${d}' ORDER BY 1, 2`)));
  if (await shape("a") !== await shape("b")) throw new Error("the copy has other tables, views or columns");
  for (const t of tables) {
    if (!check) await c.run(`INSERT INTO b."${t}" SELECT * FROM a."${t}"${VISITS.includes(t) ? ` ORDER BY state, lga, ward, facility, date, md5('${word}' || id)` : ""}`);
    const sum = async (d) => JSON.stringify((await rows(`SELECT count(*)::VARCHAR AS n, coalesce(sum(hash(x)), 0)::VARCHAR AS s FROM ${d}."${t}" x`))[0]);
    if (await sum("a") !== await sum("b")) throw new Error(`${t} is not the same in the copy`);
  }
  // 0.5 is chance: neighbours of the same facility and day, in the order they are stored
  for (const t of VISITS) {
    const r = (await rows(`SELECT avg(up::INT)::DOUBLE AS s, count(up)::INT AS n FROM (SELECT clientcreatedtime > lag(clientcreatedtime) OVER (PARTITION BY facility, date ORDER BY rowid) AS up FROM b."${t}")`))[0];
    if (r.n > 1000 && r.s > 0.55) throw new Error(`${t} still follows the time: ${r.s.toFixed(3)}`);
    console.log(`${t}: ${(100 * r.s).toFixed(1)}% of ${r.n} neighbours in the order of time (50 is chance)`);
  }
  if (!check) await c.run("CHECKPOINT b"); await c.run("DETACH b"); await c.run("DETACH a"); c.closeSync(); inst.closeSync();
  if (!check) renameSync(join(dir, "out.duckdb"), to); console.log(`${tables.length} tables, the same rows${check ? "" : " as before"}, in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${to}`);
} finally { rmSync(dir, { recursive: true, force: true }); }

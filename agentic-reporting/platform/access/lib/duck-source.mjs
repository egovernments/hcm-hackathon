// The same campaign data as a DuckDB file. Only for Superset, whose dashboards read a copy of that file. Everything else reads ClickHouse through source.mjs.
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
export const DATA_FILE = process.env.HCM_DATA_FILE ?? join(import.meta.dirname, "../../../app/data/reporting.duckdb");
export async function openData(file = DATA_FILE, limits = {}) { // limits: DuckDB settings, such as { memory_limit: "160MB", threads: "2" }
  const db = await DuckDBInstance.create(file, { access_mode: "READ_ONLY", ...limits }), c = await db.connect();
  const all = async (sql) => (await c.runAndReadAll(sql)).getRowObjectsJson();
  const columns = {};
  for (const r of await all("SELECT table_name t, column_name c, data_type d FROM information_schema.columns ORDER BY table_name, ordinal_position")) (columns[r.t] ??= []).push({ name: r.c, type: r.d });
  return { all, columns, close: () => { c.closeSync(); db.closeSync(); } };
}

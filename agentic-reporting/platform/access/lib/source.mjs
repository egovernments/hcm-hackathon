// The campaign data the policy is about: the database `reporting` in ClickHouse, read only. What depends on the policy (visits, the partner table) is made
// at each start of the data service in a database of its own. Passwords come from files with mode 600 and travel in headers, never in an address.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const E = process.env, URL_ = E.HCM_CLICKHOUSE ?? E.CLICKHOUSE_URL ?? "http://127.0.0.1:8524", KEYS = E.HCM_CLICKHOUSE_KEYS ?? join(import.meta.dirname, "../../warehouse/.env.data-service"); // made by platform/warehouse/reporting.mjs
const keys = () => Object.fromEntries(readFileSync(KEYS, "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
export const DATA = E.HCM_DATABASE ?? "reporting", SERVING = E.HCM_SERVING ?? "serving";
/** The address for the private data servers. It holds the password: hand it over in the environment, never in a file. */
export const readerUrl = () => `clickhouse://data_service:${keys().READER}@${new URL(URL_).host}/${DATA}?max_threads=1&max_concurrent=4`;
const LIKE_THE_REPORTS = { join_use_nulls: "1", aggregate_functions_null_for_empty: "1", cast_keep_nullable: "1", session_timezone: "UTC", prefer_column_name_to_alias: "1", output_format_json_quote_64bit_integers: "0" };
export async function ch(sql, { as = "READER", settings = {}, wait = 60_000 } = {}) {
  const r = await fetch(`${URL_}/?${new URLSearchParams({ database: DATA, ...LIKE_THE_REPORTS, ...settings })}`, { method: "POST", body: sql, signal: AbortSignal.timeout(wait), headers: { "X-ClickHouse-User": as === "READER" ? "data_service" : "data_service_builder", "X-ClickHouse-Key": keys()[as] } }), text = await r.text();
  if (!r.ok || r.headers.get("x-clickhouse-exception-code")) { let said = text; try { said = JSON.parse(text).exception ?? text; } catch { /* plain words */ } throw new Error(said.trim().split("\n")[0].slice(0, 400)); }
  return text;
}
export const all = async (sql, o) => JSON.parse(await ch(sql, { ...o, settings: { default_format: "JSON" } })).data;
/** When the data was made, in milliseconds: it changes with every load. */
export const dataStamp = async () => String((await all("SELECT stamp FROM loaded", { wait: 8000 }))[0].stamp);
export async function openData() {
  const columns = {}; for (const r of await all("SELECT table AS t, name AS c, type AS d FROM system.columns WHERE database = currentDatabase() AND table != 'loaded' ORDER BY table, position")) (columns[r.t] ??= []).push({ name: r.c, type: r.d });
  return { all, columns, close: () => {} };
}

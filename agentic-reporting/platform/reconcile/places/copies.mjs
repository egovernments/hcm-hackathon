// The copies of the data: the file behind the data service, Superset's own file, and ClickHouse. Read only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, need } from "../lib/pack.mjs";
import { cut, fromCopy } from "../lib/sql.mjs";

export const FILES = { app: process.env.RECONCILE_FILE ?? join(ROOT, "app/data/reporting.duckdb"), superset: process.env.RECONCILE_SUPERSET_FILE ?? join(ROOT, "services/export/superset/data/reporting.duckdb"),
  chat: process.env.RECONCILE_CHAT_FILE }; // the chat copies the file when it starts; where to is a setting
const columnsOf = (rows) => { const m = new Map(); for (const [t, c] of rows) { if (!m.has(t)) m.set(t, new Set()); m.get(t).add(c); } return m; };

export async function duckdb(file) {
  const { DuckDBInstance } = need("@duckdb/node-api"), db = await DuckDBInstance.create(file, { access_mode: "READ_ONLY", threads: "2" }), c = await db.connect();
  const rows = async (sql) => (await c.runAndReadAll(sql)).getRowsJson();
  const typed = await rows("SELECT table_name, column_name, data_type FROM information_schema.columns");
  return { kind: "duckdb", rows, from: (t) => t, columns: columnsOf(typed), typed, close: () => { c.closeSync(); db.closeSync(); } };
}
/** One database of our ClickHouse: `campaign` for people and Superset, `reporting` for the data service. Null while it isn't there. */
export async function clickhouse(database = "campaign", ask) {
  if (!/^[a-z_]+$/.test(database)) throw new Error("not a name of a database");
  ask ??= (await import("../../warehouse/ch.mjs")).rows; const rows = async (sql) => (await ask(sql)).data;
  const typed = await rows(`SELECT table, name, type FROM system.columns WHERE database = '${database}'`); if (!typed.length) return null;
  return { kind: "clickhouse", rows, from: (t) => `${database}.${t}`, columns: columnsOf(typed), typed, close: () => {} };
}
export async function copyFigures(db, pack, scopes, measures) {
  const figures = new Map(); for (const s of scopes) for (const [k, v] of await fromCopy(db, pack, s, measures)) figures.set(k, v);
  return { figures, failed: db.failed };
}
/** Superset works with the formulas in metrics.json, made from the pack, over its own file. These are its formulas as saved, not ours. */
export async function supersetFigures(db, pack, scopes, metricsFile = join(ROOT, "platform/superset-dashboards/metrics.json")) {
  const figures = new Map(), { datasets } = JSON.parse(readFileSync(metricsFile, "utf8"));
  for (const [name, set] of Object.entries(datasets)) {
    const table = /_national__(.+)$/.exec(name)?.[1]; if (!table) continue;
    for (const s of scopes) {
      const w = cut(s, table, db.columns, set.time ? { type: "date", field: set.time } : undefined); if (w === null) continue;
      const known = set.metrics.filter((m) => pack.measure[m.name]); if (!known.length) continue;
      const r = (await db.rows(`SELECT ${known.map((m) => m.formula).join(", ")} FROM ${table} WHERE ${w}`))[0];
      known.forEach((m, i) => figures.set(`${s.id}|${m.name}`, { value: r[i] === null ? null : Number(r[i]) }));
    }
  }
  return { figures };
}
/** What is in a copy, table by table: how many rows, the sum of every column of numbers, and for words how many there are, how many different ones and how long together.
    Two copies of the same data agree, whatever the order of their rows. */
export async function contents(db) {
  const duck = db.kind === "duckdb", out = new Map(), number = /^(Nullable\()?(U?(BIG|HUGE|SMALL|TINY)?INT(EGER)?\d*|DOUBLE|FLOAT\d*|DECIMAL.*)\)?$/i, words = /^(VARCHAR|(LowCardinality\()?(Nullable\()?String\)*)$/i;
  for (const table of [...db.columns.keys()].filter((t) => /^fact_/.test(t)).sort()) {
    const asks = db.typed.filter((c) => c[0] === table).sort((x, y) => (x[1] < y[1] ? -1 : 1)).flatMap(([, c, type]) => number.test(type) ? [[c, `SUM(CAST(${c} AS ${duck ? "DOUBLE" : "Nullable(Float64)"}))`]]
      : words.test(type) ? [[`${c} (words)`, `COUNT(NULLIF(${c}, ''))`], [`${c} (different words)`, `COUNT(DISTINCT NULLIF(${c}, ''))`], [`${c} (letters)`, `SUM(${duck ? "LENGTH" : "lengthUTF8"}(COALESCE(${c}, '')))`]] : []);
    const r = (await db.rows(`SELECT COUNT(*)${asks.map((x) => `, ${x[1]}`).join("")} FROM ${db.from(table)}`))[0].map((x) => (x === null ? null : Number(x)));
    out.set(table, { rows: r[0], sums: Object.fromEntries(asks.map((x, i) => [x[0], r[i + 1]])) });
  }
  return out;
}
/** Tables where two copies hold different data. Only columns both have are compared. */
export function apart(a, b) {
  const out = []; const near = (x, y) => x === y || (x !== null && y !== null && Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x)));
  for (const [t, x] of a) { const y = b.get(t); if (!y) { out.push(`${t}: missing`); continue; } if (x.rows !== y.rows) { out.push(`${t}: ${x.rows} rows and ${y.rows}`); continue; }
    const cols = Object.keys(x.sums).filter((c) => c in y.sums && !near(x.sums[c], y.sums[c])); if (cols.length) out.push(`${t}: ${cols.slice(0, 5).join(", ")}${cols.length > 5 ? ` and ${cols.length - 5} more` : ""}`); }
  return out;
}

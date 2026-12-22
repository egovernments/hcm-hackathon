// The partner totals as a table in a small database file of their own, which Superset reads. So no figure stands in a dataset's SQL, and Superset's row
// rule limits the rows inside the database's own query. Small counts are already left out before anything is written here.
import { chmodSync, existsSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { hash } from "./compile.mjs";
import { ROOT } from "./policy.mjs";
/** Off until it has been tried on a copy. Off means: partners open nothing in Superset. */
export const PARTNER_TABLE = process.env.HCM_PARTNER_TABLE === "yes";
export const PARTNER_FILE = process.env.HCM_PARTNER_FILE ?? join(ROOT, "../../services/export/superset/data/hcm_partner.duckdb");
export const PARTNER_DB = "hcm_partner_data", partnerUri = (file = PARTNER_FILE) => `duckdb:////data/${basename(file)}?access_mode=read_only`;
const q = (c) => `"${c}"`, order = (cols) => cols.map((_, i) => i + 1).join(", ");
const text = (rows, cols) => hash(rows.map((r) => cols.map((c) => (r[c] === null || r[c] === undefined ? "" : typeof r[c] === "bigint" ? Number(r[c]) : r[c])).join("|")).sort()).slice(0, 16);
/** `tenants`: [{ rows value of tenantid, cols, rows }]. Every tenant's rows go in; its own dataset names the tenant. */
export const fileValue = (list, pt) => { const cols = ["tenantid", ...pt.by, ...pt.counts]; return text(list.flatMap((t) => t.rows.map((r) => ({ ...Object.fromEntries(cols.map((c) => [c, t.cols.includes(c) ? r[c] : null])), tenantid: t.tenantid }))), cols); };
export async function haveFile(pt, file = PARTNER_FILE) {
  if (!existsSync(file)) return null; const cols = ["tenantid", ...pt.by, ...pt.counts]; let db, c;
  try { db = await DuckDBInstance.create(file, { access_mode: "READ_ONLY" }); c = await db.connect(); return text((await c.runAndReadAll(`SELECT ${cols.map(q).join(", ")} FROM ${pt.name} ORDER BY ${order(cols)}`)).getRowObjects(), cols); } catch { return "unreadable"; } finally { c?.closeSync(); db?.closeSync(); }
}
/** Written beside its place and renamed into it, so a reader never sees half a file. */
export async function writeFile(list, pt, file = PARTNER_FILE) {
  const cols = ["tenantid", ...pt.by, ...pt.counts], tmp = `${file}.new`; rmSync(tmp, { force: true }); rmSync(`${tmp}.wal`, { force: true });
  const db = await DuckDBInstance.create(tmp), c = await db.connect(), lit = (x) => x === null || x === undefined ? "NULL" : typeof x === "number" ? String(x) : `'${String(x).replaceAll("'", "''")}'`;
  try { await c.run(`CREATE TABLE ${pt.name} (${cols.map((x) => `${q(x)} ${pt.counts.includes(x) ? "BIGINT" : "VARCHAR"}`).join(", ")})`); const all = list.flatMap((t) => t.rows.map((r) => `(${cols.map((x) => lit(x === "tenantid" ? t.tenantid : t.cols.includes(x) ? r[x] : null)).join(", ")})`)); if (all.length) await c.run(`INSERT INTO ${pt.name} VALUES ${all.join(", ")}`); await c.run("CHECKPOINT"); } finally { c.closeSync(); db.closeSync(); }
  chmodSync(tmp, 0o644); renameSync(tmp, file); rmSync(`${tmp}.wal`, { force: true });
}

// The datasets the report bridge publishes, under the same roles and row rules as ours.
// Closed by default: Superset opens a new dataset to nobody but its administrators, and a role is only added here when everything below holds.
import { readFileSync } from "node:fs";
import { roleRules } from "./policy.mjs";
import { rowsSql } from "./compile.mjs";

export const FILE = process.env.HCM_BRIDGE_FILE ?? ""; // off until tried on a private Superset: join(ROOT, "../bridge/state/published.json")
export function readBridge(file = FILE) {
  for (let again = 0; again < 2; again++) try { return Object.entries(JSON.parse(readFileSync(file, "utf8"))).filter(([, x]) => x?.kind === "dataset" && typeof x.face?.query === "string").map(([uuid, x]) => ({ uuid, sql: x.face.query, metrics: Object.keys(x.face).filter((k) => k.startsWith("metric ")).map((k) => k.slice(7)) })); } catch { /* being written, perhaps */ }
  return [];
}
const PLAIN = new Set(["event_time", "latitude", "longitude"]);
/** What a recorded dataset holds, read from the outer SELECT of its SQL, or why it stays closed. */
export function look(P, d) {
  const cut = d.sql.indexOf("\nFROM"), cols = cut < 0 ? [] : [...d.sql.slice(0, cut).matchAll(/ AS "([^"]+)"/g)].map((m) => m[1]); if (!cols.length) return { why: "its columns can't be read" };
  const from = [...d.sql.matchAll(/FROM "([a-z_]+)"(?: WHERE "tenantid" = '([^']+)')?/g)], rows = new Set(from.map((m) => m[2])); if (!from.length || rows.size !== 1 || rows.has(undefined)) return { why: "not every table in it is limited to one tenant" };
  const tenant = Object.keys(P.data.tenants).find((t) => P.data.tenants[t].rows === [...rows][0]); if (!tenant) return { why: "its tenant isn't in the policy" };
  if (from.some((m) => !P.data.tables[m[1]]?.superset)) return { why: "it reads a table the policy doesn't give to Superset" };
  const { visit_tables, visit_times, visit_reasons } = P.data.columns, visits = from.some((m) => visit_tables.includes(m[1])), exact = visits && [...visit_times, ...visit_reasons].find((c) => new RegExp(`\\b${c}\\b`).test(d.sql)); if (exact) return { why: `it has the exact time or reason of single visits (${exact})` };
  if (visits && /(SELECT\s+|,\s*|\.)\*/i.test(d.sql)) return { why: "it reads every column of single visits, so an exact time could be among them" };
  const pins = cols.includes("latitude") || cols.includes("longitude"); if (pins && !P.data.columns.facility_positions_in.includes(from[0][1])) return { why: "it has positions that aren't health facilities" };
  return { tenant, cols, keys: { splits: cols.filter((c) => !PLAIN.has(c) && !c.startsWith("m_")), measures: [...new Set([...d.metrics.filter((m) => m !== "count"), ...cols.filter((c) => c.startsWith("m_")).map((c) => c.slice(2))])] } };
}
/** The first thing in it that this role may not see, or null when there is nothing. A key the policy doesn't know counts as hidden. */
export function tooMuch(P, tenant, role, keys) {
  const r = roleRules(P, tenant, role); if (r.version !== "internal") return "partners get ready-made totals only";
  for (const kind of ["splits", "measures"]) for (const k of keys[kind]) if (!r[kind][k] || r[kind][k].how === "never") return k;
  return null;
}
/** The row limit, on the dataset's own columns. The tenant is already in its SQL. Null when it can't be limited. */
export function rowsOf(P, who, cols, engine) { const all = rowsSql(P, who, ["tenantid", ...cols], engine), own = `tenantid = '${who.rows}' AND `; return all?.startsWith(own) ? all.slice(own.length) : null; }

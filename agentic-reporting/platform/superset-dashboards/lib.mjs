// Shared by publish.mjs and the test: Superset's address and sign-in, the pack's measures, and ids that stay the same between runs.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { session } from "../access/lib/tool-superset.mjs";
export const HERE = import.meta.dirname, ROOT = join(HERE, "../..");
const P = await import(join(ROOT, "lenspack/packages/kernel/pack/dist/index.js"));
export const pack = (file = join(ROOT, "app/packs/campaign/pack.yaml")) => P.parsePackText(readFileSync(file, "utf8"));

export const uuid = (...x) => { const h = createHash("sha1").update(["hcm-dashboards", ...x].join("|")).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
/** Superset signed in as the person in SUPERSET_USER, whose password is in the file SUPERSET_PASSWORD_FILE. Nothing is printed. */
export const signIn = (url, user, password) => session({ url: url.replace(/\/$/, ""), user, password });
export async function all(call, path) { const out = []; for (let page = 0; ; page++) { const r = await call(`${path}?q=(page:${page},page_size:100)`); out.push(...r.result); if (r.result.length < 100) return out; } }

const frag = (x) => (typeof x === "string" ? x : x?.default ?? x?.duckdb);
/** A pack measure as one Superset formula over a table's own columns. Says no to what it can't write exactly.
 *  `whole`: for the partner totals, where some counts are left out. A sum with a part missing is then empty, not too low, as the data service does it. */
export function formula(pk, key, whole = false) {
  const m = pk.measures.find((x) => x.key === key); if (!m) throw new Error(`The pack has no measure "${key}".`);
  if (m.per) throw new Error(`"${key}" can't be one Superset formula.`);
  const div = (a, b) => `(CAST(${a} AS DOUBLE PRECISION) / NULLIF(${b}, 0))`;
  if (m.derived) { const walk = (n) => n.t === "num" ? String(n.value ?? n.n ?? n.v) : n.t === "neg" ? `(- ${walk(n.arg)})` : n.t === "op" ? (n.op === "/" ? div(walk(n.l), walk(n.r)) : `(${walk(n.l)} ${n.op} ${walk(n.r)})`) : formula(pk, n.key, whole); return walk(P.expandedExpr(pk, key)); }
  const body = m.field ?? (m.sql ? `(${frag(m.sql)})` : "1"), x = m.filter ? `CASE WHEN (${frag(m.filter)}) THEN ${body} END` : body;
  const f = { sum: `SUM(${x})`, count: `COUNT(${x})`, count_distinct: `COUNT(DISTINCT ${x})`, avg: `AVG(${x})`, min: `MIN(${x})`, max: `MAX(${x})` }[m.agg]; if (!f) throw new Error(`"${key}" can't be one Superset formula.`);
  return whole ? `(CASE WHEN COUNT(*) = COUNT(${x}) THEN ${f} END)` : f;
}
/** For dashboards with tabs. Superset 6.1 measures a table once, invisibly, before it shows it. If a filter was chosen while the table's tab was closed, it measures
 *  nothing and stays invisible until the window changes its size. The measuring copy holds the whole table, so while it stands alone it is shown. */
export const TAB_TABLES = `
[data-test-chart-name] [role="table"] > div:only-child[style*="visibility: hidden"] { visibility: visible !important; }
`;

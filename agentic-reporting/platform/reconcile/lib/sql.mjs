// The pack's measures as SQL over a copy of the data. DuckDB files and ClickHouse; the formulas come from the pack, only the spelling differs.
import { partsOf, work } from "./pack.mjs";
import { span, where } from "./list.mjs";

const quote = (v) => `'${String(v).replaceAll("'", "''")}'`;
const text = (x) => (typeof x === "string" ? x : x?.default ?? x?.duckdb);
/** A formula that looks into another table names it plainly; in ClickHouse the table needs its database. */
const tables = (db, sql) => sql.replace(/\b(from|join)\s+((?:fact|dim)_\w+)/gi, (_, w, t) => `${w} ${db.from(t)}`);
const AGG = {
  duckdb: { sum: (x) => `SUM(${x})`, count: (x) => `COUNT(${x})`, count_distinct: (x) => `COUNT(DISTINCT ${x})`, avg: (x) => `AVG(${x})`, min: (x) => `MIN(${x})`, max: (x) => `MAX(${x})`, median: (x) => `MEDIAN(${x})`, p90: (x) => `QUANTILE_CONT(${x}, 0.9)` },
  clickhouse: { sum: (x) => `sumOrNull(${x})`, count: (x) => `count(${x})`, count_distinct: (x) => `uniqExact(${x})`, avg: (x) => `avgOrNull(${x})`, min: (x) => `minOrNull(${x})`, max: (x) => `maxOrNull(${x})`, median: (x) => `quantileExactInclusiveOrNull(0.5)(${x})`, p90: (x) => `quantileExactInclusiveOrNull(0.9)(${x})` },
};
/** The condition for a scope on one table, or null when the table can't be cut that way. */
export function cut(scope, table, columns, timeField) {
  const has = columns.get(table) ?? new Set(), at = where(scope); if (at.some(([c]) => !has.has(c))) return null;
  const t = span(scope); if (t && (timeField?.type !== "date" || !has.has(timeField.field))) return null;
  return [...at.map(([c, v]) => `${c} = ${quote(v)}`), ...(has.has("tenantid") ? ["tenantid = 'ng.state'"] : []), ...(t ? [`${timeField.field} >= ${quote(t.from)}`, `${timeField.field} < ${quote(t.to)}`] : [])].join(" AND ");
}
/** All measures of one scope. `db` = { kind, columns: Map(table → Set of columns), rows(sql) → arrays }. */
export async function fromCopy(db, pack, scope, keys) {
  const agg = AGG[db.kind], stored = new Map(), out = new Map(), wanted = new Set();
  const add = (k) => { const m = pack.measure[k]; m.derived ? partsOf(m).forEach(add) : wanted.add(k); }; keys.forEach(add);
  const by = Map.groupBy(wanted, (k) => pack.measure[k].entity);
  for (const [entity, list] of by) {
    const e = pack.entities[entity], w = cut(scope, e.source, db.columns, e.time); if (w === null) continue;
    const exprs = [];
    for (const k of list) {
      const m = pack.measure[k];
      if (m.per) { const f = m.filter ? ` AND (${text(m.filter)})` : ""; exprs.push([k, `(SELECT ${agg[m.agg]("one")} FROM (SELECT ${agg[m.per.agg](m.per.field)} AS one FROM ${db.from(e.source)} WHERE ${w}${f} GROUP BY ${m.per.key}) AS p)`, true]); continue; }
      const body = m.field ?? (m.sql ? `(${text(m.sql)})` : "1"); exprs.push([k, agg[m.agg](m.filter ? `CASE WHEN (${text(m.filter)}) THEN ${body} END` : body), false]);
    }
    for (const alone of [false, true]) { // a sum per group needs its own question
      const l = exprs.filter((x) => x[2] === alone); if (!l.length) continue;
      const ask = async (some) => { try { const r = (await db.rows(`SELECT ${tables(db, some.map((x) => x[1]).join(", "))}${alone ? "" : ` FROM ${db.from(e.source)} WHERE ${w}`}`))[0]; some.forEach(([k], i) => stored.set(k, r[i] === null ? null : Number(r[i]))); }
        catch (err) { if (some.length > 1) for (const x of some) await ask([x]); else (db.failed ??= new Map()).set(some[0][0], err.message.split("\n")[0].slice(0, 140)); } };
      await ask(l);
    }
  }
  const value = (k) => { const m = pack.measure[k]; if (!m.derived) return stored.get(k); const p = Object.fromEntries(partsOf(m).map((x) => [x, value(x)])); return Object.values(p).includes(undefined) ? undefined : work(m.derived, p); };
  for (const k of keys) { const v = value(k); if (v !== undefined) out.set(`${scope.id}|${k}`, { value: v }); }
  return out;
}

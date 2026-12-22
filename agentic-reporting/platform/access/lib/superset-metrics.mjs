// Saved metrics, the time column and column names for our Superset datasets. The list is the dashboards' owner's: platform/superset-dashboards/metrics.json.
// Superset runs a metric's formula as SQL, so a formula may only use the dataset's own columns and plain arithmetic: no question inside it, no other table.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./policy.mjs";
import { hash } from "./compile.mjs";

export const FILE = process.env.HCM_METRICS_FILE ?? join(ROOT, "../superset-dashboards/metrics.json");
const WORDS = new Set("SUM COUNT AVG MIN MAX DISTINCT CAST AS DOUBLE PRECISION NULLIF COALESCE CASE WHEN THEN ELSE END AND OR NOT IS NULL ROUND ABS".split(" "));

/** Why this formula can't be used on a dataset with these columns, or null when it can. */
export function wrongWith(formula, columns) {
  if (typeof formula !== "string" || !formula.trim() || formula.length > 2000) return "it has no formula";
  if (!/^[\w\s()*+\-/=<>,.]+$/.test(formula) || /--|\/\*/.test(formula)) return "its formula has signs that aren't allowed";
  const strange = (formula.match(/[A-Za-z_]\w*/g) ?? []).filter((w) => !WORDS.has(w.toUpperCase()) && !columns.includes(w));
  return strange.length ? `it names ${[...new Set(strange)].join(", ")}, which this version does not have` : null;
}
/** The list for the datasets we make. Null when the file can't be read: then nothing about metrics is touched, and the rules still go on. */
export function readMetrics(datasets, file = FILE) {
  let d; try { d = JSON.parse(readFileSync(file, "utf8")).datasets; if (!d || typeof d !== "object") throw 0; } catch { return { list: null, notes: ["The list of saved metrics can't be read, so metrics were left as they are."] }; }
  const list = new Map(), notes = [], known = new Set(datasets.map((x) => x.name));
  for (const n of Object.keys(d)) if (!known.has(n)) notes.push(`The list of metrics names "${n}", which is not one of our datasets.`);
  for (const { name, cols } of datasets) {
    const x = d[name]; if (!x) continue; // no reading for nothing: Superset writes down every read
    const metrics = (x.metrics ?? []).filter((m) => { const why = !/^\w+$/.test(m.name ?? "") || m.name === "count" ? "its name can't be used" : wrongWith(m.formula, cols); if (why) notes.push(`The metric "${m.name}" was not put on ${name}: ${why}.`); return !why; })
      .map((m) => ({ metric_name: m.name, expression: m.formula, d3format: m.format ?? null, verbose_name: m.label ?? null, description: m.description ?? null }));
    list.set(name, { cols, metrics, time: x.time && cols.includes(x.time) ? x.time : undefined, labels: Object.fromEntries(Object.entries(x.columnLabels ?? {}).filter(([c]) => cols.includes(c))) });
  }
  return { list, notes };
}
const face = (cols, metrics, time, labels) => hash({ c: [...cols].sort(), m: metrics.map((m) => [m.metric_name, m.expression, m.d3format ?? null, m.verbose_name ?? null, m.description ?? null]).sort((a, b) => a[0] < b[0] ? -1 : 1), t: time ?? null, l: Object.entries(labels).sort() }).slice(0, 16);
export const wantFace = (w) => face(w.cols, w.metrics, w.time, w.labels);
/** The same for a dataset as Superset has it. Only what the list speaks about is compared. */
export const haveFace = (r, w) => face(r.columns.map((c) => c.column_name), r.metrics.filter((m) => m.metric_name !== "count"), w.time && r.main_dttm_col === w.time && r.columns.find((c) => c.column_name === w.time)?.is_dttm ? w.time : w.time ? "another" : undefined, Object.fromEntries(Object.keys(w.labels).map((c) => [c, r.columns.find((x) => x.column_name === c)?.verbose_name ?? null])));

const COLUMN = ["id", "uuid", "column_name", "type", "advanced_data_type", "verbose_name", "description", "expression", "extra", "filterable", "groupby", "is_active", "is_dttm", "python_date_format"];
export async function writeMetrics(call, id, w) {
  let r = (await call(`/api/v1/dataset/${id}`)).result;
  // Superset keeps the names of columns that have left the SQL until it is asked to look again.
  if ([...r.columns.map((c) => c.column_name)].sort().join() !== [...w.cols].sort().join()) { await call(`/api/v1/dataset/${id}/refresh`, { method: "PUT" }); r = (await call(`/api/v1/dataset/${id}`)).result; }
  const old = new Map(r.metrics.map((m) => [m.metric_name, m.id])), count = r.metrics.find((m) => m.metric_name === "count");
  await call(`/api/v1/dataset/${id}`, { method: "PUT", body: {
    ...(w.time ? { main_dttm_col: w.time } : {}),
    columns: r.columns.map((c) => ({ ...Object.fromEntries(COLUMN.filter((k) => c[k] !== undefined && c[k] !== null).map((k) => [k, c[k]])), ...(w.labels[c.column_name] ? { verbose_name: w.labels[c.column_name] } : {}), ...(c.column_name === w.time ? { is_dttm: true } : {}) })),
    metrics: [...(count ? [{ id: count.id, metric_name: "count", expression: count.expression, verbose_name: count.verbose_name }] : []), ...w.metrics.map((m) => ({ ...(old.has(m.metric_name) ? { id: old.get(m.metric_name) } : {}), ...m }))],
  } });
}

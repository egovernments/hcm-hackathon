// Puts metrics.json on the throwaway Superset. On 8517 the access owner's tool does this, from the same file.
import { readFileSync } from "node:fs"; import { join } from "node:path";
import { HERE, all, signIn } from "../lib.mjs";
const url = process.env.SUPERSET_URL ?? process.env.TRIAL_SUPERSET_URL ?? "http://127.0.0.1:8533"; if (/:8517/.test(url)) throw new Error("Not on 8517.");
const { call } = await signIn(url, "admin", readFileSync(join(HERE, ".local/secrets/superset_admin"), "utf8").trim()), sets = await all(call, "/api/v1/dataset/");
for (const [n, x] of Object.entries(JSON.parse(readFileSync(process.env.METRICS_FILE ?? join(HERE, "metrics.json"), "utf8")).datasets)) {
  const id = sets.find((s) => s.table_name === n)?.id; if (!id) throw new Error(`There is no ${n}`);
  await call(`/api/v1/dataset/${id}/refresh`, { method: "PUT" });
  const d = (await call(`/api/v1/dataset/${id}`)).result, old = (k) => d.metrics.find((m) => m.metric_name === k);
  const keep = d.metrics.filter((m) => !x.metrics.some((y) => y.name === m.metric_name)).map((m) => ({ id: m.id, metric_name: m.metric_name, expression: m.expression, verbose_name: m.verbose_name, d3format: m.d3format }));
  await call(`/api/v1/dataset/${id}`, { method: "PUT", body: { main_dttm_col: x.time, metrics: [...x.metrics.map((m) => ({ ...(old(m.name) ? { id: old(m.name).id } : {}), metric_name: m.name, expression: m.formula, verbose_name: m.label, description: m.description, d3format: m.format })), ...keep], columns: d.columns.map((c) => ({ id: c.id, column_name: c.column_name, type: c.type, verbose_name: x.columnLabels[c.column_name] ?? c.verbose_name, is_dttm: c.column_name === x.time, groupby: c.groupby, filterable: c.filterable })) } });
}
console.log("The metrics are in place.");

#!/usr/bin/env node
// Writes metrics.json: per hcm_ dataset, the saved metrics the dashboards use, worked out from the reporting pack. Run again when the pack changes.
// --pack FILE reads another pack, --out FILE writes a draft elsewhere.
// LIVE FILE: the access owner's tool reads metrics.json for 8517. Without --write this only says what would change. Tell the access owner before writing.
import { readFileSync, writeFileSync } from "node:fs";
import { DASHBOARDS, NAMES } from "./dashboards.mjs";
import { formula, pack } from "./lib.mjs";
import { partnerText } from "./partner-text.mjs";
const i = process.argv.indexOf("--tenant"), tenant = i < 0 ? "HCMDEMO" : process.argv[i + 1], opt = (k) => { const n = process.argv.indexOf(`--${k}`); return n < 0 ? undefined : process.argv[n + 1]; }, pk = pack(opt("pack")), datasets = {};
// Partners keep their own coverage: for them empty already means "left out", and a hidden count of records must not empty it. Agreed with the access owner on 22 December.
const key = "target_achievement", forPartners = { ...pk, measures: pk.measures.map((m) => (m.key === key ? { ...m, derived: "treated_in_coverage / target", hint: "Treated / target." } : m)) };
// fact_performance has no column for treated_without_target, so it is worked out from the two it has.
const ours = (p) => ({ ...p, measures: p.measures.map((m) => (m.key === "treated_without_target" ? { ...m, field: undefined, agg: undefined, derived: "treated - treated_in_coverage" } : m)) });
// Where no records came in, the table holds 0 for cov_treated but nothing for treated. No records is not 0, so the sum is then empty, as coverage is.
const sent = (k, p, partner) => (k === "treated_in_coverage" && !partner ? { ...p, measures: [...p.measures.map((m) => (m.key === k ? { ...m, key: "cov_sum" } : m)), { ...p.measures.find((m) => m.key === k), agg: undefined, field: undefined, derived: "cov_sum * (records / records)" }] } : p);
// The descriptions partners read say what a figure is, and no more: the pack's own for the measures named here, as partner-text.mjs passes them on, and none
// for the others until the access owner has read the text. PARTNER_KEEPS stand here for a dashboard from before.
const PARTNER_SAYS = new Set(["target_achievement", "treated_in_coverage", "treated", "target", "records"]), PARTNER_KEEPS = ["treated_in_coverage", "treated", "target", "not_treated", "records"];
const says = (k, partner, theirs = []) => { const hint = pk.measures.find((m) => m.key === k).hint; return !partner ? hint ?? null : PARTNER_SAYS.has(k) ? partnerText(k, hint, pk.measures.filter((m) => !theirs.includes(m.key)).map((m) => m.label)) : null; };
const PLACE = { campaign: "Campaign", cycle: "Cycle", state: "State", lga: "LGA", ward: "Ward", facility: "Health facility", community: "Community", product: "Product", date: "Date" };
for (const d of DASHBOARDS) for (const c of d.charts) {
  const n = `hcm_${tenant.toLowerCase()}_${d.version}__${d.table ?? c.table}`, x = (datasets[n] ??= { time: d.table ? null : "date", columnLabels: PLACE, metrics: [] });
  // The full count stays saved beside the others, so a dashboard from before the change still finds it.
  for (const k of [c.params.metric, ...(c.params.metrics ?? []), (c.params.metrics ?? [c.params.metric]).includes("treated_in_coverage") ? "treated" : null, ...(d.version === "partner" ? PARTNER_KEEPS : [])].filter(Boolean)) if (!x.metrics.some((m) => m.name === k)) { const p = d.version === "partner" ? forPartners : pk, m = p.measures.find((y) => y.key === k); x.metrics.push({ name: k, formula: formula(sent(k, ours(p), d.version === "partner"), k, d.version === "partner"), format: m.format === "percent" ? ".1%" : ",d", label: NAMES[k] ?? m.label, description: null }); }
}
for (const [n, x] of Object.entries(datasets)) for (const m of x.metrics) m.description = says(m.name, n.includes("_partner__"), x.metrics.map((y) => y.name));
const FILE = new URL("./metrics.json", import.meta.url), text = JSON.stringify({ note: "Made by metrics.mjs from app/packs/campaign/pack.yaml. `time` is the dataset's main_dttm_col; mark that column as a time column. Leave out column labels a dataset has no column for.", datasets }, null, 1) + "\n";
if (opt("out")) writeFileSync(opt("out"), text); else if (process.argv.includes("--write")) writeFileSync(FILE, text); else if (readFileSync(FILE, "utf8") !== text) { console.error("metrics.json no longer matches the pack. Nothing was written. Agree it with the access owner, then run: node metrics.mjs --write"); process.exit(1); }
console.log(Object.entries(datasets).map(([n, x]) => `${n}: ${x.metrics.map((m) => m.name).join(", ")}`).join("\n"));

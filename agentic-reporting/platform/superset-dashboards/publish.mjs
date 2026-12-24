#!/usr/bin/env node
// Puts the dashboards in Superset, on the access owner's hcm_ datasets. Safe to run again: it updates the same things.
//   SUPERSET_URL=… SUPERSET_USER=admin SUPERSET_PASSWORD_FILE=… node publish.mjs [--tenant HCMDEMO] [--check] [--export file.zip] [--only campaign-results,my-area]
// Run ./access apply first. This never changes a dataset's SQL, a role or a row rule. --check only says what is missing.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DASHBOARDS, DAY_CHART, KEY, SILENT, filterId } from "./dashboards.mjs";
import { ROOT, TAB_TABLES, all, signIn, uuid } from "./lib.mjs";
const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? null : process.argv[i + 1] ?? true; }, has = (k) => process.argv.includes(`--${k}`);
const E = process.env, URL_ = E.SUPERSET_URL, file = E.SUPERSET_PASSWORD_FILE, tenant = arg("tenant") ?? "HCMDEMO";
if (!URL_ || !file || !existsSync(file)) { console.error("Set SUPERSET_URL and SUPERSET_PASSWORD_FILE (and SUPERSET_USER, unless it is admin)."); process.exit(2); }
const { call } = await signIn(URL_, E.SUPERSET_USER ?? "admin", readFileSync(file, "utf8").trim()), css = readFileSync(`${ROOT}/ui/shared/superset/digit-dashboard.css`, "utf8");
const EMPTY = `
/* An empty list of silent facilities is good news, and says so, but only while the chart by day shows there were campaign days at all. */
[data-test-chart-name="${SILENT}"] .slice_container .ant-empty, [data-test-chart-name="${SILENT}"] .slice_container :has(.ant-empty) > :not(:has(.ant-empty)) { display: none; }
[data-test-chart-name="${SILENT}"] :has(> .ant-empty)::after { content: "Nothing to list for this choice"; color: #363636; font-size: 16px; font-weight: 700; text-align: center; padding: 0 16px; }
.dashboard-content:has([data-test-chart-name="${DAY_CHART}"] canvas) [data-test-chart-name="${SILENT}"] :has(> .ant-empty)::after { content: "Every facility with a target sent records"; }
`, NONE = (name) => `
/* Coverage is empty where a place sent no records. Superset writes N/A. A place without a target has no target either (the last column), and keeps N/A. */
[data-test-chart-name="${name}"] tr:has(> td:last-child:not(.dt-is-null)) > td.dt-is-null { font-size: 0; }
[data-test-chart-name="${name}"] tr:has(> td:last-child:not(.dt-is-null)) > td.dt-is-null::after { content: "No records"; font-size: 12px; color: #363636; }
`, HELD = `
td.dt-is-null { font-size: 0; }
td.dt-is-null::after { content: "Not shown to partners"; font-size: 12px; color: #363636; }
`, PHONE = `
/* On a phone the title needs the room. Refreshing is also in the menu. */
@media (max-width: 600px) { .dashboard-header-container [data-test="metadata-bar"], .dashboard-header-container [data-test="fave-unfave-icon"], .dashboard-header-container [data-test="refresh-button"] { display: none; } }
`;
/** When each cycle was, in words, from the data service. */
async function cycleDays() {
  const ask = async (queries, tries = 24) => { const r = await fetch(`${process.env.DATA_URL ?? "http://127.0.0.1:8535"}/api/campaign/query`, { method: "POST", headers: { "content-type": "application/json", "x-demo-role": "national", "x-demo-person": "national" }, body: JSON.stringify({ now: "2026-09-01T00:00:00Z", queries }) }); if (r.status === 503 && tries) { await r.body?.cancel(); await new Promise((ok) => setTimeout(ok, 5000)); return ask(queries, tries - 1); } if (!r.ok) throw new Error(`8535 answered ${r.status}`); return (await r.json()).results; };
  const cs = (await ask({ c: { kind: "breakdown", dimension: "campaign", measure: "target", limit: 20 } })).c.data.rows.map((r) => r.group).sort().reverse(), out = [];
  const say = (d, m) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", ...(m ? { month: "long" } : {}), timeZone: "UTC" });
  for (const c of cs) {
    const on = { dimension: "campaign", op: "in", value: [c] }, cy = (await ask({ a: { kind: "breakdown", dimension: "cycle", measure: "target", limit: 20, filters: [on] } })).a.data.rows.map((r) => r.group).sort();
    const parts = []; for (const y of cy) { const t = (await ask({ a: { kind: "series", grain: "day", measure: "target", filters: [on, { dimension: "cycle", op: "in", value: [y] }] } })).a.data.rows.map((r) => r.group ?? r.t ?? r.bucket ?? r.date).sort(), a = t[0], z = t.at(-1); parts.push(`${y} was ${say(a, new Date(a).getUTCMonth() !== new Date(z).getUTCMonth())} to ${say(z, true)}`); }
    out.push(`${c}: ${parts.join(", ")}.`);
  }
  return out.join(" ");
}
/** Superset's "Clear all" empties required filters too, at once and without a warning, and two campaigns are then added up. Each filter can still be emptied by itself. */
const CLEAR = `
[data-test="filter-bar__clear-button"] { display: none !important; }
`;
const days = await cycleDays();
const put = (p, body) => call(p, { method: "PUT", body }), post = (p, body) => call(p, { method: "POST", body });
const sets = await all(call, "/api/v1/dataset/"), rules = await all(call, "/api/v1/rowlevelsecurity/"), wanted = DASHBOARDS.filter((d) => !arg("only") || arg("only").split(",").includes(d.id));
const name = (d, t) => `hcm_${tenant.toLowerCase()}_${d.version}__${d.table ?? t}`;

// 1. Every dataset must be there, and be closed to people without a place, before anything is written.
const ruled = new Set(); for (const r of rules.filter((x) => x.name === `hcm_${tenant.toLowerCase()}_closed`)) { const x = (await call(`/api/v1/rowlevelsecurity/${r.id}`)).result; if (x.filter_type === "Base" && x.clause === "1 = 0") for (const t of x.tables) ruled.add(t.id); }
const need = new Map(), problems = [];
for (const d of wanted) for (const c of d.charts) { const n = name(d, c.table), s = sets.find((x) => x.table_name === n); if (!s) problems.push(`Superset has no dataset ${n}. Run ./access apply first.`); else if (!ruled.has(s.id)) problems.push(`${n} has no closing row rule. Run ./access apply first.`); else { const ms = need.get(s.id) ?? need.set(s.id, { n, ms: new Set() }).get(s.id); for (const m of [c.params.metric, ...(c.params.metrics ?? [])].filter(Boolean)) ms.ms.add(m); } }
if (problems.length) { console.error([...new Set(problems)].join("\n")); process.exit(1); }

// 2. The saved metrics must be there, exactly as in metrics.json. This only looks: the access owner's tool makes them (on a test copy: test/metrics.mjs).
const meant = JSON.parse(readFileSync(E.METRICS_FILE ?? new URL("./metrics.json", import.meta.url), "utf8")).datasets, off = [];
for (const [id, { n, ms }] of need) { const d = (await call(`/api/v1/dataset/${id}`)).result; for (const k of ms) { const want = meant[n]?.metrics.find((m) => m.name === k), is = d.metrics.find((m) => m.metric_name === k); if (!want || is?.expression !== want.formula) off.push(`${n}: "${k}" is ${is ? "not as in metrics.json" : "missing"}`); } if (meant[n]?.time && d.main_dttm_col !== meant[n].time) off.push(`${n}: its time column is not "${meant[n].time}"`); }
if (off.length) { console.error(off.join("\n")); process.exit(1); }
if (has("check")) { console.log(`${need.size} datasets are ready.`); process.exit(0); }

// 3. Charts and dashboards, found again by their own ids.
const find = async (kind, u) => (await call(`/api/v1/${kind}/${u}`, { raw: true })).json?.result ?? null;
const made = [];
for (const d of wanted) {
  const ds = (t) => sets.find((x) => x.table_name === name(d, t)).id, du = uuid(tenant, d.id), slug = `${tenant.toLowerCase()}-${d.id}`;
  let dash = await find("dashboard", du); if (!dash) { await post("/api/v1/dashboard/", { dashboard_title: d.title, uuid: du, slug, published: false }); dash = await find("dashboard", du); }
  const at = [];
  for (const c of d.charts) {
    const u = uuid(tenant, d.id, c.id), id = ds(c.table), timed = !d.table, { only, ...params } = c.params;
    const adhoc = [...(timed ? [{ expressionType: "SIMPLE", clause: "WHERE", subject: "date", operator: "TEMPORAL_RANGE", comparator: "No filter" }] : []), ...(only ? [{ expressionType: "SIMPLE", clause: "WHERE", subject: only[0], operator: "==", comparator: only[1] }] : [])];
    const body = { slice_name: c.name, description: c.note ?? null, viz_type: c.viz, datasource_id: id, datasource_type: "table", dashboards: [dash.id], params: JSON.stringify({ ...params, viz_type: c.viz, datasource: `${id}__table`, adhoc_filters: adhoc }) };
    const now = await find("chart", u); if (now) await put(`/api/v1/chart/${now.id}`, body); else await post("/api/v1/chart/", { ...body, uuid: u });
    at.push({ ...c, u, chart: (await find("chart", u)).id });
  }
  const pos = { DASHBOARD_VERSION_KEY: "v2", ROOT_ID: { type: "ROOT", id: "ROOT_ID", children: ["GRID_ID"] }, GRID_ID: { type: "GRID", id: "GRID_ID", children: [], parents: ["ROOT_ID"] }, HEADER_ID: { type: "HEADER", id: "HEADER_ID", meta: { text: d.title } } };
  let home = ["ROOT_ID", "GRID_ID"]; // where the next row goes: the page, or a tab of it
  if (d.tabs) { pos.GRID_ID.children.push("TABS-main"); pos["TABS-main"] = { type: "TABS", id: "TABS-main", children: d.tabs.map((t) => `TAB-${t.id}`), parents: home, meta: {} }; for (const t of d.tabs) pos[`TAB-${t.id}`] = { type: "TAB", id: `TAB-${t.id}`, children: [], parents: [...home, "TABS-main"], meta: { text: t.name, defaultText: "Tab title", placeholder: "Tab title" } }; }
  const row = (id, kids) => { pos[home.at(-1)].children.push(id); pos[id] = { type: "ROW", id, children: kids.map((k) => k.id), parents: home, meta: { background: "BACKGROUND_TRANSPARENT" } }; for (const k of kids) pos[k.id] = { ...k, children: [], parents: [...home, id] }; };
  let line = [], wide = 0, n = 0; let under = null;
  // `said` is a note in its own box under the row: Superset 6.1 never shows a chart's description on a dashboard.
  const flush = () => { if (line.length) row(`ROW-${++n}`, line); line = []; wide = 0; if (under) row("ROW-note", [{ type: "MARKDOWN", id: "MARKDOWN-note", meta: { width: 12, height: d.phone ? 14 : 10, code: under } }]); under = null; };
  const words = () => row("ROW-words", [{ type: "MARKDOWN", id: "MARKDOWN-words", meta: { width: 12, height: d.table ? 17 : d.phone ? 44 : 17, code: `${d.table ? "" : "### About this data\n"}**Made-up data for a demonstration.** ${d.words.replace("{days}", days)}` } }]);
  for (const t of d.tabs ?? [null]) { if (t) home = ["ROOT_ID", "GRID_ID", "TABS-main", `TAB-${t.id}`]; for (const c of at.filter((x) => !t || t.charts.includes(x.id))) { if (c.id === "lowest") { flush(); row("ROW-key", [{ type: "MARKDOWN", id: "MARKDOWN-key", meta: { width: 12, height: d.phone ? 38 : 17, code: KEY(d.version === "partner") } }]); } if (wide + c.width > 12) flush(); line.push({ type: "CHART", id: `CHART-${c.id}`, meta: { chartId: c.chart, uuid: c.u, width: c.width, height: c.height, sliceName: c.name } }); wide += c.width; under ??= c.said ?? null; } flush(); if (!t || t === d.tabs[0]) words(); }
  if (d.table) pos.GRID_ID.children.unshift(pos.GRID_ID.children.pop()); // partners must read first what is missing here
  const filters = d.filters.flatMap((x) => [...(x.line ? [{ id: `NATIVE_FILTER_DIVIDER-${d.id}-calendar`, type: "DIVIDER", title: "Any dates", description: x.line, scope: { rootPath: ["ROOT_ID"], excluded: [] } }] : []), { id: filterId(d, x.name), name: x.name, description: x.help ?? "", type: "NATIVE_FILTER", scope: { rootPath: ["ROOT_ID"], excluded: [] }, chartsInScope: at.map((c) => c.chart), tabsInScope: [], cascadeParentIds: (x.under ?? []).map((u) => filterId(d, u)),
    ...(x.dates ? { filterType: "filter_time", targets: [{}], controlValues: {}, defaultDataMask: { extraFormData: {}, filterState: {}, ownState: {} } }
      : { filterType: "filter_select", targets: [{ datasetId: ds(x.table), column: { name: x.column } }], controlValues: { multiSelect: !x.one, enableEmptyFilter: !!x.one, defaultToFirstItem: false, inverseSelection: false, searchAllOptions: false }, defaultDataMask: x.one ? { extraFormData: { filters: [{ col: x.column, op: "IN", val: [x.one] }] }, filterState: { value: [x.one], label: x.one }, ownState: {} } : { extraFormData: {}, filterState: {}, ownState: {} } }) }]);
  await put(`/api/v1/dashboard/${dash.id}`, { dashboard_title: d.title, slug, css: css + (d.version === "partner" ? "" : EMPTY) + d.charts.filter((c) => c.said).map((c) => NONE(c.name)).join("") + (d.phone ? PHONE : "") + (d.tabs ? TAB_TABLES : "") + (d.version === "partner" ? HELD : "") + (d.filters.some((x) => x.one) ? CLEAR : ""), published: true, position_json: JSON.stringify(pos), json_metadata: JSON.stringify({ color_scheme: "digit", cross_filters_enabled: false, refresh_frequency: 0, filter_bar_orientation: d.phone ? "HORIZONTAL" : "VERTICAL", native_filter_configuration: filters, positions: pos }) });
  made.push(dash.id); console.log(`${d.title}: ${URL_.replace(/\/$/, "")}/superset/dashboard/${slug}/ (${at.length} charts, ${d.version})`);
}
if (arg("export")) {
  const { token } = await signIn(URL_, E.SUPERSET_USER ?? "admin", readFileSync(file, "utf8").trim()), r = await fetch(`${URL_.replace(/\/$/, "")}/api/v1/dashboard/export/?q=!(${made.join(",")})`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`The export gave ${r.status}`); writeFileSync(arg("export"), Buffer.from(await r.arrayBuffer())); console.log(`Export: ${arg("export")}`);
}

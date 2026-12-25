// Superset 6.1: one dataset per tenant, version and table; one role for what a person may do and one for which rows.
//
// Why it is built this way (read from 6.1's own code, superset/security/manager.py, models/helpers.py and utils/rls.py):
//   - Superset can't hide a column by role. Leaving a column out of a dataset's list doesn't hide it either: a custom SQL
//     field still reaches it. So each version is a virtual dataset whose SQL never mentions the hidden columns.
//   - A dataset with no matching row rule shows every row. So each tenant has a Base rule "1 = 0" for everyone who has no row role.
//   - Rules on a table underneath a virtual dataset are "best-effort": an error is logged and the rows are shown. So the
//     rules sit on the virtual dataset itself.
//   - SQL Lab ignores row rules unless RLS_IN_SQLLAB is on. So nobody gets SQL Lab here; SQL is written in ClickHouse.
import { uncovered } from "./uncovered.mjs";
import { look, readBridge, rowsOf, tooMuch } from "./bridge-datasets.mjs";
import { haveFace, readMetrics, wantFace, writeMetrics } from "./superset-metrics.mjs";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { diff, hash, low, partnerCounts, reachName, reachOf, roleName, rowsSql, serviceName, versions, wholeTenant } from "./compile.mjs";
import { partnerRows } from "./partner.mjs";
import { PARTNER_DB, PARTNER_TABLE, fileValue, haveFile, partnerUri, writeFile } from "./partner-file.mjs";
import { ROOT, placeText, roleRules, setting, tableColumns } from "./policy.mjs";

// What each action needs in Superset. Nothing here gives SQL Lab, dataset editing, row rules, users or every dataset.
const VIEW = [["can_read", "Dashboard"], ["can_read", "Chart"], ["can_read", "Dataset"], ["can_read", "Explore"], ["can_read", "CurrentUserRestApi"], ["can_read", "SecurityRestApi"], ["can_dashboard", "Superset"], ["can_dashboard_permalink", "Superset"], ["can_slice", "Superset"], ["can_explore", "Superset"], ["can_explore_json", "Superset"], ["can_language_pack", "Superset"], ["can_log", "Superset"], ["can_get", "MenuApi"], ["can_get", "Datasource"], ["can_get_column_values", "Datasource"], ["can_samples", "Datasource"], ["can_time_range", "Api"], ["can_query", "Api"], ["can_query_form_data", "Api"], ["can_read", "DashboardFilterStateRestApi"], ["can_write", "DashboardFilterStateRestApi"], ["can_read", "DashboardPermalinkRestApi"], ["can_write", "DashboardPermalinkRestApi"], ["can_read", "ExploreFormDataRestApi"], ["can_write", "ExploreFormDataRestApi"], ["can_read", "ExplorePermalinkRestApi"], ["can_write", "ExplorePermalinkRestApi"], ["can_view_chart_as_table", "Dashboard"], ["can_drill", "Dashboard"], ["can_get_drill_info", "Dataset"], ["can_userinfo", "UserDBModelView"], ["menu_access", "Home"], ["menu_access", "Dashboards"], ["menu_access", "Charts"]];
/** Second step, decided 22 December 2026: "View query" goes to nobody, because a dataset's text is for administrators. Off until the way back was tried on a copy. */
export const VIEW_QUERY_SHUT = process.env.HCM_VIEW_QUERY_SHUT === "yes";
const NEEDS = { view: VIEW, build: [["can_write", "Chart"]], publish_to_superset: [["can_write", "Dashboard"]], export_csv: [["can_csv", "Superset"]], ...(VIEW_QUERY_SHUT ? {} : { see_sql: [["can_view_query", "Dashboard"]] }) };
export const permissions = (r) => [...new Set(Object.entries(NEEDS).filter(([a]) => r.actions[a].ok).flatMap(([, p]) => p.map((x) => x.join(" on "))))].sort();
/**
 * Closed on 22 December 2026. Without ClickHouse the partner totals of every state stood in the dataset's SQL, and Superset
 * hands that text to whoever may open the dataset, whatever the row rules say. So partners get no dashboard, chart or dataset, and the SQL holds no figure.
 * It opens again only when the totals are in a table of their own: partner-file.mjs, PARTNER_TABLE.
 */
const partnersShut = (engine) => engine !== "clickhouse" && !PARTNER_TABLE, SHUT = ["can_get on MenuApi", "can_language_pack on Superset", "can_read on CurrentUserRestApi"];
export const datasetName = (tenant, version, table) => `hcm_${low(tenant)}_${version}__${table}`;

export function compileSuperset(P, { people, tables, engine, databaseName, partner, now, bridge = [] }) {
  // Datasets of the bridge: { name, sql, metrics } as recorded, or { name, why } for one that must stay closed.
  const theirs = bridge.map((b) => (b.why ? b : { ...b, ...look(P, b) }));
  const out = [], notes = [], { people: ok } = reachOf(P, people, now), pt = P.data.partner_table, q = (c) => engine === "clickhouse" ? `\`${c}\`` : `"${c}"`;
  for (const tenant of Object.keys(P.data.tenants)) {
    const T = P.data.tenants[tenant], sets = new Map(), whole = wholeTenant(P, tenant, now), made = theirs.filter((b) => !b.why && b.tenant === tenant);
    for (const v of versions(P, tenant)) {
      const db = v.key === "partner" && engine !== "clickhouse" && PARTNER_TABLE ? PARTNER_DB : databaseName(tenant, v.key), mine = [];
      if (v.key === "partner") {
        const cols = [...pt.by, ...partnerCounts(P, tenant, roleRules(P, tenant, "partner"))];
        // The dataset names the table and the tenant, never a figure: Superset hands its SQL to everybody who may open it.
        const sql = !partnersShut(engine) ? `SELECT ${["tenantid", ...cols].map(q).join(", ")} FROM ${engine === "clickhouse" ? q(pt.name) : pt.name} WHERE tenantid = '${T.rows}'`
          : `SELECT ${["tenantid", ...cols].map((c) => `CAST(NULL AS ${pt.counts.includes(c) ? "BIGINT" : "VARCHAR"}) AS ${q(c)}`).join(", ")} WHERE 1 = 0`;
        mine.push({ table: pt.name, has: ["tenantid", ...pt.by], cols: ["tenantid", ...cols], sql, label: "Partner totals" });
      } else for (const [t, x] of Object.entries(P.data.tables)) {
        if (!x.superset || !tables[t]) continue;
        const cols = tableColumns(P, tenant, v.roles[0], t, tables[t]);
        if (cols) mine.push({ table: t, has: cols, sql: `SELECT ${cols.map(q).join(", ")} FROM ${t} WHERE tenantid = '${T.rows}'`, label: x.label, gone: tables[t].filter((c) => !cols.includes(c)) });
      }
      for (const m of mine) { const n = datasetName(tenant, v.key, m.table); sets.set(n, { ...m, version: v }); out.push({ id: `dataset:${n}`, kind: "dataset", tenant, version: v.key, table: m.table, name: n, db, sql: m.sql, cols: m.cols ?? m.has, value: hash(`${db}|${m.sql}`).slice(0, 16), plain: `"${m.label}" for ${v.label}s of ${tenant}${m.gone?.length ? `, without ${m.gone.join(", ")}` : ""}` }); }
      for (const role of v.roles) { const r = roleRules(P, tenant, role), n = roleName(tenant, role), shut = v.key === "partner" && partnersShut(engine), perms = shut ? SHUT : [...permissions(r), ...mine.map((m) => `dataset ${datasetName(tenant, v.key, m.table)}`), ...made.filter((b) => !tooMuch(P, tenant, role, b.keys)).map((b) => `dataset ${b.name}`)].sort(); out.push({ id: `role:${n}`, kind: "role", tenant, name: n, perms, value: perms.join("; "), plain: shut ? `${r.label}s of ${tenant} may sign in, and open nothing for now` : `${r.label}s of ${tenant} may ${Object.keys(NEEDS).filter((a) => r.actions[a].ok).map((a) => P.data.actions[a].label.toLowerCase()).join(", ")}, on ${mine.length} dataset${mine.length === 1 ? "" : "s"}` }); }
    }
    const reaches = new Map(); for (const p of ok) if (p.reach && p.who.tenant === tenant) reaches.set(p.reach, p.who);
    if (whole) reaches.set(reachName(P, whole), whole);
    for (const [n, who] of reaches) {
      out.push({ id: `role:${n}`, kind: "role", tenant, name: n, perms: [], value: "", plain: `The rows of ${placeText(who.places)} (${tenant})` });
      const clauses = new Map();
      for (const [d, m] of sets) { const c = rowsSql(P, who, m.has, engine) ?? "1 = 0"; (clauses.get(c) ?? clauses.set(c, []).get(c)).push(d); }
      for (const [c, list] of clauses) { const id = `${n}${c === "1 = 0" ? "__none" : ""}`; out.push(rule(id, "Regular", list, [n], c, tenant, c === "1 = 0" ? `${placeText(who.places)} (${tenant}) gets no rows of tables that can't be limited to a place` : `${placeText(who.places)} (${tenant}): only those rows`)); }
    }
    if (made.length) {
      for (const [n, who] of reaches) { const by = Map.groupBy(made, (b) => rowsOf(P, who, b.cols, engine) ?? "1 = 0"); for (const [c, l] of by) out.push(rule(`${n}__bridge${c === "1 = 0" ? "_none" : ""}`, "Regular", l.map((b) => b.name), [n], c, tenant, `${placeText(who.places)} (${tenant}): only those rows of the bridge's datasets`)); }
      // The bridge itself and the administrator work with all rows of these, as they did before.
      out.push(rule(`hcm_${low(tenant)}_bridge_closed`, "Base", made.map((b) => b.name), [...reaches.keys(), "Admin"], "1 = 0", tenant, `The bridge's datasets of ${tenant}: anyone without a place sees no rows`));
    }
    out.push(rule(`hcm_${low(tenant)}_closed`, "Base", [...sets.keys()], [...reaches.keys()], "1 = 0", tenant, `Anyone without a place sees no rows of ${tenant}, administrators too`));
  }
  for (const p of ok) {
    if (p.who.version === "none") continue;
    out.push({ id: `user:hcm_${low(p.tenant)}_${p.username}`, kind: "user", tenant: p.tenant, name: `hcm_${low(p.tenant)}_${p.username}`, roles: [p.role, p.reach].sort(), value: [p.role, p.reach].sort().join(","), plain: `A test sign-in for ${p.name} (${p.who.label.toLowerCase()}, ${placeText(p.who.places)})` });
  }
  for (const b of theirs) if (b.why) notes.push(`The bridge's dataset "${b.name}" stays closed to everyone: ${b.why}.`);
  const shut = theirs.filter((b) => !b.why && !out.some((o) => o.kind === "role" && o.perms.includes(`dataset ${b.name}`))); if (shut.length) notes.push(`No role may open: ${shut.map((b) => b.name).join(", ")}. Each holds something every role is missing.`);
  return { objects: out, notes };
}
const rule = (name, type, tables, roles, clause, tenant, plain) => ({ id: `rule:${name}`, kind: "rule", tenant, name, type, tables: tables.slice().sort(), roles: roles.slice().sort(), clause, value: [type, clause, tables.slice().sort().join(","), roles.slice().sort().join(","), "hcm_rows"].join(" | "), plain });

export async function session({ url, user, password }) {
  const jar = new Map(), head = { "content-type": "application/json", referer: url };
  const call = async (path, { method = "GET", body, raw } = {}) => {
    const { "content-type": type, ...rest } = head, sent = body === undefined ? rest : head; const once = () => fetch(url + path, { method, redirect: "manual", headers: { ...sent, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    // Superset drops idle connections after two seconds; a request that met a dropped one never reached it.
    const r = await once().catch((e) => { if (e.cause?.code !== "ECONNRESET" && e.cause?.code !== "UND_ERR_SOCKET") throw e; return once(); });
    for (const c of r.headers.getSetCookie()) { const [k, ...v] = c.split(";")[0].split("="); jar.set(k, v.join("=")); }
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { /* a page */ }
    if (raw) return { status: r.status, text, json };
    if (!r.ok) throw Object.assign(new Error(`Superset: ${method} ${path.split("?")[0]} gave ${r.status}: ${(json ? JSON.stringify(json.message ?? json.errors ?? json) : text).slice(0, 300)}`), { status: r.status });
    return json;
  };
  const l = await call("/api/v1/security/login", { method: "POST", body: { username: user, password, provider: "db", refresh: false } });
  head.authorization = `Bearer ${l.access_token}`; head["x-csrftoken"] = (await call("/api/v1/security/csrf_token/")).result;
  return { call, token: l.access_token };
}
/**
 * Takes somebody's access away. Superset refuses to delete an account that is still named in its own records (its usage log, for one), and it wants at least
 * one role. So the account first loses everything: switched off, with only "Public", which gives what anyone gets without a sign-in. Deleting comes second and may fail.
 */
export async function removeUser(call, id, roles) {
  const none = roles.find((r) => r.name === "Public")?.id; if (!none) throw new Error("Superset has no role \"Public\" to leave a removed account with");
  await call(`/api/v1/security/users/${id}`, { method: "PUT", body: { active: false, roles: [none] } });
  const r = await call(`/api/v1/security/users/${id}`, { method: "DELETE", raw: true }); return r.status < 300;
}
/** An account that removeUser() has emptied, but that Superset kept. */
export const isGone = (u) => !u.active && u.roles.every((r) => r.name === "Public");
const all = async (call, path) => { const out = []; for (let page = 0; ; page++) { const r = await call(`${path}?q=(page:${page},page_size:100)`); out.push(...r.result); if (r.result.length < 100) return out; } };

export async function supersetTool(P, { rulesOnly = false, bridgeFile = undefined, url, user, password, tables, clickhouse, partnerAll, secretsFile = join(ROOT, ".local/superset.json"), now }) {
  const s = await session({ url, user, password }), { call } = s, secrets = () => existsSync(secretsFile) ? JSON.parse(readFileSync(secretsFile, "utf8")) : {};
  const drivers = (await call("/api/v1/database/available/")).databases ?? [], engine = clickhouse && drivers.some((d) => d.engine === "clickhousedb") ? "clickhouse" : "duckdb";
  const databaseName = engine === "clickhouse" ? serviceName : () => "hcm_campaign_data", partner = {};
  const file = () => Object.entries(P.data.tenants).filter(([t]) => partner[t]).map(([t, T]) => ({ tenantid: T.rows, rows: partner[t], cols: [...P.data.partner_table.by, ...partnerCounts(P, t, roleRules(P, t, "partner"))] }));
  if (engine === "duckdb") for (const [code, T] of Object.entries(P.data.tenants)) partner[code] = (await partnerRows(P, code, T.rows, setting(P, code, "partner_smallest_count").value, partnerAll)).rows;
  const ref = {}; let compiled = null, words = null, covered = new Set();
  async function refresh() {
    [ref.databases, ref.datasets, ref.roles, ref.rules, ref.users, ref.perms] = await Promise.all([all(call, "/api/v1/database/"), all(call, "/api/v1/dataset/"), all(call, "/api/v1/security/roles/"), all(call, "/api/v1/rowlevelsecurity/"), all(call, "/api/v1/security/users/"), all(call, "/api/v1/security/permissions-resources/")]);
  }
  const ours = (n) => n?.startsWith("hcm_");
  const permText = (p) => { const m = /^\[(.+)\]\.\[(.+)\]\(id:(\d+)\)$/.exec(p.view_menu.name); return p.permission.name === "datasource_access" && m && (ours(m[2]) || covered.has(m[2])) ? `dataset ${m[2]}` : `${p.permission.name} on ${p.view_menu.name}`; };
  const want = async (people) => {
    if (!ref.datasets) await refresh();
    const twice = (n) => ref.datasets.filter((x) => x.table_name === n).length > 1;
    const bridge = readBridge(bridgeFile).flatMap((b) => { const d = ref.datasets.find((x) => x.uuid === b.uuid); return !d || ours(d.table_name) ? [] : [{ ...b, name: d.table_name, ...(String(d.sql ?? "").trim() !== b.sql.trim() ? { why: "its SQL was changed since the bridge made it" } : twice(d.table_name) ? { why: "another dataset has the same name" } : {}) }]; });
    const c = compileSuperset(P, { people, tables, engine, databaseName, partner, now, bridge }); covered = new Set(bridge.map((b) => b.name));
    const dbs = new Map(c.objects.filter((o) => o.kind === "dataset").map((o) => [o.db, o.tenant]));
    for (const n of dbs.keys()) c.objects.push({ id: `database:${n}`, kind: "database", name: n, value: "no SQL Lab, read only", plain: engine === "clickhouse" ? `Superset's connection "${n}" to ClickHouse, closed to SQL Lab` : `Superset's own connection to the campaign data, closed to SQL Lab` });
    if (engine === "duckdb" && PARTNER_TABLE) c.objects.push({ id: "file:partners", kind: "file", name: "partner totals", value: fileValue(file(), P.data.partner_table), plain: "The table of partner totals that Superset reads" });
    const m = rulesOnly ? { list: null, notes: [] } : readMetrics(c.objects.filter((o) => o.kind === "dataset")); words = m.list; c.notes.push(...m.notes);
    for (const [n, w] of words ?? []) c.objects.push({ id: `words:${n}`, kind: "words", name: n, w, value: wantFace(w), plain: `The columns${w.metrics.length ? ` and ${w.metrics.length} saved metrics` : ""} of ${n}` });
    return c;
  };
  async function have() {
    await refresh(); const out = [], foreign = [], held = [];
    if (engine === "duckdb" && PARTNER_TABLE) { const v = await haveFile(P.data.partner_table); if (v) out.push({ id: "file:partners", kind: "file", name: "partner totals", value: v, plain: "The table of partner totals that Superset reads" }); }
    for (const d of ref.databases.filter((x) => ours(x.database_name))) out.push({ id: `database:${d.database_name}`, kind: "database", name: d.database_name, value: d.expose_in_sqllab || d.allow_dml || d.allow_ctas || d.allow_cvas || d.allow_file_upload ? "open to SQL Lab or to changes" : "no SQL Lab, read only", plain: `The connection ${d.database_name}` });
    for (const d of ref.datasets.filter((x) => ours(x.table_name))) {
      const w = words?.get(d.table_name), r = w ? (await call(`/api/v1/dataset/${d.id}`)).result : { sql: d.sql }; // the list has the SQL too: Superset writes down every single read
      out.push({ id: `dataset:${d.table_name}`, kind: "dataset", name: d.table_name, value: hash(`${d.database.database_name}|${r.sql ?? ""}`).slice(0, 16), plain: `The dataset ${d.table_name}` });
      if (w) out.push({ id: `words:${d.table_name}`, kind: "words", name: d.table_name, value: haveFace(r, w), plain: `The columns and metrics of ${d.table_name}` });
    }
    for (const r of ref.roles) {
      if (r.name === "Admin") continue; const all = (await call(`/api/v1/security/roles/${r.id}/permissions/`)).result; held.push({ name: r.name, perms: all });
      if (ours(r.name)) { const p = all.map((x) => permText({ permission: { name: x.permission_name }, view_menu: { name: x.view_menu_name } })).sort(); out.push({ id: `role:${r.name}`, kind: "role", name: r.name, value: p.join("; "), plain: `The role ${r.name}` }); }
      else { const p = all.map((x) => permText({ permission: { name: x.permission_name }, view_menu: { name: x.view_menu_name } })).filter((x) => /^dataset hcm_/.test(x)); if (p.length) foreign.push(`The role "${r.name}" can open ${p.length} of our datasets. Someone added that by hand. It was left alone, and the row rules still give it no rows.`); }
    }
    const nameOf = new Map(ref.datasets.map((d) => [d.id, d.table_name]));
    for (const r of ref.rules) {
      const x = r, t = x.tables.map((y) => nameOf.get(y.id) ?? y.table_name), roles = x.roles.map((y) => y.name);
      if (ours(x.name)) out.push({ id: `rule:${x.name}`, kind: "rule", name: x.name, value: [x.filter_type, x.clause, t.sort().join(","), roles.sort().join(","), x.group_key].join(" | "), plain: `The row rule ${x.name}` });
    }
    for (const u of ref.users) if (ours(u.username)) out.push({ id: `user:${u.username}`, kind: "user", name: u.username, value: u.roles.map((r) => r.name).sort().join(",") + (u.active ? "" : " (switched off)"), plain: `The test sign-in ${u.username}` }); else if (u.roles.some((r) => ours(r.name)) && u.username.split(".").length === 1) foreign.push(`"${u.username}" was given one of our roles by hand. It was left alone.`);
    const names = new Map(ref.users.map((u) => [u.id, u.username]));
    const danger = uncovered({ roles: held, users: ref.users.map((u) => ({ username: u.username, active: u.active, roles: u.roles.map((r) => r.name) })), datasets: ref.datasets.map((d) => ({ id: d.id, name: d.table_name, owners: (d.owners ?? []).map((o) => names.get(o.id)) })), rules: ref.rules.map((r) => ({ type: r.filter_type, tables: r.tables.map((t) => t.id), roles: r.roles.map((x) => x.name) })) });
    return { objects: out, foreign, danger };
  }
  async function plan(people) {
    const w = await want(people), h = await have();
    // Read by the bridge (its own list). Keep the shape: value is the first 16 characters of sha256("<db>|<sql>").
    compiled = w.objects.filter((o) => o.kind === "dataset").map(({ tenant, version, table, name, db, value }) => ({ tenant, version, table, name, db, value }));
    return { tool: `Superset (${new URL(url).port || new URL(url).host})`, changes: diff(w.objects, h.objects).filter((c) => !(c.do === "remove" && c.kind === "user" && isGone(ref.users.find((u) => u.username === c.name)))), danger: h.danger, notes: [...w.notes, ...h.foreign, ...(engine === "duckdb" ? ["Superset has no ClickHouse driver yet, so our datasets read the campaign file, and only Superset's own rules guard them."] : [])], total: w.objects.length };
  }
  async function apply(changes) {
    const id = (list, n, k) => { const x = list.find((y) => y[k] === n); if (!x) throw new Error(`Superset has no "${n}"`); return x.id; }, keep = secrets();
    const order = { user: 5, role: 3, rule: 4, dataset: 2, database: 1 }, del = { user: "/api/v1/security/users/", role: "/api/v1/security/roles/", rule: "/api/v1/rowlevelsecurity/", dataset: "/api/v1/dataset/", database: "/api/v1/database/" };
    const list = () => ({ user: [ref.users, "username"], role: [ref.roles, "name"], rule: [ref.rules, "name"], dataset: [ref.datasets, "table_name"], database: [ref.databases, "database_name"] });
    await refresh();
    // People first, and one that fails must not stop the others or the rules: it is reported at the end.
    const failed = []; for (const c of changes.filter((x) => x.do === "remove" && x.kind === "user")) try { await removeUser(call, id(ref.users, c.name, "username"), ref.roles); } catch (e) { failed.push(`${c.name} still has access (${e.message.slice(0, 160)})`); }
    // Whoever loses something loses it now, before anything else is touched: a run that stops halfway must leave less open, never more.
    for (const c of changes.filter((x) => x.do === "change" && x.kind === "role")) { const at = `/api/v1/security/roles/${id(ref.roles, c.name, "name")}/permissions`, has = (await call(`${at}/`)).result, words = new Map(ref.perms.map((p) => [p.id, permText(p)])), stay = has.filter((p) => c.perms.includes(words.get(p.id))); if (stay.length < has.length) await call(at, { method: "POST", body: { permission_view_menu_ids: stay.map((p) => p.id) } }); }
    const drop = (kinds) => changes.filter((x) => x.do === "remove" && kinds(x.kind)).sort((a, b) => order[b.kind] - order[a.kind]);
    for (const c of drop((k) => !["words", "user", "database"].includes(k))) await call(`${del[c.kind]}${id(list()[c.kind][0], c.name, list()[c.kind][1])}`, { method: "DELETE" });
    const todo = changes.filter((x) => x.do !== "remove"), of = (k) => todo.filter((x) => x.kind === k), save = async (c, path, l, k, body) => c.do === "add" ? call(path, { method: "POST", body }) : call(`${path}${id(l, c.name, k)}`, { method: "PUT", body });
    for (const _ of of("file")) await writeFile(file(), P.data.partner_table);
    for (const c of of("database")) {
      const uri = c.name === PARTNER_DB ? partnerUri() : engine === "clickhouse" ? `clickhousedb://${c.name}:${encodeURIComponent(clickhouse.secrets()[c.name])}@${new URL(clickhouse.url).host}/${clickhouse.database}` : (await call(`/api/v1/database/${ref.databases.find((d) => d.backend === "duckdb" && !ours(d.database_name)).id}/connection`)).result.sqlalchemy_uri;
      await save(c, "/api/v1/database/", ref.databases, "database_name", { database_name: c.name, sqlalchemy_uri: uri, expose_in_sqllab: false, allow_ctas: false, allow_cvas: false, allow_dml: false, allow_file_upload: false, allow_run_async: false });
    }
    await refresh();
    // The base rule must exist before anybody can open a dataset, so datasets are made first, then roles without permissions, rules, permissions, people.
    for (const c of of("dataset")) await save(c, "/api/v1/dataset/", ref.datasets, "table_name", c.do === "add" ? { database: id(ref.databases, c.db, "database_name"), table_name: c.name, sql: c.sql } : { database_id: id(ref.databases, c.db, "database_name"), sql: c.sql });
    // A connection can go only when no dataset stands on it any more.
    for (const c of drop((k) => k === "database")) await call(`${del.database}${id(ref.databases, c.name, "database_name")}`, { method: "DELETE" });
    // Superset keeps the names of columns that have left the SQL until it is asked to look again.
    for (const c of of("dataset")) if (c.do === "change") await call(`/api/v1/dataset/${id(ref.datasets, c.name, "table_name")}/refresh`, { method: "PUT" });
    for (const c of of("role")) if (c.do === "add") await call("/api/v1/security/roles/", { method: "POST", body: { name: c.name } });
    await refresh();
    for (const c of of("words")) await writeMetrics(call, id(ref.datasets, c.name, "table_name"), c.w);
    for (const c of of("rule")) await save(c, "/api/v1/rowlevelsecurity/", ref.rules, "name", { name: c.name, filter_type: c.type, tables: c.tables.map((t) => id(ref.datasets, t, "table_name")), roles: c.roles.map((r) => id(ref.roles, r, "name")), group_key: "hcm_rows", clause: c.clause, description: "Made by platform/access. Change policy.yaml instead." });
    const permId = new Map(ref.perms.map((p) => [permText(p), p.id]));
    for (const c of of("role")) if (c.perms.length || c.do === "change") { const ids = c.perms.map((p) => { if (!permId.has(p)) throw new Error(`Superset has no permission "${p}"`); return permId.get(p); }); await call(`/api/v1/security/roles/${id(ref.roles, c.name, "name")}/permissions`, { method: "POST", body: { permission_view_menu_ids: ids } }); }
    for (const c of of("user")) {
      const roles = c.roles.map((r) => id(ref.roles, r, "name")); keep[c.name] ??= randomBytes(24).toString("base64url");
      mkdirSync(dirname(secretsFile), { recursive: true, mode: 0o700 }); writeFileSync(secretsFile, JSON.stringify(keep, null, 1), { mode: 0o600 });
      await save(c, "/api/v1/security/users/", ref.users, "username", { username: c.name, first_name: "Test", last_name: "sign-in", email: `${c.name}@example.org`, active: true, roles, ...(c.do === "add" ? { password: keep[c.name] } : {}) });
    }
    // Superset keeps chart answers under the dataset's time of change, so new totals must count as a change of the dataset.
    if (of("file").length) for (const d of ref.datasets.filter((x) => x.database?.database_name === PARTNER_DB && !changes.some((c) => c.kind === "dataset" && c.name === x.table_name))) await call(`/api/v1/dataset/${d.id}`, { method: "PUT", body: { description: `Partner totals of ${new Date().toISOString().slice(0, 16)}Z. Small counts are left out.` } });
    if (failed.length) throw new Error(failed.join("; "));
  }
  return { key: "superset", label: `Superset (${new URL(url).port || new URL(url).host})`, plan, apply, secrets, engine, call, url, refresh, ref, datasets: () => compiled };
}

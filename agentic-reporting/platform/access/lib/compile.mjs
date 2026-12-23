// Policy + people -> what every tool should hold. Pure: it reads nothing from the tools and changes nothing.
// Each object is { id, tenant, kind, value, plain }. `value` is compared with what the tool has; `plain` is for people.
import { createHash } from "node:crypto";
import { EARLIER, allCampaigns, PolicyError, claimsOf, placeText, resolve, roleRules, setting, tableColumns } from "./policy.mjs";

export const low = (tenant) => tenant.toLowerCase();
export const slug = (s) => { const t = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""); return t && /^[\w .,'()&-]+$/.test(s) ? t : `${t || "x"}_${hash(s).slice(0, 6)}`; };
export const hash = (s) => createHash("sha256").update(typeof s === "string" ? s : JSON.stringify(s)).digest("hex");
export const roleName = (tenant, role) => `hcm_${low(tenant)}_${role}`;
/** In ClickHouse people are named hcm_<tenant>_<username>, and a GRANT to a name that is both a person and a role goes to the person. So roles say "may". */
export const mayName = (tenant, role) => `hcm_${low(tenant)}_may_${role}`;
const TAKEN = /^(may|at|superset)_/;
const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;

/** The name of a "which rows" role: tenant, places and campaigns. Two people with the same reach share it. */
export function reachName(P, who) {
  const all = Object.keys(P.data.tenants[who.tenant].campaigns), places = who.places === "all" ? "all" : who.places.map((p) => Object.values(p).map(slug).join("_")).sort().join("_and_");
  const assigned = who.assigned ?? who.campaigns;
  return `hcm_${low(who.tenant)}_at_${places}${assigned.length === all.length ? "" : `_${slug(assigned.join(" "))}`}`;
}
/** The rows somebody may read, as SQL that both ClickHouse and DuckDB understand. `has` lists the table's columns. */
export function rowsSql(P, who, has, dialect = "clickhouse") {
  const parts = [`tenantid = ${lit(who.rows)}`], day = dialect === "clickhouse" ? "today()" : "current_date", asDate = (d) => (dialect === "clickhouse" ? `toDate(${lit(d)})` : `DATE ${lit(d)}`);
  const past = !has.includes("campaign") && has.includes("past_campaign");
  if (!has.includes("tenantid") || !(has.includes("campaign") || past) || (past && !allCampaigns(P, who))) return null;
  const T = P.data.tenants[who.tenant];
  const c = who.campaigns.map((k) => who.endsWithCampaign ? `(campaign = ${lit(k)} AND ${day} <= ${asDate(T.campaigns[k].last_day)})` : `campaign = ${lit(k)}`);
  if (!c.length) return null;
  parts.push(past ? `past_campaign IN (${EARLIER.map(lit).join(", ")})` : c.length === 1 ? c[0] : `(${c.join(" OR ")})`);
  if (who.places !== "all") {
    if (!who.places.length || who.places.some((p) => Object.keys(p).some((l) => !has.includes(l)))) return null; // this table can't be limited to their place, so they don't get it
    const p = who.places.map((x) => Object.entries(x).map(([l, v]) => `${l} = ${lit(v)}`).join(" AND "));
    parts.push(p.length === 1 ? p[0] : `(${p.map((x) => `(${x})`).join(" OR ")})`);
  }
  return parts.join(" AND ");
}
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** Everyone who resolves to access, with the names of their two roles: what they may do, and which rows. */
export function reachOf(P, people, now) {
  const out = { people: [], refused: [] };
  for (const p of people) {
    const who = resolve(P, p.claims ?? claimsOf(p, p.tenant), { now });
    if (!who.ok) out.refused.push({ ...p, why: who });
    else out.people.push({ ...p, who, role: roleName(who.tenant, who.role), reach: who.version === "none" ? null : reachName(P, who) });
  }
  return out;
}

export function compileClickhouse(P, { people, tables, database, keepers, partner, signIn = "password", now }) {
  const out = [], notes = [], pt = P.data.partner_table, { people: ok } = reachOf(P, people, now);
  const add = (o) => out.push(o);
  const managed = [...Object.keys(P.data.tables).filter((t) => tables[t]), ...(partner ? [pt.name] : [])];
  for (const t of Object.keys(P.data.tables)) if (!tables[t]) notes.push(`${t} isn't in ClickHouse, so nobody is given it there.`);
  if (partner) add({ id: `table:${pt.name}`, kind: "table", value: partner.id, rows: partner.rows, plain: `The partner table is rebuilt: ${many(partner.rows.length, "row")}, small counts left out` });
  // The whole database is closed as well, so a table somebody adds tomorrow shows nothing until the policy names it.
  add({ id: "closed:*", kind: "closed", table: "*", value: "0", plain: "Every new table is closed until the policy names it" });
  add({ id: "keeper:*", kind: "keeper", table: "*", value: keepers.slice().sort().join(","), plain: "The accounts that load data can read new tables" });
  for (const t of managed) {
    add({ id: `closed:${t}`, kind: "closed", table: t, value: "0", plain: `Nobody sees a row of ${t} unless a rule below says so` });
    add({ id: `keeper:${t}`, kind: "keeper", table: t, value: keepers.slice().sort().join(","), plain: `The accounts that load data can still read ${t}` });
  }
  for (const tenant of Object.keys(P.data.tenants)) {
    for (const role of Object.keys(P.data.roles)) {
      const r = roleRules(P, tenant, role); if (r.version === "none") continue;
      const n = mayName(tenant, role);
      add({ id: `role:${n}`, tenant, kind: "role", value: "role", plain: `${r.label}s of ${tenant} are known to ClickHouse` });
      for (const t of managed) {
        const columns = t === pt.name ? (r.version === "partner" ? [...pt.by, "tenantid", ...partnerCounts(P, tenant, r), "hidden"] : null) : tableColumns(P, tenant, role, t, tables[t]);
        if (!columns?.length) continue;
        const gone = t === pt.name ? [] : tables[t].filter((c) => !columns.includes(c));
        add({ id: `grant:${n}:${t}`, tenant, kind: "grant", role: n, table: t, value: columns.slice().sort().join(","), plain: `${r.label}s of ${tenant} may read "${t === pt.name ? "Partner totals" : P.data.tables[t].label}"${gone.length ? `, without ${gone.join(", ")}` : ""}` });
      }
    }
  }
  const reaches = new Map(); for (const p of ok) if (p.reach) reaches.set(p.reach, p.who);
  for (const tenant of Object.keys(P.data.tenants)) { const w = wholeTenant(P, tenant, now); if (w) reaches.set(reachName(P, w), w); }
  for (const [n, who] of reaches) {
    add({ id: `role:${n}`, tenant: who.tenant, kind: "role", value: "role", plain: `The rows of ${placeText(who.places)} (${who.tenant})` });
    for (const t of managed) {
      const sql = rowsSql(P, who, t === pt.name ? ["tenantid", ...pt.by] : tables[t]);
      if (sql) add({ id: `rows:${n}:${t}`, tenant: who.tenant, kind: "rows", role: n, table: t, value: sql, plain: `${placeText(who.places)} (${who.tenant}): only those rows of ${t}` });
    }
  }
  for (const p of ok) if (p.who.actions.run_sql.ok) {
    const u = `hcm_${low(p.who.tenant)}_${p.username}`;
    if (TAKEN.test(p.username)) { notes.push(`${p.username} (${p.who.tenant}) gets no SQL sign-in: a username may not start with may_, at_ or superset_, as roles do.`); continue; }
    add({ id: `user:${u}`, tenant: p.who.tenant, kind: "user", value: `${[mayName(p.who.tenant, p.who.role), p.reach].sort().join(",")} | ${signIn}`, plain: `${p.name ?? p.username} (${p.who.label.toLowerCase()}, ${placeText(p.who.places)}) can sign in to write SQL` });
  }
  // Superset signs in with one narrow account per tenant and version, so even a mistake inside Superset can't reach another
  // tenant, or an internal table from a partner's dataset.
  for (const tenant of Object.keys(P.data.tenants)) {
    const w = wholeTenant(P, tenant, now); if (!w) continue;
    for (const v of versions(P, tenant)) add({ id: `user:${serviceName(tenant, v.key)}`, tenant, kind: "service", value: `${[mayName(tenant, v.roles[0]), reachName(P, w)].sort().join(",")} | password`, plain: `Superset's own account for ${v.label} datasets of ${tenant}` });
  }
  const all = out.filter((o) => o.kind === "role").map((o) => o.id.slice(5)).sort();
  add({ id: "user:hcm_gateway", kind: "gateway", value: `${all.join(",")} | password`, plain: "The gateway account may ask as any of these roles, one request at a time. With no role named it sees nothing" });
  return { objects: out, notes, database };
}
export const serviceName = (tenant, version) => `hcm_${low(tenant)}_superset_${version}`;
/** Someone who covers a whole tenant, or null when every campaign has ended. */
export function wholeTenant(P, tenant, now) {
  const w = resolve(P, { tenant, realm_access: { roles: ["national"] }, areas: ["*"], campaigns: ["*"] }, { now });
  return w.ok ? w : null;
}
/** Roles that see the same columns share one version of the data: [{ key, label, roles }]. */
export function versions(P, tenant) {
  const seen = new Map();
  for (const role of Object.keys(P.data.roles)) {
    const r = roleRules(P, tenant, role); if (r.version === "none") continue;
    const print = r.version === "partner" ? "partner" : JSON.stringify(Object.keys(P.data.tables).map((t) => tableColumns(P, tenant, role, t, SAMPLE)));
    (seen.get(print) ?? seen.set(print, []).get(print)).push(role);
  }
  return [...seen.values()].map((roles) => ({ key: roles.includes("partner") ? "partner" : roles[0] === "national" && roles.length === 1 ? "national" : roles.length > 1 ? "internal" : roles[0], label: roles.map((r) => P.data.roles[r].label.toLowerCase()).join(", "), roles }));
}
const SAMPLE = ["id", "at_spot", "tenantid", "state", "reason", "finding", "distributor", "team", "waybill", "from_place", "to_place", "stock_place", "community", "localitycode", "city", "latitude", "longitude", "locationaccuracy", "lga_status", "usual", "score"];
/** The partner table's columns whose measure has another name. The top of a coverage percentage is open when that percentage is. */
const OWN = { nets: "nets_distributed", cov_records: "population_coverage", cov_treated: "target_achievement", cov_households: "household_coverage", cov_people: "people_coverage", cov_nets: "net_coverage" };
export function partnerCounts(P, tenant, r) {
  const deaths = ["refused", "referred", "died"], see = setting(P, tenant, "partners_see_refusals_referrals_deaths").value;
  return P.data.partner_table.counts.filter((c) => !deaths.includes(c) || see).filter((c) => (r.measures[OWN[c] ?? c]?.how ?? "never") !== "never");
}

/** What would change, from two lists. */
export function diff(want, have) {
  const w = new Map(want.map((o) => [o.id, o])), h = new Map(have.map((o) => [o.id, o]));
  return [
    ...want.filter((o) => !h.has(o.id)).map((o) => ({ do: "add", ...o })),
    ...want.filter((o) => h.has(o.id) && h.get(o.id).value !== o.value).map((o) => ({ do: "change", ...o, was: h.get(o.id).value })),
    ...have.filter((o) => !w.has(o.id)).map((o) => ({ do: "remove", ...o })),
  ];
}
export { PolicyError };

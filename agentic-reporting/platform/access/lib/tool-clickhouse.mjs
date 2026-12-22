// ClickHouse: roles, column grants, row rules, the partner table, SQL sign-ins and the gateway account.
// Touches only names that start with hcm_, and only row rules on tables named in the policy.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { clickhouse, name, q } from "./clickhouse-http.mjs";
import { compileClickhouse, diff, hash } from "./compile.mjs";
import { COVERS, partnerRows } from "./partner.mjs";
import { ROOT, setting } from "./policy.mjs";

const LIMITS = "readonly = 2, max_execution_time = 30 MIN 0 MAX 60, max_memory_usage = 1000000000 MIN 0 MAX 1000000000, max_result_rows = 1000000 MIN 0 MAX 1000000";

/** The policy for a store whose data lacks some coverage columns. The plain counts beside them go too: set against the coverage another tool shows, they could give one facility away. */
export function withoutColumns(P, late) {
  const t = P.data.partner_table, gone = new Set(late); for (const c of late) { gone.add(COVERS[c]); (c === "cov_treated" ? t.adds_up.treated ?? [] : []).forEach((x) => gone.add(x)); }
  const counts = t.counts.filter((c) => !gone.has(c)), adds_up = Object.fromEntries(Object.entries(t.adds_up).filter(([k, v]) => [k, ...v].every((c) => counts.includes(c))));
  return { ...P, data: { ...P.data, partner_table: { ...t, counts, adds_up } } };
}

export async function clickhouseTool(P, { url, user, password, database, keepers = [], secretsFile = join(ROOT, ".local/clickhouse.json"), label = "ClickHouse", tokenServer = null, profile = null, now }) {
  const ch = clickhouse({ url, user, password, database }), exec = (sql, o) => ch.run(sql, { format: false, ...o });
  const tables = {};
  for (const r of await ch.run(`SELECT table, name FROM system.columns WHERE database = ${q(database)} ORDER BY table, position`)) (tables[r.table] ??= []).push(r.name);
  // Older data here than the policy expects: everything else is still applied, and partners get fewer figures until the data is loaded.
  const has = tables[P.data.partner_table.from], late = has ? P.data.partner_table.counts.filter((c) => c.startsWith("cov_") && !has.includes(c)) : [];
  if (late.length) P = withoutColumns(P, late);
  const accounts = new Set((await ch.run("SELECT name FROM system.users")).map((r) => r.name));
  const partnerTable = async () => {
    const rows = [];
    for (const [code, T] of Object.entries(P.data.tenants)) {
      // Without this setting ClickHouse reads "treated" as the total of that name, not the column.
      const r = await partnerRows(P, code, T.rows, setting(P, code, "partner_smallest_count").value, (sql) => ch.run(`${sql.replaceAll(" AS DOUBLE)", " AS Float64)")} SETTINGS prefer_column_name_to_alias = 1`), `${database}.${P.data.partner_table.from}`);
      rows.push(...r.rows.map((x) => ({ tenantid: T.rows, ...x })));
    }
    if (!rows.length) throw new Error(`${P.data.partner_table.from} gave no rows to the account "${user}", so the partner table was not touched`);
    return { rows, id: hash(rows).slice(0, 16) };
  };
  const want = async (people) => compileClickhouse(P, { people, tables: Object.fromEntries(Object.entries(tables).filter(([t]) => t !== P.data.partner_table.name)), database, keepers: [...new Set([user, "default", ...keepers])].filter((k) => accounts.has(k)), partner: tables[P.data.partner_table.from] ? await partnerTable() : null, signIn: tokenServer ? `http:${tokenServer}` : "password", now });

  /** What ClickHouse holds now, in the same shape as the compiled objects. */
  async function have() {
    const out = [], foreign = [], ours = (s) => s.startsWith("hcm_") && s !== user;
    const [roles, users, grants, given, policies, comment] = await Promise.all([
      ch.run("SELECT name FROM system.roles"), ch.run("SELECT name, default_roles_all, default_roles_list, auth_type, auth_params FROM system.users"),
      ch.run("SELECT user_name, role_name, toString(access_type) access_type, database, table, column, is_partial_revoke, grant_option FROM system.grants"),
      ch.run("SELECT user_name, role_name, granted_role_name FROM system.role_grants"),
      ch.run("SELECT short_name, database, table, select_filter, is_restrictive, apply_to_all, apply_to_list, apply_to_except FROM system.row_policies"),
      ch.run(`SELECT comment FROM system.tables WHERE database = ${q(database)} AND name = ${q(P.data.partner_table.name)}`),
    ]);
    if (comment[0]) out.push({ id: `table:${P.data.partner_table.name}`, kind: "table", value: comment[0].comment.replace("hcm:", ""), plain: "The partner table" });
    const roleNames = roles.map((r) => r.name).filter(ours);
    for (const r of roleNames) out.push({ id: `role:${r}`, kind: "role", value: "role", plain: `The role ${r}` });
    const by = new Map();
    for (const g of grants) {
      const holder = g.role_name ?? g.user_name; if (!holder || !ours(holder)) continue;
      const plainSelect = g.access_type === "SELECT" && g.database === database && g.table && g.column && !Number(g.is_partial_revoke) && !Number(g.grant_option) && g.role_name;
      if (plainSelect) (by.get(`${holder}:${g.table}`) ?? by.set(`${holder}:${g.table}`, []).get(`${holder}:${g.table}`)).push(g.column);
      else out.push({ id: `extra:${holder}:${g.access_type}:${g.database ?? "*"}.${g.table ?? "*"}.${g.column ?? "*"}`, kind: "extra", holder, access: g.access_type, on: `${g.database ? name(g.database) : "*"}.${g.table ? name(g.table) : "*"}`, column: g.column, value: "extra", plain: `${holder} was given ${g.access_type} on ${g.database ?? "every database"}.${g.table ?? "*"} by hand` });
    }
    for (const [k, c] of by) { const [role, table] = k.split(":"); out.push({ id: `grant:${k}`, kind: "grant", role, table, value: c.sort().join(","), plain: `${role} may read ${table}` }); }
    for (const p of policies) {
      if (p.database !== database) continue;
      const to = p.apply_to_list, t = p.table || "*"; // empty: a rule for the whole database
      if (!ours(p.short_name)) { if (t === "*" || P.data.tables[t] || t === P.data.partner_table.name) foreign.push(`A row rule "${p.short_name}" on ${t} isn't ours. It may let people see more. It was left alone.`); continue; }
      const strange = Number(p.is_restrictive) ? " (restrictive)" : "";
      if (p.short_name === "hcm_closed") out.push({ id: `closed:${t}`, kind: "closed", table: t, value: (p.select_filter + strange) + (Number(p.apply_to_all) ? "" : ` only for ${to}`) , plain: `The closed-by-default rule on ${t}` });
      else if (p.short_name === "hcm_keepers") out.push({ id: `keeper:${t}`, kind: "keeper", table: t, value: to.slice().sort().join(",") + (Number(p.apply_to_all) ? "ALL" : ""), plain: `Loader access to ${t}` });
      else out.push({ id: `rows:${p.short_name}:${t}`, kind: "rows", role: p.short_name, table: t, value: `${p.select_filter}${strange}${to.length === 1 && to[0] === p.short_name && !Number(p.apply_to_all) ? "" : ` for ${Number(p.apply_to_all) ? "everyone" : to}`}`, plain: `${p.short_name}: rows of ${t}` });
    }
    const roleOf = (u) => given.filter((g) => g.user_name === u).map((g) => g.granted_role_name).sort().join(",");
    const servers = {};
    for (const u of users) if (ours(u.name) && u.auth_type.includes("http")) servers[u.name] = (await exec(`SHOW CREATE USER ${name(u.name)}`)).match(/SERVER \\?'([^'\\]+)/)?.[1];
    const authOf = (u) => u.auth_type.map((a) => { return a === "sha256_password" ? "password" : a === "http" ? `http:${servers[u.name]}` : a; }).join("+");
    for (const u of users) {
      if (ours(u.name)) out.push({ id: `user:${u.name}`, kind: u.name === "hcm_gateway" ? "gateway" : "user", value: `${roleOf(u.name)} | ${authOf(u)}` + (u.name === "hcm_gateway" && (Number(u.default_roles_all) || u.default_roles_list.length) ? " (switched on by default)" : ""), plain: `The sign-in ${u.name}` });
      else if (given.some((g) => g.user_name === u.name && ours(g.granted_role_name))) foreign.push(`The account "${u.name}" was given one of our roles by hand. It was left alone.`);
    }
    for (const g of given) if (g.role_name && ours(g.role_name)) out.push({ id: `extra:${g.role_name}:role:${g.granted_role_name}`, kind: "extra", holder: g.role_name, granted: g.granted_role_name, value: "extra", plain: `${g.role_name} was given the role ${g.granted_role_name} by hand` });
    return { objects: out, foreign };
  }
  /** ClickHouse writes conditions its own way, so ours are put through its formatter before comparing. */
  async function sameWords(objects) {
    const rows = objects.filter((o) => o.kind === "rows"), uniq = [...new Set(rows.map((o) => o.value))];
    if (!uniq.length) return objects;
    // system.row_policies prints with every bracket: ask ClickHouse for exactly that, through a rule that is made and dropped on nothing.
    const map = new Map(), t = `hcm_words_${randomBytes(4).toString("hex")}`;
    for (const [i, u] of uniq.entries()) await exec(`CREATE ROW POLICY OR REPLACE ${name(`${t}_${i}`)} ON ${name(database)}.${name(t)} USING ${u} TO NONE`);
    try { for (const r of await ch.run(`SELECT short_name, select_filter FROM system.row_policies WHERE table = ${q(t)}`)) map.set(uniq[Number(r.short_name.split("_").at(-1))], r.select_filter); }
    finally { for (const i of uniq.keys()) await exec(`DROP ROW POLICY IF EXISTS ${name(`${t}_${i}`)} ON ${name(database)}.${name(t)}`); }
    return objects.map((o) => o.kind === "rows" ? { ...o, sql: o.value, value: map.get(o.value) } : o);
  }
  async function plan(people) {
    const w = await want(people), h = await have();
    return { tool: label, changes: diff(await sameWords(w.objects), h.objects), notes: [...(late.length ? [`Its data is older than the policy expects (no ${late.join(", ")}). Partners get no coverage, treated or records figures here until the new data is loaded.`] : []), ...w.notes, ...h.foreign], total: w.objects.length };
  }
  const secrets = () => existsSync(secretsFile) ? JSON.parse(readFileSync(secretsFile, "utf8")) : {};
  async function apply(changes) {
    const order = { extra: 0, table: 1, keeper: 2, closed: 3, role: 4, rows: 5, grant: 6, user: 7, service: 7, gateway: 8 }, on = (t) => `${name(database)}.${t === "*" ? "*" : name(t)}`;
    const keep = secrets();
    // Rules that close come first and what opens comes last, so a run that stops half way leaves people with less, never more.
    const removals = changes.filter((c) => c.do === "remove").sort((a, b) => order[b.kind] - order[a.kind]), rest = changes.filter((c) => c.do !== "remove").sort((a, b) => order[a.kind] - order[b.kind]);
    // Something removed together with its owner is already gone: codes 192 and 511 mean "no such user" and "no such role".
    const gone = (e) => { if (![192, 511].includes(e.code)) throw e; };
    for (const c of removals) {
      if (c.kind === "extra") await exec(c.granted ? `REVOKE ${name(c.granted)} FROM ${name(c.holder)}` : `REVOKE ${c.access}${c.column ? `(${name(c.column)})` : ""} ON ${c.on} FROM ${name(c.holder)}`).catch(gone);
      else if (["user", "service", "gateway"].includes(c.kind)) await exec(`DROP USER IF EXISTS ${name(c.id.slice(5))}`);
      else if (c.kind === "role") await exec(`DROP ROLE IF EXISTS ${name(c.id.slice(5))}`);
      else if (c.kind === "grant") await exec(`REVOKE ALL ON ${on(c.table)} FROM ${name(c.role)}`).catch(gone);
      else if (c.kind === "table") { await exec(`DROP TABLE IF EXISTS ${on(P.data.partner_table.name)}`); }
      else await exec(`DROP ROW POLICY IF EXISTS ${name(c.kind === "closed" ? "hcm_closed" : c.kind === "keeper" ? "hcm_keepers" : c.role)} ON ${on(c.table)}`);
    }
    for (const c of rest) {
      if (c.kind === "table") await makePartner(c);
      else if (c.kind === "closed") await exec(`CREATE ROW POLICY OR REPLACE hcm_closed ON ${on(c.table)} AS PERMISSIVE FOR SELECT USING 0 TO ALL`);
      else if (c.kind === "keeper") await exec(`CREATE ROW POLICY OR REPLACE hcm_keepers ON ${on(c.table)} AS PERMISSIVE FOR SELECT USING 1 TO ${c.value.split(",").map(name).join(", ")}`);
      else if (c.kind === "role") await exec(`CREATE ROLE IF NOT EXISTS ${name(c.id.slice(5))}`);
      else if (c.kind === "rows") await exec(`CREATE ROW POLICY OR REPLACE ${name(c.role)} ON ${on(c.table)} AS PERMISSIVE FOR SELECT USING ${c.sql} TO ${name(c.role)}`);
      else if (c.kind === "grant") { if (c.do === "change") await exec(`REVOKE ALL ON ${on(c.table)} FROM ${name(c.role)}`); await exec(`GRANT SELECT(${c.value.split(",").map(name).join(", ")}) ON ${on(c.table)} TO ${name(c.role)}`); }
      else {
        const u = c.id.slice(5), [held, how] = c.value.split(" | "), roles = held.split(",").map(name).join(", ");
        let by;
        if (how.startsWith("http:")) by = `http SERVER ${q(how.slice(5))} SCHEME 'BASIC'`; // the password is the person's own Keycloak token
        else {
          keep[u] ??= randomBytes(24).toString("base64url"); by = `sha256_hash BY '${hash(keep[u])}'`;
          mkdirSync(dirname(secretsFile), { recursive: true, mode: 0o700 }); writeFileSync(secretsFile, JSON.stringify(keep, null, 1), { mode: 0o600 });
        }
        await exec(`CREATE USER OR REPLACE ${name(u)} IDENTIFIED WITH ${by} SETTINGS ${profile && c.kind === "user" ? `PROFILE ${q(profile)}` : LIMITS}`);
        await exec(`GRANT ${roles} TO ${name(u)}`);
        await exec(`SET DEFAULT ROLE ${c.kind === "gateway" ? "NONE" : roles} TO ${name(u)}`);
      }
    }
  }
  async function makePartner(c) {
    const t = P.data.partner_table, tmp = `${t.name}_new`, full = (n) => `${name(database)}.${name(n)}`;
    await exec(`DROP TABLE IF EXISTS ${full(tmp)}`);
    await exec(`CREATE TABLE ${full(tmp)} (tenantid String, ${t.by.map((k) => `${name(k)} String`).join(", ")}, ${t.counts.map((k) => `${name(k)} Nullable(Int64)`).join(", ")}, hidden Array(String)) ENGINE = MergeTree ORDER BY (tenantid, campaign, state, lga) COMMENT ${q(`hcm:${c.value}`)}`);
    await exec(`INSERT INTO ${full(tmp)} FORMAT JSONEachRow`, { body: c.rows.map((r) => JSON.stringify(r)).join("\n") });
    if (tables[t.name]) { await exec(`EXCHANGE TABLES ${full(tmp)} AND ${full(t.name)}`); await exec(`DROP TABLE ${full(tmp)}`); }
    else await exec(`RENAME TABLE ${full(tmp)} TO ${full(t.name)}`);
    tables[t.name] = ["tenantid", ...t.by, ...t.counts, "hidden"];
  }
  return { key: "clickhouse", late, label, plan, apply, have, secrets, ch, database, url, tables };
}

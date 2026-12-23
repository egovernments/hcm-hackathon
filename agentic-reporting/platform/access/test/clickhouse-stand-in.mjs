// Answers in place of ClickHouse: it keeps roles, grants, row rules, accounts and tables, and knows only the statements tool-clickhouse.mjs writes.
// Anything else is an error, so a new kind of statement can't go by unseen. It says nothing about how ClickHouse itself applies the rules.
const N = "`([^`]+)`", ON = `\`[^\`]+\`\\.(?:\\*|${N})`;
const names = (s) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
export class StandIn {
  /** `source`: what the partner question gets, by tenant. `fail(sql)`: true makes a statement fail. */
  constructor({ tables, source = {} }) {
    Object.assign(this, { tables, source, fail: null, log: [], roles: new Set(), rules: new Map(), grants: [], given: [], comments: {}, rows: {}, users: new Map([["default", {}], ["hcm_setup", {}]]) });
  }
  fetch = async (address, { body, headers }) => {
    const u = new URL(address), inserted = u.searchParams.get("query"), sql = inserted ?? body;
    if (headers["X-ClickHouse-Format"]) return new Response(this.ask(sql).map((r) => JSON.stringify(r)).join("\n"));
    this.log.push(sql);
    if (this.fail?.(sql)) return new Response("it broke here", { status: 500, headers: { "x-clickhouse-exception-code": "1000" } });
    return new Response(this.run(sql, body) ?? "");
  };
  ask(sql) {
    const from = /FROM (\S+)/.exec(sql)[1];
    if (from === "system.columns") return Object.entries(this.tables).flatMap(([table, cols]) => cols.map((name) => ({ table, name })));
    if (from === "system.roles") return [...this.roles].map((name) => ({ name }));
    if (from === "system.users") return [...this.users].map(([name, u]) => ({ name, default_roles_all: 0, default_roles_list: u.on ?? [], auth_type: [u.auth ?? "sha256_password"], auth_params: [] }));
    if (from === "system.grants") return this.grants.map((g) => ({ user_name: null, database: null, table: null, column: null, is_partial_revoke: 0, grant_option: 0, ...g }));
    if (from === "system.role_grants") return this.given.map(([to, role]) => ({ user_name: this.users.has(to) ? to : null, role_name: this.users.has(to) ? null : to, granted_role_name: role }));
    // ClickHouse prints a condition its own way: here, with brackets around it.
    if (from === "system.row_policies") { const one = /table = '([^']+)'/.exec(sql)?.[1]; return [...this.rules.values()].filter((r) => (one ? r.table === one : !r.table.startsWith("hcm_words_"))); }
    if (from === "system.tables") { const t = /name = '([^']+)'/.exec(sql)[1]; return this.tables[t] ? [{ comment: this.comments[t] ?? "" }] : []; }
    const tenant = /tenantid = '([^']+)'/.exec(sql)?.[1];
    if (from === "campaign.fact_performance" && tenant) return this.source[tenant] ?? [];
    throw new Error(`not expected: ${sql.slice(0, 120)}`);
  }
  run(sql, body) {
    let m; const is = (re) => (m = new RegExp(`^${re}$`, "s").exec(sql));
    if (is(`CREATE ROW POLICY OR REPLACE (\\S+) ON ${ON}(?: AS PERMISSIVE FOR SELECT)? USING (.+) TO (.+?)`)) {
      const name = m[1].replaceAll("`", ""), table = m[2] ?? "", to = m[4], all = to === "ALL";
      this.rules.set(`${name}|${table}`, { short_name: name, database: "campaign", table, select_filter: /^\d$/.test(m[3]) ? m[3] : `(${m[3]})`, is_restrictive: 0, apply_to_all: all ? 1 : 0, apply_to_list: all || to === "NONE" ? [] : names(to), apply_to_except: [] });
    } else if (is(`DROP ROW POLICY IF EXISTS ${N} ON ${ON}`)) this.rules.delete(`${m[1]}|${m[2] ?? ""}`);
    else if (is(`CREATE ROLE IF NOT EXISTS ${N}`)) this.roles.add(m[1]);
    else if (is(`DROP ROLE IF EXISTS ${N}`)) { this.roles.delete(m[1]); this.forget(m[1]); }
    else if (is(`GRANT SELECT\\((.+)\\) ON ${ON} TO ${N}`)) for (const column of names(m[1])) this.grants.push({ role_name: m[3], access_type: "SELECT", database: "campaign", table: m[2], column });
    else if (is(`REVOKE ALL ON ${ON} FROM ${N}`)) this.grants = this.grants.filter((g) => !(g.role_name === m[2] && g.table === m[1]));
    else if (is(`REVOKE ([A-Z ]+?)(?:\\(${N}\\))? ON (\\S+) FROM ${N}`)) this.grants = this.grants.filter((g) => !((g.role_name ?? g.user_name) === m[4] && g.access_type === m[1] && (g.column ?? undefined) === m[2]));
    else if (is(`REVOKE ${N} FROM ${N}`)) this.given = this.given.filter(([to, r]) => !(to === m[2] && r === m[1]));
    else if (is(`GRANT ((?:${N}(?:, )?)+) TO ${N}`)) for (const r of names(m[1])) this.given.push([m[3], r]);
    else if (is(`CREATE USER OR REPLACE ${N} IDENTIFIED WITH (http|sha256_hash) (?:SERVER '([^']+)')?.*`)) { this.forget(m[1]); this.users.set(m[1], { auth: m[2] === "http" ? "http" : "sha256_password", server: m[3] }); }
    else if (is(`SET DEFAULT ROLE (.+) TO ${N}`)) this.users.get(m[2]).on = names(m[1]);
    else if (is(`DROP USER IF EXISTS ${N}`)) { this.users.delete(m[1]); this.forget(m[1]); }
    else if (is(`SHOW CREATE USER ${N}`)) return `CREATE USER ${m[1]} IDENTIFIED WITH http SERVER '${this.users.get(m[1]).server}'`;
    else if (is(`DROP TABLE (?:IF EXISTS )?${ON}`)) { delete this.tables[m[1]]; delete this.rows[m[1]]; }
    else if (is(`CREATE TABLE ${ON} \\((.+)\\) ENGINE = .+ COMMENT '([^']+)'`)) { this.tables[m[1]] = names(m[2]); this.comments[m[1]] = m[3]; }
    else if (is(`INSERT INTO ${ON} FORMAT JSONEachRow`)) this.rows[m[1]] = body.split("\n").map((l) => JSON.parse(l));
    else if (is(`(?:RENAME TABLE|EXCHANGE TABLES) ${ON} (?:TO|AND) ${ON}`)) for (const x of [this.tables, this.comments, this.rows]) { [x[m[1]], x[m[2]]] = [x[m[2]], x[m[1]]]; if (x[m[1]] === undefined) delete x[m[1]]; }
    else throw new Error(`not expected: ${sql.slice(0, 120)}`);
    return "";
  }
  forget(who) { this.given = this.given.filter(([to, r]) => to !== who && r !== who); this.grants = this.grants.filter((g) => (g.role_name ?? g.user_name) !== who); }
}

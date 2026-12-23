// Answers in place of Superset: the parts of its address book that tool-superset.mjs uses, kept in memory. Another address is an error.
// It says nothing about how Superset itself applies a role or a row rule.
const text = (p) => `${p.permission.name} on ${p.view_menu.name}`;
export class StandIn {
  /** `rights`: the permissions Superset has by itself, as "can_read on Chart". `fail(method, path)`: true makes a request fail. */
  constructor(rights) {
    this.next = 1; this.log = []; this.fail = null;
    this.database = [{ id: this.id(), database_name: "Campaign file", backend: "duckdb" }];
    this.dataset = []; this.rowlevelsecurity = [];
    this.perms = rights.map((r) => ({ id: this.id(), permission: { name: r.split(" on ")[0] }, view_menu: { name: r.slice(r.indexOf(" on ") + 4) } }));
    this.roles = ["Admin", "Public", "Gamma"].map((name) => ({ id: this.id(), name, held: [] }));
    this.users = [{ id: this.id(), username: "admin", active: true, roles: [this.role("Admin")] }];
  }
  id() { return this.next++; }
  role(name) { const { id } = this.roles.find((r) => r.name === name); return { id, name }; }
  /** What a role may do, in words. */
  may(name) { const held = this.roles.find((r) => r.name === name).held; return this.perms.filter((p) => held.includes(p.id)).map(text).sort(); }
  /** Somebody gives a role a right by hand. */
  give(name, right) { this.roles.find((r) => r.name === name).held.push(this.perms.find((p) => text(p).includes(right)).id); }
  rule(name) { return this.rowlevelsecurity.find((r) => r.name === name); }
  fetch = async (address, { method = "GET", body } = {}) => {
    const path = new URL(address).pathname.replace("/api/v1/", "").replace(/\/$/, ""), sent = body && JSON.parse(body), send = (x, status = 200) => new Response(JSON.stringify(x), { status });
    if (method !== "GET" && !path.startsWith("security/login")) this.log.push({ method, path, sent });
    if (this.fail?.(method, path)) return send({ message: "it broke here" }, 500);
    if (path === "security/login") return sent.password === "made-up" ? send({ access_token: "t" }) : send({ message: "Not authorized" }, 401);
    if (path === "security/csrf_token") return send({ result: "c" });
    if (path === "database/available") return send({ databases: [{ engine: "duckdb" }] });
    if (path === "security/permissions-resources") return send({ result: this.perms });
    const m = /^(?:security\/)?(database|dataset|rowlevelsecurity|roles|users)(?:\/(\d+))?(?:\/(\w+))?$/.exec(path); if (!m) throw new Error(`not expected: ${method} ${path}`);
    const [, kind, id, part] = m, list = this[kind], one = list.find((x) => x.id === Number(id));
    if (id && !one) return send({ message: "Not found" }, 404);
    if (part === "permissions" && method === "GET") return send({ result: this.perms.filter((p) => one.held.includes(p.id)).map((p) => ({ id: p.id, permission_name: p.permission.name, view_menu_name: p.view_menu.name })) });
    if (part === "permissions") { one.held = sent.permission_view_menu_ids; return send({}); }
    if (part === "connection") return send({ result: { sqlalchemy_uri: "duckdb:////data/campaign.duckdb" } });
    if (part === "refresh") return send({});
    if (method === "GET") return send({ result: id ? one : list });
    if (method === "DELETE") { this[kind] = list.filter((x) => x !== one); return send({}); }
    const role = (r) => { const { id: i, name } = this.roles.find((x) => x.id === r); return { id: i, name }; };
    const made = kind === "rowlevelsecurity" ? { ...sent, roles: sent.roles.map(role), tables: sent.tables.map((t) => ({ id: t, table_name: this.dataset.find((d) => d.id === t).table_name })) }
      : kind === "users" ? { ...sent, roles: sent.roles.map(role) } : kind === "roles" ? { ...sent, held: [] }
      : kind === "dataset" ? { ...sent, database: { database_name: this.database.find((d) => d.id === (sent.database ?? sent.database_id)).database_name } } : sent;
    if (one) { Object.assign(one, made); return send({}); }
    const x = { id: this.id(), ...made }; list.push(x);
    if (kind === "dataset") this.perms.push({ id: this.id(), permission: { name: "datasource_access" }, view_menu: { name: `[${x.database.database_name}].[${x.table_name}](id:${x.id})` } });
    return send({ id: x.id }, 201);
  };
}

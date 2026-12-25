// Who, other than Superset's administrators, can open a dataset that no row rule limits? This must stay empty: the timer fails loudly on anything here.
const BROAD = { all_datasource_access: "every dataset", all_database_access: "every database", database_access: "a whole database", schema_access: "a whole schema", catalog_access: "a whole catalogue" };
// Rights that would let someone change what a dataset holds, or its row rules.
const CHANGES = /^(can_write|can_add|can_edit|can_delete|can_save|can_put|can_post|can_overwrite|can_refresh|can_duplicate|can_get_or_create_dataset|can_warm_up_cache|can_import|can_import_|can_external_metadata.*) on (Dataset|Datasource|Database|RowLevelSecurity|Row Level Security|ImportExportRestApi|SecurityRestApi|Role|User|RoleRestAPI|UserRestAPI|UserDBModelView|TableModelView|DatabaseView|SqlMetricInlineView|TableColumnInlineView)$/i;
const READS = /^(can_warm_up_cache|can_external_metadata.*) on /; // these only read
/**
 * roles: [{ name, perms: [{ permission_name, view_menu_name }] }], users: [{ username, active, roles: [name] }],
 * datasets: [{ id, name, owners: [username] }], rules: [{ type: "Base" | "Regular", tables: [id], roles: [name] }]
 */
export function uncovered({ roles, users, datasets, rules }) {
  const out = [], byId = new Map(datasets.map((d) => [d.id, d]));
  // A Base rule holds for every role except those it lists; a Regular rule only for those it lists.
  const limited = (id, names) => rules.some((r) => r.tables.includes(id) && (r.type === "Base" ? !names.some((n) => r.roles.includes(n)) : names.some((n) => r.roles.includes(n))));
  for (const r of roles.filter((x) => x.name !== "Admin")) {
    const has = users.filter((u) => u.active && u.roles.includes(r.name) && !u.roles.includes("Admin")), wide = [...new Set(r.perms.map((p) => BROAD[p.permission_name]).filter(Boolean))];
    // Superset comes with roles that open everything. They matter once somebody has them, or when they are given to people who didn't sign in.
    if (wide.length && (has.length || r.name === "Public")) out.push(`The role "${r.name}" opens ${wide.join(" and ")}${has.length ? `, and ${has.length} ${has.length === 1 ? "person has" : "people have"} it` : ""}`);
    const change = r.perms.map((p) => `${p.permission_name} on ${p.view_menu_name}`).filter((x) => CHANGES.test(x) && !READS.test(x)); if (change.length && (has.length || r.name === "Public" || r.name.startsWith("hcm_"))) out.push(`The role "${r.name}" may change datasets, their row rules or accounts (${change.slice(0, 3).join(", ")})`);
    for (const p of r.perms.filter((x) => x.permission_name === "datasource_access")) { const id = Number(/\(id:(\d+)\)$/.exec(p.view_menu_name)?.[1]); if (byId.has(id) && !limited(id, [r.name])) out.push(`The role "${r.name}" opens the dataset "${byId.get(id).name}", which has no row rules for it`); }
  }
  // An owner may open a dataset without any role.
  for (const d of datasets) for (const n of d.owners ?? []) { const u = users.find((x) => x.username === n); if (u?.active && !u.roles.includes("Admin") && !limited(d.id, u.roles)) out.push(`"${n}" owns the dataset "${d.name}", which has no row rules for them`); }
  return out;
}

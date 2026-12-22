// Nothing may fail open. Every broken sign-in, unknown role or unreadable policy must mean no access.   npm test
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { POLICY_FILE, claimsOf, canDo, canRead, canSee, loadPolicy, resolve, roleRules, tableColumns } from "../lib/policy.mjs";
import { compileClickhouse, rowsSql } from "../lib/compile.mjs";
import { compileSuperset } from "../lib/tool-superset.mjs";
import { headersFor } from "../lib/tool-lenspack.mjs";
import { COVERS, partnerRows, solvable } from "../lib/partner.mjs";

const P = loadPolicy(), NOW = new Date("2026-12-22T09:00:00Z");
const claims = (role, areas, more = {}) => ({ tenant: "HCMDEMO", preferred_username: "x", realm_access: { roles: [role] }, areas, campaigns: ["*"], ...more });
const D = claims("district", ["Zemebodor/Belepim"]);
const BROKEN = {
  "no sign-in": null, "an empty sign-in": {}, "text instead of a sign-in": "district", "no tenant": { ...D, tenant: undefined }, "an unknown tenant": { ...D, tenant: "NOPE" }, "a tenant named like a built-in": { ...D, tenant: "constructor" },
  "no roles": { ...D, realm_access: undefined }, "roles as text": { ...D, realm_access: { roles: "district" } }, "an empty role list": { ...D, realm_access: { roles: [] } }, "an unknown role": claims("minister", ["*"]), "a role named like a built-in": claims("__proto__", ["*"]), "a role in capitals": claims("National", ["*"]), "two roles": { ...D, realm_access: { roles: ["state", "district"] } },
  "no areas": { ...D, areas: undefined }, "an empty area list": { ...D, areas: [] }, "areas as text": { ...D, areas: "Zemebodor/Belepim" }, "every area for a district": { ...D, areas: ["*"] }, "a state for a district": { ...D, areas: ["Zemebodor"] }, "an area with a quote": { ...D, areas: ["Zemebodor/Bel' OR 1=1 --"] }, "an empty part in the area": { ...D, areas: ["Zemebodor/"] }, "one good and one bad area": { ...D, areas: ["Zemebodor/Belepim", "*"] }, "national without every area": claims("national", ["Zemebodor"]),
  "no campaigns": { ...D, campaigns: undefined }, "an empty campaign list": { ...D, campaigns: [] }, "an unknown campaign": { ...D, campaigns: ["Polio"] },
};
for (const [name, c] of Object.entries(BROKEN)) test(`no access with ${name}`, () => {
  const w = resolve(P, c, { now: NOW }); assert.equal(w.ok, false, JSON.stringify(w).slice(0, 200)); assert.ok(w.path?.length, "it says which policy line"); assert.ok(w.text);
  for (const a of Object.keys(P.data.actions)) assert.equal(canDo(P, w, a).ok, false);
  assert.equal(canSee(P, w, { measure: "treated", splits: ["lga"] }).ok, false); assert.equal(canRead(P, w, "reports", "ng.state/internal/Zemebodor/Belepim/a.pdf").ok ?? canRead(P, w, "reports", "ng.state/internal/Zemebodor/Belepim/a.pdf"), false);
  assert.equal(headersFor(P, c, { now: NOW }), null);
});
test("nothing after the campaigns have ended", () => { const w = resolve(P, D, { now: new Date("2027-02-01T00:00:00Z") }); assert.equal(w.ok, false); });
test("an unknown action, measure or split is refused", () => {
  const w = resolve(P, claims("national", ["*"]), { now: NOW }); assert.equal(w.ok, true);
  for (const a of ["fly", "constructor", "__proto__", "toString", undefined]) assert.equal(canDo(P, w, a).ok, false, String(a));
  for (const m of ["made_up", "constructor", "__proto__"]) { assert.equal(canSee(P, w, { measure: m }).ok, false, m); assert.equal(canSee(P, w, { measure: "treated", splits: [m] }).ok, false, m); }
});
test("a policy that can't be read, or has a mistake, throws", () => {
  const dir = mkdtempSync(join(tmpdir(), "hcm-policy-")), good = readFileSync(POLICY_FILE, "utf8"), bad = { empty: "", "not yaml": "roles: [", "half gone": good.slice(0, good.length / 2), "an unknown role in an action": good.replace("who: [national, state, district", "who: [national, king, district"), "an extra field": good + "\nsurprise: true\n" };
  assert.throws(() => loadPolicy(join(dir, "missing.yaml")));
  for (const [k, text] of Object.entries(bad)) { assert.notEqual(text, good, k); const f = join(dir, "p.yaml"); writeFileSync(f, text); assert.throws(() => loadPolicy(f), undefined, k); }
});
test("two tenants never share a row, even with the same role and place", () => {
  const a = resolve(P, D, { now: NOW }), b = resolve(P, { ...D, tenant: "HCMOTHER" }, { now: NOW }); assert.ok(a.ok && b.ok);
  const row = { tenantid: "ng.state", state: "Zemebodor", lga: "Belepim", campaign: "SMC 2026" };
  for (const e of ["duckdb", "clickhouse"]) { const cols = Object.keys(row); assert.match(rowsSql(P, a, cols, e), /ng\.state/); assert.doesNotMatch(rowsSql(P, b, cols, e), /ng\.state/); }
});
test("a table that can't be limited to a tenant or place gives no rule, so no rows", () => { const a = resolve(P, D, { now: NOW }); assert.equal(rowsSql(P, a, ["id", "lga"], "duckdb"), null); assert.equal(rowsSql(P, a, ["tenantid", "campaign", "id"], "duckdb"), null); });
test("a column nobody may read is in no role's list", () => { for (const t of Object.keys(P.data.tenants)) for (const r of Object.keys(P.data.roles)) for (const x of Object.keys(P.data.tables)) { const c = tableColumns(P, t, r, x, ["tenantid", ...P.data.columns.nobody]); if (c) for (const n of P.data.columns.nobody) assert.ok(!c.includes(n), `${r} ${x} ${n}`); } });
test("a table the policy doesn't know is given to nobody", () => { for (const r of Object.keys(P.data.roles)) assert.equal(tableColumns(P, "HCMDEMO", r, "fact_new", ["tenantid"]), null); });
test("in Superset every dataset has a closed base rule, and no role gets SQL Lab or every dataset", () => {
  const cols = ["tenantid", "campaign", "state", "lga", "ward", "facility", "community", "distributor", "id", "count"], tables = Object.fromEntries(Object.keys(P.data.tables).map((t) => [t, cols])), people = [["district", ["Zemebodor/Belepim"]], ["national", ["*"]], ["partner", ["Zemebodor"]]].map(([r, a]) => ({ tenant: "HCMDEMO", username: r, name: r, roles: [r], areas: a, campaigns: ["*"] }));
  const { objects: o } = compileSuperset(P, { people, tables, engine: "duckdb", databaseName: () => "hcm_x", partner: {}, now: NOW });
  const base = o.filter((x) => x.kind === "rule" && x.type === "Base"), closed = new Set(base.filter((x) => x.clause === "1 = 0").flatMap((x) => x.tables));
  for (const d of o.filter((x) => x.kind === "dataset")) { assert.ok(closed.has(d.name), d.name); assert.match(d.sql, /tenantid|1 = 0/); }
  for (const r of o.filter((x) => x.kind === "role")) assert.ok(!r.perms.some((p) => /sql_?lab|all_(datasource|database|query)_access|on (User|Role|RowLevelSecurity|Database)\b|can_write on Dataset/i.test(p)), r.name);
  for (const x of o) if (x.tenant) assert.ok(x.name.startsWith(`hcm_${x.tenant.toLowerCase()}_`), x.name);
});
test("an open question stands at its stricter answer, unless it says who set it looser", () => { for (const [k, q] of Object.entries(P.data.open_questions)) { assert.notEqual(q.now, undefined, k); assert.notEqual(q.looser, undefined, k); assert.ok(q.now !== q.looser || q.set_by, k); } });
test("a policy in another format is refused, and the message says to restart", () => { const f = join(mkdtempSync(join(tmpdir(), "hcm-policy-")), "p.yaml"); writeFileSync(f, readFileSync(POLICY_FILE, "utf8").replace(/^version: 1/m, "version: 2")); assert.throws(() => loadPolicy(f), /format 2.*format 1.*Restart/s); });
test("every service in readers.json says how to ask it", () => { for (const r of JSON.parse(readFileSync(new URL("../readers.json", import.meta.url), "utf8")).readers) assert.ok(r.name && r.port && r.ask && r.library && (r.ask === "clickhouse" || r.expect?.length), r.name); });
test("phone, message and checklist files follow the PDF; the Superset file follows publishing to Superset", () => { const a = P.data.actions; for (const k of ["export_phone", "export_message", "export_checklist"]) assert.deepEqual([a[k].who, a[k].only], [a.export_pdf.who, a.export_pdf.only], k); assert.deepEqual(a.export_superset.who, a.publish_to_superset.who); assert.deepEqual(a.export_superset.who, ["national", "state"]); });
test("below national nobody gets a note, or a number, that quotes the whole campaign; partners get no note at all", () => {
  const issue = ["id", "tenantid", "campaign", "state", "lga", "finding", "finding_own", "next_step"], checks = ["id", "tenantid", "campaign", "state", "lga", "share", "usual", "score", "reason", "reason_own"];
  for (const r of ["state", "district", "supervisor", "analyst"]) { const a = tableColumns(P, "HCMDEMO", r, "fact_issue", issue), b = tableColumns(P, "HCMDEMO", r, "fact_area_check", checks); assert.ok(!a.includes("finding") && a.includes("finding_own"), r); for (const c of ["usual", "score", "reason"]) assert.ok(!b.includes(c), `${r} ${c}`); assert.ok(b.includes("reason_own"));
    const s = roleRules(P, "HCMDEMO", r).splits; assert.equal(s.issue_finding.how, "never"); assert.equal(s.check_reason.how, "never"); assert.equal(s.issue_finding_own.how, "shown"); }
  assert.ok(tableColumns(P, "HCMDEMO", "national", "fact_area_check", checks).includes("usual"));
  const p = roleRules(P, "HCMDEMO", "partner").splits; for (const k of ["issue_finding", "issue_finding_own", "check_reason", "check_reason_own"]) assert.equal(p[k].how, "never", k); assert.equal(tableColumns(P, "HCMDEMO", "partner", "fact_issue", issue), null);
  // a note whose area isn't known has an empty LGA, so a district's row rule never matches it
  const d = resolve(P, D, { now: NOW }); assert.match(rowsSql(P, d, issue, "duckdb"), /lga/);
});
test("in ClickHouse no person has the name of a role, whatever they are called", () => {
  const people = ["analyst", "may_analyst", "at_zemebodor", "superset_partner"].map((u) => ({ tenant: "HCMDEMO", username: u, name: u, roles: ["analyst"], areas: ["Zemebodor"], campaigns: ["*"] })), cols = ["tenantid", "campaign", "state", "lga", "id"];
  const { objects: o, notes } = compileClickhouse(P, { people, tables: Object.fromEntries(Object.keys(P.data.tables).map((t) => [t, cols])), database: "x", keepers: [], partner: null, now: NOW });
  const names = (k) => o.filter((x) => x.id.startsWith(k)).map((x) => x.id.slice(5)), roles = new Set(names("role:")), users = names("user:"); assert.ok(roles.size && users.includes("hcm_hcmdemo_analyst"));
  for (const u of users) assert.ok(!roles.has(u), u); assert.equal(new Set(users).size, users.length); assert.equal(notes.filter((n) => /gets no SQL sign-in/.test(n)).length, 3);
});
test("whoever covers one ward doesn't get the whole LGA's result; whoever covers the LGA does", () => {
  const cols = ["tenantid", "campaign", "state", "lga", "ward", "lga_status", "day_status"], of = (r, Q = P) => tableColumns(Q, "HCMDEMO", r, "fact_performance", cols);
  assert.ok(!of("supervisor").includes("lga_status") && of("supervisor").includes("day_status")); assert.ok(of("district").includes("lga_status")); assert.equal(roleRules(P, "HCMDEMO", "supervisor").splits.lga_to_date_percent.how, "never");
  const wide = structuredClone(P.data); wide.open_questions.supervisor_covers.now = "lga"; assert.ok(of("supervisor", { ...P, data: wide }).includes("lga_status"));
});
test("the parts coverage is worked out from: open inside the campaign team, never to partners, and the LGA's gap not to one ward", () => {
  for (const k of ["treated_in_coverage", "treated_without_target", "target_without_records", "nets_so_far_in_coverage"]) {
    for (const r of ["national", "state", "district", "supervisor", "analyst"]) assert.notEqual(roleRules(P, "HCMDEMO", r).measures[k].how, "never", `${r} ${k}`);
    assert.equal(roleRules(P, "HCMDEMO", "partner").measures[k].how, "never");
  }
  for (const k of ["target_achievement", "population_coverage", "net_coverage"]) assert.equal(roleRules(P, "HCMDEMO", "partner").measures[k].how, "shown");
  for (const [r, how] of [["supervisor", true], ["partner", true], ["district", false], ["state", false]]) assert.equal(roleRules(P, "HCMDEMO", r).splits.lga_without_target.how === "never", how, r);
});
test("a partner total that rests on one facility is left out, and can't be worked out from the others", async () => {
  const t = P.data.partner_table, base = Object.fromEntries(t.counts.flatMap((c) => [[c, 0], [`n_${c}`, 0]])), row = (lga, treated, cov, facilities, without) => ({ ...base, campaign: "SMC 2026", campaign_type: "SMC", cycle: "Cycle 1", country: "X", state: "S", lga, target: 1000, n_target: facilities, records: treated, n_records: facilities, treated, n_treated: facilities, spaq1: treated, n_spaq1: facilities, cov_records: cov, n_cov_records: facilities - without, cov_treated: cov, n_cov_treated: facilities - without, n_gap_cov_records: without, n_gap_cov_treated: without });
  const make = (rows) => partnerRows(P, "HCMDEMO", "x", 10, async () => rows), get = (r, lga) => r.rows.find((x) => x.lga === lga);
  const none = await make([row("A", 500, 500, 5, 0), row("B", 600, 600, 5, 0)]); assert.equal(get(none, "A").cov_treated, 500);
  const one = await make([row("A", 500, 500, 5, 0), row("B", 600, 400, 5, 1)]); assert.equal(get(one, "B").cov_treated, 400, "coverage stays the same as everyone's"); for (const lga of ["A", "B"]) for (const c of ["treated", "records", "spaq1"]) assert.equal(get(one, lga)[c], null, `${lga} ${c} would give the one facility away`);
  const two = await make([row("A", 500, 500, 5, 0), row("B", 600, 400, 5, 2)]); assert.equal(get(two, "B").cov_treated, 400);
  const lone = await make([row("A", 500, 500, 1, 0), row("B", 600, 600, 5, 0)]); assert.equal(get(lone, "A").treated, null); assert.equal(get(lone, "A").cov_treated, null);
  assert.ok(Object.values(COVERS).every((c) => t.counts.includes(c)));
});
test("no role gets the position of a home or a visit; facilities keep theirs, for everyone but partners", () => {
  for (const r of ["national", "state", "district", "supervisor", "analyst"]) { assert.ok(!tableColumns(P, "HCMDEMO", r, "fact_task", ["tenantid", "state", "lga", "ward", "latitude", "longitude"]).includes("latitude"), r); assert.ok(tableColumns(P, "HCMDEMO", r, "fact_facility_cycle", ["tenantid", "state", "lga", "ward", "latitude", "longitude"]).includes("latitude"), r); }
});
test("the new procedure keys: open to the campaign team, never to partners, and the facility table's columns go with the group", () => {
  const keys = [["measures", "days_too_fast"], ["measures", "rounds_to_check_share"], ["splits", "check_share_band"], ["splits", "check_share_campaign"]], cols = ["tenantid", "state", "lga", "ward", "facility", "records", "check_share", "check_share_band_campaign"];
  for (const r of ["national", "state", "district", "supervisor", "analyst"]) { for (const [s, k] of keys) assert.equal(roleRules(P, "HCMDEMO", r)[s][k].how, "shown", `${r} ${k}`); assert.ok(tableColumns(P, "HCMDEMO", r, "fact_facility_cycle", cols).includes("check_share")); }
  for (const [s, k] of keys) assert.equal(roleRules(P, "HCMDEMO", "partner")[s][k].how, "never"); assert.equal(tableColumns(P, "HCMDEMO", "partner", "fact_facility_cycle", cols), null);
  const shut = structuredClone(P.data); shut.roles.analyst.hidden = [...shut.roles.analyst.hidden, "procedure_checks"]; const left = tableColumns({ ...P, data: shut }, "HCMDEMO", "analyst", "fact_facility_cycle", cols); assert.ok(left.includes("records") && !left.some((c) => c.startsWith("check_share")));
});
test("a store with older data: partners lose the coverage columns and the plain counts beside them, nothing else changes", async () => {
  const { withoutColumns } = await import("../lib/tool-clickhouse.mjs"), less = withoutColumns(P, ["cov_records", "cov_treated"]), c = less.data.partner_table.counts;
  for (const x of ["cov_records", "cov_treated", "records", "treated", "spaq1", "spaq2"]) assert.ok(!c.includes(x), x);
  assert.ok(c.includes("target") && c.includes("refused")); assert.ok(Object.values(less.data.partner_table.adds_up).flat().every((x) => c.includes(x)));
  assert.ok(P.data.partner_table.counts.includes("cov_treated"), "the policy itself is untouched");
});
test("a saved metric can only use its dataset's own columns: no hidden column, no question inside it", async () => {
  const { wrongWith } = await import("../lib/superset-metrics.mjs"), cols = ["treated", "target", "cov_treated"];
  assert.equal(wrongWith("(CASE WHEN COUNT(*) = COUNT(treated) THEN SUM(treated) END)", cols), null);
  for (const f of ["SUM(distributor)", "(SELECT SUM(treated) FROM fact_performance)", "SUM(treated) -- x", "SUM(treated); DROP TABLE x", "SUM(\"distributor\")", "MAX('x')", "read_csv(1)", "", null]) assert.ok(wrongWith(f, cols), String(f));
});
test("the earlier campaign: only for people on every campaign, only their own places, never a partner; and no table gives the first login", () => {
  const has = ["tenantid", "past_campaign", "state", "lga", "ward", "nets"], who = (role, areas, campaigns = ["*"]) => resolve(P, claimsOf({ tenant: "HCMDEMO", username: "x", roles: [role], areas, campaigns }, "HCMDEMO"));
  assert.match(rowsSql(P, who("district", ["Zemebodor/Belepim"]), has), /past_campaign IN \('Bed nets 2025'\) AND state = 'Zemebodor' AND lga = 'Belepim'$/); assert.equal(rowsSql(P, who("district", ["Zemebodor/Belepim"], ["SMC 2026"]), has), null);
  assert.equal(tableColumns(P, "HCMDEMO", "partner", "fact_past_day", has), null);
  for (const r of ["national", "state", "district", "supervisor", "analyst"]) { assert.ok(tableColumns(P, "HCMDEMO", r, "fact_past_day", has).includes("nets"), r); const c = tableColumns(P, "HCMDEMO", r, "fact_sync_cycle", ["tenantid", "place_state", "start_date", "first_login"]); assert.ok(c.includes("place_state") && !c.includes("first_login"), r); }
  for (const k of ["coverage_where_started", "target_where_started", "treated_where_started", "past_coverage", "rounds_too_fast"]) { assert.equal(roleRules(P, "HCMDEMO", "partner").measures[k].how, "never"); assert.equal(roleRules(P, "HCMDEMO", "supervisor").measures[k].how, "shown"); }
  for (const k of ["place_state", "place_first_login", "past_campaign"]) { assert.equal(roleRules(P, "HCMDEMO", "partner").splits[k].how, "never"); assert.equal(roleRules(P, "HCMDEMO", "national").splits[k].how, "shown"); }
});
test("the front door's two extra places: national only", () => {
  for (const r of Object.keys(P.data.roles)) { const a = roleRules(P, "HCMDEMO", r).actions; assert.equal(a.open_test_inbox.ok, r === "national", r); assert.equal(a.open_old_demos.ok, r === "national", r); }
});
test("a dataset without row rules, opened to anyone but an administrator, is found", async () => {
  const { uncovered } = await import("../lib/uncovered.mjs"), ds = (id) => ({ permission_name: "datasource_access", view_menu_name: `[campaign].[d${id}](id:${id})` });
  const datasets = [{ id: 1, name: "old", owners: ["boss"] }, { id: 2, name: "ours", owners: [] }], rules = [{ type: "Base", tables: [2], roles: ["at_belepim"] }, { type: "Regular", tables: [2], roles: ["at_belepim"] }];
  const users = [{ username: "boss", active: true, roles: ["Admin"] }, { username: "amina", active: true, roles: ["district", "at_belepim"] }], ask = (more) => uncovered({ roles: [{ name: "district", perms: [ds(2)] }], users, datasets, rules, ...more });
  assert.deepEqual(ask({}), []);
  assert.match(ask({ roles: [{ name: "Viewer", perms: [ds(1)] }] })[0], /"Viewer" opens the dataset "old"/);
  assert.match(ask({ rules: rules.slice(1) })[0], /"district" opens the dataset "ours"/, "the closing rule is gone");
  assert.match(ask({ datasets: [{ ...datasets[0], owners: ["amina"] }] })[0], /"amina" owns/);
  const wide = [{ name: "Alpha", perms: [{ permission_name: "all_datasource_access", view_menu_name: "all_datasource_access" }] }];
  assert.deepEqual(ask({ roles: wide }), [], "nobody has it"); assert.match(ask({ roles: wide, users: [{ username: "x", active: true, roles: ["Alpha"] }] })[0], /every dataset/); assert.match(ask({ roles: [{ ...wide[0], name: "Public" }] })[0], /"Public"/);
  const may = (p, v) => ask({ roles: [{ name: "hcm_x", perms: [{ permission_name: p, view_menu_name: v }] }] }); assert.match(may("can_write", "Dataset")[0], /may change/); assert.match(may("can_write", "RowLevelSecurity")[0], /may change/); assert.deepEqual(may("can_read", "Dataset"), []); assert.deepEqual(may("can_write", "Chart"), []);
});

// Superset: closed before opened, whoever loses something loses it first, and changes made by hand are found. A stand-in answers in place of Superset.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { loadPolicy, tableColumns } from "../lib/policy.mjs";
import { compileSuperset, isGone, supersetTool } from "../lib/tool-superset.mjs";
import { StandIn } from "./superset-stand-in.mjs";

const P = loadPolicy(), NOW = new Date("2026-12-22T09:00:00Z"), dir = mkdtempSync(join(tmpdir(), "hcm-superset-"));
const person = (username, role, area, tenant = "HCMDEMO") => ({ tenant, username, name: username, roles: [role], areas: [area], campaigns: ["*"] });
const PEOPLE = [person("nat", "national", "*"), person("dis", "district", "North/Hill"), person("par", "partner", "North"), person("adm", "admin", "*"), person("oth", "state", "North", "HCMOTHER")];
const TABLES = { fact_performance: ["tenantid", "campaign", "state", "lga", "ward", "distributor", "first_login", "treated"], fact_stock_movement: ["tenantid", "campaign", "state", "quantity"], fact_child: ["tenantid", "campaign", "state", "lga"] };
const compile = (more = {}) => compileSuperset(P, { people: PEOPLE, tables: TABLES, engine: "duckdb", databaseName: () => "hcm_campaign_data", partner: {}, now: NOW, ...more });
const find = (objects, id) => objects.find((o) => o.id === id);
const PERF = "hcm_hcmdemo_national__fact_performance";

test("a dataset's text names the policy's columns only, and only tables the policy gives to Superset", () => {
  const { objects } = compile(), sets = objects.filter((o) => o.kind === "dataset");
  assert.ok(!sets.some((d) => d.table === "fact_child"));
  const national = find(objects, `dataset:${PERF}`);
  assert.deepEqual(national.cols, tableColumns(P, "HCMDEMO", "national", "fact_performance", TABLES.fact_performance));
  for (const d of sets) assert.ok(!d.sql.includes("first_login"), d.name);
  assert.ok(!national.sql.includes("distributor"));
  for (const d of sets.filter((x) => x.version !== "partner")) assert.ok(d.sql.endsWith(`WHERE tenantid = '${P.data.tenants[d.tenant].rows}'`), d.name);
});

test("rows: the person's own place, and none of a table that can't be limited to it", () => {
  const { objects } = compile(), own = find(objects, "rule:hcm_hcmdemo_at_north_hill"), none = find(objects, "rule:hcm_hcmdemo_at_north_hill__none");
  assert.match(own.clause, /tenantid = 'ng\.state' AND .*state = 'North' AND lga = 'Hill'/);
  assert.ok(own.tables.some((t) => t.endsWith("__fact_performance")) && !own.tables.some((t) => t.endsWith("__fact_stock_movement")));
  assert.equal(none.clause, "1 = 0"); assert.ok(none.tables.some((t) => t.endsWith("__fact_stock_movement")));
  assert.deepEqual(own.roles, ["hcm_hcmdemo_at_north_hill"]);
});

test("partners may sign in and open nothing while their totals would stand in a dataset's text", () => {
  const { objects } = compile(), role = find(objects, "role:hcm_hcmdemo_partner");
  assert.deepEqual(role.perms, ["can_get on MenuApi", "can_language_pack on Superset", "can_read on CurrentUserRestApi"]);
  assert.match(objects.find((o) => o.kind === "dataset" && o.version === "partner").sql, /WHERE 1 = 0$/);
  assert.ok(!objects.some((o) => o.kind === "role" && o.name !== role.name && o.perms.some((p) => /__hcm_partner_totals/.test(p))));
});

test("an administrator of access gets no account, and each account has one role for what and one for which rows", () => {
  const users = compile().objects.filter((o) => o.kind === "user");
  assert.deepEqual(users.map((u) => u.name).sort(), ["hcm_hcmdemo_dis", "hcm_hcmdemo_nat", "hcm_hcmdemo_par", "hcm_hcmother_oth"]);
  assert.deepEqual(users.find((u) => u.name === "hcm_hcmdemo_dis").roles, ["hcm_hcmdemo_at_north_hill", "hcm_hcmdemo_district"]);
});

test("a dataset of the bridge opens only to roles that may see everything in it", () => {
  const sql = (cols, from = `FROM "fact_performance" WHERE "tenantid" = 'ng.state'`) => `SELECT ${cols.map((c) => `x AS "${c}"`).join(", ")}\n${from}`;
  const { objects, notes } = compile({ bridge: [{ name: "By district", sql: sql(["lga", "m_treated"]), metrics: [] }, { name: "By person", sql: sql(["lga", "distributor"]), metrics: [] }, { name: "All tenants", sql: sql(["lga"], 'FROM "fact_performance"'), metrics: [] }, { name: "Changed", sql: "", metrics: [], why: "its SQL was changed" }] });
  const open = (n) => objects.filter((o) => o.kind === "role" && o.perms.includes(`dataset ${n}`)).map((o) => o.name).sort();
  assert.ok(open("By district").includes("hcm_hcmdemo_national") && !open("By district").includes("hcm_hcmdemo_partner") && !open("By district").some((r) => r.startsWith("hcm_hcmother")));
  assert.ok(open("By person").includes("hcm_hcmdemo_district") && !open("By person").includes("hcm_hcmdemo_national"));
  assert.deepEqual([open("All tenants"), open("Changed")], [[], []]);
  assert.match(notes.join("\n"), /"All tenants" stays closed to everyone[\s\S]*"Changed" stays closed to everyone/);
  assert.deepEqual(find(objects, "rule:hcm_hcmdemo_bridge_closed").tables, ["By district", "By person"]);
});

const real = globalThis.fetch; let s, n = 0;
before(() => { globalThis.fetch = (...a) => s.fetch(...a); });
after(() => { globalThis.fetch = real; rmSync(dir, { recursive: true, force: true }); });
const RIGHTS = [...new Set(compile().objects.filter((o) => o.kind === "role").flatMap((o) => o.perms).filter((p) => !p.startsWith("dataset ")))];
beforeEach(() => { s = new StandIn([...RIGHTS, "can_read on SQLLab", "all_datasource_access on all_datasource_access"]); });
const tool = (more = {}) => supersetTool(P, { rulesOnly: true, url: "http://made-up.test", user: "admin", password: "made-up", tables: TABLES, partnerAll: async () => [], secretsFile: join(dir, `${n++}.json`), now: NOW, ...more });
const ready = async () => { const t = await tool(); await t.apply((await t.plan(PEOPLE)).changes); s.log = []; return t; };
const what = (changes) => changes.map((c) => `${c.do} ${c.id}`).sort();

test("once applied, nothing is left to do, and no dataset stands without a row rule", async () => {
  const t = await ready(), again = await t.plan(PEOPLE);
  assert.deepEqual(again.changes, []); assert.deepEqual(again.danger, []);
  const closed = new Set(s.rowlevelsecurity.filter((r) => r.filter_type === "Base" && r.clause === "1 = 0").flatMap((r) => r.tables.map((x) => x.table_name)));
  assert.ok(s.dataset.length); for (const d of s.dataset) assert.ok(closed.has(d.table_name), d.table_name);
  for (const d of s.database.filter((x) => x.database_name.startsWith("hcm_"))) assert.deepEqual([d.expose_in_sqllab, d.allow_dml, d.allow_file_upload], [false, false, false]);
});

test("the row rules are there before any role may open a dataset, and people come last", async () => {
  const t = await tool(); await t.apply((await t.plan(PEOPLE)).changes);
  const at = (re) => s.log.findIndex((x) => re.test(`${x.method} ${x.path}`)), last = (re) => s.log.findLastIndex((x) => re.test(`${x.method} ${x.path}`));
  assert.ok(at(/^POST rowlevelsecurity$/) > 0);
  assert.ok(last(/^POST rowlevelsecurity$/) < at(/^POST security\/roles\/\d+\/permissions$/));
  assert.ok(last(/permissions$/) < at(/^POST security\/users$/));
});

test("a right added by hand goes first of all, even if the rest of the run fails", async () => {
  const t = await ready(); s.give("hcm_hcmdemo_national", "can_read on SQLLab"); s.rule("hcm_hcmdemo_at_all").clause = "1 = 1";
  const { changes } = await t.plan(PEOPLE);
  assert.deepEqual(what(changes), ["change role:hcm_hcmdemo_national", "change rule:hcm_hcmdemo_at_all"]);
  s.fail = (method, path) => method === "PUT" && path.startsWith("rowlevelsecurity");
  await assert.rejects(t.apply(changes), /it broke here/);
  assert.ok(!s.may("hcm_hcmdemo_national").includes("can_read on SQLLab"));
  s.fail = null; await t.apply((await t.plan(PEOPLE)).changes);
  assert.match(s.rule("hcm_hcmdemo_at_all").clause, /tenantid = 'ng\.state'/);
  assert.deepEqual((await t.plan(PEOPLE)).changes, []);
});

test("somebody who left is switched off before the account is deleted", async () => {
  const t = await ready(), less = PEOPLE.filter((p) => p.username !== "dis"), { id } = s.users.find((u) => u.username === "hcm_hcmdemo_dis");
  s.fail = (method) => method === "DELETE"; // Superset keeps an account that stands in its own records
  const { changes } = await t.plan(less); await t.apply(changes.filter((c) => c.kind === "user"));
  assert.deepEqual(s.log.map((x) => `${x.method} ${x.path}`), [`PUT security/users/${id}`, `DELETE security/users/${id}`]);
  const left = s.users.find((u) => u.id === id);
  assert.equal(left.active, false); assert.deepEqual(left.roles.map((r) => r.name), ["Public"]); assert.equal(isGone(left), true);
  s.fail = null;
  assert.ok(!what((await t.plan(less)).changes).some((c) => c.includes("user:")), "an emptied account isn't reported again");
});

test("if one account can't be closed the others still are, and the run says who still has access", async () => {
  const t = await ready(), id = (u) => s.users.find((x) => x.username === u)?.id, stuck = id("hcm_hcmdemo_dis");
  s.fail = (method, path) => method === "PUT" && path === `security/users/${stuck}`;
  await assert.rejects(t.apply((await t.plan([PEOPLE[0]])).changes.filter((c) => c.kind === "user")), /^Error: hcm_hcmdemo_dis still has access/);
  assert.equal(id("hcm_hcmdemo_par"), undefined); assert.equal(id("hcm_hcmother_oth"), undefined);
});

test("our dataset in somebody else's role, and our role with somebody else, are named and left alone", async () => {
  const t = await ready(); s.give("Gamma", `[${PERF}]`); s.users.push({ id: 9999, username: "visitor", active: true, roles: [s.role("hcm_hcmdemo_national")] });
  const { changes, notes, danger } = await t.plan(PEOPLE);
  assert.deepEqual(changes, []); assert.deepEqual(danger, [], "the closed row rule holds for that role too");
  assert.match(notes.join("\n"), /role "Gamma" can open 1 of our datasets/); assert.match(notes.join("\n"), /"visitor" was given one of our roles/);
});

test("a role that opens everything is a danger once somebody has it", async () => {
  const t = await ready(); s.give("Gamma", "all_datasource_access"); assert.deepEqual((await t.plan(PEOPLE)).danger, []);
  s.users.push({ id: 9999, username: "visitor", active: true, roles: [s.role("Gamma")] });
  assert.match((await t.plan(PEOPLE)).danger.join(), /role "Gamma" opens every dataset, and 1 person has it/);
});

test("a refused sign-in is an error, not an empty Superset", async () => { await assert.rejects(tool({ password: "wrong" }), /login gave 401/); });

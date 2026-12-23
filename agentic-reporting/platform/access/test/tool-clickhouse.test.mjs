// ClickHouse: closed first and opened last, only our own names, and whatever somebody added by hand is found. A stand-in answers in place of ClickHouse.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { loadPolicy, tableColumns } from "../lib/policy.mjs";
import { clickhouseTool } from "../lib/tool-clickhouse.mjs";
import { StandIn } from "./clickhouse-stand-in.mjs";

const P = loadPolicy(), NOW = new Date("2026-12-22T09:00:00Z"), dir = mkdtempSync(join(tmpdir(), "hcm-ch-")), PARTNERS = P.data.partner_table.name, COUNTS = P.data.partner_table.counts;
const person = (username, role, area) => ({ tenant: "HCMDEMO", username, name: username, roles: [role], areas: [area], campaigns: ["*"] });
const PEOPLE = [person("nat", "national", "*"), person("ana", "analyst", "North"), person("dis", "district", "North/Hill"), person("par", "partner", "North")];
/** One line of the partner question: every count is large and rests on five facilities, unless it is said otherwise. */
const line = (state, lga, more = {}) => ({ campaign: "SMC 2026", campaign_type: "SMC", cycle: "Cycle 1", country: "C", state, lga, ...Object.fromEntries(COUNTS.flatMap((c) => [[c, 0], [`n_${c}`, 0]])), target: 1000, n_target: 5, ...more });
const TABLES = () => ({ fact_performance: ["tenantid", "campaign", "state", "lga", "ward", "distributor", "first_login", "treated", ...COUNTS.filter((c) => c.startsWith("cov_"))], fact_issue: ["tenantid", "campaign", "state", "lga", "severity"], fact_stray: ["tenantid", "x"] });
const real = globalThis.fetch; let ch, secretsFile, n = 0;
before(() => { globalThis.fetch = (...a) => ch.fetch(...a); });
after(() => { globalThis.fetch = real; rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  ch = new StandIn({ tables: TABLES(), source: { "ng.state": [line("North", "Hill"), line("North", "Lake", { target: 7 })], "xx.other": [line("North", "Hill", { target: 2000 })] } });
  secretsFile = join(dir, `${n++}.json`);
});
const tool = (more = {}) => clickhouseTool(P, { url: "http://made-up.test", user: "hcm_setup", password: "x", database: "campaign", secretsFile, tokenServer: "tokens", now: NOW, ...more });
const ready = async (people = PEOPLE) => { const t = await tool(); await t.apply((await t.plan(people)).changes); ch.log = []; return t; };
const what = (changes) => changes.map((c) => `${c.do} ${c.id}`).sort();
const read = (role, table) => ch.grants.filter((g) => g.role_name === role && g.table === table).map((g) => g.column).sort();

test("once applied, nothing is left to do, and every table is closed unless a rule opens it", async () => {
  const t = await ready();
  assert.deepEqual((await t.plan(PEOPLE)).changes, []);
  for (const table of ["", "fact_performance", "fact_issue", PARTNERS]) {
    const r = ch.rules.get(`hcm_closed|${table}`);
    assert.deepEqual([r?.select_filter, r?.apply_to_all], ["0", 1], table || "the whole database");
  }
  assert.ok(![...ch.rules.keys()].some((k) => k.endsWith("|fact_stray")) && !ch.grants.some((g) => g.table === "fact_stray"), "a table the policy doesn't name is opened to nobody");
});

test("a role reads the policy's columns and no other, and partners read their own table only", async () => {
  await ready();
  for (const role of ["national", "analyst", "district"]) assert.deepEqual(read(`hcm_hcmdemo_may_${role}`, "fact_performance"), tableColumns(P, "HCMDEMO", role, "fact_performance", TABLES().fact_performance).sort(), role);
  assert.ok(!read("hcm_hcmdemo_may_national", "fact_performance").includes("distributor"));
  assert.deepEqual([...new Set(ch.grants.filter((g) => g.role_name.endsWith("_may_partner")).map((g) => g.table))], [PARTNERS]);
  assert.deepEqual([...new Set(ch.grants.filter((g) => g.table === PARTNERS).map((g) => g.role_name))].sort(), ["hcm_hcmdemo_may_partner", "hcm_hcmother_may_partner"]);
});

test("closing comes before opening, and the sign-ins come last", async () => {
  const t = await tool(); await t.apply((await t.plan(PEOPLE)).changes);
  const at = (re) => ch.log.findIndex((s) => re.test(s)), last = (re) => ch.log.findLastIndex((s) => re.test(s));
  assert.ok(last(/^CREATE ROW POLICY OR REPLACE hcm_closed/) < at(/^CREATE ROLE/));
  assert.ok(last(/^CREATE ROW POLICY OR REPLACE `hcm_hcm/) < at(/^GRANT SELECT/));
  assert.ok(last(/^GRANT SELECT/) < at(/^CREATE USER/));
  assert.match(ch.log.at(-1), /^SET DEFAULT ROLE NONE TO `hcm_gateway`$/, "the gateway has no role switched on by itself");
});

test("a run that breaks off has closed the tables and let nobody in", async () => {
  const t = await tool(), { changes } = await t.plan(PEOPLE);
  ch.fail = (sql) => sql.startsWith("GRANT SELECT");
  await assert.rejects(t.apply(changes), /it broke here/);
  assert.ok(ch.rules.has("hcm_closed|fact_performance"));
  assert.deepEqual([...ch.users.keys()], ["default", "hcm_setup"]);
});

test("what somebody added by hand is found and taken back", async () => {
  const t = await ready(), role = "hcm_hcmdemo_may_national";
  ch.grants.push({ role_name: role, access_type: "SELECT", database: "campaign", table: "fact_performance", column: "distributor" }, { role_name: role, access_type: "SELECT", database: "campaign", table: "fact_stray" }, { user_name: "hcm_hcmdemo_ana", access_type: "CREATE TABLE" });
  ch.given.push([role, "hcm_hcmdemo_may_analyst"]);
  Object.assign(ch.rules.get("hcm_hcmdemo_at_north_hill|fact_issue"), { apply_to_all: 1, apply_to_list: [] });
  ch.rules.delete("hcm_closed|fact_issue");
  const { changes } = await t.plan(PEOPLE);
  assert.deepEqual(what(changes), ["add closed:fact_issue", `change grant:${role}:fact_performance`, "change rows:hcm_hcmdemo_at_north_hill:fact_issue", "remove extra:hcm_hcmdemo_ana:CREATE TABLE:*.*.*", `remove extra:${role}:SELECT:campaign.fact_stray.*`, `remove extra:${role}:role:hcm_hcmdemo_may_analyst`]);
  await t.apply(changes);
  assert.deepEqual((await t.plan(PEOPLE)).changes, []);
  assert.ok(!read(role, "fact_performance").includes("distributor"));
});

test("a rule or an account that isn't ours is named and left alone", async () => {
  const t = await ready(), theirs = { short_name: "open_all", database: "campaign", table: "fact_issue", select_filter: "1", is_restrictive: 0, apply_to_all: 1, apply_to_list: [] };
  ch.rules.set("open_all|fact_issue", theirs); ch.users.set("visitor", {}); ch.given.push(["visitor", "hcm_hcmdemo_may_analyst"]);
  const { changes, notes } = await t.plan(PEOPLE);
  assert.deepEqual(changes, []);
  assert.match(notes.join("\n"), /row rule "open_all" on fact_issue isn't ours/);
  assert.match(notes.join("\n"), /account "visitor" was given one of our roles/);
});

test("whoever loses the role loses the sign-in", async () => {
  const t = await ready(); assert.ok(ch.users.has("hcm_hcmdemo_ana"));
  const { changes } = await t.plan(PEOPLE.map((p) => (p.username === "ana" ? { ...p, roles: ["district"], areas: ["North/Hill"] } : p)));
  assert.ok(what(changes).includes("remove user:hcm_hcmdemo_ana"));
  await t.apply(changes);
  assert.ok(!ch.users.has("hcm_hcmdemo_ana") && !ch.given.some(([to]) => to === "hcm_hcmdemo_ana"));
});

test("people sign in with their own token; a service's password is in a closed file and never in a statement", async () => {
  const t = await tool(); await t.apply((await t.plan(PEOPLE)).changes);
  assert.deepEqual([ch.users.get("hcm_hcmdemo_ana").auth, ch.users.get("hcm_hcmdemo_ana").server], ["http", "tokens"]);
  const kept = JSON.parse(readFileSync(secretsFile, "utf8"));
  assert.equal(statSync(secretsFile).mode & 0o777, 0o600);
  assert.ok(kept.hcm_gateway?.length >= 32 && !("hcm_hcmdemo_ana" in kept));
  for (const p of Object.values(kept)) assert.ok(!ch.log.some((s) => s.includes(p)));
});

test("the partner table: small counts are empty, each tenant's lines are its own, and it is swapped in whole", async () => {
  await ready();
  const rows = ch.rows[PARTNERS], of = (t, lga) => rows.find((r) => r.tenantid === t && r.lga === lga);
  assert.equal(rows.length, 3);
  assert.deepEqual([of("ng.state", "Lake").target, of("ng.state", "Lake").hidden.includes("target")], [null, true]);
  assert.deepEqual([of("xx.other", "Hill").target, of("xx.other", "Hill").hidden], [2000, []]);
  assert.ok(!Object.keys(ch.tables).some((t) => t.endsWith("_new")));
  const t = await tool(); ch.source["xx.other"][0].target = 3000; const { changes } = await t.plan(PEOPLE);
  assert.deepEqual(what(changes), [`change table:${PARTNERS}`]);
  ch.log = []; await t.apply(changes);
  assert.ok(ch.log.some((s) => s.startsWith("EXCHANGE TABLES")) && ch.rows[PARTNERS].some((r) => r.target === 3000));
});

test("an account that is shown no rows doesn't empty the partner table", async () => {
  const t = await ready(); ch.source = {};
  await assert.rejects(t.plan(PEOPLE), /gave no rows .* not touched/);
  assert.equal(ch.rows[PARTNERS].length, 3); assert.deepEqual(ch.log.filter((s) => !s.includes("hcm_words_")), []);
});

test("older data: partners get fewer counts, and the plan says so", async () => {
  ch.tables.fact_performance = ch.tables.fact_performance.filter((c) => c !== "cov_treated");
  const t = await tool(), { changes, notes } = await t.plan(PEOPLE);
  assert.match(notes.join(), /no cov_treated/);
  await t.apply(changes);
  for (const c of ["cov_treated", "treated"]) assert.ok(!read("hcm_hcmdemo_may_partner", PARTNERS).includes(c) && !ch.tables[PARTNERS].includes(c), c);
});

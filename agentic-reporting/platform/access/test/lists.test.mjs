// The list of what exists, for the reports app: names only, and only what the rules let everybody know.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { DuckDBInstance } from "@duckdb/node-api";
import { claimsFor, makeLists, openSplits } from "../data-service/lists.mjs";
import { loadPolicy, parsePolicy, resolve, roleRules } from "../lib/policy.mjs";

// The SMC campaign goes on, the bed nets have ended.
const P = parsePolicy(loadPolicy().text.replace(/SMC 2026: \{ last_day: "[\d-]+"/g, 'SMC 2026: { last_day: "2099-01-01"').replace(/Bed nets 2026: \{ last_day: "[\d-]+"/, 'Bed nets 2026: { last_day: "2020-01-01"'));
const FIGURE = 987654, dir = mkdtempSync(join(tmpdir(), "hcm-lists-")), file = join(dir, "data.duckdb"); let db, c;
const all = async (sql) => (await c.runAndReadAll(sql)).getRowObjectsJson();
before(async () => {
  db = await DuckDBInstance.create(file); c = await db.connect();
  await c.run("CREATE TABLE fact_performance (tenantid VARCHAR, campaign VARCHAR, campaign_type VARCHAR, date DATE, cycle VARCHAR, state VARCHAR, lga VARCHAR, records BIGINT)");
  await c.run(`INSERT INTO fact_performance VALUES
    ('ng.state', 'SMC 2026', 'SMC', '2026-07-02', 'Cycle 1', 'North', 'Hill', ${FIGURE}), ('ng.state', 'SMC 2026', 'SMC', '2026-08-05', 'Cycle 2', 'North', 'Lake', 5),
    ('ng.state', 'SMC 2026', 'SMC', '2026-09-09', 'Cycle 3', 'North', 'Empty', 0), ('ng.state', 'Bed nets 2026', 'ITN', '2026-06-01', NULL, 'South', 'Dune', 5),
    ('ng.state', 'Polio 2019', 'Polio', '2019-06-01', NULL, 'West', 'Rock', 5), ('xx.other', 'SMC 2026', 'SMC', '2026-01-01', 'Cycle 1', 'Abroad', 'Far', 5)`);
});
after(() => { c.closeSync(); db.closeSync(); rmSync(dir, { recursive: true, force: true }); });

/** More measures than fit into one question. Only the last one has a value. */
const MANY = Array.from({ length: 25 }, (_, i) => `extra_${i}`), LAST = MANY.at(-1);
/** Data servers that remember what they were asked. National doesn't see "refused_by_team"; the analyst does. */
function servers(values = {}) {
  const asked = [], role = (c) => c.realm_access.roles[0];
  const measures = (r) => ["treated", "refused", "died", ...MANY, ...(r === "analyst" ? ["refused_by_team"] : [])].map((key) => ({ key, entity: "perf", nature: "adds" }));
  const dimensions = Object.keys(roleRules(P, "HCMDEMO", "national").splits).map((key) => ({ key, entity: "perf" }));
  const worth = { treated: FIGURE, refused: 0, died: null, refused_by_team: 3, [LAST]: 4 };
  return {
    asked,
    catalogue: async (c) => ({ measures: measures(role(c)), dimensions }),
    asks: async (c, queries) => {
      asked.push({ claims: c, queries });
      return Object.fromEntries(Object.entries(queries).map(([k, q]) => {
        if (q.dimension === "campaign") return [k, { ok: true, data: { rows: [{ group: "SMC 2026", value: worth[q.measure] ?? 0 }, { group: "Polio 2019", value: 7 }] } }];
        return [k, values[q.dimension] ?? { ok: true, data: { rows: [{ group: "b", value: FIGURE }, { group: "a", value: 1 }, { group: null, value: 1 }] } }];
      }));
    },
  };
}
const make = (s, tenant = "HCMDEMO") => makeLists({ P, tenant, all, dataVersion: "test", asks: s.asks, catalogue: s.catalogue });

test("a split is listed for everybody only if every role with figures may use it", () => {
  const open = openSplits(P, "HCMDEMO");
  assert.ok(open.includes("gender") && !open.includes("cycle"));
  for (const k of open) for (const r of Object.keys(P.data.roles).filter((x) => P.data.roles[x].version !== "none")) assert.equal(roleRules(P, "HCMDEMO", r).splits[k].how, "shown", `${r} ${k}`);
  for (const k of ["distributor", "team", "visit_id", "campaign_day", "ward", "community", "project", "check_reason", "referral_reason"]) assert.ok(!open.includes(k), k);
});

test("only campaigns that are open, places with records, and this tenant", async () => {
  const l = await make(servers());
  assert.deepEqual(l.campaigns, [{ name: "SMC 2026", type: "SMC", firstDay: "2026-07-02", lastDay: "2026-08-05", cycles: ["Cycle 1", "Cycle 2"], places: ["North", "North/Hill", "North/Lake"] }]);
  assert.deepEqual([l.firstDay, l.lastDay], ["2026-07-02", "2026-08-05"]);
  assert.deepEqual((await make(servers(), "HCMOTHER")).campaigns.map((c) => c.places), [["Abroad", "Abroad/Far"]]);
});

test("when every campaign has ended there is no list", async () => {
  const over = parsePolicy(P.text.replace(/last_day: "[\d-]+"/g, 'last_day: "2020-01-01"')), s = servers();
  await assert.rejects(makeLists({ P: over, tenant: "HCMDEMO", all, dataVersion: "test", asks: s.asks, catalogue: s.catalogue }), /no campaign is open/);
  assert.equal(s.asked.length, 0);
});

test("a measure is named where it has a value, and no figure is passed on", async () => {
  const l = await make(servers());
  assert.deepEqual(Object.keys(l.measures).filter((k) => l.measures[k].length).sort(), [LAST, "refused_by_team", "treated"].sort());
  assert.deepEqual([l.measures.treated, l.measures.refused], [["SMC 2026"], []]);
  assert.ok(!JSON.stringify(l).includes(String(FIGURE)));
});

test("it asks as national, and as the analyst only for single states and only for what national can't see", async () => {
  const s = servers(); await make(s);
  const analyst = s.asked.filter((x) => x.claims.realm_access.roles[0] === "analyst");
  assert.deepEqual(analyst.map((x) => [x.claims.areas, Object.keys(x.queries)]), [[["North"], ["refused_by_team"]]]);
  for (const x of s.asked) {
    assert.equal(resolve(P, x.claims).ok, true, "the account has no more rights than such a person");
    assert.ok(Object.keys(x.queries).length <= 20);
  }
  assert.deepEqual(claimsFor("HCMDEMO", "analyst", "North").realm_access.roles, ["analyst"]);
});

test("values: sorted, without empty ones; too many or refused ones are left out with the reason", async () => {
  const s = servers({ gender: { ok: false }, product: { ok: true, data: { rows: Array.from({ length: 201 }, (_, i) => ({ group: `p${i}`, value: 1 })) } } }), l = await make(s);
  assert.deepEqual(l.values.age_band, ["a", "b"]);
  assert.deepEqual([l.leftOut.gender, l.leftOut.product], ["it can't be listed", "more than 200"]);
  assert.ok(!("gender" in l.values) && !("product" in l.values));
  const open = new Set(openSplits(P, "HCMDEMO"));
  for (const q of s.asked.flatMap((x) => Object.values(x.queries))) assert.ok(q.dimension === "campaign" || open.has(q.dimension), `${q.dimension} was asked for`);
});

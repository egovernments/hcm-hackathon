// Coverage when target and records don't match, asked through the real pack at every place level.
// Works on a scratch copy: in one SMC ward and one bed-net ward all visits are removed (target, no records), and one bed-net
// facility loses its target (records, no target). The live data and server are not touched.
//   node scripts/test-coverage.mjs [database] [pack folder]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, open } from "./lib/db.mjs";

const from = process.argv[2] ?? app + "data/reporting.duckdb", pack = process.argv[3] ?? app + "packs/campaign";
const dir = mkdtempSync(join(tmpdir(), "hack-coverage-")), file = join(dir, "test.duckdb"), port = 8591;
let server;
try {
  copyFileSync(from, file); cpSync(pack, join(dir, "pack"), { recursive: true });
  const db = await open(file, { memory_limit: "2GB", threads: "4" });
  await db.run("SET TimeZone = 'UTC'");
  // The first ward of an LGA where every facility has a target and records, so the LGA's other wards stay as they are.
  const clean = async (type) => (await db.rows(`SELECT state, lga, min(ward) AS ward FROM fact_performance WHERE campaign_type = '${type}' GROUP BY state, lga HAVING bool_and(has_target AND has_records) ORDER BY lga LIMIT 1`))[0];
  const W = { SMC: await clean("SMC"), ITN: await clean("ITN") };
  const F = (await db.rows(`SELECT state, lga, ward, facility FROM fact_performance WHERE campaign_type = 'ITN' AND lga <> '${W.ITN.lga}' AND has_target ORDER BY facility LIMIT 1`))[0];
  const codes = `SELECT code FROM place WHERE ward IN ('${W.SMC.ward}', '${W.ITN.ward}')`;
  await db.run(`DELETE FROM task_resource WHERE taskid IN (SELECT id FROM fact_task WHERE localitycode IN (${codes}))`);
  await db.run(`DELETE FROM project_task WHERE id IN (SELECT id FROM fact_task WHERE localitycode IN (${codes}))`);
  await db.run(`UPDATE microplan_target SET target = NULL, targetpopulation = NULL, targethouseholds = NULL, targetnets = NULL WHERE localitycode IN (SELECT code FROM place WHERE facility = '${F.facility}')`);
  await db.script("sql/facts.sql");
  // What each percentage should be, from the plan and the visits alone, never from the columns under test.
  const raw = await db.rows(`WITH g AS (SELECT p.state, p.lga, p.ward, p.facility, p.community, m.cycleid, m.localitycode, m.target, m.targetnets, sum(m.target) OVER (PARTITION BY p.facility, m.cycleid) > 0 AS has FROM microplan_target m JOIN place p ON p.code = m.localitycode),
    d AS (SELECT t.localitycode, y.id AS cycleid, count(*) FILTER (t.status = 'ADMINISTRATION_SUCCESS')::INTEGER AS treated FROM fact_task t JOIN campaign_cycle y ON y.name = t.cycle AND y.campaignid = t.campaignid GROUP BY ALL),
    n AS (SELECT t.localitycode, sum(r.quantity) AS nets FROM task_resource r JOIN fact_task t ON t.id = r.taskid WHERE r.productvariantid = 'PVAR-ITN' GROUP BY 1)
    SELECT g.*, d.treated, CASE WHEN g.cycleid LIKE 'ITN%' THEN n.nets END AS nets FROM g LEFT JOIN d USING (localitycode, cycleid) LEFT JOIN n USING (localitycode)`);
  db.close();
  writeFileSync(join(dir, "lenspack.yaml"), `sources:\n  hcm: { url: "duckdb:${file}" }\npacks:\n  - { pack: ./pack/pack.yaml, source: hcm, boards: ./pack/boards, now: "2026-09-01T00:00:00Z", tenant: ng.state }\nstore: { kind: duckdb, path: ./boards.duckdb }\nauth: { kind: none }\nstate: ./state\nqueries: true\nhost: 127.0.0.1\nport: ${port}\n`);
  server = spawn(process.execPath, [app + "../lenspack/packages/hosts/serve/dist/cli.js", "serve", "--config", join(dir, "lenspack.yaml")], { stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120 && !(await fetch(base + "/readyz").then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 250));
  const eq = (dimension, value) => ({ dimension, op: "eq", value }), levels = ["state", "lga", "ward", "facility"], queries = {};
  const C = { SMC: eq("campaign", "SMC 2026"), ITN: eq("campaign", "Bed nets 2026") };
  for (const level of levels) for (const [type, measure] of [["SMC", "target_achievement"], ["ITN", "target_achievement"], ["ITN", "net_coverage"]])
    queries[`${type} ${measure} ${level}`] = { kind: "breakdown", dimension: level, measure, limit: 500, filters: [C[type]] };
  const one = (measure, ...filters) => ({ kind: "value", measure, filters });
  Object.assign(queries, { emptyTarget: one("target_without_records", eq("ward", W.SMC.ward)), emptyWhole: one("target", eq("ward", W.SMC.ward)), emptyNets: one("target_nets_without_records", eq("ward", W.ITN.ward)), wholeNets: one("target_nets", eq("ward", W.ITN.ward)),
    outside: one("treated_without_target", eq("facility", F.facility)), outsideNets: one("nets_without_target", eq("facility", F.facility)),
    soFar: one("coverage_of_whole_target_so_far", eq("lga", W.SMC.lga), eq("cycle", "Cycle 2"), eq("campaign_day", "Day 05")), cycle2: one("achievement_cycle_2", eq("lga", W.SMC.lga)),
    status: { kind: "rows", entity: "lga_days", columns: ["lga", "lga_to_date_percent"], limit: 5, filters: [eq("lga", W.SMC.lga), eq("cycle", "Cycle 2"), eq("campaign_day", "Day 05")] } });
  const res = (await (await fetch(base + "/api/campaign/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now: "2026-09-01T00:00:00Z", queries }) })).json()).results;
  for (const [k, a] of Object.entries(res)) assert.ok(a.ok, `${k}: ${a.error}`);
  const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0), near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a}, expected ${b}`);
  const cover = (rows, top, bottom) => sum(rows.filter((r) => r.has), top) / sum(rows, bottom);
  let compared = 0;
  for (const level of levels) for (const [type, measure, top, bottom] of [["SMC", "target_achievement", "treated", "target"], ["ITN", "target_achievement", "treated", "target"], ["ITN", "net_coverage", "nets", "targetnets"]]) {
    const got = new Map(res[`${type} ${measure} ${level}`].data.rows.map((r) => [r.group, r.value])), mine = raw.filter((r) => r.cycleid.startsWith(type));
    for (const name of new Set(mine.map((r) => r[level]))) {
      const rows = mine.filter((r) => r[level] === name); if (!sum(rows, bottom)) { assert.ok(got.get(name) == null, `${name} has no target, so no percentage`); continue; }
      near(got.get(name), cover(rows, top, bottom), `${type} ${measure}, ${level} ${name}`); compared++;
    }
  }
  const v = (k) => res[k].data.rows[0].value;
  assert.equal(res["SMC target_achievement ward"].data.rows.find((r) => r.group === W.SMC.ward).value, 0);
  assert.equal(res["ITN net_coverage ward"].data.rows.find((r) => r.group === W.ITN.ward).value, 0);
  assert.ok(v("emptyTarget") > 0 && v("emptyTarget") === v("emptyWhole")); assert.ok(v("emptyNets") > 0 && v("emptyNets") === v("wholeNets"));
  const f = raw.filter((r) => r.facility === F.facility); assert.equal(v("outside"), sum(f, "treated")); assert.equal(v("outsideNets"), sum(f, "nets")); assert.ok(v("outside") > 0);
  near(v("soFar"), v("cycle2"), "so far on the last day = the whole cycle"); near(res.status.data.records[0].lga_to_date_percent, Math.round(v("cycle2") * 1000) / 10, "status of the LGA");
  const l = raw.filter((r) => r.lga === W.SMC.lga), dropped = cover(l.filter((r) => r.ward !== W.SMC.ward), "treated", "target");
  console.log(`ok   ${compared} percentages right at ${levels.length} place levels`);
  console.log(`ok   ward ${W.SMC.ward}, target and no records: 0%, and ${W.SMC.lga} is at ${(100 * cover(l, "treated", "target")).toFixed(1)}%, not the ${(100 * dropped).toFixed(1)}% it would show without that ward's target`);
  console.log(`ok   facility ${F.facility}, records and no target: ${v("outside")} households and ${v("outsideNets")} nets beside the percentage, not in it`);
} finally { server?.kill("SIGTERM"); rmSync(dir, { recursive: true, force: true }); }

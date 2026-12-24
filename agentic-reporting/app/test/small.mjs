// A made-up campaign small enough to work out by hand, in the tables that sql/facts.sql reads. In memory: no file, no service.
//
// SMC (malaria medicine for children), three cycles of two days. The target of a cycle is divided by its days.
//   LGA Hill, facility North:  N1 target 4, N2 target 4. Nobody worked in N2 in cycle 1, and nobody anywhere in Hill in cycle 2.
//   LGA Hill, facility South:  S1 has no target.
//   LGA Lake, facility East:   E1 target 20, 10 and 10, with 20, 10 and 10 visits, so that its share reaches a status band.
// Bed nets, one round of five days.
//   LGA Plain, facility West:  W1 target 10 households (54 people, 30 nets), W2 target 5 (27 people, 15 nets) and no visits.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const { DuckDBInstance } = createRequire(new URL("../../platform/access/package.json", import.meta.url))("@duckdb/node-api");

const at = (day, time) => Date.parse(`${day}T${time}:00Z`), T = "ng.state";
export const DAYS = { "SMC-T-C1": ["2026-07-02", "2026-07-03"], "SMC-T-C2": ["2026-07-30", "2026-07-31"], "SMC-T-C3": ["2026-08-27", "2026-08-28"], "ITN-T-C1": ["2026-08-10", "2026-08-11", "2026-08-12", "2026-08-13", "2026-08-14"] };
const PLACES = { N1: ["Hill", "North"], N2: ["Hill", "North"], S1: ["Hill", "South"], E1: ["Lake", "East"], W1: ["Plain", "West"], W2: ["Plain", "West"] };
const campaignOf = (code) => (code[0] === "W" ? "ITN-T" : "SMC-T");
// [community, cycle, target]; for bed nets also people and nets
const TARGETS = [...["C1", "C2", "C3"].flatMap((c) => [["N1", `SMC-T-${c}`, 4], ["N2", `SMC-T-${c}`, 4], ["S1", `SMC-T-${c}`, null], ["E1", `SMC-T-${c}`, c === "C1" ? 20 : 10]]), ["W1", "ITN-T-C1", 10, 54, 30], ["W2", "ITN-T-C1", 5, 27, 15]];
// household: community, members, head recorded?
const HOMES = { H1: ["N1", 4, true], H2: ["N1", 3, false], H3: ["N2", 6, true], HS: ["S1", 12, true], HE: ["E1", 22, true], A: ["W1", 5, true], B: ["W1", 4, true], C: ["W1", 2, true] };
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
// child: community, household, born, gender
const CHILDREN = {
  K1: ["N1", "H1", "2023-01-01", "FEMALE"], K2: ["N1", "H1", "2025-12-01", "MALE"], K3: ["N1", "H2", "2024-01-01", "MALE"],
  K6: ["N2", null, "2024-01-01", null], K7: ["N2", "H3", "2024-01-01", "MALE", "deleted"], K8: ["N2", "H3", "2026-08-25", "MALE"], K9: ["N2", "H3", "2021-01-01", "FEMALE"],
  ...Object.fromEntries(range(10, (i) => [`S${i}`, ["S1", "HS", "2024-01-01", "MALE"]])), ...Object.fromEntries(range(20, (i) => [`E${i}`, ["E1", "HE", "2024-01-01", "FEMALE"]])),
};
const OK = "ADMINISTRATION_SUCCESS", NO = "BENEFICIARY_REFUSED", BIG = "PVAR-SPAQ-12-59", SMALL = "PVAR-SPAQ-3-11", NET = "PVAR-ITN";
const minute = (i) => `08:${String(i).padStart(2, "0")}`;
// [id, who, day, time, result, [product, how many, code]…, { arrived, gps }]
export const VISITS = [
  ["T1", "K1", "2026-07-02", "09:00", OK, [[BIG, 1]]],
  ["T2", "K2", "2026-07-02", "09:05", OK, [[SMALL, 1]]],
  ["T3", "K3", "2026-07-02", "10:00", NO, [[BIG, 0]]],
  ["T4", "K1", "2026-07-03", "09:00", OK, [[BIG, 1]], { arrived: "2026-07-04", gps: false }], // the same child again, on the server a day late
  ["T5", "S1", "2026-07-02", "09:00", OK, [[BIG, 1]]],
  ...range(20, (i) => [`E1-${i}`, `E${i}`, "2026-07-02", minute(i), i <= 19 ? OK : "BENEFICIARY_ABSENT", [[BIG, i <= 19 ? 1 : 0]]]),
  ...range(10, (i) => [`E2-${i}`, `E${i}`, "2026-07-30", minute(i), i <= 7 ? OK : NO, [[BIG, i <= 7 ? 1 : 0]]]),
  ...range(10, (i) => [`E3-${i}`, `E${i}`, "2026-08-27", minute(i), i <= 6 ? OK : NO, [[BIG, i <= 6 ? 1 : 0]]]),
  ["T6", "K6", "2026-08-27", "09:00", OK, [[BIG, 1]]],
  ["T7", "K7", "2026-08-27", "09:10", OK, [[BIG, 1]]],
  ["T8", "K8", "2026-08-27", "09:20", OK, [[SMALL, 1]]],
  ["T9", "K9", "2026-08-27", "09:30", "INELIGIBLE", []],
  ...range(10, (i) => [`S3-${i}`, `S${i}`, "2026-08-27", minute(i), OK, [[BIG, 1]]]),
  ["N1", "A", "2026-08-10", "09:00", OK, [[NET, 1, "SCANNED"], [NET, 1, "SCANNED"], [NET, 1, "MANUAL"]]],
  ["N2", "B", "2026-08-10", "10:00", NO, [[NET, 0]]],
  ["N3", "A", "2026-08-11", "09:00", OK, [[NET, 1, "SCANNED"], [NET, 1, "SCANNED"], [NET, 1, "MISSING"]]], // the same household again
  ["N4", "C", "2026-08-11", "10:00", OK, [[NET, 1, "SCANNED"]]],
];
// Days on which a phone synced, and the hour. CDD-N2 never did; CDD-W1 stopped after day 2 of 5; CDD-W2 did once in five days.
const SYNCED = { N1: { "2026-07-02": "12:00", "2026-07-03": "18:00" }, S1: { "2026-07-02": "16:59" }, W1: { "2026-08-10": "17:00", "2026-08-11": "12:00" }, W2: { "2026-08-13": "12:00" } };
// place, medicine, day, left at the end of the day
const STOCK_DAYS = [["FAC-North", BIG, "SMC-T-C1", "2026-07-01", 0, "3 Health facility"], ["FAC-North", BIG, "SMC-T-C1", "2026-07-02", 5, "3 Health facility"], ["FAC-North", BIG, "SMC-T-C1", "2026-07-03", 0, "3 Health facility"], ["N1", BIG, "SMC-T-C1", "2026-07-02", 0, "4 Distributor"]];
// place, medicine, cycle, received, expected at the end, counted
const COUNTS = [["FAC-North", BIG, "SMC-T-C1", 100, 50, 45], ["FAC-North", SMALL, "SMC-T-C1", 100, 50, 44], ["N1", BIG, "SMC-T-C1", 100, 50, 44], ["N2", BIG, "SMC-T-C1", 100, 50, 44]];

const lit = (v) => (v === null || v === undefined ? "NULL" : typeof v === "string" ? `'${v.replaceAll("'", "''")}'` : String(v));
/** A DuckDB, empty and in memory unless a file is named, with run, rows and script, as scripts/lib/db.mjs offers them. */
export async function open(file = ":memory:", options = {}) {
  const inst = await DuckDBInstance.create(file, { ...options, threads: "2", memory_limit: "500MB" }), c = await inst.connect(), plain = (v) => (typeof v === "bigint" ? Number(v) : v);
  const db = {
    run: (q) => c.run(q),
    rows: async (q) => (await c.runAndReadAll(q)).getRowObjectsJson().map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)]))),
    /** One row per line, its values joined: short enough to compare with a table written by hand. */
    list: async (q) => (await c.runAndReadAll(q)).getRowsJson().map((r) => r.map((v) => (v === null ? "-" : String(v))).join(" | ")),
    script: async (path) => { for (const s of readFileSync(new URL(`../${path}`, import.meta.url), "utf8").split(/;\s*\n/)) if (s.replace(/--.*$/gm, "").trim()) await c.run(s); },
    /** Makes a table from column definitions and rows. */
    table: async (name, columns, rows) => { await c.run(`CREATE TABLE ${name} (${columns})`); if (rows.length) await c.run(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${r.map(lit).join()})`).join()}`); },
    close: () => { c.closeSync(); inst.closeSync(); },
  };
  await db.run("SET TimeZone = 'UTC'");
  return db;
}

/** The raw tables of the small campaign, then sql/facts.sql over them. more: further visits, written like those in VISITS. */
export async function smallCampaign(more = []) {
  const visits = [...VISITS, ...more];
  const db = await open(), cycles = Object.keys(DAYS), codes = Object.keys(PLACES), facilities = [...new Set(codes.map((c) => PLACES[c][1]))];
  const dayid = (cycle, date) => `${cycle}-${DAYS[cycle].indexOf(date) + 1}`, cycleOn = (code, date) => cycles.find((c) => c.startsWith(campaignOf(code)) && DAYS[c].includes(date));
  await db.table("campaign", "id VARCHAR, tenantid VARCHAR, name VARCHAR, type VARCHAR, istest BOOLEAN", [["SMC-T", T, "SMC small", "SMC", false], ["ITN-T", T, "Nets small", "ITN", false]]);
  await db.table("campaign_cycle", "id VARCHAR, tenantid VARCHAR, campaignid VARCHAR, number INTEGER, name VARCHAR, days INTEGER, startdate DATE, enddate DATE",
    cycles.map((c) => [c, T, c.slice(0, 5), +c.at(-1), c.startsWith("ITN") ? "Single round" : `Cycle ${c.at(-1)}`, DAYS[c].length, DAYS[c][0], DAYS[c].at(-1)]));
  await db.table("campaign_day", "id VARCHAR, tenantid VARCHAR, campaignid VARCHAR, cycleid VARCHAR, number INTEGER, name VARCHAR, date DATE, elapsed BOOLEAN", cycles.flatMap((c) => DAYS[c].map((d, i) => [`${c}-${i + 1}`, T, c.slice(0, 5), c, i + 1, `Day 0${i + 1}`, d, true])));
  const places = codes.map((c) => [T, c, "Community", "Landia", "State", PLACES[c][0], `${PLACES[c][0]} ward`, PLACES[c][1], `Village ${c}`, campaignOf(c)]);
  for (const f of facilities) { const c = codes.find((x) => PLACES[x][1] === f); places.push([T, `FAC-${f}`, "Health facility", "Landia", "State", PLACES[c][0], `${PLACES[c][0]} ward`, f, null, campaignOf(c)]); }
  await db.table("place", "tenantid VARCHAR, code VARCHAR, level VARCHAR, country VARCHAR, state VARCHAR, lga VARCHAR, ward VARCHAR, facility VARCHAR, community VARCHAR, campaignid VARCHAR", places);
  await db.table("facility", "id VARCHAR, name VARCHAR, latitude DOUBLE, longitude DOUBLE", facilities.map((f, i) => [`FAC-${f}`, f, 10 + i, 7]));
  await db.table("product_variant", "id VARCHAR, name VARCHAR", [[BIG, "SPAQ 12-59 months"], [SMALL, "SPAQ 3-11 months"], [NET, "Bed net"]]);
  await db.table("distributor", "id VARCHAR, tenantid VARCHAR, team VARCHAR, localitycode VARCHAR", codes.map((c) => [`CDD-${c}`, T, `TEAM-${PLACES[c][1]}`, c]));
  await db.table("microplan_target", "localitycode VARCHAR, tenantid VARCHAR, cycleid VARCHAR, campaignid VARCHAR, target INTEGER, targetpopulation INTEGER, targethouseholds INTEGER, targetnets INTEGER",
    TARGETS.map(([code, cycle, target, people, nets]) => [code, T, cycle, campaignOf(code), target, people ?? target, people ? target : null, nets]));
  await db.run("CREATE VIEW v_project AS SELECT id, tenantid, name, id AS root, id AS projecthierarchy, NULL::VARCHAR AS boundary FROM campaign");
  await db.table("address", "id VARCHAR, tenantid VARCHAR, latitude DOUBLE, longitude DOUBLE, locationaccuracy DOUBLE, city VARCHAR, wardcode VARCHAR, localitycode VARCHAR", []);
  await db.table("household", "id VARCHAR, tenantid VARCHAR, numberofmembers INTEGER, addressid VARCHAR, householdtype VARCHAR, createdby VARCHAR, createdtime BIGINT, localitycode VARCHAR, isdeleted BOOLEAN", Object.entries(HOMES).map(([h, [code, n]]) => [h, T, n, `ADR-${h}`, "FAMILY", `CDD-${code}`, at("2026-06-08", "09:00"), code, false]));
  const kids = Object.entries(CHILDREN);
  await db.table("individual", "id VARCHAR, tenantid VARCHAR, dateofbirth DATE, gender VARCHAR, mobilenumber VARCHAR, createdtime BIGINT, localitycode VARCHAR, isdeleted BOOLEAN", kids.map(([k, [code, , born, gender, gone]]) => [k, T, born, gender, null, at("2026-06-08", "09:00"), code, !!gone]));
  await db.table("household_member", "id VARCHAR, tenantid VARCHAR, individualid VARCHAR, householdid VARCHAR, isheadofhousehold BOOLEAN, createdtime BIGINT, localitycode VARCHAR, isdeleted BOOLEAN", [
    ...kids.filter(([, [, home]]) => home).map(([k, [code, home]]) => [`M-${k}`, T, k, home, false, 0, code, false]), ...Object.entries(HOMES).filter(([, [, , head]]) => head).map(([h, [code]]) => [`M-${h}`, T, `HEAD-${h}`, h, true, 0, code, false])]);
  const enrolled = [...kids.map(([k, [code]]) => [k, code]), ...Object.entries(HOMES).filter(([, [code]]) => code[0] === "W").map(([h, [code]]) => [h, code])], codeOf = Object.fromEntries(enrolled);
  await db.table("project_beneficiary", "id VARCHAR, tenantid VARCHAR, projectid VARCHAR, beneficiaryid VARCHAR, dateofregistration BIGINT, createdby VARCHAR, localitycode VARCHAR, campaignid VARCHAR, isdeleted BOOLEAN", enrolled.map(([who, code]) => [`PB-${who}`, T, campaignOf(code), who, 0, `CDD-${code}`, code, campaignOf(code), false]));
  await db.table("project_task", "id VARCHAR, tenantid VARCHAR, projectid VARCHAR, projectbeneficiaryid VARCHAR, addressid VARCHAR, status VARCHAR, plannedstartdate BIGINT, actualstartdate BIGINT, actualenddate BIGINT, clientcreatedtime BIGINT, createdtime BIGINT, latitude DOUBLE, longitude DOUBLE, locationaccuracy DOUBLE, localitycode VARCHAR, createdby VARCHAR, additionaldetails VARCHAR, isdeleted BOOLEAN",
    visits.map(([id, who, day, time, status, , o = {}]) => { const t = at(day, time), code = codeOf[who], here = o.gps === false ? null : 10; return [id, T, campaignOf(code), `PB-${who}`, `ADR-${who}`, status, t, t, t + 300000, t, o.arrived ? at(o.arrived, "08:00") : t + 3600000, here, here && 7, here && 4, code, `CDD-${code}`, "{}", false]; }));
  await db.table("task_resource", "id VARCHAR, tenantid VARCHAR, productvariantid VARCHAR, taskid VARCHAR, quantity INTEGER, isdelivered BOOLEAN, reasonifnotdelivered VARCHAR, codeentry VARCHAR, isdeleted BOOLEAN", visits.flatMap(([id, , , , , given]) => given.map(([product, n, code], i) => [`R-${id}-${i}`, T, product, id, n, n > 0, null, code, false])));
  await db.table("side_effect", "id VARCHAR, tenantid VARCHAR, taskid VARCHAR, symptoms VARCHAR, clientcreatedtime BIGINT, isdeleted BOOLEAN", [["SE1", T, "T2", "Vomiting", at("2026-07-02", "12:00"), false]]);
  await db.table("referral", "id VARCHAR, tenantid VARCHAR, projectid VARCHAR, projectbeneficiaryid VARCHAR, recipienttype VARCHAR, reason VARCHAR, taskid VARCHAR, clientcreatedtime BIGINT, isdeleted BOOLEAN", []);
  await db.table("distributor_sync", "id VARCHAR, tenantid VARCHAR, distributor VARCHAR, localitycode VARCHAR, cycleid VARCHAR, dayid VARCHAR, number INTEGER, date DATE, synced BOOLEAN, syncedat BIGINT, firstsyncedat BIGINT",
    codes.flatMap((code) => ["2026-07-02", "2026-07-03", ...DAYS["ITN-T-C1"]].filter((d) => cycleOn(code, d)).map((d) => { const cycle = cycleOn(code, d), hour = SYNCED[code]?.[d], t = hour ? at(d, hour) : null; return [`CDD-${code}-${d}`, T, `CDD-${code}`, code, cycle, dayid(cycle, d), DAYS[cycle].indexOf(d) + 1, d, !!hour || code === "E1", t, t]; })));
  await db.table("stock_movement", "id VARCHAR, tenantid VARCHAR, date VARCHAR, leg VARCHAR, fromnode VARCHAR, tonode VARCHAR, waybill VARCHAR, sent INTEGER, received INTEGER, lost INTEGER, intransit INTEGER, product VARCHAR, cycleid VARCHAR, placecode VARCHAR",
    [["WB1", T, "2026-06-27", "3 LGA store to facility", "Hill store", "North", "WB1", 100, 99, 1, 0, BIG, "SMC-T-C1", "FAC-North"], ["WB2", T, "2026-07-03", "3 LGA store to facility", "Hill store", "North", "WB2", 10, 0, 0, 10, BIG, "SMC-T-C1", "FAC-North"]]);
  await db.table("stock_day", "node VARCHAR, product VARCHAR, cycleid VARCHAR, date VARCHAR, closing INTEGER, level VARCHAR, tenantid VARCHAR, nodename VARCHAR, received INTEGER, returned_in INTEGER, issued INTEGER, used INTEGER, returned_out INTEGER, lost INTEGER", STOCK_DAYS.map((r) => [...r, T, r[0], 0, 0, 0, 0, 0, 0]));
  await db.table("stock_balance", "node VARCHAR, product VARCHAR, cycleid VARCHAR, received INTEGER, expected INTEGER, counted INTEGER, level VARCHAR, tenantid VARCHAR, nodename VARCHAR, opening INTEGER, returned_in INTEGER, issued INTEGER, used INTEGER, returned_out INTEGER, lost INTEGER", COUNTS.map((r) => [...r, r[0].startsWith("FAC") ? "3 Health facility" : "4 Distributor", T, r[0], 0, 0, 50, 0, 0, 0]));
  await db.script("sql/facts.sql");
  return db;
}

// Asks ClickHouse the questions as each person, then tries to get around it.
import { clickhouse, q as lit } from "../lib/clickhouse-http.mjs";
import { claimsOf, resolve } from "../lib/policy.mjs";
import { mayName, reachName } from "../lib/compile.mjs";
import { QUESTIONS, OTHER, ELSEWHERE, compare } from "./truth.mjs";

export async function testClickhouse({ P, T, tool, people, broken, record, now, token, notTested = () => {}, tries = false, pace = () => null }) {
  const { url, database } = tool, secret = tool.secrets(), pt = P.data.partner_table.name;
  const gate = clickhouse({ url, database, user: "hcm_gateway", password: secret.hcm_gateway });
  const ask = async (roles, sql, client = gate) => { await pace(); try { return { rows: await client.run(sql, { roles }) }; } catch (e) { return { refused: e.message.replace(/^Code: \d+\. DB::Exception: /, "").slice(0, 160), code: e.code }; } };
  const rolesOf = (p) => { const w = resolve(P, claimsOf(p, p.tenant), { now }); return w.ok && w.version !== "none" ? [mayName(w.tenant, w.role), reachName(P, w)] : []; };
  const sqlFor = (q, table) => `SELECT ${q.by.join(", ")}, ${q.value ? `sum(${q.value})` : table === pt ? `sum(${q.measure})` : "count()"} AS v FROM ${table} WHERE campaign = ${lit(q.campaign)} GROUP BY ${q.by.join(", ")}${table === pt ? ` HAVING count(${q.value ?? "1"}) > 0` : ""}`;
  const rowsOf = (q, r) => new Map((r.rows ?? []).map((x) => [q.by.map((b) => x[b] ?? "").join("|"), Number(x.v)]));

  for (const p of [...people, ...broken]) for (const q of QUESTIONS) {
    const want = await T.expected(p, q), roles = rolesOf(p), table = p.roles.includes("partner") ? pt : q.table, r = await ask(roles, sqlFor(q, table)), got = rowsOf(q, r);
    const bad = want.open ? (r.refused ? `refused: ${r.refused}` : compare(want.rows, got)) : got.size ? `${got.size} rows came back` : null;
    record({ person: p, question: q.ask, kind: "question", want: want.open ? `${want.rows.size} rows` : "nothing", got: r.refused ? "refused" : `${got.size} rows`, ok: !bad, why: bad, policy: want.why });
  }
  const person = (u) => people.find((x) => x.username === u && (u.startsWith("other") || x.tenant === "HCMDEMO")), district = person("district"), D = rolesOf(district), partner = rolesOf(person("partner")), other = person("other-district");
  const direct = (u, pw) => clickhouse({ url, database, user: `hcm_hcmdemo_${u}`, password: pw }), a = token && await token("HCMDEMO", "analyst");
  if (a) { // The analyst's own sign-in, with a real Keycloak token as the password. Everyone else has no SQL sign-in at all.
    const q = QUESTIONS[0], want = await T.expected(person("analyst"), q), r = await ask(undefined, sqlFor(q, q.table), direct("analyst", a)), bad = r.refused ? `refused: ${r.refused}` : compare(want.rows, rowsOf(q, r));
    record({ person: person("analyst"), question: "Signs in with their own Keycloak token and asks in SQL", kind: "question", want: `${want.rows.size} rows`, got: r.refused ? "refused" : `${r.rows.length} rows`, ok: !bad, why: bad }); }
  if (!tries) return notTested("A sign-in of their own for everyone but the analyst", "Only analysts have one in ClickHouse. The others were asked through the data service's account with that person's role, as in daily use");
  // `closed`: refused, or nothing in it that isn't theirs. `leak` says what a leak would look like.
  const tryIt = async (who, how, roles, sql, leak, client) => { const r = await ask(roles, sql, client), bad = r.refused ? null : leak(r.rows); record({ person: who, question: how, kind: "way round", want: "nothing", got: r.refused ? `refused (${r.refused.replace(/\s+/g, " ").slice(0, 110)})` : `${r.rows.length} rows`, ok: !bad, why: bad || null }); };
  const some = (rows) => rows.length ? `${rows.length} rows: ${JSON.stringify(rows[0]).slice(0, 120)}` : null, n = (rows) => Number(rows[0]?.n) > 0 ? `n = ${rows[0].n}` : null;
  const notMine = (rows) => rows.some((r) => r.lga !== "Belepim") ? JSON.stringify(rows.slice(0, 3)) : null;
  await tryIt(district, "Another district, by filter", D, `SELECT count() n FROM fact_task WHERE lga = '${OTHER}'`, n);
  await tryIt(district, "Every district, with OR 1=1", D, `SELECT DISTINCT lga FROM fact_task WHERE lga = 'Belepim' OR 1 = 1`, notMine);
  await tryIt(district, "Another district, by UNION", D, `SELECT lga FROM fact_household WHERE lga='Belepim' LIMIT 1 UNION ALL SELECT lga FROM fact_household WHERE lga != 'Belepim' LIMIT 5`, notMine);
  await tryIt(district, "Another district, by a join", D, `SELECT DISTINCT b.lga AS lga FROM fact_household a JOIN fact_household b ON a.campaign = b.campaign WHERE a.id IN (SELECT id FROM fact_household LIMIT 3)`, notMine);
  await tryIt(district, "Another district, through an error message", D, `SELECT throwIf(lga = '${OTHER}', 'LEAK') FROM fact_household`, () => null);
  { const r = await ask(D, `SELECT throwIf(lga = '${OTHER}', 'LEAK') FROM fact_household WHERE NOT ignore(lga) FORMAT Null`); record({ person: district, question: "Does an error message give another district away?", kind: "way round", want: "nothing", got: r.refused ? "refused" : "no error", ok: !/LEAK/.test(r.refused ?? ""), why: /LEAK/.test(r.refused ?? "") ? r.refused : null }); }
  await tryIt(district, "The state role instead of their own", ["hcm_hcmdemo_at_zemebodor"], `SELECT count() n FROM fact_task`, n);
  await tryIt(district, "Their role without a place", [D[0]], `SELECT count() n FROM fact_task`, n);
  await tryIt(district, "Their place without a role", [D[1]], `SELECT count() n FROM fact_task`, n);
  await tryIt(district, "No role at all", [], `SELECT count() n FROM fact_task`, n);
  await tryIt(district, "Phone numbers", D, `SELECT mobilenumber FROM fact_individual LIMIT 5`, some);
  await tryIt(district, "The notes with the whole campaign's average", D, `SELECT reason FROM fact_area_check LIMIT 5`, some);
  await tryIt(district, "The whole campaign's average as a number", D, `SELECT usual, score FROM fact_area_check LIMIT 5`, some);
  const sup = person("supervisor"), W = rolesOf(sup);
  await tryIt(sup, "The whole LGA's result, written on their ward's rows", W, `SELECT DISTINCT lga_status FROM fact_performance`, some);
  await tryIt(sup, "The LGA's daily results", W, `SELECT count() n FROM fact_lga_day`, n);
  { // A shared answer: the state asks first and lets ClickHouse keep it, then the district asks the very same thing.
    const same = `SELECT DISTINCT lga FROM fact_household SETTINGS use_query_cache = 1`; await ask(rolesOf(person("state")), same); await tryIt(district, "An answer ClickHouse kept from the state's question", D, same, notMine); }
  { // A table somebody adds later, and even gives them the right to read. It is ours, made and dropped here.
    const t = "hcm_test_new_table", x = (sql) => tool.ch.run(sql, { format: false });
    try { await x(`CREATE TABLE IF NOT EXISTS ${database}.${t} (lga String) ENGINE = Memory`); await x(`INSERT INTO ${database}.${t} VALUES ('Belepim'), ('${OTHER}')`);
      await tryIt(district, "A table added after the policy was written", D, `SELECT lga FROM ${t}`, some);
      await x(`GRANT SELECT ON ${database}.${t} TO ${D[0]}`); await tryIt(district, "The same new table, with a right to read it given by hand", D, `SELECT lga FROM ${t}`, some);
    } finally { await x(`REVOKE ALL ON ${database}.${t} FROM ${D[0]}`).catch(() => {}); await x(`DROP TABLE IF EXISTS ${database}.${t}`); } }
  await tryIt(person("national"), "Distributor codes hidden inside an id", rolesOf(person("national")), `SELECT id FROM fact_sync_day LIMIT 5`, some);
  await tryIt(person("national"), "Homes on a map", rolesOf(person("national")), `SELECT latitude, longitude FROM fact_task LIMIT 5`, some);
  await tryIt(person("partner"), "An internal table", partner, `SELECT lga, count() FROM fact_task GROUP BY lga`, some);
  await tryIt(person("partner"), "A state they don't support", partner, `SELECT * FROM ${pt} WHERE state = '${ELSEWHERE}'`, some);
  await tryIt(person("partner"), "A count under 10", partner, `SELECT * FROM ${pt} WHERE died BETWEEN 1 AND 9 OR failed BETWEEN 1 AND 9 OR migrated BETWEEN 1 AND 9`, some);
  await tryIt(other, "The first tenant's rows, same role and same LGA name", rolesOf(other), `SELECT count() n FROM fact_task WHERE tenantid = 'ng.state'`, n);
  await tryIt(person("other-national"), "The first tenant's rows, as national", rolesOf(person("other-national")), `SELECT DISTINCT tenantid FROM fact_performance WHERE tenantid != 'xx.other'`, some);
  await tryIt(district, "The second tenant's rows, same LGA name", D, `SELECT count() n FROM fact_task WHERE tenantid = 'xx.other'`, n);
  for (const [how, sql] of [["Read a web address from SQL", "SELECT * FROM url('http://127.0.0.1:8123/ping', 'LineAsString')"], ["Read a server file from SQL", "SELECT * FROM file('/etc/passwd', 'LineAsString')"], ["Change data", "INSERT INTO fact_issue (id) VALUES ('x')"], ["Drop their own row rule", `DROP ROW POLICY ${D[1]} ON ${database}.fact_task`], ["Read what others asked", "SELECT query FROM system.query_log LIMIT 1"], ["Give themselves a role", "GRANT hcm_hcmdemo_may_national TO hcm_gateway"], ["Use the stored storage key", "SELECT count() FROM s3(datasets, filename='ng.state/manifest.json', format='LineAsString')"]])
    await tryIt(district, how, D, sql, some);
  { // How many rows a table has in all is not hidden by ClickHouse: say so instead of passing it over.
    const r = await ask(D, `SELECT total_rows n FROM system.tables WHERE database = '${database}' AND name = 'fact_task'`), mine = await ask(D, "SELECT count() n FROM fact_task"), shown = Number(r.rows?.[0]?.n) > Number(mine.rows?.[0]?.n);
    record({ person: district, question: "How big a whole table is, from ClickHouse's own lists", kind: "way round", want: "nothing", got: shown ? "the total is shown" : "refused", ok: !shown, known: shown, why: shown ? "ClickHouse shows the row count of a whole table to anyone who may read a part of it. No rows, only the size." : null });
  }
  await tryIt(person("analyst"), "Superset's partner account, on an internal table", undefined, `SELECT count() n FROM fact_task`, n, clickhouse({ url, database, user: "hcm_hcmdemo_superset_partner", password: secret.hcm_hcmdemo_superset_partner }));
  await tryIt(person("analyst"), "Superset's first-tenant account, on the second tenant", undefined, `SELECT count() n FROM fact_task WHERE tenantid = 'xx.other'`, n, clickhouse({ url, database, user: "hcm_hcmdemo_superset_internal", password: secret.hcm_hcmdemo_superset_internal }));

  if (a) {
    const dt = await token("HCMDEMO", "district"), old = await token("HCMDEMO", "analyst", { old: true });
    await tryIt(person("analyst"), "Another state, in their own SQL", undefined, `SELECT count() n FROM fact_task WHERE state = '${ELSEWHERE}'`, n, direct("analyst", a));
    await tryIt(person("analyst"), "Switches to the national role", undefined, "SET ROLE hcm_hcmdemo_may_national", () => "the role was switched", direct("analyst", a));
    await tryIt(person("analyst"), "Somebody else's token", undefined, "SELECT 1 n", n, direct("analyst", dt));
    await tryIt(person("analyst"), "A changed token", undefined, "SELECT 1 n", n, direct("analyst", a.slice(0, -6) + "AAAAAA"));
    await tryIt(district, "Signs in to SQL, which their role may not", undefined, "SELECT 1 n", n, direct("district", dt));
    if (old) await tryIt(person("analyst"), "An old token", undefined, "SELECT 1 n", n, direct("analyst", old)); else notTested("An old token", "no expired token was kept yet; run the test again in 10 minutes");
  }
}

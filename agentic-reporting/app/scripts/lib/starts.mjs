// When the campaign started in each community and cycle, and why a place has no records. The made-up logins and moved dates are only for the
// 14 communities that already had no records in SMC cycle 3; everyone else logged in on the first day. Adds columns, changes none.
import { STATES, placeState } from "../../catalogue/place-state.mjs";
export const AS_OF = "2026-09-01"; // the date the reports are read at
const SILENT = "Fliezu Primary Health Centre", MOVED = { [`${SILENT}/Tovidor`]: "2026-09-05", [`${SILENT}/Mavunalla`]: "2026-09-05" };
export async function addStarts(db) {
  const rows = await db.rows("SELECT s.distributor, s.cycleid, s.cycle, s.facility, s.community, coalesce(s.records, 0)::INTEGER AS records, c.startdate::VARCHAR AS start FROM fact_sync_cycle s JOIN campaign_cycle c ON c.id = s.cycleid ORDER BY 1, 2");
  const lit = (x) => (x === null ? "NULL" : `'${String(x).replaceAll("'", "''")}'`);
  const values = rows.map((r) => {
    const none = r.records === 0 && r.cycle === "Cycle 3" && r.facility === SILENT, start = r.start.slice(0, 10), p = { records: r.records, startDate: start, movedTo: none ? (MOVED[`${r.facility}/${r.community}`] ?? null) : null, firstLogin: none ? null : start, loginsKnown: true };
    return `(${[lit(r.distributor), lit(r.cycleid), lit(p.startDate), lit(p.movedTo), lit(p.firstLogin), "true", lit(placeState(p, AS_OF).label)].join()})`;
  });
  await db.run("CREATE TEMP TABLE p_start (distributor VARCHAR, cycleid VARCHAR, start_date VARCHAR, start_moved_to VARCHAR, first_login VARCHAR, logins_known BOOLEAN, place_state VARCHAR)");
  for (let i = 0; i < values.length; i += 500) await db.run(`INSERT INTO p_start VALUES ${values.slice(i, i + 500).join()}`);
  await db.run("CREATE OR REPLACE TABLE fact_sync_cycle AS SELECT s.*, p.start_date, p.start_moved_to, p.first_login, p.logins_known, p.place_state FROM fact_sync_cycle s LEFT JOIN p_start p USING (distributor, cycleid) ORDER BY s.id");
  // Unknown stays in: a missing login must never make a result look better.
  await db.run(`CREATE OR REPLACE TABLE fact_performance AS SELECT f.*, CASE WHEN c.out THEN 0 ELSE f.target END AS target_where_started, CASE WHEN c.out THEN 0 ELSE f.cov_treated END AS treated_where_started
    FROM fact_performance f LEFT JOIN (SELECT facility, community, cycleid, place_state IN (${[STATES.postponed, STATES.waiting, STATES.later].map(lit).join()}) AS out FROM fact_sync_cycle) c ON c.facility = f.facility AND c.community = f.community AND c.cycleid = f.cycleid ORDER BY f.id`);
}

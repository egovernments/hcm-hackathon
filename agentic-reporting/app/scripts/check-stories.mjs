// Asserts that every planted story in docs/data/DEFINITIONS.md can be found from the reporting tables, and that places without a
// story are not flagged. Runs inside build-data.mjs, or on its own: node scripts/check-stories.mjs [file]
import { app, open } from "./lib/db.mjs";
import { analyse } from "./lib/procedure.mjs";
import { stories as S } from "./lib/geography.mjs";

export async function check(db) {
  const one = async (q) => Object.values((await db.rows(q))[0] ?? { x: null })[0];
  const list = async (q) => (await db.rows(q)).map((r) => Object.values(r)[0]);
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  let bad = 0;
  const t = (name, ok, seen) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`); };
  const F = (k) => `'${S[k].facility}'`, c3 = "campaign = 'SMC 2026' AND cycle = 'Cycle 3'";
  const cov = "round(sum(treated) * 1.0 / sum(target), 3)::DOUBLE";

  // 1. An area badly behind
  const lgas = await db.rows(`SELECT lga, ${cov} AS c FROM fact_performance WHERE ${c3} GROUP BY 1 ORDER BY 2`);
  t("behind: lowest LGA in cycle 3, the only one under 70%", lgas[0].lga === S.behind.lga && lgas[1].c >= 0.7, lgas.slice(0, 3));
  const trend = await list(`SELECT ${cov} FROM fact_performance WHERE lga = '${S.behind.lga}' GROUP BY cycle ORDER BY cycle`);
  t("behind: getting worse each cycle", trend[0] > trend[1] && trend[1] > trend[2], trend);
  // 2. A refusal cluster, and the gaps board flags exactly the planted wards
  const flagged = await list("SELECT id FROM fact_area_check WHERE flagged = 1");
  const wards = await list(`SELECT DISTINCT ward FROM place WHERE lga = '${S.behind.lga}' AND ward IS NOT NULL`);
  const want = [...wards.map((w) => `SMC 2026/${w}/Households not visited`), `SMC 2026/${S.refusal.ward}/Visits refused`, `SMC 2026/${S.refusal.ward}/Visits without success`,
    // the stock-out is big enough to show in its whole ward
    `SMC 2026/${await one(`SELECT ward FROM place WHERE facility = ${F("stockout")}`)}/Visits without success`];
  t("gaps board flags the planted wards and no others", same(flagged, want), flagged.map((x) => x.replace("SMC 2026/", "")));
  // 3. A facility out of stock
  const out = await db.rows("SELECT facility, product, count(DISTINCT date)::INTEGER AS days FROM fact_stock_day WHERE stocked_out = 1 GROUP BY 1, 2");
  t("stock-out: one facility, one product", out.length === 1 && out[0].facility === S.stockout.facility && out[0].product.startsWith("SPAQ 2"), out);
  t("stock-out: visits lost for want of stock are all there", same(await list("SELECT DISTINCT facility FROM fact_task WHERE outcome = 'No stock'"), [S.stockout.facility]), await one("SELECT count(*) FROM fact_task WHERE outcome = 'No stock'"));
  // 4. Stock that doesn't add up
  const off = await db.rows("SELECT stock_place, expected::INTEGER AS expected, counted::INTEGER AS counted FROM fact_stock_balance WHERE stock_check = 'Does not add up'");
  t("stock: exactly one place does not add up", off.length === 1 && off[0].stock_place === S.reconcile.facility, off);
  // 5. Syncing
  t("sync: the team that stopped, and only it", same(await list("SELECT DISTINCT team FROM fact_sync_cycle WHERE sync_status = 'Stopped syncing'"), [S.team.team]), S.team.team);
  const silent = await list(`SELECT distributor FROM distributor_sync JOIN place p ON p.code = localitycode WHERE p.facility = ${F("silent")} GROUP BY 1`);
  t("sync: never synced", same(await list("SELECT distributor FROM fact_sync_cycle WHERE sync_status = 'Never synced'"), [...silent, ...S.neverSynced.distributors]), [...silent, ...S.neverSynced.distributors]);
  // 6. Over 100%, 7. duplicates
  const over = await db.rows("SELECT facility, round(min(coverage), 2)::DOUBLE AS lowest FROM fact_facility_cycle WHERE coverage > 1.05 GROUP BY 1");
  t("over 105%: one facility", over.length === 1 && over[0].facility === S.over.facility, over);
  const dup = await db.rows("SELECT facility, date::VARCHAR AS date, sum(duplicates)::INTEGER AS n FROM fact_performance GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 2");
  t("duplicates: one burst, far above any other facility and day", dup[0].facility === S.duplicates.facility && dup[0].n >= 50 && dup[1].n <= 8, dup);
  // 8. The status sheets
  const status = async (s) => list(`SELECT facility FROM fact_facility_cycle WHERE ${c3} AND performance_status = '${s}'`);
  t("not reported", same(await status("Not reported"), [S.silent.facility]), await status("Not reported"));
  t("low activity", same(await status("Low activity"), [S.lowactivity.facility]), await status("Low activity"));
  t("no target", same(await status("No target"), [S.notarget.facility]), await status("No target"));
  const low = await db.rows("SELECT DISTINCT facility, lga FROM fact_facility_cycle WHERE performance_status = 'Low'");
  const explained = new Set([S.stockout.facility, S.team.facility, ...(await list(`SELECT DISTINCT facility FROM place p JOIN distributor d ON d.localitycode = p.code WHERE d.id IN ('${S.neverSynced.distributors.join("','")}')`)), ...(await list(`SELECT DISTINCT facility FROM place WHERE ward = '${S.refusal.ward}' AND facility IS NOT NULL`))]);
  t("low: only places with a story", low.every((f) => f.lga === S.behind.lga || explained.has(f.facility)), low.map((f) => f.facility));
  for (const s of ["Low", "Moderate", "High"]) { const n = (await status(s)).length; t(`${s}: some facilities in cycle 3`, n >= 5, n); }
  // 9. Net codes
  const codes = await db.rows("SELECT facility, round(avg(CASE WHEN codeentry = 'SCANNED' THEN 0 ELSE 1 END), 2)::DOUBLE AS n FROM fact_resource WHERE codeentry IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 2");
  t("net codes: one facility not scanning", codes[0].facility === S.nocodes.facility && codes[0].n > 0.6 && codes[1].n < 0.2, codes);

  // 10. Procedure checks: each planted team is found for its own reason, and nobody else is
  const P = S.procedure, look = S.lookalikes;
  const teams = async (check, level) => list(`SELECT DISTINCT team FROM fact_procedure_finding WHERE procedure_check = '${check}' AND level = '${level}'`);
  for (const [check, level, want] of [["Too fast", "Not possible live", [P.rushed, P.batch]], ["Entered in a batch", "Not possible live", [P.batch]], ["Same place", "Not possible live", [P.batch]], ["Possible shared handover point", "Worth checking", [P.common]],
    ["No location", "Worth checking", [P.gpsoff]], ["Outside working hours", "Worth checking", [P.batch, P.afterhours]]]) { const got = await teams(check, level); t(`${check}: only the planted teams`, same(got, want), got); }
  t("every distributor of a planted team is found", (await one(`SELECT count(*) FROM distributor d WHERE team IN ('${Object.values(P).join("','")}') AND NOT EXISTS (SELECT 1 FROM fact_procedure_finding f WHERE f.distributor = d.id AND f.level <> 'Note only' AND f.procedure_check <> 'Same place')`)) === 0, "all");
  const codes10 = (a) => `('${a.join("','")}')`;
  t("a camp is a note at most", (await one(`SELECT count(*) FROM fact_procedure_finding WHERE distributor IN ${codes10(look.nomadicCamps)} AND procedure_check <> 'Too fast' AND level <> 'Note only'`)) === 0, await db.rows(`SELECT level, count(*)::INTEGER AS n FROM fact_procedure_finding WHERE distributor IN ${codes10(look.nomadicCamps)} AND procedure_check <> 'Too fast' GROUP BY 1`));
  const family = await one(`SELECT max(near_5 + 1)::INTEGER FROM fact_task WHERE distributor IN ${codes10(look.bigFamilies)}`);
  t("a family of seven children is seen, and not flagged", family >= 7 && (await one(`SELECT count(*) FROM fact_procedure_finding f WHERE distributor IN ${codes10(look.bigFamilies)} AND procedure_check IN ('Same place', 'Possible shared handover point')`)) === 0, family);
  t("a distributor who synced only on the last day is not flagged", (await one(`SELECT count(*) FROM fact_procedure_finding WHERE distributor = '${look.syncedLate}' AND cycle = 'Cycle 3' AND procedure_check <> 'Too fast'`)) === 0 && (await one(`SELECT days_synced FROM fact_sync_cycle WHERE distributor = '${look.syncedLate}' AND cycle = 'Cycle 3'`)) === 1, look.syncedLate);
  t("synced at night, captured in hours: not flagged", (await one("SELECT count(*) FROM fact_task WHERE hour(epoch_ms(createdtime)) >= 18 AND capture_hours = 'In working hours'")) > 1000, "over 1,000 such records");
  t("a few missing locations: normal, not flagged", (await one("SELECT count(*) FROM fact_procedure_worker WHERE no_location > 0 AND level = 'Nothing to check'")) > 100, "over 100 such distributors");
  const shape = (await db.rows("SELECT median(records)::DOUBLE AS records, median(max_in_minute)::DOUBLE AS per_minute, round(avg(CASE WHEN fast_times > 0 THEN 1 ELSE 0 END), 2)::DOUBLE AS with_fast_minute FROM fact_procedure_worker"))[0];
  t("shaped like a real report: about 64 records, 2 a minute, one in five with a fast minute", shape.records > 55 && shape.records < 75 && shape.per_minute === 2 && shape.with_fast_minute > 0.15 && shape.with_fast_minute < 0.25, shape);
  t("percentage = most points within 5 m / records with a location, on every row", (await one("SELECT count(*) FROM fact_procedure_worker WHERE abs(percent_5 - 100.0 * max_points_5 / with_location) > 0.051")) === 0, "all rows");
  t("times listed = number of fast minutes, on every row", (await one("SELECT count(*) FROM fact_procedure_worker WHERE coalesce(len(string_split(fast_at, ', ')), 0) <> fast_times")) === 0, "all rows");
  // By hand: five records on a line at 0, 4, 8, 12 and 30 m, a minute and a half apart
  const line = [0, 4, 8, 12, 30].map((m, i) => ({ id: `h${i}`, distributor: "X", cycleid: "C", campaignid: "K", dayid: "D", t: 36e6 + i * 90e3, lat: 11 + m / 111194.93, lon: 7, accuracy: 4, household: `H${i}` }));
  const hand = analyse(line, { limits: { fast_window_seconds: 60, fast_check: 3, fast_check_times: 2, fast_impossible: 4, spot_over: 3, spot_minutes: 15, spot_share: 0.5, min_records: 10, common_point_days: 3, no_location_share: 0.2, outside_hours_share: 0.2 }, radii: [{ metres: 5, used_for_flags: true }, { metres: 10 }], hours: [{ campaignid: "K", starts_at: 7, ends_at: 17, utc_offset_hours: 0 }] });
  const near = (k) => hand.records.map((r) => r[k]).join(" ");
  t("by hand: others within 5 m", near("near_5") === "1 2 2 1 0" && near("near_5_anyone") === "1 2 2 1 0", near("near_5"));
  t("by hand: others within 10 m", near("near_10") === "2 3 3 2 0" && near("near_10_anyone") === "2 3 3 2 0", near("near_10"));
  t("by hand: most points within 5 m and 10 m", hand.workers[0].max_points_5 === 3 && hand.workers[0].max_points_10 === 4, [hand.workers[0].max_points_5, hand.workers[0].max_points_10]);
  const quick = analyse([0, 20, 40, 59, 119.5].map((x, i) => ({ ...line[i], t: 36e6 + x * 1000 })), { limits: { fast_window_seconds: 60, fast_check: 3, fast_check_times: 2, fast_impossible: 4, spot_over: 3, spot_minutes: 15, spot_share: 0.5, min_records: 10, common_point_days: 3, no_location_share: 0.2, outside_hours_share: 0.2 }, radii: [{ metres: 5, used_for_flags: true }], hours: [{ campaignid: "K", starts_at: 7, ends_at: 17, utc_offset_hours: 0 }] }).workers[0];
  t("by hand: four records in 59 seconds, once", quick.max_in_minute === 4 && quick.fast_times === 1 && quick.level === "Not possible live", [quick.max_in_minute, quick.fast_at]);

  const pace = (...secs) => { const r = analyse(secs.map((x, i) => ({ ...line[0], id: `p${i}`, lat: 11 + i / 100, t: 36e6 + x * 1000 })), { limits: { fast_window_seconds: 60, fast_check: 3, fast_check_times: 2, fast_impossible: 4, spot_over: 3, spot_minutes: 15, spot_share: 0.5, min_records: 10, common_point_days: 3, no_location_share: 0.2, outside_hours_share: 0.2 }, radii: [{ metres: 5, used_for_flags: true }], hours: [{ campaignid: "K", starts_at: 7, ends_at: 17, utc_offset_hours: 0 }] }); return [r.workers[0].level, r.workers[0].fast_times, r.findings.length].join(); };
  t("by hand: three in a minute once is counted, not flagged", pace(0, 20, 40, 500) === "Nothing to check,1,0", pace(0, 20, 40, 500));
  t("by hand: three in a minute twice is worth checking", pace(0, 20, 40, 500, 520, 540) === "Worth checking,2,1", pace(0, 20, 40, 500, 520, 540));
  t("by hand: four in a minute once is always flagged", pace(0, 15, 30, 45) === "Not possible live,1,1", pace(0, 15, 30, 45));
  const lim = Object.fromEntries((await db.rows("SELECT key, value FROM procedure_setting")).map((r) => [r.key, r.value]));
  t("speed flags follow the two limits, on every round", (await one(`SELECT count(*) FROM fact_procedure_worker w WHERE (max_in_minute >= ${lim.fast_impossible} OR (max_in_minute >= ${lim.fast_check} AND fast_times >= ${lim.fast_check_times})) <> EXISTS (SELECT 1 FROM fact_procedure_finding f WHERE f.distributor = w.distributor AND f.cycle = w.cycle AND f.procedure_check = 'Too fast')`)) === 0, "every round");
  const only3 = await one("SELECT count(DISTINCT distributor || cycle) FROM fact_procedure_finding WHERE procedure_check = 'Too fast' AND level = 'Worth checking'"), once = await one("SELECT count(*) FROM fact_procedure_worker WHERE fast_times = 1 AND max_in_minute = 3"), rounds = await one("SELECT count(*) FROM fact_procedure_worker");
  t("three in a minute: flagged in few rounds", only3 / rounds < 0.1, `${only3} of ${rounds} rounds flagged for it; ${once} more had it once`);

  // 10a. Anomalies inside the progress reports
  for (const x of ["worker", "day"]) t(`worth checking = at least one of the four reasons, on every ${x} row`, (await one(`SELECT count(*) FROM fact_procedure_${x} WHERE (level_number >= 2) <> (too_fast OR one_spot OR location_missing OR outside_working_hours)`)) === 0, "every row");
  t("reasons agree with the findings", (await one("SELECT count(*) FROM fact_procedure_worker w WHERE too_fast <> EXISTS (SELECT 1 FROM fact_procedure_finding f WHERE f.distributor = w.distributor AND f.cycle = w.cycle AND f.procedure_check = 'Too fast' AND f.level <> 'Note only') OR location_missing <> EXISTS (SELECT 1 FROM fact_procedure_finding f WHERE f.distributor = w.distributor AND f.cycle = w.cycle AND f.procedure_check = 'No location' AND f.level <> 'Note only')")) === 0, "every round");
  t("each facility's share, counted again by hand", (await one("SELECT count(*) FROM fact_facility_cycle f WHERE coalesce(round(check_share, 9), -1) <> coalesce((SELECT round(avg((w.level_number >= 2)::INT), 9) FROM fact_procedure_worker w WHERE w.facility = f.facility AND w.cycleid = f.cycleid), -1) OR coalesce(round(check_share_campaign, 9), -1) <> coalesce((SELECT round(avg((w.level_number >= 2)::INT), 9) FROM fact_procedure_worker w WHERE w.facility = f.facility AND w.campaignid = f.campaignid), -1)")) === 0, await db.rows("SELECT check_share_band, count(*)::INTEGER AS n FROM fact_facility_cycle GROUP BY 1 ORDER BY 1"));

  // 10c. Why a place has no records (catalogue/place-state.mjs), and coverage where the campaign has started
  const states = Object.fromEntries((await db.rows("SELECT place_state, count(*)::INTEGER AS n FROM fact_sync_cycle GROUP BY 1")).map((r) => [r.place_state, r.n]));
  t("places without records: 6 started with no data, 6 not started, 2 postponed, none unexplained", states["Started, no data synced yet"] === 6 && states["Not started yet, as far as we can tell"] === 6 && states.Postponed === 2 && Object.keys(states).length === 4, states);
  t("a phone that synced had logged in first", (await one("SELECT count(*) FROM fact_sync_day s JOIN fact_sync_cycle c ON c.distributor = s.distributor AND c.cycleid = s.cycleid WHERE (s.synced OR s.records > 0) AND (c.first_login IS NULL OR c.first_login > s.date::VARCHAR)")) === 0, "every sync");
  t("where started: only targets of places not started are left out, and no treatment is", (await one("SELECT count(*) FROM fact_performance p JOIN fact_sync_cycle c ON c.facility = p.facility AND c.community = p.community AND c.cycleid = p.cycleid WHERE p.target_where_started IS DISTINCT FROM CASE WHEN c.place_state IN ('Postponed', 'Not started yet, as far as we can tell', 'Starts later') THEN 0 ELSE p.target END OR p.treated_where_started <> p.cov_treated")) === 0, await db.rows("SELECT coalesce(cycle, 'All') AS cyc, sum(target)::INTEGER AS target, sum(target_where_started)::INTEGER AS started, sum(cov_treated)::INTEGER AS treated, round(100.0 * sum(cov_treated) / sum(target), 2) AS overall, round(100.0 * sum(treated_where_started) / sum(target_where_started), 2) AS where_started FROM fact_performance WHERE campaign = 'SMC 2026' GROUP BY ROLLUP (cycle) ORDER BY 1"));

  t("a day's target is the cycle's whole target / its days", (await one("SELECT count(*) FROM fact_performance p JOIN campaign_cycle c ON c.id = p.cycleid WHERE abs(p.target - p.target_whole * 1.0 / c.days) > 0.001 OR abs(p.target_nets - p.target_nets_whole * 1.0 / c.days) > 0.001")) === 0, "every community and day");
  // 10d. The made-up earlier campaign
  const past = await db.rows("SELECT n.lga, o.whole::INTEGER AS target_2025, n.whole::INTEGER AS target_2026, o.days::INTEGER AS days_2025, o.users::INTEGER AS users_2025, (SELECT count(*)::INTEGER FROM fact_sync_cycle s WHERE s.lga = n.lga) AS users_2026, round(100.0 * o.d3 / o.whole, 1) AS day3_2025, round(100.0 * n.d3 / n.whole, 1) AS day3_2026, round(100.0 * o.done / o.whole, 1) AS end_2025, round(100.0 * n.done / n.whole, 1) AS end_2026 FROM (SELECT lga, sum(target_nets) AS whole, sum(cov_nets) AS done, sum(cov_nets) FILTER (daynumber <= 3) AS d3 FROM fact_performance WHERE campaign = 'Bed nets 2026' GROUP BY 1) n JOIN (SELECT lga, sum(target_nets) AS whole, sum(nets) AS done, sum(nets) FILTER (daynumber <= 3) AS d3, max(planned_days) AS days, sum(field_users_planned) FILTER (daynumber = 1) AS users FROM fact_past_day GROUP BY 1) o USING (lga) ORDER BY 1");
  const better = past.filter((x) => x.end_2026 > x.end_2025).length, odd = (f) => past.filter(f).map((x) => x.lga).join();
  t("2025: five districts, neither all better nor all worse, one other target, one other length", past.length === 5 && better > 0 && better < 5 && odd((x) => x.target_2025 !== x.target_2026) === "Quoirno" && odd((x) => x.days_2025 !== 10) === "Tovaranda" && odd((x) => x.users_2025 !== x.users_2026) === "Tovaranda", past);
  t("2025: days add up to the whole, and nothing else holds it", (await one("SELECT count(*) FROM (SELECT community_campaign FROM fact_past_day GROUP BY 1 HAVING abs(sum(target_nets) - max(target_nets_whole)) > 0.001 OR max(abs(target_nets - target_nets_whole / planned_days)) > 0.001 OR sum(nets) <> max(nets_to_date))")) === 0 && (await one("SELECT count(*) FROM fact_performance WHERE year(date) <> 2026")) === 0, "every community");

  // 10b. Coverage: a facility without a target is in neither half of a percentage
  const raw = `WITH g AS (SELECT p.lga, p.facility, m.cycleid, sum(m.target) AS target FROM microplan_target m JOIN place p ON p.code = m.localitycode WHERE m.cycleid LIKE 'SMC%' GROUP BY ALL),
    d AS (SELECT p.facility, 'SMC-2026-C' || right(json_extract_string(t.additionaldetails, '$.cycleIndex'), 1) AS cycleid, count(*) AS treated FROM project_task t JOIN fact_task x ON x.id = t.id JOIN place p ON p.code = x.localitycode WHERE t.status = 'ADMINISTRATION_SUCCESS' AND t.projectid LIKE 'SMC%' GROUP BY ALL)
    SELECT g.lga, sum(CASE WHEN g.target > 0 THEN d.treated END)::INTEGER AS inside, sum(g.target)::INTEGER AS target, coalesce(sum(CASE WHEN g.target IS NULL THEN d.treated END), 0)::INTEGER AS outside FROM g LEFT JOIN d USING (facility, cycleid) GROUP BY 1 ORDER BY 1`;
  const byHand = await db.rows(raw), stored = await db.rows("SELECT lga, sum(cov_treated)::INTEGER AS inside, sum(target)::INTEGER AS target, sum(treated_without_target)::INTEGER AS outside FROM fact_performance WHERE campaign_type = 'SMC' GROUP BY 1 ORDER BY 1");
  t("coverage counts only facilities with a target, in every LGA", JSON.stringify(byHand) === JSON.stringify(stored), "all");
  const noT = byHand.filter((r) => r.outside > 0);
  t("treated where there is no target: only the planted facility's LGA", noT.length === 1 && Math.abs(noT[0].inside / noT[0].target - 0.881) < 0.001, noT);
  t("the two parts add up to everything", (await one("SELECT count(*) FROM fact_performance WHERE coalesce(treated, 0) <> cov_treated + treated_without_target OR coalesce(records, 0) <> cov_records + records_without_target OR coalesce(nets, 0) <> cov_nets + nets_without_target")) === 0, "every row");
  t("that LGA is Moderate, not High", (await list(`SELECT DISTINCT lga_status FROM fact_performance WHERE lga = '${noT[0]?.lga}'`)).join() === "Moderate", noT[0]?.lga);

  // 10c. Notes for people who see one area only: rebuilt here from the area's own figures, so the campaign's can't be in them
  t("area notes hold only the area's own figures", (await one("SELECT count(*) FROM fact_area_check WHERE reason_own IS DISTINCT FROM (CASE WHEN lga IS NOT NULL THEN round(share * 100)::INTEGER || '% (' || bad::BIGINT || ' of ' || n || ')' END)")) === 0, "all rows");
  t("issue notes: the compared ones match their area note, none quotes the campaign", (await one(`SELECT count(*) FROM fact_issue i WHERE finding_own ILIKE '%campaign:%' OR finding_own IS NULL OR (finding ILIKE '%campaign:%' AND NOT EXISTS (SELECT 1 FROM fact_area_check c WHERE c.ward = i.ward AND c.campaign = i.campaign AND c.reason = i.finding AND c.reason_own = i.finding_own))`)) === 0 && (await one("SELECT count(*) FROM fact_issue WHERE finding <> finding_own")) === (await one("SELECT count(*) FROM fact_area_check WHERE flagged = 1")), `${await one("SELECT count(*) FROM fact_issue WHERE finding <> finding_own")} of ${await one("SELECT count(*) FROM fact_issue")} differ`);
  t("notes keep their place down to their own level", (await one("SELECT count(*) FROM fact_issue WHERE state IS NULL OR lga IS NULL OR (facility IS NOT NULL AND ward IS NULL) OR (issue_place = ward AND ward IS NULL)")) === 0, "all rows");

  // 11. The daily report
  const cum = (await db.rows("SELECT sum(treated)::INTEGER AS so_far, (SELECT sum(target) FROM microplan_target WHERE cycleid = 'SMC-2026-C2')::INTEGER AS whole, (SELECT sum(treated_to_date)::INTEGER FROM fact_performance WHERE cycleid = 'SMC-2026-C2' AND daynumber = 2) AS stored, (SELECT sum(target_whole)::INTEGER FROM fact_performance WHERE cycleid = 'SMC-2026-C2' AND daynumber = 2) AS stored_whole FROM fact_performance WHERE cycleid = 'SMC-2026-C2' AND daynumber <= 2"))[0];
  t("treated so far and the whole target, on day 2 of cycle 2", cum.so_far === cum.stored && cum.whole === cum.stored_whole, cum);
  const issues = await db.rows("SELECT issue_place, theme, known_day FROM fact_issue WHERE cycle = 'Cycle 3'");
  const day = (k, theme) => issues.find((i) => i.issue_place === S[k].facility && i.theme === theme)?.known_day;
  t("issues are dated: stock-out on day 2, team silent from day 3 known on day 5", day("stockout", "Out of stock") === "Day 02" && day("team", "Not syncing") === "Day 05", [day("stockout", "Out of stock"), day("team", "Not syncing")]);
  const by17 = (await db.rows("SELECT round(avg(synced::INT), 2)::DOUBLE AS end_of_day, round(avg(synced_by_17::INT), 2)::DOUBLE AS by_17, count(*) FILTER (syncedat < firstsyncedat)::INTEGER AS wrong FROM fact_sync_day"))[0];
  t("syncs are spread over the day", by17.by_17 > 0.3 && by17.by_17 < by17.end_of_day - 0.15 && by17.wrong === 0, by17);
  t("the LGA behind is Low every day of cycle 3", (await list(`SELECT DISTINCT lga_status_to_date FROM fact_lga_day WHERE lga = '${S.behind.lga}' AND cycle = 'Cycle 3'`)).join() === "Low", S.behind.lga);

  // The tables agree with the registry and with each other
  const eq = async (name, a, b) => { const [x, y] = [await one(a), await one(b)]; t(name, Number(x) === Number(y), [x, y]); };
  await eq("every visit is in one campaign day", "SELECT count(*) FROM project_task", "SELECT sum(records)::INTEGER FROM fact_performance");
  await eq("no visit is left out: a build with some must say why", "SELECT count(*) FROM fact_visit_left_out", "SELECT 0");
  await eq("visit ids are unique", "SELECT count(DISTINCT id) FROM fact_task", "SELECT count(*) FROM fact_task");
  await eq("treated by product add up to treated", "SELECT sum(treated)::INTEGER FROM fact_performance WHERE campaign_type = 'SMC'", "SELECT sum(coalesce(spaq1, 0) + coalesce(spaq2, 0))::INTEGER FROM fact_performance");
  await eq("full SMC target = target so far", "SELECT sum(target) FROM microplan_target WHERE campaignid = 'SMC-2026'", "SELECT sum(target) FROM fact_performance WHERE campaign_type = 'SMC'");
  await eq("issues add up", "SELECT count(*) FROM fact_quality_issue", "SELECT sum(duplicates + missing_gps + missing_head + missing_household + missing_child + missing_gender + age_zero + age_over_59)::INTEGER FROM fact_performance");
  await eq("stock used = delivered to households, without duplicates", "SELECT sum(used)::INTEGER FROM fact_stock_balance", "SELECT sum(quantity)::INTEGER FROM fact_resource WHERE NOT duplicate");
  await eq("last day of ledger = expected balance", "SELECT sum(expected)::INTEGER FROM fact_stock_balance", "SELECT sum(closing)::INTEGER FROM (SELECT DISTINCT ON (stock_level, localitycode, product, cycle) closing FROM fact_stock_day ORDER BY stock_level, localitycode, product, cycle, date DESC)");
  await eq("facts join each place once", "SELECT count(*) FROM stock_balance", "SELECT count(*) FROM fact_stock_balance");
  await eq("nothing negative in the stock ledger", "SELECT count(*) FROM fact_stock_day WHERE closing < 0", "SELECT 0");
  await eq("nothing reached the server before it was captured", "SELECT count(*) FROM fact_task WHERE createdtime < clientcreatedtime AND NOT duplicate", "SELECT 0");
  await eq("nothing recorded after the data ends", "SELECT count(*) FROM project_task WHERE createdtime >= epoch_ms(TIMESTAMP '2026-09-01')", "SELECT 0");
  await eq("no names, usernames or phone numbers", "SELECT count(*) FROM individual WHERE givenname IS NOT NULL OR familyname IS NOT NULL OR mobilenumber <> 'masked'", "SELECT 0");
  console.log(bad ? `${bad} FAILED` : "all stories found; no clean area flagged (three in a minute on two occasions still marks some ordinary teams: see docs/data/DEFINITIONS.md)");
  return bad === 0;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const db = await open(process.argv[2] ?? app + "data/reporting.new.duckdb", { access_mode: "READ_ONLY" });
  process.exitCode = (await check(db)) ? 0 : 1;
  db.close();
}

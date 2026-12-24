-- The made-up registry, in DIGIT HCM's table and column names. Input: the g_* tables from scripts/lib/geography.mjs.
-- Randomness is hash(row key # purpose), so every build gives the same data. Statements are split on ";" + newline.
CREATE TEMP MACRO r(k, why) AS hash(k || '#' || why) / 18446744073709551616.0;
CREATE TEMP MACRO ms(d) AS epoch_ms(d::TIMESTAMP);

-- Reference tables (not HCM's own names, except facility)
CREATE TABLE campaign AS SELECT id, 'ng.state' tenantid, name, type, beneficiarytype, days, false AS istest FROM g_campaigns; -- istest: ours. A test campaign counts nowhere (facts.sql)
CREATE TABLE campaign_cycle AS SELECT c.id, 'ng.state' tenantid, c.campaignid, c.number, c.name, c.days, min(d.date)::DATE startdate, max(d.date)::DATE enddate
  FROM g_cycles c JOIN g_days d ON d.cycleid = c.id GROUP BY ALL ORDER BY c.id;
CREATE TABLE campaign_day AS SELECT id, 'ng.state' tenantid, campaignid, cycleid, number, name, date::DATE AS date, elapsed FROM g_days ORDER BY id;
CREATE TABLE place AS SELECT 'ng.state' tenantid, * FROM g_places ORDER BY code;
CREATE TABLE facility AS SELECT id, 'ng.state' tenantid, name, true ispermanent, 'HEALTH_FACILITY' AS usage, false isdeleted, latitude, longitude FROM g_facilities ORDER BY id;
CREATE TABLE product_variant AS SELECT id, 'ng.state' tenantid, name, unit, campaignid FROM g_products;
CREATE TABLE distributor AS SELECT distributor AS id, 'ng.state' tenantid, team, facilityid, code AS localitycode, campaignid FROM g_communities ORDER BY 1;
-- The microplan: target children (SMC) or households (bed nets, 3 nets each, at one net per 1.8 people) per community and cycle
CREATE TABLE microplan_target AS SELECT s.localitycode, 'ng.state' tenantid, s.cycleid, y.campaignid, s.target,
    CASE WHEN y.campaignid LIKE 'ITN%' THEN s.target * 27 // 5 ELSE s.target END AS targetpopulation,
    CASE WHEN y.campaignid LIKE 'ITN%' THEN s.target END AS targethouseholds,
    CASE WHEN y.campaignid LIKE 'ITN%' THEN s.target * 3 END AS targetnets
  FROM g_settings s JOIN g_cycles y ON y.id = s.cycleid ORDER BY 1, 3;

CREATE TABLE project AS
  SELECT id, 'ng.state' tenantid, name, id AS projecthierarchy, NULL::VARCHAR AS boundary, (SELECT ms(min(date)) FROM g_days d WHERE d.campaignid = c.id) startdate, (SELECT ms(max(date)) FROM g_days d WHERE d.campaignid = c.id) enddate FROM g_campaigns c
  UNION ALL
  SELECT c.id || '-' || p.code, 'ng.state', c.name || ' ' || p.lga, c.id || '.' || c.id || '-' || p.code, p.code, (SELECT ms(min(date)) FROM g_days d WHERE d.campaignid = c.id), (SELECT ms(max(date)) FROM g_days d WHERE d.campaignid = c.id)
  FROM g_places p JOIN g_campaigns c ON c.id = p.campaignid WHERE p.level = 'LGA';
CREATE TABLE project_address AS SELECT id AS projectid, boundary FROM project WHERE boundary IS NOT NULL;
CREATE VIEW v_project AS SELECT id, tenantid, name, split_part(projecthierarchy, '.', 1) AS root, projecthierarchy, boundary FROM project;

-- Households. SMC lists only households with children of 3 to 59 months: 1, 2 or 3 of them (1.65 on average).
CREATE TEMP TABLE hh AS
  SELECT c.*, i, c.code || '-' || i AS k, row_number() OVER (ORDER BY c.code, i) AS n,
    r(c.code || '-' || i, 'never') < c.pnever AS never,
    CASE WHEN c.bigfamily AND i = 0 THEN 7 WHEN c.campaignid = 'SMC-2026' THEN CASE WHEN r(c.code || '-' || i, 'kids') < 0.5 THEN 1 WHEN r(c.code || '-' || i, 'kids') < 0.85 THEN 2 ELSE 3 END ELSE 0 END AS kids
  FROM g_communities c, LATERAL (SELECT unnest(range(CASE WHEN c.campaignid = 'SMC-2026' THEN round(c.daily * 5 * c.ratio / 1.65) ELSE round(c.daily * 10 * c.ratio) END::BIGINT)) AS i);
ALTER TABLE hh ADD COLUMN members INTEGER;
UPDATE hh SET members = CASE WHEN campaignid = 'SMC-2026' THEN 2 + kids + floor(r(k, 'size') * 4) ELSE 2 + floor((r(k, 'size') + r(k, 'size2')) * 3.5) END;
ALTER TABLE hh ADD COLUMN camp BOOLEAN;
UPDATE hh SET camp = nomadic AND i < 8;
-- Where each home is, in metres from the middle of its community. About a third stand a few metres from a neighbour; a camp's shelters stand within 7 m of its middle.
CREATE TEMP TABLE home AS
  WITH b AS (SELECT k, code, i, camp, latitude AS clat, longitude AS clon, (r(k, 'la') + r(k, 'la2') - 1) * 1000 AS y, (r(k, 'lo') + r(k, 'lo2') - 1) * 1000 AS x, r(k, 'beside') < 0.5 AND NOT bigfamily AS beside,
      r(k, 'a') * 6.283 AS a, 4 + r(k, 'd') * 9 AS d, 7 * sqrt(r(k, 'd')) AS dc FROM hh)
  SELECT b.k, b.camp, b.clat, b.clon, CASE WHEN b.camp THEN 300 + b.dc * sin(b.a) WHEN b.i % 3 > 0 AND b.beside AND n.k IS NOT NULL THEN n.y + b.d * sin(b.a) ELSE b.y END AS y,
    CASE WHEN b.camp THEN 300 + b.dc * cos(b.a) WHEN b.i % 3 > 0 AND b.beside AND n.k IS NOT NULL THEN n.x + b.d * cos(b.a) ELSE b.x END AS x
  FROM b LEFT JOIN b n ON n.code = b.code AND n.i = b.i - b.i % 3 AND NOT n.camp;
ALTER TABLE hh ADD COLUMN created BIGINT;
UPDATE hh SET created = ms(CASE WHEN campaignid = 'SMC-2026' THEN DATE '2026-06-08' ELSE DATE '2026-08-03' END) + ((floor(r(k, 'regday') * 14) * 24 + 7 + r(k, 'reghour') * 9) * 3600000)::BIGINT;

CREATE TABLE address AS
  SELECT 'ADR-' || n AS id, 'ng.state' tenantid, NULL::VARCHAR doorno,
    CASE WHEN r(k, 'gps') >= 0.014 THEN clat + y / 111195 END AS latitude,
    CASE WHEN r(k, 'gps') >= 0.014 THEN clon + x / (111195 * cos(radians(clat))) END AS longitude,
    CASE WHEN r(k, 'gps') >= 0.014 THEN round(2.5 + r(k, 'acc') * r(k, 'acc2') * 14, 1) END AS locationaccuracy,
    'PERMANENT' AS type, NULL::VARCHAR landmark, (SELECT p.lga FROM g_places p WHERE p.code = hh.lgacode) AS city, code AS localitycode, wardcode, 'adc-' || n AS clientreferenceid
  FROM hh JOIN home USING (k) ORDER BY n;
CREATE TABLE household AS
  SELECT 'HH-' || n AS id, 'ng.state' tenantid, 'hhc-' || n AS clientreferenceid, members AS numberofmembers, 'ADR-' || n AS addressid,
    distributor AS createdby, distributor AS lastmodifiedby, created AS createdtime, created AS lastmodifiedtime, 1::BIGINT AS rowversion, false AS isdeleted,
    created - 3600000 AS clientcreatedtime, created - 3600000 AS clientlastmodifiedtime,
    CASE WHEN r(k, 'type') < 0.95 THEN 'FAMILY' ELSE 'COMMUNITY' END AS householdtype, code AS localitycode, campaignid
  FROM hh ORDER BY n;

-- People: member 0 is the head, 1 another adult, then (SMC) the eligible children, then others. No names, phones or usernames.
CREATE TEMP TABLE pp AS
  SELECT hh.k AS hk, hh.n AS hn, hh.kids, hh.campaignid, hh.code, hh.distributor, hh.created, hh.never, hh.camp, j, hh.k || '-' || j AS k, row_number() OVER (ORDER BY hh.n, j) AS n,
    (j >= 2 AND j < 2 + hh.kids) AS eligible
  FROM hh, LATERAL (SELECT unnest(range(hh.members)) AS j);
CREATE TABLE individual AS
  SELECT 'IND-' || n AS id, 'indc-' || n AS clientreferenceid, 'ng.state' tenantid, NULL::VARCHAR givenname, NULL::VARCHAR familyname,
    CASE WHEN j < 2 THEN DATE '2026-07-02' - (19 * 365 + r(k, 'age') * 45 * 365)::INTEGER
         WHEN eligible AND r(k, 'odd') < 0.0035 THEN DATE '2026-07-02' - (61 * 30.44 + r(k, 'age') * 900)::INTEGER       -- too old for SMC
         WHEN eligible AND r(k, 'odd') < 0.0065 THEN to_timestamp(created / 1000)::DATE                                   -- date of birth left as the day of registration
         WHEN eligible THEN DATE '2026-07-02' - (3.1 * 30.44 + r(k, 'age') * 53.5 * 30.44)::INTEGER
         ELSE DATE '2026-07-02' - (5.2 * 365 + r(k, 'age') * r(k, 'age2') * 40 * 365)::INTEGER END AS dateofbirth,
    CASE WHEN r(k, 'nosex') < 0.004 THEN NULL WHEN r(k, 'sex') < 0.505 THEN 'FEMALE' ELSE 'MALE' END AS gender,
    CASE WHEN j = 0 AND r(k, 'phone') < 0.6 THEN 'masked' END AS mobilenumber,
    distributor AS createdby, created AS createdtime, distributor AS lastmodifiedby, created AS lastmodifiedtime, 1::BIGINT AS rowversion,
    (eligible AND r(k, 'lost') < 0.002) AS isdeleted,                                                                       -- the child record is missing, its visits are not
    created - 3600000 AS clientcreatedtime, 'UIN-' || n AS individualid, false AS issystemuser, code AS localitycode, campaignid
  FROM pp ORDER BY n;
CREATE TABLE household_member AS
  SELECT 'HM-' || n AS id, 'ng.state' tenantid, 'IND-' || n AS individualid, 'indc-' || n AS individualclientreferenceid, 'HH-' || hn AS householdid, 'hhc-' || hn AS householdclientreferenceid,
    (j = 0 AND r(hk, 'nohead') >= 0.008) AS isheadofhousehold, distributor AS createdby, created AS createdtime, distributor AS lastmodifiedby, created AS lastmodifiedtime, 1::BIGINT AS rowversion, false AS isdeleted,
    'hmc-' || n AS clientreferenceid, code AS localitycode, campaignid
  FROM pp WHERE NOT (eligible AND r(k, 'nohh') < 0.003) ORDER BY n;                                                         -- a few children are not linked to a household

-- Enrolment: each eligible child (SMC) or each household (bed nets)
CREATE TEMP TABLE bb AS
  SELECT *, row_number() OVER (ORDER BY kind, n) AS b FROM (
    SELECT 1 AS kind, n, k, hk, 'IND-' || n AS who, 'indc-' || n AS whoc, hn, campaignid, code, distributor, created, never, camp FROM pp WHERE eligible
    UNION ALL SELECT 2, n, k, k, 'HH-' || n, 'hhc-' || n, n, campaignid, code, distributor, created, never, camp FROM hh WHERE campaignid = 'ITN-2026');
CREATE TABLE project_beneficiary AS
  SELECT 'PB-' || b AS id, 'ng.state' tenantid, bb.campaignid || '-' || c.lgacode AS projectid, who AS beneficiaryid, 'pbc-' || b AS clientreferenceid, whoc AS beneficiaryclientreferenceid,
    bb.distributor AS createdby, bb.distributor AS lastmodifiedby, created AS dateofregistration, created AS createdtime, created AS lastmodifiedtime, 1::BIGINT AS rowversion, false AS isdeleted, NULL::VARCHAR AS tag, bb.code AS localitycode, bb.campaignid
  FROM bb JOIN g_communities c ON c.code = bb.code ORDER BY b;

-- Which days each distributor's phone synced. Distributors outside the stories always sync at least once in the last three days.
CREATE TABLE distributor_sync AS
  WITH s AS (
    SELECT c.distributor, c.code AS localitycode, g.cycleid, d.id AS dayid, d.number, d.date::DATE AS date, g.stopday, g.story, g.mode,
      CASE WHEN g.onlylast THEN d.number = 5 ELSE d.number < g.stopday AND r(c.distributor || d.id, 'sync') < g.psync END AS synced, max(d.number) OVER (PARTITION BY c.distributor, g.cycleid) AS lastday
    FROM g_settings g JOIN g_communities c ON c.code = g.localitycode JOIN g_days d ON d.cycleid = g.cycleid WHERE d.elapsed),
  t AS (SELECT *, bool_or(synced AND number > lastday - 3) OVER (PARTITION BY distributor, cycleid) AS recent FROM s)
  SELECT distributor || '-' || dayid AS id, 'ng.state' tenantid, distributor, localitycode, cycleid, dayid, number, date, (synced OR (NOT story AND NOT recent AND number = lastday - 1)) AS synced, NULL::BIGINT AS syncedat, mode IN ('batch', 'afterhours') AS evening
  FROM t ORDER BY 1;
-- Most phones sync in the evening, after the day's work, and about half also during the day. A few sync only in the afternoon (never on the
-- last day), so what they record after that comes a day late. Two teams who enter records in the evening sync after that.
ALTER TABLE distributor_sync ADD COLUMN firstsyncedat BIGINT;
UPDATE distributor_sync SET syncedat = ms(date) + ((CASE WHEN evening THEN 21.5 + r(id, 'at') WHEN r(id, 'when') < 0.12 AND number < (SELECT max(d.number) FROM g_days d WHERE d.cycleid = distributor_sync.cycleid) THEN 15 + 2 * r(id, 'at') ELSE 16.9 + 6 * r(id, 'at') * r(id, 'at2') + r(id, 'at') * 0.9 END) * 3600000)::BIGINT WHERE synced;
UPDATE distributor_sync SET firstsyncedat = CASE WHEN NOT evening AND r(id, 'midday') < 0.5 THEN least(syncedat, ms(date) + ((10.5 + 6 * r(id, 'first')) * 3600000)::BIGINT) ELSE syncedat END WHERE synced;
ALTER TABLE distributor_sync DROP COLUMN evening;

-- Visits as they happened in the field
CREATE TEMP TABLE v0 AS
  SELECT bb.b, bb.hk, bb.k, bb.hn, bb.kind, bb.who, bb.code, bb.campaignid, bb.distributor, g.cycleid, y.number AS cyc, g.prefuse, g.pother, g.outday, g.pmanual, g.pnocode, g.dupday, g.mode, bb.camp,
    bb.k || '/' || g.cycleid AS vk, floor(r(CASE WHEN bb.camp THEN bb.code ELSE bb.hk END || '/' || g.cycleid, 'day') * y.days)::INTEGER + 1 AS day
  FROM bb JOIN g_settings g ON g.localitycode = bb.code JOIN g_cycles y ON y.id = g.cycleid
  WHERE NOT bb.never AND r(bb.hk || '/' || g.cycleid, 'visit') < g.pvisit;
CREATE TEMP TABLE v1a AS
  SELECT v.*, d.id AS dayid, d.date::DATE AS date, i.dateofbirth, i.isdeleted AS nochild,
    CASE WHEN v.kind = 2 THEN 'PVAR-ITN' WHEN datediff('day', i.dateofbirth, d.date::DATE) / 30.44 < 12 THEN 'PVAR-SPAQ-3-11' ELSE 'PVAR-SPAQ-12-59' END AS product,
    h.members, r(vk, 'st') AS u, r(vk, 'other') AS o, h.kids
  FROM v0 v JOIN g_days d ON d.cycleid = v.cycleid AND d.number = v.day AND d.elapsed JOIN hh h ON h.k = v.hk LEFT JOIN individual i ON i.id = v.who;
-- When each record was captured on the phone. A day's homes are spread over 07:10 to 16:30, a camp's one after another from 09:00.
-- Children of one home follow each other after 35 to 170 seconds; now and then a home of three is entered within a minute.
CREATE TEMP TABLE homes_of_day AS
  WITH a AS (SELECT DISTINCT distributor, dayid, hk, kind, mode, camp FROM v1a),
  b AS (SELECT *, row_number() OVER (PARTITION BY distributor, dayid, camp ORDER BY r(hk || dayid, 'order')) AS ho, count(*) OVER (PARTITION BY distributor, dayid, camp) AS hn, bool_or(camp) OVER (PARTITION BY distributor, dayid) AS camp_day,
      kind = 2 AND r(hk || dayid, 'three') < 0.005 AS three, kind = 2 AND r(hk || dayid, 'two') < 0.05 AS two FROM a),
  c AS (SELECT *, (CASE WHEN mode = 'afterhours' THEN 17.1 WHEN camp_day THEN 10.6 ELSE 7.17 END) * 3600 + (ho - 1 + 0.5 * r(hk || dayid, 'slot')) * (CASE WHEN mode = 'afterhours' THEN 2.4 WHEN camp_day THEN 5.9 ELSE 9.3 END) * 3600 / hn AS slot FROM b)
  SELECT distributor, dayid, hk, ho,
    CASE WHEN lag(three, 1, false) OVER w THEN lag(slot, 1) OVER w + 24 WHEN lag(three, 2, false) OVER w THEN lag(slot, 2) OVER w + 51
      WHEN lag(two, 1, false) OVER w AND NOT three THEN lag(slot, 1) OVER w + 38 + 20 * r(hk || dayid, 'gap') ELSE slot END AS starts
  FROM c WINDOW w AS (PARTITION BY distributor, dayid, camp ORDER BY ho);
CREATE TEMP TABLE v1b AS
  SELECT v.*, h.ho, h.starts, row_number() OVER (PARTITION BY v.distributor, v.dayid, v.camp ORDER BY h.ho, v.k) - 1 AS seq, row_number() OVER (PARTITION BY v.hk, v.cycleid ORDER BY v.k) - 1 AS nth,
    CASE WHEN v.kids = 3 AND r(v.hk || v.cycleid, 'quick') < 0.045 THEN 21 + 7 * r(vk, 'gap') WHEN v.kids = 7 THEN 110 + 60 * r(vk, 'gap') ELSE 35 + 135 * r(vk, 'gap') END AS gap
  FROM v1a v JOIN homes_of_day h ON h.distributor = v.distributor AND h.dayid = v.dayid AND h.hk = v.hk;
CREATE TEMP TABLE v1 AS
  SELECT * EXCLUDE (gap, ho, starts, seq, nth), epoch_ms(date::TIMESTAMP) + (1000 * CASE
      WHEN mode = 'rushed' THEN (7.5 + (seq // 10) * 2.5) * 3600 + (seq % 10) * 8 + 2 * r(vk, 'gap')        -- ten records in 80 seconds, then a long pause
      WHEN mode = 'batch' THEN 18.7 * 3600 + seq * 17 + 2 * r(vk, 'gap')                                   -- the whole day's records in one sitting
      WHEN camp THEN 9 * 3600 + seq * 140 + 60 * r(vk, 'gap')
      ELSE starts + coalesce(sum(CASE WHEN nth > 0 THEN gap END) OVER (PARTITION BY hk, cycleid ORDER BY nth), 0) END)::BIGINT AS t
  FROM v1b;
CREATE TEMP TABLE v2 AS
  SELECT *, CASE
      WHEN u < prefuse THEN 'BENEFICIARY_REFUSED'
      WHEN u < prefuse + pother THEN CASE
        WHEN kind = 2 THEN CASE WHEN o < 0.55 THEN 'CLOSED_HOUSEHOLD' WHEN o < 0.8 THEN 'BENEFICIARY_ABSENT' ELSE 'BENEFICIARY_MIGRATED' END
        WHEN o < 0.40 THEN 'BENEFICIARY_ABSENT' WHEN o < 0.54 THEN 'CLOSED_HOUSEHOLD' WHEN o < 0.70 THEN 'INELIGIBLE' WHEN o < 0.82 THEN 'BENEFICIARY_REFERRED'
        WHEN o < 0.92 THEN 'BENEFICIARY_MIGRATED' WHEN o < 0.995 THEN 'ADMINISTRATION_FAILED' ELSE 'BENEFICIARY_DIED' END
      WHEN product = 'PVAR-SPAQ-12-59' AND day >= outday THEN 'NOT_ADMINISTERED'
      ELSE 'ADMINISTRATION_SUCCESS' END AS status,
    CASE WHEN kind = 2 THEN least(ceil(members / 1.8), 5) WHEN r(vk, 'redose') < 0.025 THEN 2 ELSE 1 END::INTEGER AS qty
  FROM v1;
-- What truly left the distributor's bag, for the stock simulation, whether or not the visit has synced
CREATE TEMP TABLE field_use AS SELECT code AS localitycode, cycleid, dayid, product, sum(qty)::INTEGER AS used FROM v2 WHERE status = 'ADMINISTRATION_SUCCESS' GROUP BY ALL ORDER BY ALL;

-- A visit reaches the server at that phone's next sync. Finished cycles had a last catch-up two days after they ended; nothing else unsynced is here.
CREATE TEMP TABLE sync_event AS
  SELECT distributor, cycleid, firstsyncedat AS at FROM distributor_sync WHERE synced UNION SELECT distributor, cycleid, syncedat FROM distributor_sync WHERE synced
  UNION SELECT distributor, cycleid, max(epoch_ms(date::TIMESTAMP)) + 2 * 86400000 + 43200000 FROM distributor_sync WHERE cycleid IN ('SMC-2026-C1', 'SMC-2026-C2') GROUP BY 1, 2;
CREATE TEMP TABLE v3 AS SELECT v.*, e.at AS syncedat FROM v2 v ASOF LEFT JOIN sync_event e ON e.distributor = v.distributor AND e.cycleid = v.cycleid AND v.t <= e.at;
DELETE FROM v3 WHERE syncedat IS NULL;
CREATE TEMP TABLE v4 AS
  SELECT *, row_number() OVER (ORDER BY t, vk, copy) AS n FROM (
    SELECT v3.*, 0 AS copy FROM v3
    UNION ALL SELECT v3.* REPLACE (t + 120000 + (r(vk, 'again') * 480000)::BIGINT AS t), 1 FROM v3 WHERE day = dupday OR r(vk, 'dup') < 0.003);
-- The phone's position when each record was saved: the home (a nomadic camp moves between cycles), off by the phone's error at that visit.
CREATE TEMP TABLE fix AS
  SELECT n, CASE WHEN ok THEN round(clat + (y + e * sin(a) + (r(vk, 'jy') - 0.5)) / 111195, 7) END AS latitude, CASE WHEN ok THEN round(clon + (x + e * cos(a) + (r(vk, 'jx') - 0.5)) / (111195 * cos(radians(clat))), 7) END AS longitude, CASE WHEN ok THEN acc END AS accuracy
  FROM (SELECT v.n, v.vk, h.clat, h.clon, r(v.vk, 'fix') >= CASE WHEN v.mode = 'gpsoff' THEN 0.75 ELSE 0.012 END AS ok, r(v.hk || v.dayid, 'dir') * 6.283 AS a,
      round(2.5 + r(v.hk || v.dayid, 'acc') * r(v.hk || v.dayid, 'acc2') * 14, 1) AS acc,
      CASE WHEN v.mode IN ('common', 'batch') AND (v.mode = 'batch' OR v.day >= 3) THEN 1.5 ELSE acc * 0.4 * r(v.hk || v.dayid, 'err') END AS e,
      CASE WHEN v.mode = 'batch' OR (v.mode = 'common' AND v.day >= 3) THEN 120 WHEN v.camp THEN h.y + v.cyc * 2500 ELSE h.y END AS y,
      CASE WHEN v.mode = 'batch' OR (v.mode = 'common' AND v.day >= 3) THEN 120 WHEN v.camp THEN h.x - v.cyc * 1800 ELSE h.x END AS x
    FROM v4 v JOIN home h ON h.k = v.hk);
CREATE TABLE project_task AS
  SELECT 'TSK-' || v.n AS id, 'tc-' || v.n AS clientreferenceid, 'ng.state' tenantid, v.campaignid || '-' || c.lgacode AS projectid, 'PB-' || b AS projectbeneficiaryid, 'pbc-' || b AS projectbeneficiaryclientreferenceid,
    t - 1200000 + (r(vk, 'plan') * 1800000)::BIGINT AS plannedstartdate, t + 3600000 AS plannedenddate, t - ((3 + r(vk, 'len') * 12) * 60000)::BIGINT AS actualstartdate, t AS actualenddate,
    'ADR-' || hn AS addressid, status, to_json({cycleIndex: '0' || cyc, doseIndex: '01', reDose: (kind = 1 AND qty = 2 AND status = 'ADMINISTRATION_SUCCESS')})::VARCHAR AS additionaldetails,
    v.distributor AS createdby, syncedat + v.n % 60000 AS createdtime, v.distributor AS lastmodifiedby, syncedat + v.n % 60000 AS lastmodifiedtime, 1::BIGINT AS rowversion, false AS isdeleted,
    t AS clientcreatedtime, t AS clientlastmodifiedtime, v.code AS localitycode,
    f.latitude, f.longitude, f.accuracy AS locationaccuracy                                             -- HCM keeps these on the task's address
  FROM v4 v JOIN g_communities c ON c.code = v.code JOIN fix f ON f.n = v.n ORDER BY v.n;
CREATE TABLE task_resource AS
  SELECT 'TR-' || row_number() OVER (ORDER BY n, j) AS id, 'ng.state' tenantid, product AS productvariantid, 'TSK-' || n AS taskid,
    CASE WHEN status <> 'ADMINISTRATION_SUCCESS' THEN 0 WHEN kind = 2 THEN 1 ELSE qty END::DOUBLE AS quantity, status = 'ADMINISTRATION_SUCCESS' AS isdelivered,
    CASE status WHEN 'ADMINISTRATION_SUCCESS' THEN NULL WHEN 'BENEFICIARY_REFUSED' THEN 'REFUSED' WHEN 'NOT_ADMINISTERED' THEN 'STOCK_OUT' WHEN 'ADMINISTRATION_FAILED' THEN 'VOMITED' WHEN 'CLOSED_HOUSEHOLD' THEN 'CLOSED_HOUSEHOLD'
      ELSE replace(status, 'BENEFICIARY_', '') END AS reasonifnotdelivered,
    distributor AS createdby, syncedat + n % 60000 AS createdtime, false AS isdeleted, 'trc-' || n || '-' || j AS clientreferenceid,
    CASE WHEN kind = 2 AND status = 'ADMINISTRATION_SUCCESS' THEN CASE WHEN r(vk || j, 'code') < pnocode THEN 'MISSING' WHEN r(vk || j, 'code') < pnocode + pmanual THEN 'MANUAL' ELSE 'SCANNED' END END AS codeentry,
    CASE WHEN codeentry <> 'MISSING' THEN 'NET-' || upper(substr(md5(vk || j), 1, 10)) END AS netcode
  FROM v4, LATERAL (SELECT unnest(range(CASE WHEN kind = 2 AND status = 'ADMINISTRATION_SUCCESS' THEN qty ELSE 1 END)) AS j) ORDER BY n, j;

CREATE TABLE side_effect AS
  SELECT 'SE-' || row_number() OVER (ORDER BY n) AS id, 'sec-' || n AS clientreferenceid, 'ng.state' tenantid, 'TSK-' || n AS taskid, 'PB-' || b AS projectbeneficiaryid,
    to_json([CASE WHEN r(vk, 'sy') < 0.4 THEN 'VOMITING' WHEN r(vk, 'sy') < 0.65 THEN 'FEVER' WHEN r(vk, 'sy') < 0.8 THEN 'DIARRHOEA' WHEN r(vk, 'sy') < 0.92 THEN 'DROWSINESS' ELSE 'SKIN_RASH' END])::VARCHAR AS symptoms,
    distributor AS createdby, syncedat + n % 60000 AS createdtime, t + 1800000 AS clientcreatedtime, false AS isdeleted
  FROM v4 WHERE kind = 1 AND copy = 0 AND status = 'ADMINISTRATION_SUCCESS' AND r(vk, 'se') < 0.009 ORDER BY n;
CREATE TABLE referral AS
  SELECT 'REF-' || row_number() OVER (ORDER BY n) AS id, 'refc-' || n AS clientreferenceid, 'ng.state' tenantid, v.campaignid || '-' || c.lgacode AS projectid, 'PB-' || b AS projectbeneficiaryid, 'TSK-' || n AS taskid,
    v.distributor AS referrerid, c.facilityid AS recipientid, 'FACILITY' AS recipienttype,
    CASE WHEN s.id IS NOT NULL THEN 'SIDE_EFFECT' WHEN r(vk, 'why') < 0.6 THEN 'FEVER' WHEN r(vk, 'why') < 0.85 THEN 'SICK' ELSE 'MALNOURISHED' END AS reason, to_json([reason])::VARCHAR AS reasons, s.id AS sideeffectid,
    v.distributor AS createdby, syncedat + n % 60000 AS createdtime, t + 1800000 AS clientcreatedtime, false AS isdeleted
  FROM v4 v JOIN g_communities c ON c.code = v.code LEFT JOIN side_effect s ON s.taskid = 'TSK-' || v.n
  WHERE copy = 0 AND (status = 'BENEFICIARY_REFERRED' OR (s.id IS NOT NULL AND r(vk, 'ref') < 0.45)) ORDER BY n;

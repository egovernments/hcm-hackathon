-- Sets up one demo team, from the country down to the distributors, and keeps only the flags about that team:
--   national_1                      level 4  country          sees every flag of the team
--   provincial_1                    level 3  state            the same, and the last step of an escalation
--   district_1, district_2          level 2  LGA              three health facilities each
--   facility_1 ... facility_6       level 1  health facility  four distributors each
--   distributor_01 ... _24          no sign-in. The API shows this name, not the pseudonym
-- The supervisors are made up. The flags and distributors are the ones the engine found, chosen for many kinds of flags.
--
-- Run it once with psql, after the engine has raised the day's flags (health says "ready"). See team-unknown/docs/DEPLOY.md.
-- It changes nothing when there is a team already, or when a supervisor has worked on a flag.
-- For another team: TRUNCATE team_worker, restart the engine so it raises all flags again, then run this again.
BEGIN;
LOCK TABLE flag, assignment, team_worker IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM team_worker) THEN RAISE EXCEPTION 'There is a demo team already, so nothing was changed'; END IF;
  IF EXISTS (SELECT 1 FROM flag_event WHERE actor <> 'engine') THEN
    RAISE EXCEPTION 'A supervisor has worked on a flag here, so nothing was changed';
  END IF;
END $$;

-- Every kind of flag of each worker in each health facility. A kind that few workers have weighs more.
CREATE TEMP TABLE seen ON COMMIT DROP AS
  SELECT worker_ref, area_path, count(*) AS kinds, sum(weight) AS rarity
  FROM (SELECT DISTINCT worker_ref, area_path, rule_id FROM flag
        WHERE worker_ref IS NOT NULL AND area_path ~ '^[^/]+/[^/]+/[^/]+/$') f
  JOIN (SELECT rule_id, 1.0 / count(DISTINCT worker_ref) AS weight FROM flag WHERE worker_ref IS NOT NULL GROUP BY rule_id) r USING (rule_id)
  GROUP BY worker_ref, area_path;

INSERT INTO team_worker (user_id, worker_ref, area_path)
WITH worker AS (          -- a worker belongs to one health facility only
  SELECT DISTINCT ON (worker_ref) * FROM seen ORDER BY worker_ref, kinds DESC, rarity DESC, area_path
), ranked AS (
  SELECT *, row_number() OVER (PARTITION BY area_path ORDER BY kinds DESC, rarity DESC, worker_ref) AS place FROM worker
), facility AS (
  SELECT split_part(r.area_path, '/', 1) AS lga, r.area_path,
         (SELECT count(DISTINCT f.rule_id) FROM flag f WHERE f.area_path = r.area_path
            AND (f.worker_ref IS NULL OR f.worker_ref = ANY (array_agg(r.worker_ref)))) AS kinds, sum(r.rarity) AS rarity
  FROM ranked r WHERE r.place <= 4 GROUP BY r.area_path HAVING count(*) = 4
), best AS (
  SELECT *, row_number() OVER (PARTITION BY lga ORDER BY kinds DESC, rarity DESC, area_path) AS place FROM facility
), district AS (
  SELECT lga FROM best WHERE place <= 3 GROUP BY lga HAVING count(*) = 3 ORDER BY sum(kinds) DESC, sum(rarity) DESC, lga LIMIT 2
)
SELECT 'distributor_' || to_char(row_number() OVER (ORDER BY area_path, r.place), 'FM00'), worker_ref, area_path
FROM ranked r JOIN best b USING (area_path) JOIN district USING (lga) WHERE r.place <= 4 AND b.place <= 3;

DO $$ BEGIN
  IF (SELECT count(*) FROM team_worker) <> 24 THEN
    RAISE EXCEPTION 'There are not two LGAs with three health facilities and four flagged workers each. Is the engine ready?';
  END IF;
END $$;

DELETE FROM assignment;
WITH facility AS (
  SELECT area_path, split_part(area_path, '/', 1) || '/' AS lga, row_number() OVER (ORDER BY area_path) AS n
  FROM (SELECT DISTINCT area_path FROM team_worker) f
), district AS (
  SELECT lga, row_number() OVER (ORDER BY lga) AS n FROM (SELECT DISTINCT lga FROM facility) d
)
INSERT INTO assignment (user_id, area_path, level, email)
SELECT user_id, area_path, level, user_id || '@example.invalid' FROM (
  SELECT 'facility_' || n AS user_id, area_path, 1 AS level FROM facility
  UNION ALL SELECT 'tester', area_path, 1 FROM facility WHERE n = 1       -- the published test login
  UNION ALL SELECT 'district_' || n, lga, 2 FROM district
  UNION ALL SELECT 'provincial_1', lga, 3 FROM district
  UNION ALL SELECT 'national_1', lga, 4 FROM district) made_up;

-- The flags of everybody else go, with what hangs on them. The engine makes the groups and the day's advice again at its next start.
CREATE TEMP TABLE other ON COMMIT DROP AS
  SELECT id FROM flag f WHERE NOT EXISTS (SELECT 1 FROM team_worker t
    WHERE starts_with(f.area_path, t.area_path) AND (f.worker_ref IS NULL OR f.worker_ref = t.worker_ref));
DELETE FROM flag_case;
DELETE FROM day_advice_run;
DELETE FROM flag_order WHERE flag_id IN (SELECT id FROM other);
DELETE FROM outbox;
ALTER TABLE flag_event DISABLE TRIGGER flag_event_guard;
DELETE FROM flag_event WHERE flag_id IN (SELECT id FROM other);
ALTER TABLE flag_event ENABLE TRIGGER flag_event_guard;
DELETE FROM flag WHERE id IN (SELECT id FROM other);
COMMIT;

SELECT a.user_id, a.level, count(DISTINCT t.user_id) AS distributors,
       (SELECT count(*) FROM flag f WHERE EXISTS (SELECT 1 FROM assignment b WHERE b.user_id = a.user_id AND starts_with(f.area_path, b.area_path))) AS flags
FROM assignment a JOIN team_worker t ON starts_with(t.area_path, a.area_path)
GROUP BY a.user_id, a.level ORDER BY a.level DESC, a.user_id;

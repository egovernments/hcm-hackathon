-- Every run only adds rows; the views show the newest successful run of each day. The run row is written last,
-- so Superset and the app never see a half-written list.
CREATE DATABASE IF NOT EXISTS {db};
CREATE TABLE IF NOT EXISTS {db}.run (
  run_id String, campaign_number LowCardinality(String), campaign_type LowCardinality(String), day Date, as_of String, rules_hash String, rule_version UInt32, rules_source LowCardinality(String),
  rules String, status LowCardinality(String), started_at DateTime64(3, 'UTC'), finished_at DateTime64(3, 'UTC'),
  facilities UInt32, actions UInt32, ai_actions UInt32, feedback_rows UInt32, error String   -- feedback_rows: earlier decisions used
) ENGINE = MergeTree ORDER BY (campaign_number, day, finished_at);
CREATE TABLE IF NOT EXISTS {db}.recommendation (
  recommendation_id String,                      -- same id when the same list is built again; Postgres decisions point to it
  run_id String, campaign_number LowCardinality(String), campaign_type LowCardinality(String), day Date, campaign_day UInt16, facility LowCardinality(String), rank UInt16,
  rule_id LowCardinality(String), rule_version UInt32, severity LowCardinality(String), severity_rank UInt8,
  areas Array(String), area_names Array(String), workers Array(String), children UInt32, issue String, detail String, evidence String, days_in_a_row UInt16,
  source LowCardinality(String),                 -- rule | ai_suggestion
  action String,                                 -- what the supervisor sees: the AI action, or the standard action
  standard_action String, plan_id LowCardinality(String), priority Nullable(Float32), penalty Float32, score Nullable(Float32), score_parts String, action_by LowCardinality(String), ai_reason String, ai_model LowCardinality(String), prompt_version LowCardinality(String),
  created_at DateTime64(3, 'UTC')
) ENGINE = MergeTree ORDER BY (campaign_number, day, facility, run_id, rank);
CREATE TABLE IF NOT EXISTS {db}.rule_check (      -- every check, also the ones that found nothing
  run_id String, campaign_number LowCardinality(String), day Date, facility LowCardinality(String), rule_id LowCardinality(String),
  status LowCardinality(String), places UInt32   -- found | clear | switched_off ; number of communities or workers found
) ENGINE = MergeTree ORDER BY (campaign_number, day, facility, rule_id, run_id);
CREATE TABLE IF NOT EXISTS {db}.signal (          -- each community or worker found, before joining
  run_id String, campaign_number LowCardinality(String), day Date, facility LowCardinality(String), rule_id LowCardinality(String),
  area String, worker_id String, days_in_a_row UInt16, evidence String
) ENGINE = MergeTree ORDER BY (campaign_number, day, run_id, facility, rule_id);
CREATE TABLE IF NOT EXISTS {db}.facility_day (    -- one row per facility: the opening lines of the meeting and the main numbers
  tenant_id LowCardinality(String), level_two_code LowCardinality(Nullable(String)), level_three_code LowCardinality(Nullable(String)), level_four_code LowCardinality(Nullable(String)), level_five_code LowCardinality(Nullable(String)),   -- state, LGA, ward, facility: for filters
  run_id String, campaign_number LowCardinality(String), day Date, facility LowCardinality(String), facility_name String,
  summary String, summary_by LowCardinality(String), target UInt32, given UInt32, coverage Nullable(Float64), forecast Nullable(Float64), plan Float64,
  sheet String, sheet_hash String                  -- all facts the AI may use
) ENGINE = MergeTree ORDER BY (campaign_number, day, facility, run_id);
CREATE TABLE IF NOT EXISTS {db}.ai_answer (       -- unchanged facts never cost a second call
  sheet_hash String, model LowCardinality(String), prompt_version LowCardinality(String), result String, created_at DateTime64(3, 'UTC') DEFAULT now64(3)
) ENGINE = MergeTree ORDER BY (sheet_hash, model, prompt_version);
CREATE VIEW IF NOT EXISTS {db}.latest_run AS
  SELECT campaign_number, day, argMax(run_id, finished_at) AS run_id FROM {db}.run WHERE status = 'success' GROUP BY campaign_number, day;
CREATE VIEW IF NOT EXISTS {db}.action_list AS     -- Superset table: the six columns of the mock, plus filters. Kafka sends the same rows.
  SELECT f.tenant_id AS tenant_id, recommendation_id, run_id, campaign_number, campaign_type, day, campaign_day, facility, f.facility_name AS facility_name, f.level_two_code AS level_two_code, f.level_three_code AS level_three_code, f.level_four_code AS level_four_code, f.level_five_code AS level_five_code, rank, severity_rank,
    severity AS `Severity`, arrayStringConcat(arrayMap(w -> left(w, 8), workers), ', ') AS `Team`,
    if(empty(area_names), f.facility_name, arrayStringConcat(area_names, ', ')) AS `Locality`,
    issue AS `Issue`, detail AS `Detail`, action AS `Action for tomorrow`,
    days_in_a_row > 1 AS also_flagged_yesterday, days_in_a_row, children, rule_id, rule_version, plan_id, priority, penalty, score, score_parts, source, action_by, ai_reason, ai_model, prompt_version, areas, area_names, workers
  FROM {db}.recommendation AS r INNER JOIN {db}.facility_day AS f ON f.run_id = r.run_id AND f.facility = r.facility
  WHERE r.run_id IN (SELECT run_id FROM {db}.latest_run);
CREATE VIEW IF NOT EXISTS {db}.facility_list AS   -- Superset header and facility filter: also facilities without any problem
  SELECT * EXCEPT (sheet, sheet_hash) FROM {db}.facility_day WHERE run_id IN (SELECT run_id FROM {db}.latest_run);

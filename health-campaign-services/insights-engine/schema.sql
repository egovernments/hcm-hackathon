-- Postgres tables written by the engine.
-- Written through Kafka and egov-persister (utilities/airflow-dags/persister/supervisor-nba-recommendation-persister.yml):
-- every row is inserted once and never changed. A run's rows are shown only after its insights_run_finish row exists.

-- One row per run: the readiness log.
CREATE TABLE IF NOT EXISTS insights_run (
  run_id uuid PRIMARY KEY,
  tenant_id text NOT NULL,
  campaign_number text NOT NULL,
  campaign_day int NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  meeting_at timestamptz NOT NULL,
  status text NOT NULL,             -- RUNNING, SUCCESS, PARTIAL, FAILED
  error text,
  placement text                    -- how many records were placed by GPS, and how many by selected carré
);

-- One row per rule per run, with the exact rule used.
CREATE TABLE IF NOT EXISTS insights_run_rule (
  run_id uuid NOT NULL REFERENCES insights_run,
  rule_id text NOT NULL,
  rule_version int,
  status text NOT NULL,             -- OK, DISABLED, BLOCKED, FAILED
  message text,
  rule jsonb NOT NULL,
  PRIMARY KEY (run_id, rule_id)
);

-- Every check. Rows with triggered = true are the recommendations.
CREATE TABLE IF NOT EXISTS insights (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES insights_run,
  tenant_id text NOT NULL,
  campaign_number text NOT NULL,
  campaign_day int NOT NULL,
  rule_id text NOT NULL,
  rule_version int NOT NULL,
  severity text NOT NULL,
  rule_group text NOT NULL,         -- rules about the same problem; '' if none
  boundary_code text NOT NULL,
  locality text NOT NULL,
  facility_code text NOT NULL,
  level_one_code text,              -- the carré's place in the boundary hierarchy, level one (country) to nine, from the
  level_two_code text,              -- campaign file's boundaries[].levelCodes; Superset and the app filter and roll up by them.
  level_three_code text,            -- Empty where the campaign has fewer levels. If not given, level four = the CS
  level_four_code text,             -- (facilityCode) and level five = the carré itself; both move with carreLevel.
  level_five_code text,
  level_six_code text,
  level_seven_code text,
  level_eight_code text,
  level_nine_code text,
  subject_key text NOT NULL,        -- team login for TEAM rules, else ''
  team text NOT NULL,
  triggered boolean NOT NULL,
  days_flagged int NOT NULL,
  cleared boolean NOT NULL,         -- flagged yesterday, back within the threshold today
  value text NOT NULL,
  issue text NOT NULL,
  evidence_summary text NOT NULL,
  evidence_unit text NOT NULL,
  evidence_threshold text NOT NULL,
  evidence_context text NOT NULL,
  action text NOT NULL,
  generated_at timestamptz NOT NULL,
  UNIQUE (tenant_id, campaign_number, campaign_day, rule_id, boundary_code, subject_key, rule_version, run_id)
);

-- The end of a run, written last: after every rule of the run is saved. Its status is final (SUCCESS, PARTIAL, FAILED).
CREATE TABLE IF NOT EXISTS insights_run_finish (
  run_id uuid PRIMARY KEY,
  finished_at timestamptz NOT NULL,
  status text NOT NULL,
  error text,
  placement text
);

-- For each rule and day, the rows from the last run in which that rule worked. Older versions stay in insights.
-- The insights DAG's cards: one per health facility and rule, with the carrés (areas) and teams (workers) where it
-- fired, or with cleared = true where it fired yesterday and not today. Same columns as the recommendation
-- engine's card table (recommendation-engine/engine/postgres_tables.sql), except areas, area_names and workers:
-- plain comma-separated text ("C28, C29") here, text[] there.
-- Written by egov-persister (utilities/airflow-dags/persister/supervisor-nba-recommendation-persister.yml).
CREATE TABLE IF NOT EXISTS recommendation (
  recommendation_id uuid PRIMARY KEY, tenant_id text NOT NULL, campaign_number text NOT NULL, campaign_type text NOT NULL, day date NOT NULL, campaign_day int NOT NULL, facility text NOT NULL,
  level_two_code text, level_three_code text, level_four_code text, level_five_code text,      -- state, LGA, ward, facility: for filters
  rule_id text NOT NULL, rule_version int NOT NULL,      -- the version of this rule, not of the whole record
  severity text NOT NULL, rank int NOT NULL, areas text NOT NULL, area_names text NOT NULL, workers text NOT NULL,
  children int NOT NULL, issue text NOT NULL, detail text NOT NULL, evidence jsonb NOT NULL,
  action text NOT NULL, standard_action text NOT NULL, action_by text NOT NULL, ai_reason text, ai_model text, prompt_version text,
  source text NOT NULL,
  question text NOT NULL GENERATED ALWAYS AS (CASE WHEN source = 'rule' THEN rule_id || ' v' || rule_version::text ELSE recommendation_id::text END) STORED,      -- what the supervisor accepts or rejects: a version of a rule, or one idea of the AI
  plan_id text NOT NULL, priority real, penalty real NOT NULL, score real, score_parts jsonb NOT NULL, days_in_a_row int NOT NULL, run_id uuid NOT NULL,
  is_current boolean NOT NULL DEFAULT true,       -- false: a later run of the same day no longer has it
  saved_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE recommendation ADD COLUMN IF NOT EXISTS rule_limit text NOT NULL DEFAULT '';      -- the rule's limit in words
ALTER TABLE recommendation ADD COLUMN IF NOT EXISTS cleared boolean NOT NULL DEFAULT false;     -- fired yesterday, not today
CREATE INDEX IF NOT EXISTS recommendation_day ON recommendation (campaign_number, day, facility);

CREATE OR REPLACE VIEW insights_current AS
WITH latest AS (
  SELECT DISTINCT ON (r.tenant_id, r.campaign_number, r.campaign_day, rr.rule_id)
    rr.run_id, rr.rule_id, rr.status
  FROM insights_run_rule rr JOIN insights_run r USING (run_id)
  JOIN insights_run_finish f USING (run_id)        -- a run still being saved is not shown
  WHERE rr.status IN ('OK', 'DISABLED')
  ORDER BY r.tenant_id, r.campaign_number, r.campaign_day, rr.rule_id, r.started_at DESC
)
SELECT i.*
FROM insights i JOIN latest l ON l.run_id = i.run_id AND l.rule_id = i.rule_id
WHERE l.status = 'OK';

-- The cards that Superset and the app should show. Rules in one group that
-- fired for the same place become one card: the most urgent rule leads, and
-- "evidence" lists every rule behind the card.
CREATE OR REPLACE VIEW insights_cards AS
WITH fired AS (
  SELECT *,
    array_position(ARRAY['CRITICAL','HIGH','MEDIUM','LOW'], severity) AS severity_rank,
    CASE WHEN rule_group = '' THEN rule_id ELSE rule_group END AS card
  FROM insights_current
  WHERE triggered
)
SELECT DISTINCT ON (tenant_id, campaign_number, campaign_day, boundary_code, subject_key, card)
  *,
  max(days_flagged) OVER same_card AS card_days_flagged,
  jsonb_agg(jsonb_build_object('id', id, 'ruleId', rule_id, 'ruleVersion', rule_version,
                               'summary', evidence_summary)) OVER same_card AS evidence
FROM fired
WINDOW same_card AS (
  PARTITION BY tenant_id, campaign_number, campaign_day, boundary_code, subject_key, card
  ORDER BY severity_rank, rule_id
  ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
)
ORDER BY tenant_id, campaign_number, campaign_day, boundary_code, subject_key, card, severity_rank, rule_id;


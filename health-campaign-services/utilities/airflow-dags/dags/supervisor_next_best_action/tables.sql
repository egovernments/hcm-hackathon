-- The insights DAG's own tables (dags/supervisor_next_best_action/db_store.py), in the schema named by the
-- setting INSIGHTS_DB_SCHEMA, default nba. Apply once: running it again changes nothing. The recommendation engine keeps its tables in the same schema (nba.run, nba.recommendation, ...);
-- ours all start with insights_, so neither writes into the other's.
-- Insert-only: a run is saved in one transaction, whole or not at all.
-- Another schema: change the name in these two lines (public for public or an empty setting), and set INSIGHTS_DB_SCHEMA.
CREATE SCHEMA IF NOT EXISTS nba;
SET search_path TO nba;

-- One card per health facility and rule, with the carrés (areas) and teams (workers) where it fired, or with
-- cleared = true where it fired yesterday and not today. Same columns as nba.recommendation plus cleared, except areas,
-- area_names and workers: plain comma-separated text ("C28, C29") here, text[] there.
CREATE TABLE IF NOT EXISTS insights_recommendation (
  recommendation_id uuid PRIMARY KEY, tenant_id text NOT NULL, campaign_number text NOT NULL, campaign_type text NOT NULL, day date NOT NULL, campaign_day int NOT NULL, facility text NOT NULL,
  level_two_code text, level_three_code text, level_four_code text, level_five_code text,      -- state, LGA, ward, facility: for filters
  rule_id text NOT NULL, rule_version int NOT NULL,      -- the version of this rule, not of the whole record
  severity text NOT NULL, rank int NOT NULL, areas text NOT NULL, area_names text NOT NULL, workers text NOT NULL,
  children int NOT NULL, issue text NOT NULL, detail text NOT NULL, evidence jsonb NOT NULL,
  action text NOT NULL, standard_action text NOT NULL, action_by text NOT NULL, ai_reason text, ai_model text, prompt_version text,
  source text NOT NULL,
  question text NOT NULL GENERATED ALWAYS AS (CASE WHEN source = 'rule' THEN rule_id || ' v' || rule_version::text ELSE recommendation_id::text END) STORED,      -- what the supervisor accepts or rejects: a version of a rule, or one idea of the AI
  plan_id text NOT NULL, priority real, penalty real NOT NULL, score real, score_parts jsonb NOT NULL, days_in_a_row int NOT NULL, run_id uuid NOT NULL,
  rule_limit text NOT NULL DEFAULT '',              -- the rule's limit in words
  cleared boolean NOT NULL DEFAULT false,           -- fired yesterday, not today
  is_current boolean NOT NULL DEFAULT true,       -- false: a later run of the same day no longer has it
  saved_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS insights_recommendation_day ON insights_recommendation (campaign_number, day, facility);

-- The readiness log: one row per run.
CREATE TABLE IF NOT EXISTS insights_run (
  run_id uuid PRIMARY KEY, tenant_id text NOT NULL, campaign_number text NOT NULL, campaign_day int NOT NULL,
  started_at timestamptz NOT NULL, meeting_at timestamptz NOT NULL,
  status text NOT NULL);            -- SUCCESS, PARTIAL, FAILED

-- One row per rule of a run, with the exact rule used.
CREATE TABLE IF NOT EXISTS insights_run_rule (
  run_id uuid NOT NULL REFERENCES insights_run, rule_id text NOT NULL, rule_version int,
  status text NOT NULL,             -- OK, DISABLED, BLOCKED, FAILED
  message text, rule jsonb NOT NULL,
  PRIMARY KEY (run_id, rule_id));

-- The end of a run, and the mark that the day is saved.
CREATE TABLE IF NOT EXISTS insights_run_finish (
  run_id uuid PRIMARY KEY, finished_at timestamptz NOT NULL, status text NOT NULL, error text,
  placement text);                  -- how many records were placed by GPS, and how many by selected carré

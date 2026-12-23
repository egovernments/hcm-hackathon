CREATE SCHEMA IF NOT EXISTS nba;
-- One row per run of the job, also a failed one, with the rules it used.
CREATE TABLE IF NOT EXISTS nba.run (
  run_id uuid PRIMARY KEY, campaign_number text NOT NULL, campaign_type text NOT NULL, day date NOT NULL, as_of text NOT NULL, rules_hash text NOT NULL, rule_version int NOT NULL, rules_source text NOT NULL, rules jsonb NOT NULL,
  status text NOT NULL, facilities int NOT NULL, actions int NOT NULL, ai_actions int NOT NULL, feedback_rows int NOT NULL, error text NOT NULL,      -- feedback_rows: earlier decisions used
  started_at timestamptz NOT NULL, finished_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS run_day ON nba.run (campaign_number, day, finished_at DESC);
-- Each community or worker found by the newest list of a day, before joining. Tomorrow's list counts the days in a row from it.
CREATE TABLE IF NOT EXISTS nba.signal (
  run_id uuid NOT NULL, campaign_number text NOT NULL, day date NOT NULL, facility text NOT NULL, rule_id text NOT NULL, area text NOT NULL, worker_id text NOT NULL, days_in_a_row int NOT NULL, evidence jsonb NOT NULL);
CREATE INDEX IF NOT EXISTS signal_day ON nba.signal (campaign_number, day);
CREATE INDEX IF NOT EXISTS signal_run ON nba.signal (run_id);
-- Unchanged facts never cost a second AI call.
CREATE TABLE IF NOT EXISTS nba.ai_answer (
  sheet_hash text NOT NULL, model text NOT NULL, prompt_version text NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (sheet_hash, model, prompt_version));
-- One row per facility and day, also without any problem: opening lines and main numbers.
CREATE TABLE IF NOT EXISTS nba.facility_day (
  tenant_id text NOT NULL, campaign_number text NOT NULL, day date NOT NULL, facility text NOT NULL, facility_name text NOT NULL,
  level_two_code text, level_three_code text, level_four_code text, level_five_code text,      -- state, LGA, ward, facility: for filters
  summary text NOT NULL, summary_by text NOT NULL, facts jsonb NOT NULL,
  sheet jsonb NOT NULL, sheet_hash text NOT NULL, -- all facts the AI may use
  checked jsonb NOT NULL DEFAULT '{}',            -- rule -> the last day its check covers; a rule that is not here was not checked
  run_id uuid NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (campaign_number, day, facility));
-- Each recommendation the supervisor could see, so an unanswered one is also known.
CREATE TABLE IF NOT EXISTS nba.recommendation (
  recommendation_id uuid PRIMARY KEY, tenant_id text NOT NULL, campaign_number text NOT NULL, campaign_type text NOT NULL, day date NOT NULL, campaign_day int NOT NULL, facility text NOT NULL,
  level_two_code text, level_three_code text, level_four_code text, level_five_code text,      -- state, LGA, ward, facility: for filters
  rule_id text NOT NULL, rule_version int NOT NULL, severity text NOT NULL, rank int NOT NULL, areas text[] NOT NULL, area_names text[] NOT NULL, workers text[] NOT NULL,
  children int NOT NULL, issue text NOT NULL, detail text NOT NULL, evidence jsonb NOT NULL,
  action text NOT NULL, standard_action text NOT NULL, action_by text NOT NULL, ai_reason text, ai_model text, prompt_version text,
  source text NOT NULL, plan_id text NOT NULL, priority real, penalty real NOT NULL, score real, score_parts jsonb NOT NULL, days_in_a_row int NOT NULL, run_id uuid NOT NULL,
  is_current boolean NOT NULL DEFAULT true,       -- false: a later run of the same day no longer has it
  saved_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS recommendation_day ON nba.recommendation (campaign_number, day, facility);
-- The supervisor's feedback. It never changes the rules or that day's list. Rows are only added: a changed mind is a new row, and the newest one counts.
CREATE TABLE IF NOT EXISTS nba.decision (
  decision_id uuid PRIMARY KEY,                   -- made on the phone, so sending twice is safe
  recommendation_id uuid NOT NULL REFERENCES nba.recommendation,
  decision text NOT NULL CHECK (decision IN ('ACCEPTED', 'CHANGED', 'REJECTED')),
  shown_action text NOT NULL,                     -- the text on the phone at that moment
  final_action text,                              -- the supervisor's own action; severity comes only from the rules
  reason_code text CHECK (reason_code IN ('UNSUITABLE_ACTION', 'NO_RESOURCES', 'WRONG_TIME', 'INACCURATE_EVIDENCE', 'ALREADY_DONE', 'DUPLICATE', 'OUTSIDE_RESPONSIBILITY', 'OTHER_PRIORITY', 'OTHER')),
  reason text,
  decided_by text NOT NULL, decided_by_role text NOT NULL, decided_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  device_id text, app_version text,
  CHECK (decision = 'ACCEPTED' OR reason_code IS NOT NULL),
  CHECK (reason_code IS DISTINCT FROM 'OTHER' OR length(trim(coalesce(reason, ''))) > 0),
  CHECK (decision <> 'CHANGED' OR length(trim(coalesce(final_action, ''))) > 0));
CREATE INDEX IF NOT EXISTS decision_rec ON nba.decision (recommendation_id, received_at DESC);
CREATE OR REPLACE FUNCTION nba.no_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'nba.decision rows cannot be changed or deleted'; END $$;
CREATE OR REPLACE TRIGGER decision_append_only BEFORE UPDATE OR DELETE ON nba.decision FOR EACH ROW EXECUTE FUNCTION nba.no_change();
-- What the penalty and the AI learn from: every recommendation with its newest decision (NO_RESPONSE when there is none).
-- solved_next_day: the first later list that really checked this rule with newer data (at most two days later: at 17:00 coverage is known only up to
-- the day before) no longer has this problem in this place. Null = no such list, so we do not know.
CREATE OR REPLACE VIEW nba.penalty_input AS
SELECT r.recommendation_id, r.tenant_id, r.campaign_number, r.campaign_type, r.plan_id, r.day, r.campaign_day, r.facility, r.rule_id, r.rule_version, r.source, r.action_by, r.ai_model, r.prompt_version,
  r.areas, r.workers, r.issue, r.detail, r.days_in_a_row,
  coalesce(d.decision, 'NO_RESPONSE') AS decision, coalesce(d.shown_action, r.action) AS recommended_action,
  CASE d.decision WHEN 'ACCEPTED' THEN d.shown_action WHEN 'CHANGED' THEN coalesce(d.final_action, d.shown_action) WHEN 'REJECTED' THEN d.final_action END AS final_action,
  r.severity,
  d.reason_code, d.reason, d.decided_by, d.decided_by_role, d.decided_at,
  CASE WHEN later.day IS NOT NULL THEN NOT EXISTS (SELECT 1 FROM nba.recommendation n WHERE n.campaign_number = r.campaign_number AND n.facility = r.facility AND n.day = later.day
                     AND n.rule_id = r.rule_id AND n.is_current AND (r.areas = '{}' OR n.areas && r.areas)) END AS solved_next_day
FROM nba.recommendation r
LEFT JOIN LATERAL (SELECT * FROM nba.decision x WHERE x.recommendation_id = r.recommendation_id ORDER BY received_at DESC, decided_at DESC LIMIT 1) d ON true
LEFT JOIN LATERAL (SELECT f.day FROM nba.facility_day f WHERE f.campaign_number = r.campaign_number AND f.facility = r.facility AND f.day BETWEEN r.day + 1 AND r.day + 2
  AND (f.checked ->> r.rule_id)::date > r.day ORDER BY f.day LIMIT 1) later ON true
WHERE r.is_current OR d.decision IS NOT NULL;
-- What the AI changed in a campaign's own rules in MDMS, and why.
CREATE TABLE IF NOT EXISTS nba.rule_change (
  change_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tenant_id text NOT NULL, campaign_number text NOT NULL, campaign_type text NOT NULL, day date NOT NULL, from_version int NOT NULL, to_version int NOT NULL,
  rule_id text NOT NULL, field text NOT NULL, old_value text NOT NULL, new_value text NOT NULL, why text NOT NULL, answers int NOT NULL, facilities int NOT NULL, ai_model text NOT NULL, prompt_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (campaign_number, day, rule_id, field));
-- Suggested changes to the default rules of a campaign type. Only the campaign manager changes those.
CREATE TABLE IF NOT EXISTS nba.rule_suggestion (
  campaign_type text NOT NULL, rule_id text NOT NULL, field text NOT NULL, default_value text NOT NULL, suggested_value text NOT NULL, why text NOT NULL, answers int NOT NULL, facilities int NOT NULL, campaigns int NOT NULL,
  made_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (campaign_type, rule_id, field));
-- What Superset reads: the six columns of the meeting table, plus filters. The app service reads the same rows.
CREATE OR REPLACE VIEW nba.action_list AS
SELECT r.tenant_id, r.recommendation_id, r.run_id, r.campaign_number, r.campaign_type, r.day, r.campaign_day, r.facility, f.facility_name, r.level_two_code, r.level_three_code, r.level_four_code, r.level_five_code,
  r.rank, array_position(ARRAY['critical', 'high', 'medium', 'low'], r.severity) AS severity_rank, r.severity AS "Severity",
  coalesce((SELECT string_agg(left(w, 8), ', ' ORDER BY n) FROM unnest(r.workers) WITH ORDINALITY AS t(w, n)), '') AS "Team",
  CASE WHEN r.area_names = '{}' THEN f.facility_name ELSE array_to_string(r.area_names, ', ') END AS "Locality",
  r.issue AS "Issue", r.detail AS "Detail", r.action AS "Action for tomorrow",
  r.days_in_a_row > 1 AS also_flagged_yesterday, r.days_in_a_row, r.children, r.rule_id, r.rule_version, r.plan_id, r.priority, r.penalty, r.score, r.score_parts, r.source, r.action_by, r.ai_reason, r.ai_model, r.prompt_version
FROM nba.recommendation r JOIN nba.facility_day f USING (campaign_number, day, facility) WHERE r.is_current;
CREATE OR REPLACE VIEW nba.facility_list AS      -- header and facility filter
SELECT tenant_id, campaign_number, day, facility, facility_name, level_two_code, level_three_code, level_four_code, level_five_code, summary, summary_by,
  (facts ->> 'target')::int AS target, (facts ->> 'given')::int AS given, (facts ->> 'coverage')::float AS coverage, (facts ->> 'forecast')::float AS forecast, (facts ->> 'plan')::float AS plan, checked, run_id, saved_at
FROM nba.facility_day;

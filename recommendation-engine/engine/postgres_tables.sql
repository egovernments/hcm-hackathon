CREATE SCHEMA IF NOT EXISTS nba;
-- What the app shows for one facility and day: opening lines and main numbers.
CREATE TABLE IF NOT EXISTS nba.facility_day (
  tenant_id text NOT NULL, campaign_number text NOT NULL, day date NOT NULL, facility text NOT NULL, facility_name text NOT NULL, summary text NOT NULL, facts jsonb NOT NULL,
  run_id uuid NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (campaign_number, day, facility));
-- Copy of each recommendation the supervisor could see, so an unanswered one is also known.
CREATE TABLE IF NOT EXISTS nba.recommendation (
  recommendation_id uuid PRIMARY KEY, tenant_id text NOT NULL, campaign_number text NOT NULL, campaign_type text NOT NULL, day date NOT NULL, campaign_day int NOT NULL, facility text NOT NULL,
  level_two_code text, level_three_code text, level_four_code text, level_five_code text,      -- state, LGA, ward, facility: for filters
  rule_id text NOT NULL, rule_version int NOT NULL, severity text NOT NULL, rank int NOT NULL, areas text[] NOT NULL, area_names text[] NOT NULL, workers text[] NOT NULL,
  issue text NOT NULL, detail text NOT NULL, action text NOT NULL, action_by text NOT NULL, ai_reason text, ai_model text, prompt_version text,
  source text NOT NULL, plan_id text NOT NULL, priority real, penalty real NOT NULL, days_in_a_row int NOT NULL, run_id uuid NOT NULL,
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
-- solved_next_day: the next day's list no longer has this problem in this place; null = there is no list for the next day.
CREATE OR REPLACE VIEW nba.penalty_input AS
SELECT r.recommendation_id, r.tenant_id, r.campaign_number, r.campaign_type, r.plan_id, r.day, r.campaign_day, r.facility, r.rule_id, r.rule_version, r.source, r.action_by, r.ai_model, r.prompt_version,
  r.areas, r.workers, r.issue, r.detail, r.days_in_a_row,
  coalesce(d.decision, 'NO_RESPONSE') AS decision, coalesce(d.shown_action, r.action) AS recommended_action,
  CASE d.decision WHEN 'ACCEPTED' THEN d.shown_action WHEN 'CHANGED' THEN coalesce(d.final_action, d.shown_action) WHEN 'REJECTED' THEN d.final_action END AS final_action,
  r.severity,
  d.reason_code, d.reason, d.decided_by, d.decided_by_role, d.decided_at,
  CASE WHEN EXISTS (SELECT 1 FROM nba.facility_day f WHERE f.campaign_number = r.campaign_number AND f.facility = r.facility AND f.day = r.day + 1)
    THEN NOT EXISTS (SELECT 1 FROM nba.recommendation n WHERE n.campaign_number = r.campaign_number AND n.facility = r.facility AND n.day = r.day + 1
                     AND n.rule_id = r.rule_id AND n.is_current AND (r.areas = '{}' OR n.areas && r.areas)) END AS solved_next_day
FROM nba.recommendation r
LEFT JOIN LATERAL (SELECT * FROM nba.decision x WHERE x.recommendation_id = r.recommendation_id ORDER BY received_at DESC, decided_at DESC LIMIT 1) d ON true
WHERE r.is_current OR d.decision IS NOT NULL;

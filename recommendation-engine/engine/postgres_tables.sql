CREATE SCHEMA IF NOT EXISTS nba;
-- One row per run of the job, also a failed one, with the rules it used.
CREATE TABLE IF NOT EXISTS nba.run (
  run_id uuid PRIMARY KEY, campaign_number text NOT NULL, campaign_type text NOT NULL, day date NOT NULL, as_of text NOT NULL, rules_hash text NOT NULL, rule_version int NOT NULL, rules_source text NOT NULL, rules jsonb NOT NULL,
  status text NOT NULL, facilities int NOT NULL, actions int NOT NULL, ai_actions int NOT NULL, feedback_rows int NOT NULL, error text NOT NULL,      -- feedback_rows: earlier decisions used. error of a success: the list is complete, but some AI texts are missing
  started_at timestamptz NOT NULL, finished_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE nba.run ADD COLUMN IF NOT EXISTS meeting_at timestamptz;      -- when the list had to be ready, for the share of days that were in time. Null: a run by hand of this engine, which does not know it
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
  rule_id text NOT NULL, rule_version int NOT NULL,      -- the version of this rule, not of the whole record
  severity text NOT NULL, rank int NOT NULL, areas text[] NOT NULL, area_names text[] NOT NULL, workers text[] NOT NULL,
  children int NOT NULL, issue text NOT NULL, detail text NOT NULL, evidence jsonb NOT NULL,
  action text NOT NULL, standard_action text NOT NULL, action_by text NOT NULL, ai_reason text, ai_model text, prompt_version text,
  source text NOT NULL,
  question text NOT NULL GENERATED ALWAYS AS (CASE WHEN source = 'rule' THEN rule_id || ' v' || rule_version::text ELSE recommendation_id::text END) STORED,      -- what the supervisor accepts or rejects: a version of a rule, or one idea of the AI. When the AI wrote the action (action_by), the app service asks about this card only
  plan_id text NOT NULL, priority real, penalty real NOT NULL, score real, score_parts jsonb NOT NULL, days_in_a_row int NOT NULL, run_id uuid NOT NULL,
  is_current boolean NOT NULL DEFAULT true,       -- false: a later run of the same day no longer has it
  saved_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE nba.recommendation ADD COLUMN IF NOT EXISTS rule_limit text NOT NULL DEFAULT '';      -- the limit of the rule in words, for the reader. Empty: an idea of the AI
ALTER TABLE nba.recommendation ADD COLUMN IF NOT EXISTS team_names text NOT NULL DEFAULT '';      -- login name of the worker; a TM- code where the source keeps the login encrypted (sql/teams.sql). Empty: the row is not about one worker
DO $$ BEGIN      -- until 23 Dec 2026 it was a list. The two views below read it, so they are made again
  IF (SELECT data_type FROM information_schema.columns WHERE table_schema = 'nba' AND table_name = 'recommendation' AND column_name = 'team_names') = 'ARRAY' THEN
    DROP VIEW IF EXISTS nba.penalty_input, nba.action_list;
    ALTER TABLE nba.recommendation ALTER COLUMN team_names DROP DEFAULT, ALTER COLUMN team_names TYPE text USING array_to_string(team_names, ', '), ALTER COLUMN team_names SET DEFAULT '';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS recommendation_day ON nba.recommendation (campaign_number, day, facility);
-- Accept or reject: each supervisor answers a rule once per version of the rule, or once per card when the AI wrote the action. Feedback never changes the rules or that day's list.
CREATE TABLE IF NOT EXISTS nba.decision (
  decision_id uuid PRIMARY KEY,
  recommendation_id uuid NOT NULL REFERENCES nba.recommendation,      -- the card on which it was answered
  campaign_number text NOT NULL, question text NOT NULL,              -- what was answered, see app_api.py: ASKED
  decision text NOT NULL CHECK (decision IN ('ACCEPTED', 'REJECTED')),
  shown_action text NOT NULL,                     -- the text of the card at that moment
  reason_code text CHECK (reason_code IN ('UNSUITABLE_ACTION', 'NO_RESOURCES', 'WRONG_TIME', 'INACCURATE_EVIDENCE', 'ALREADY_DONE', 'DUPLICATE', 'OUTSIDE_RESPONSIBILITY', 'OTHER_PRIORITY', 'OTHER')),
  reason text,
  decided_by text NOT NULL, decided_by_role text NOT NULL, decided_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_number, decided_by, question),
  CHECK (decision = 'ACCEPTED' OR coalesce(reason_code, 'OTHER') <> 'OTHER' OR length(trim(coalesce(reason, ''))) > 0));      -- a rejection needs a reason: a code, or own words
CREATE INDEX IF NOT EXISTS decision_rec ON nba.decision (recommendation_id);
-- What a supervisor would do instead. Possible at any time after the answer, as often as they like.
CREATE TABLE IF NOT EXISTS nba.suggestion (
  suggestion_id uuid PRIMARY KEY,                 -- made on the phone or here; the same one is saved once
  recommendation_id uuid NOT NULL REFERENCES nba.recommendation, suggestion text NOT NULL CHECK (length(trim(suggestion)) > 0),
  suggested_by text NOT NULL, suggested_by_role text NOT NULL, suggested_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS suggestion_rec ON nba.suggestion (recommendation_id);
CREATE OR REPLACE FUNCTION nba.no_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'rows of nba.% cannot be changed or deleted', TG_TABLE_NAME; END $$;
CREATE OR REPLACE TRIGGER decision_append_only BEFORE UPDATE OR DELETE ON nba.decision FOR EACH ROW EXECUTE FUNCTION nba.no_change();
CREATE OR REPLACE TRIGGER suggestion_append_only BEFORE UPDATE OR DELETE ON nba.suggestion FOR EACH ROW EXECUTE FUNCTION nba.no_change();
-- What the penalty and the AI learn from: every recommendation with each answer to it. SUGGESTED = only a suggestion, because this supervisor answered the rule on an earlier card.
-- NO_RESPONSE = nothing on this card. final_action = the supervisor's own suggestion, or the accepted text.
-- solved_next_day: the first later list that really checked this rule with newer data (at most two days later: at 17:00 coverage is known only up to
-- the day before) no longer has this problem in this place. Null = no such list, so we do not know.
CREATE OR REPLACE VIEW nba.penalty_input AS
SELECT r.recommendation_id, r.tenant_id, r.campaign_number, r.campaign_type, r.plan_id, r.day, r.campaign_day, r.facility, r.rule_id, r.rule_version, r.source, r.action_by, r.ai_model, r.prompt_version,
  r.areas, r.workers, r.issue, r.detail, r.days_in_a_row,
  coalesce(d.decision, 'NO_RESPONSE') AS decision, coalesce(d.shown_action, r.action) AS recommended_action, coalesce(d.suggestion, CASE WHEN d.decision = 'ACCEPTED' THEN d.shown_action END) AS final_action,
  r.severity,
  d.reason_code, d.reason, d.decided_by, d.decided_by_role, d.decided_at,
  CASE WHEN later.day IS NOT NULL THEN NOT EXISTS (SELECT 1 FROM nba.recommendation n WHERE n.campaign_number = r.campaign_number AND n.facility = r.facility AND n.day = later.day
                     AND n.rule_id = r.rule_id AND n.is_current AND CASE WHEN r.evidence #>> '{0,worker}' <> '' THEN n.workers && r.workers ELSE r.areas = '{}' OR n.areas && r.areas END) END AS solved_next_day,
  string_to_array(r.team_names, ', ') || ARRAY(SELECT jsonb_array_elements_text(coalesce(r.evidence #> '{0,evidence,names}', '[]'))) AS team_names      -- here a list: every login name that the texts may have
FROM nba.recommendation r
LEFT JOIN (SELECT coalesce(x.recommendation_id, s.recommendation_id) AS recommendation_id, coalesce(x.decision, 'SUGGESTED') AS decision, x.shown_action, x.reason_code, x.reason, s.suggestion,
             coalesce(x.decided_by, s.suggested_by) AS decided_by, coalesce(x.decided_by_role, s.suggested_by_role) AS decided_by_role, coalesce(x.decided_at, s.suggested_at) AS decided_at
           FROM nba.decision x FULL JOIN (SELECT DISTINCT ON (recommendation_id, suggested_by) * FROM nba.suggestion ORDER BY recommendation_id, suggested_by, received_at DESC, suggested_at DESC) s
             ON s.recommendation_id = x.recommendation_id AND s.suggested_by = x.decided_by) d ON d.recommendation_id = r.recommendation_id
LEFT JOIN LATERAL (SELECT f.day FROM nba.facility_day f WHERE f.campaign_number = r.campaign_number AND f.facility = r.facility AND f.day BETWEEN r.day + 1 AND r.day + 2
  AND (f.checked ->> r.rule_id)::date > r.day ORDER BY f.day LIMIT 1) later ON true
WHERE r.is_current OR d.decision IS NOT NULL;
-- What the AI changed in a campaign's own rules in MDMS, and why.
CREATE TABLE IF NOT EXISTS nba.rule_change (
  change_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tenant_id text NOT NULL, campaign_number text NOT NULL, campaign_type text NOT NULL, day date NOT NULL, from_version int NOT NULL, to_version int NOT NULL,      -- versions of the rule
  rule_id text NOT NULL, field text NOT NULL, old_value text NOT NULL, new_value text NOT NULL, why text NOT NULL, answers int NOT NULL, facilities int NOT NULL, ai_model text NOT NULL, prompt_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (campaign_number, day, rule_id, field));
-- Suggested changes to the default rules of a campaign type. Only the campaign manager changes those.
CREATE TABLE IF NOT EXISTS nba.rule_suggestion (
  campaign_type text NOT NULL, rule_id text NOT NULL, field text NOT NULL, default_value text NOT NULL, suggested_value text NOT NULL, why text NOT NULL, answers int NOT NULL, facilities int NOT NULL, campaigns int NOT NULL,
  made_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (campaign_type, rule_id, field));
-- What Superset reads: the six columns of the meeting table, the limit, the status, plus filters. The app service reads the same rows, without the solved ones.
-- status: new, repeated or solved. A solved problem was in the list of one of the last two days, and the first newer check of the same rule with the same limits does not find it.
-- It is worked out here from the lists that are saved, so it can never disagree with them, and the penalty never sees it.
CREATE OR REPLACE VIEW nba.action_list AS
SELECT r.tenant_id, r.recommendation_id, f.run_id, r.campaign_number, r.campaign_type, f.day, r.campaign_day + (f.day - r.day) AS campaign_day, r.facility, f.facility_name, r.level_two_code, r.level_three_code, r.level_four_code, r.level_five_code,
  CASE WHEN NOT r.solved THEN r.rank END AS rank, CASE WHEN r.solved THEN 5 ELSE array_position(ARRAY['critical', 'high', 'medium', 'low'], r.severity) END AS severity_rank, r.severity AS "Severity",
  r.team_names AS "Team",
  CASE WHEN r.area_names = '{}' THEN f.facility_name ELSE array_to_string(r.area_names, ', ') END AS "Locality",
  r.issue AS "Issue", CASE WHEN r.solved THEN 'Flagged on day ' || r.campaign_day || '. The newest check does not find it any more.' ELSE r.detail END AS "Detail",
  CASE WHEN r.solved THEN 'Solved, nothing to do' ELSE r.action END AS "Action for tomorrow",
  CASE WHEN r.solved THEN r.day = f.day - 1 ELSE r.days_in_a_row > 1 END AS also_flagged_yesterday, r.days_in_a_row, r.children, r.rule_id, r.rule_version, r.plan_id, r.priority, r.penalty, r.score, r.score_parts, r.source, r.action_by, r.ai_reason, r.ai_model, r.prompt_version,
  r.rule_limit AS "Limit", CASE WHEN r.solved THEN 'solved' WHEN r.days_in_a_row > 1 THEN 'repeated' ELSE 'new' END AS status
FROM nba.facility_day f CROSS JOIN LATERAL (
  SELECT r.*, false AS solved FROM nba.recommendation r WHERE r.campaign_number = f.campaign_number AND r.day = f.day AND r.facility = f.facility AND r.is_current
  UNION ALL
  SELECT r.*, true FROM nba.recommendation r JOIN nba.facility_day o ON o.campaign_number = r.campaign_number AND o.day = r.day AND o.facility = r.facility
  WHERE r.campaign_number = f.campaign_number AND r.facility = f.facility AND r.day BETWEEN f.day - 2 AND f.day - 1 AND r.is_current
    AND (f.checked ->> r.rule_id)::date > coalesce((o.checked ->> r.rule_id)::date, r.day)
    AND NOT EXISTS (SELECT 1 FROM nba.facility_day b WHERE b.campaign_number = r.campaign_number AND b.facility = r.facility AND b.day > r.day AND b.day < f.day        -- a list in between has already shown it as solved
                    AND (b.checked ->> r.rule_id)::date > coalesce((o.checked ->> r.rule_id)::date, r.day))
    AND NOT EXISTS (SELECT 1 FROM nba.recommendation n WHERE n.campaign_number = r.campaign_number AND n.facility = r.facility AND n.day > r.day AND n.day <= f.day AND n.rule_id = r.rule_id AND n.is_current
                    AND CASE WHEN r.evidence #>> '{0,worker}' <> '' THEN n.workers && r.workers ELSE r.areas = '{}' OR n.areas && r.areas OR n.workers && r.workers END)      -- a problem of one worker is solved when this worker no longer has it
    AND (SELECT count(DISTINCT x -> 'params') FROM nba.run u, jsonb_array_elements(u.rules -> 'rules') x WHERE u.run_id IN (r.run_id, f.run_id) AND x ->> 'ruleId' = r.rule_id) = 1) r;
CREATE OR REPLACE VIEW nba.facility_list AS      -- header and facility filter
SELECT tenant_id, campaign_number, day, facility, facility_name, level_two_code, level_three_code, level_four_code, level_five_code, summary, summary_by,
  (facts ->> 'target')::int AS target, (facts ->> 'given')::int AS given, (facts ->> 'coverage')::float AS coverage, (facts ->> 'forecast')::float AS forecast, (facts ->> 'plan')::float AS plan, checked, run_id, saved_at
FROM nba.facility_day;

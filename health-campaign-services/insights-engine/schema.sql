-- Postgres tables written by the engine.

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
  UNIQUE (tenant_id, campaign_number, campaign_day, rule_id, boundary_code, subject_key, rule_version)
);

-- For each rule and day, the rows from the last run in which that rule worked. Older versions stay in insights.
CREATE OR REPLACE VIEW insights_current AS
WITH latest AS (
  SELECT DISTINCT ON (r.tenant_id, r.campaign_number, r.campaign_day, rr.rule_id)
    rr.run_id, rr.rule_id, rr.status
  FROM insights_run_rule rr JOIN insights_run r USING (run_id)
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

-- Supervisor Next Best Action: output tables (Postgres).
-- One row per campaign x boundary x campaign day x rule x rule version.
-- A rerun with the same rule version replaces its rows; a new version adds rows
-- beside the old ones, so day-1 v1 rows survive a threshold change.

CREATE TABLE IF NOT EXISTS supervisor_recommendation (
    tenant_id            TEXT        NOT NULL,
    campaign_number      TEXT        NOT NULL,
    boundary_code        TEXT        NOT NULL,   -- carre (level 5) or CS (level 4)
    boundary_level       SMALLINT    NOT NULL,
    parent_boundary_code TEXT,                   -- CS code for a carre row
    boundary_name        TEXT,
    campaign_day         DATE        NOT NULL,
    rule_id              TEXT        NOT NULL,
    rule_version         TEXT        NOT NULL,
    severity             TEXT        NOT NULL,   -- CRITICAL / HIGH / MEDIUM / LOW
    severity_rank        SMALLINT    NOT NULL,   -- 1 = most severe
    metric_value         NUMERIC,
    threshold            NUMERIC,
    evidence             TEXT        NOT NULL,
    action               TEXT        NOT NULL,
    flagged_previous_day BOOLEAN     NOT NULL DEFAULT FALSE,
    run_id               TEXT        NOT NULL,
    generated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, campaign_number, boundary_code, campaign_day, rule_id, rule_version)
);

CREATE INDEX IF NOT EXISTS ix_reco_view
    ON supervisor_recommendation (campaign_number, campaign_day, severity_rank);

CREATE TABLE IF NOT EXISTS nba_run_log (
    run_id          TEXT        PRIMARY KEY,
    tenant_id       TEXT        NOT NULL,
    campaign_number TEXT        NOT NULL,
    campaign_day    DATE        NOT NULL,
    rules_version   TEXT        NOT NULL,
    status          TEXT        NOT NULL,     -- RUNNING / SUCCESS / FAILED
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ,
    carre_rows      INTEGER,
    recommendations INTEGER,
    error           TEXT
);

ALTER TABLE nba_run_log ADD COLUMN IF NOT EXISTS ready_before_meeting BOOLEAN;
ALTER TABLE nba_run_log ADD COLUMN IF NOT EXISTS note TEXT;
-- Optional Claude wording (NBA_CLAUDE=on); NULL when the step is off. The rule's
-- evidence + action stay the source of truth.
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS ai_message TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS ai_model TEXT;
-- Drill-down at any depth: codes from level 1 down to the row's own level, e.g.
-- '/NAT/ST/D1/W1/'. A supervisor filters boundary_path LIKE '%/<my code>/%' and gets
-- their own rows plus every row below them, whatever the hierarchy's depth.
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS boundary_path TEXT;
-- What the row's level is called in the campaign's boundary hierarchy (boundary-service),
-- e.g. 'LGA' or 'Health Facility'.
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS boundary_type TEXT;

-- One code column per boundary level (same names as ClickHouse dm_targets_base), for
-- filters and Superset dropdowns. A row holds its own code and its parents'; deeper
-- levels are NULL. E.g. a Ward row: level_one..level_four filled, level_five..nine NULL.
-- Level names (Country, State, LGA ...) come from boundary-service, see boundary_type.
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_one_code TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_two_code TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_three_code TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_four_code TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_five_code TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_six_code TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_seven_code TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_eight_code TEXT;
ALTER TABLE supervisor_recommendation ADD COLUMN IF NOT EXISTS level_nine_code TEXT;
DROP VIEW IF EXISTS v_supervisor_recommendation_levels;

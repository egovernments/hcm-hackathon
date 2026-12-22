-- Saved clashes and what the campaign owners decided about them.

-- One row per pair of campaigns. The pair is always stored the same way round
-- (campaign_low_id is the smaller id) so the same two campaigns never get two rows.
CREATE TABLE IF NOT EXISTS calendar_clash (
    id                       UUID          PRIMARY KEY,
    tenant_id                VARCHAR(64)   NOT NULL,
    campaign_low_id          UUID          NOT NULL REFERENCES calendar_campaign (id) ON DELETE CASCADE,
    campaign_high_id         UUID          NOT NULL REFERENCES calendar_campaign (id) ON DELETE CASCADE,
    -- what the rules found: CLASH, COMBINE, COMBINE_WITHIN_WINDOW
    type                     VARCHAR(32)   NOT NULL,
    -- where it stands: OPEN, CONFIRMED_CLASH, COMBINE_PROPOSED, COMBINED, RESOLVED
    status                   VARCHAR(32)   NOT NULL,
    shared_boundaries        TEXT[]        NOT NULL,
    shared_boundary_count    INT           NOT NULL,
    overlap_start            BIGINT,
    overlap_end              BIGINT,
    overlap_days             INT,
    gap_days                 INT,
    reason                   TEXT          NOT NULL,
    proposed_by_campaign_id  UUID,
    resolution_note          TEXT,
    created_time             BIGINT        NOT NULL,
    last_modified_time       BIGINT        NOT NULL,
    resolved_time            BIGINT,
    CONSTRAINT uk_calendar_clash_pair UNIQUE (campaign_low_id, campaign_high_id),
    CONSTRAINT chk_calendar_clash_pair_order CHECK (campaign_low_id < campaign_high_id)
);

CREATE INDEX IF NOT EXISTS idx_calendar_clash_high ON calendar_clash (campaign_high_id);
CREATE INDEX IF NOT EXISTS idx_calendar_clash_tenant_status ON calendar_clash (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_calendar_clash_boundaries ON calendar_clash USING GIN (shared_boundaries);

-- Everything that happened to a clash, oldest first: found, decisions, closed, reopened.
CREATE TABLE IF NOT EXISTS calendar_clash_history (
    id                   BIGSERIAL     PRIMARY KEY,
    clash_id             UUID          NOT NULL REFERENCES calendar_clash (id) ON DELETE CASCADE,
    action               VARCHAR(32)   NOT NULL,
    acting_campaign_id   UUID,
    acted_by             VARCHAR(256),
    note                 TEXT,
    from_status          VARCHAR(32),
    to_status            VARCHAR(32)   NOT NULL,
    created_time         BIGINT        NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_calendar_clash_history_clash ON calendar_clash_history (clash_id, id);

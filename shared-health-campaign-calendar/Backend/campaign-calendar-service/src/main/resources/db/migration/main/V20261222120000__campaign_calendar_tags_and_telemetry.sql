-- Tags and a link to the full plan on each campaign, and a plain log of what happens (telemetry).

ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS plan_url VARCHAR(1000);
CREATE INDEX IF NOT EXISTS idx_calendar_campaign_tags ON calendar_campaign USING GIN (tags);

-- One row per thing that happened. No personal data: no names, emails or user ids.
CREATE TABLE IF NOT EXISTS calendar_telemetry_event (
    id             BIGSERIAL     PRIMARY KEY,
    tenant_id      VARCHAR(64)   NOT NULL,
    event          VARCHAR(48)   NOT NULL,
    campaign_id    UUID,
    clash_id       UUID,
    source_system  VARCHAR(32),
    details        JSONB,
    created_time   BIGINT        NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_calendar_telemetry_tenant_time ON calendar_telemetry_event (tenant_id, created_time);

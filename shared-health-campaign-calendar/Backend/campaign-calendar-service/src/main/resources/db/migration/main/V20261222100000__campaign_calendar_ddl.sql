-- Shared Health Campaign Calendar: campaigns and clash rules.
-- Dates are epoch milliseconds (BIGINT), as in HCM / DIGIT.

CREATE TABLE IF NOT EXISTS calendar_campaign (
    id                  UUID          PRIMARY KEY,
    tenant_id           VARCHAR(64)   NOT NULL,
    source_system       VARCHAR(32)   NOT NULL,
    external_id         VARCHAR(128)  NOT NULL,
    campaign_number     VARCHAR(128),
    name                VARCHAR(512)  NOT NULL,
    project_type        VARCHAR(128)  NOT NULL,
    organisation_name   VARCHAR(256),
    hierarchy_type      VARCHAR(128),
    status              VARCHAR(32)   NOT NULL,
    start_date          BIGINT        NOT NULL,
    end_date            BIGINT        NOT NULL,
    additional_details  JSONB,
    created_time        BIGINT        NOT NULL,
    last_modified_time  BIGINT        NOT NULL,
    CONSTRAINT uk_calendar_campaign_source UNIQUE (tenant_id, source_system, external_id),
    CONSTRAINT chk_calendar_campaign_dates CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_calendar_campaign_tenant_dates
    ON calendar_campaign (tenant_id, start_date, end_date);

-- Every boundary the campaign covers, at every level HCM sends.
CREATE TABLE IF NOT EXISTS calendar_campaign_boundary (
    campaign_id    UUID          NOT NULL REFERENCES calendar_campaign (id) ON DELETE CASCADE,
    boundary_code  VARCHAR(256)  NOT NULL,
    boundary_type  VARCHAR(128)  NOT NULL,
    PRIMARY KEY (campaign_id, boundary_code)
);

CREATE INDEX IF NOT EXISTS idx_calendar_campaign_boundary_code
    ON calendar_campaign_boundary (boundary_code);

-- Delivery windows (HCM delivery cycles). No rows means the whole campaign window.
CREATE TABLE IF NOT EXISTS calendar_campaign_window (
    campaign_id  UUID    NOT NULL REFERENCES calendar_campaign (id) ON DELETE CASCADE,
    seq          INT     NOT NULL,
    start_date   BIGINT  NOT NULL,
    end_date     BIGINT  NOT NULL,
    PRIMARY KEY (campaign_id, seq),
    CONSTRAINT chk_calendar_campaign_window_dates CHECK (end_date >= start_date)
);

-- Clash rules per tenant (country). tenant_id 'default' applies when a tenant has no row.
CREATE TABLE IF NOT EXISTS calendar_clash_setting (
    tenant_id            VARCHAR(64)   PRIMARY KEY,
    check_boundary_type  VARCHAR(128)  NOT NULL,
    window_days          INT           NOT NULL,
    CONSTRAINT chk_calendar_clash_setting_window CHECK (window_days BETWEEN 0 AND 365)
);

-- Campaign types that can be delivered together. Order of the two types does not matter.
CREATE TABLE IF NOT EXISTS calendar_combinable_pair (
    id         BIGSERIAL     PRIMARY KEY,
    tenant_id  VARCHAR(64)   NOT NULL,
    type_a     VARCHAR(128)  NOT NULL,
    type_b     VARCHAR(128)  NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_calendar_combinable_pair
    ON calendar_combinable_pair (tenant_id, LEAST(lower(type_a), lower(type_b)), GREATEST(lower(type_a), lower(type_b)));

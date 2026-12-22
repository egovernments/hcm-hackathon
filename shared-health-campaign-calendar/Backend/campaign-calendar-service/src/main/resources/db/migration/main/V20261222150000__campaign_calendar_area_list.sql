-- The area list: every place is identified by its NAME PATH (country / province / district / ...),
-- which stays the same everywhere. HCM codes change between clusters and hierarchy types, so they are
-- only aliases that point to a place.

CREATE TABLE IF NOT EXISTS calendar_area (
    area_key      VARCHAR(1000)  PRIMARY KEY,   -- normalised path, e.g. nigeria/plateau/bassa
    name          VARCHAR(256)   NOT NULL,      -- as written, e.g. Bassa
    name_key      VARCHAR(256)   NOT NULL,      -- normalised name, e.g. bassa
    level         INT            NOT NULL,      -- 1 = country, 2 = the level under it, ...
    level_name    VARCHAR(128),                 -- e.g. District (from the uploaded file's header)
    parent_key    VARCHAR(1000),
    country_key   VARCHAR(256)   NOT NULL,
    display_path  TEXT           NOT NULL,      -- e.g. Nigeria / Plateau / Bassa
    created_time  BIGINT         NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_calendar_area_parent ON calendar_area (parent_key);
CREATE INDEX IF NOT EXISTS idx_calendar_area_country_name ON calendar_area (country_key, name_key);
CREATE INDEX IF NOT EXISTS idx_calendar_area_key_prefix ON calendar_area (area_key text_pattern_ops);

-- An HCM code (in one hierarchy type) and the place it means.
CREATE TABLE IF NOT EXISTS calendar_area_alias (
    hierarchy_type  VARCHAR(128)   NOT NULL,
    code            VARCHAR(256)   NOT NULL,
    area_key        VARCHAR(1000)  NOT NULL REFERENCES calendar_area (area_key) ON DELETE CASCADE,
    PRIMARY KEY (hierarchy_type, code)
);

-- The places a campaign covers, as it listed them (resolved from codes or names).
CREATE TABLE IF NOT EXISTS calendar_campaign_area (
    campaign_id  UUID           NOT NULL REFERENCES calendar_campaign (id) ON DELETE CASCADE,
    area_key     VARCHAR(1000)  NOT NULL,
    level        INT            NOT NULL,
    PRIMARY KEY (campaign_id, area_key)
);
CREATE INDEX IF NOT EXISTS idx_calendar_campaign_area_key ON calendar_campaign_area (area_key text_pattern_ops);

-- Where a campaign runs at the check level (for example its districts), used to find campaigns that may
-- share a place. A key is an area key, or "code:<CODE>" when the area list for its codes is not loaded.
CREATE TABLE IF NOT EXISTS calendar_campaign_index (
    campaign_id  UUID           NOT NULL REFERENCES calendar_campaign (id) ON DELETE CASCADE,
    index_key    VARCHAR(1000)  NOT NULL,
    PRIMARY KEY (campaign_id, index_key)
);
CREATE INDEX IF NOT EXISTS idx_calendar_campaign_index_key ON calendar_campaign_index (index_key);

-- The country a campaign runs in (first part of its area path), so campaigns are compared by country,
-- never by tenant or cluster.
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS country_key VARCHAR(256);
CREATE INDEX IF NOT EXISTS idx_calendar_campaign_country ON calendar_campaign (country_key);

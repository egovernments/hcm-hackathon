-- Area lists fetched from an open source (OpenStreetMap), once per country.
CREATE TABLE IF NOT EXISTS calendar_area_import (
    country_key    VARCHAR(256)  NOT NULL,
    source         VARCHAR(32)   NOT NULL,      -- OSM
    country_code   VARCHAR(8),                  -- ISO 3166-1, e.g. NG
    levels         TEXT,                        -- e.g. 4=Province,6=District
    places         INT           NOT NULL,
    fetched_time   BIGINT        NOT NULL,
    PRIMARY KEY (country_key, source)
);

-- How a place name from a campaign was matched to the area list: HCM codes (read as names) and partners' names.
-- A correction (close spelling or AI) is kept here so the administrator can check it, and a name that could not be
-- matched waits here until the administrator picks its place.
CREATE TABLE IF NOT EXISTS calendar_area_match (
    id              UUID           PRIMARY KEY,
    country_key     VARCHAR(256)   NOT NULL,
    source          VARCHAR(16)    NOT NULL,     -- HCM_CODE or NAME
    hierarchy_type  VARCHAR(128)   NOT NULL DEFAULT '',  -- for HCM codes; '' for names
    given           VARCHAR(1000)  NOT NULL,     -- the code, or the name path's key as given
    given_name      VARCHAR(256)   NOT NULL,     -- the name read from it, e.g. Jamaare
    parent_key      VARCHAR(1000),               -- the place it was looked for under
    area_key        VARCHAR(1000)  REFERENCES calendar_area (area_key) ON DELETE SET NULL,
    method          VARCHAR(16)    NOT NULL,     -- EXACT, CLOSE, AI, ADMIN, NONE
    status          VARCHAR(16)    NOT NULL,     -- MATCHED, CORRECTED, CONFIRMED, NEEDS_MATCHING
    created_time    BIGINT         NOT NULL,
    last_modified_time BIGINT      NOT NULL,
    UNIQUE (source, hierarchy_type, given)
);
CREATE INDEX IF NOT EXISTS idx_calendar_area_match_status ON calendar_area_match (country_key, status);

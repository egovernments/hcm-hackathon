-- Fast free-text search (SearchCriteria.text of /v1/campaign/_search and /v1/calendar/campaigns.ics).
-- A "contains" search (ILIKE '%word%') cannot use an ordinary index; trigram indexes (pg_trgm) serve it.
-- Where the database user may not create the extension, nothing fails: the search still works, without these
-- indexes, and a notice says so.

DO $$
BEGIN
    BEGIN
        CREATE EXTENSION IF NOT EXISTS pg_trgm;
    EXCEPTION WHEN insufficient_privilege OR feature_not_supported OR undefined_file OR undefined_object THEN
        RAISE NOTICE 'pg_trgm is not available here: campaign text search runs without trigram indexes';
    END;
END $$;

-- Tags as one text, for one index (array_to_string itself may not be used in an index).
CREATE OR REPLACE FUNCTION calendar_tags_text(tags TEXT[]) RETURNS TEXT
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT coalesce(array_to_string(tags, ' '), '') $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
        -- every column the text search looks at gets one, so the planner can combine them (BitmapOr)
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_name_trgm ON calendar_campaign USING GIN (name gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_external_id_trgm ON calendar_campaign USING GIN (external_id gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_number_trgm ON calendar_campaign USING GIN (campaign_number gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_project_type_trgm ON calendar_campaign USING GIN (project_type gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_campaign_type_trgm ON calendar_campaign USING GIN (campaign_type gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_organisation_trgm ON calendar_campaign USING GIN (organisation_name gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_source_trgm ON calendar_campaign USING GIN (source_system gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_country_trgm ON calendar_campaign USING GIN (country_key gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_tags_trgm ON calendar_campaign USING GIN (calendar_tags_text(tags) gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_area_key_trgm ON calendar_campaign_area USING GIN (area_key gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_calendar_campaign_boundary_code_trgm ON calendar_campaign_boundary USING GIN (boundary_code gin_trgm_ops);
    END IF;
END $$;

-- The organisation filter compares lower(organisation_name).
CREATE INDEX IF NOT EXISTS idx_calendar_campaign_organisation_lower ON calendar_campaign (lower(organisation_name));

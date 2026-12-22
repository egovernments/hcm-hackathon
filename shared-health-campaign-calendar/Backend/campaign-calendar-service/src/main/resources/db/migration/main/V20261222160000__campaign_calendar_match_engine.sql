-- Fields the overlap rules ("Flagged_overlap_cases") need.

-- What a campaign delivers; one campaign can deliver several (vitamin A and deworming). Default: its type.
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS interventions TEXT[] NOT NULL DEFAULT '{}';
-- The stage the owner chose: PLANNED (dates may still change) or CONFIRMED (dates settled).
-- Ongoing and Completed are worked out from the dates when checking.
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS owner_stage VARCHAR(16) NOT NULL DEFAULT 'PLANNED';
-- Rounds of one campaign share a series id and are never compared with each other.
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS series_id VARCHAR(128);

-- The score of a saved flag and how it was worked out.
ALTER TABLE calendar_clash ADD COLUMN IF NOT EXISTS match_score INT;
ALTER TABLE calendar_clash ADD COLUMN IF NOT EXISTS strength VARCHAR(16);
ALTER TABLE calendar_clash ADD COLUMN IF NOT EXISTS score_detail JSONB;

-- Per country settings from the rules: when a flag is raised, when it is strong, and when an area is busy.
ALTER TABLE calendar_clash_setting ADD COLUMN IF NOT EXISTS flag_from_pct INT NOT NULL DEFAULT 60;
ALTER TABLE calendar_clash_setting ADD COLUMN IF NOT EXISTS strong_from_pct INT NOT NULL DEFAULT 80;
ALTER TABLE calendar_clash_setting ADD COLUMN IF NOT EXISTS busy_area_campaigns INT NOT NULL DEFAULT 5;

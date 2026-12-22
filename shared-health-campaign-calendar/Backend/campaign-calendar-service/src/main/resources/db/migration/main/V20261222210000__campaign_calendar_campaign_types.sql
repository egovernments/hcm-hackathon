-- Niharika's sheet "Hackathon Cases": each campaign has ONE campaign type from a fixed list. Same type = 30 points,
-- different type = 0. There is no list of which types go together, so the combinable pairs go.

-- The fixed list. aliases are matching keys (upper case, every run of other characters as one "_"), so HCM
-- project type codes and the ways people write a type all land on one type.
CREATE TABLE IF NOT EXISTS calendar_campaign_type (
    code                VARCHAR(64)    PRIMARY KEY,
    name                VARCHAR(256)   NOT NULL,
    aliases             TEXT[]         NOT NULL DEFAULT '{}',
    created_time        BIGINT         NOT NULL,
    last_modified_time  BIGINT         NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_calendar_campaign_type_aliases ON calendar_campaign_type USING GIN (aliases);

-- A first list from the sheet's examples (SMC, bednet, NTD-Oncho, IRS, measles-rubella, polio and so on).
-- MR-DN and LLIN-mz are HCM Console's sample project types (project-factory projectTypeUtils.ts); each country's
-- HCM project types are added as aliases by the administrator (POST /v1/campaign-types/_upsert).
INSERT INTO calendar_campaign_type (code, name, aliases, created_time, last_modified_time) VALUES
 ('SMC', 'Seasonal malaria chemoprevention (SMC)', ARRAY['SMC','MR_DN','SEASONAL_MALARIA_CHEMOPREVENTION'], 0, 0),
 ('BEDNET', 'Bednet (LLIN) distribution', ARRAY['BEDNET','BEDNETS','LLIN','LLIN_MZ','ITN','NET_DISTRIBUTION'], 0, 0),
 ('IRS', 'Indoor residual spraying (IRS)', ARRAY['IRS','INDOOR_RESIDUAL_SPRAYING'], 0, 0),
 ('POLIO', 'Polio vaccination', ARRAY['POLIO','OPV','NOPV2','POLIO_NID','POLIO_SNID'], 0, 0),
 ('MEASLES_RUBELLA', 'Measles-rubella vaccination', ARRAY['MEASLES_RUBELLA','MR','MEASLES','MR_CATCH_UP'], 0, 0),
 ('VITAMIN_A', 'Vitamin A supplementation', ARRAY['VITAMIN_A','VITA','VAS'], 0, 0),
 ('DEWORMING', 'Deworming', ARRAY['DEWORMING','DEWORM','STH'], 0, 0),
 ('NTD_ONCHO', 'NTD: onchocerciasis (ivermectin)', ARRAY['NTD_ONCHO','ONCHO','ONCHOCERCIASIS','IVERMECTIN'], 0, 0),
 ('NTD_LF', 'NTD: lymphatic filariasis', ARRAY['NTD_LF','LF','LYMPHATIC_FILARIASIS'], 0, 0),
 ('NTD_SCHISTO', 'NTD: schistosomiasis', ARRAY['NTD_SCHISTO','SCHISTO','SCHISTOSOMIASIS','PRAZIQUANTEL'], 0, 0),
 ('YELLOW_FEVER', 'Yellow fever vaccination', ARRAY['YELLOW_FEVER','YF'], 0, 0),
 ('MENINGITIS', 'Meningitis vaccination', ARRAY['MENINGITIS','MENA','MEN_A'], 0, 0),
 ('CHOLERA', 'Oral cholera vaccination', ARRAY['CHOLERA','OCV'], 0, 0)
ON CONFLICT (code) DO NOTHING;

-- Each campaign's type: the type its project type maps to, else the project type itself (matching key).
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS campaign_type VARCHAR(128);
UPDATE calendar_campaign c SET campaign_type = COALESCE(
    (SELECT t.code FROM calendar_campaign_type t
      WHERE trim(both '_' from regexp_replace(upper(c.project_type), '[^A-Z0-9]+', '_', 'g')) = ANY (t.aliases)
         OR trim(both '_' from regexp_replace(upper(c.project_type), '[^A-Z0-9]+', '_', 'g')) = t.code
      LIMIT 1),
    trim(both '_' from regexp_replace(upper(c.project_type), '[^A-Z0-9]+', '_', 'g')))
 WHERE campaign_type IS NULL;
CREATE INDEX IF NOT EXISTS idx_calendar_campaign_type ON calendar_campaign (campaign_type);

-- One type per campaign: the list of interventions goes.
ALTER TABLE calendar_campaign DROP COLUMN IF EXISTS interventions;

-- No list of which types go together.
DROP TABLE IF EXISTS calendar_combinable_pair;

-- The score's weights are country settings (Read me first: "Untested and country settings").
ALTER TABLE calendar_clash_setting ADD COLUMN IF NOT EXISTS place_weight INT NOT NULL DEFAULT 40;
ALTER TABLE calendar_clash_setting ADD COLUMN IF NOT EXISTS dates_weight INT NOT NULL DEFAULT 30;
ALTER TABLE calendar_clash_setting ADD COLUMN IF NOT EXISTS type_weight INT NOT NULL DEFAULT 30;

-- "Overlap" is the only kind of flag. Saved flags are worked out again by the next re-check.
UPDATE calendar_clash SET type = 'OVERLAP' WHERE type <> 'OVERLAP';

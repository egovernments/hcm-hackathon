-- The disease group of each campaign type, for the calendar's disease tabs and colours, and to match campaigns
-- from other platforms that only say which disease they address. Agreed grouping (WHO, WHO AFRO ESPEN, HCM):
--   MALARIA          SMC, BEDNET (ITN/LLIN), IRS
--   NTD              NTD_LF, NTD_ONCHO, NTD_SCHISTO, NTD_TRACHOMA, DEWORMING (soil-transmitted helminths)
--   POLIO            POLIO
--   MEASLES_RUBELLA  MEASLES_RUBELLA
--   VITAMIN_A        VITAMIN_A
--   OTHER            YELLOW_FEVER, MENINGITIS, CHOLERA, and types added later without a group
ALTER TABLE calendar_campaign_type ADD COLUMN IF NOT EXISTS disease VARCHAR(32) NOT NULL DEFAULT 'OTHER';

UPDATE calendar_campaign_type SET disease = 'MALARIA' WHERE code IN ('SMC', 'BEDNET', 'IRS');
UPDATE calendar_campaign_type SET disease = 'NTD'
WHERE code IN ('NTD_LF', 'NTD_ONCHO', 'NTD_SCHISTO', 'NTD_TRACHOMA', 'DEWORMING');
UPDATE calendar_campaign_type SET disease = 'POLIO' WHERE code = 'POLIO';
UPDATE calendar_campaign_type SET disease = 'MEASLES_RUBELLA' WHERE code = 'MEASLES_RUBELLA';
UPDATE calendar_campaign_type SET disease = 'VITAMIN_A' WHERE code = 'VITAMIN_A';
UPDATE calendar_campaign_type SET disease = 'OTHER' WHERE code IN ('YELLOW_FEVER', 'MENINGITIS', 'CHOLERA');

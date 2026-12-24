-- "Spreadsheet" is no longer offered as a platform on the website (CSV files are not supported there).
-- The record stays, switched off, as in master-data/Platforms.json. CSV campaigns show as "Another platform".
UPDATE calendar_mdms_data SET data = jsonb_set(data, '{active}', 'false')
WHERE tenant_id = 'kb' AND schema_code = 'campaign-calendar.Platforms' AND unique_identifier = 'SPREADSHEET';

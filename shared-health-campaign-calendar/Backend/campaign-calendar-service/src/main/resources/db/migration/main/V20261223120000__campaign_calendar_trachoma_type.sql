-- Campaign type NTD_TRACHOMA (trachoma mass drug administration with azithromycin), as in the UI prototype's
-- "NTD – Trachoma". Other names partners or HCM may send are listed as aliases; more can be added with
-- POST /v1/campaign-types/_upsert.
INSERT INTO calendar_campaign_type (code, name, aliases, created_time, last_modified_time)
VALUES ('NTD_TRACHOMA', 'NTD: trachoma (azithromycin)',
        ARRAY['NTD_TRACHOMA', 'TRACHOMA', 'TRACHOMA_MDA', 'AZITHROMYCIN', 'AZITHROMYCIN_MDA', 'ZITHROMAX'], 0, 0)
ON CONFLICT (code) DO NOTHING;

-- HCM campaigns saved before this type existed kept their own project type as their type (for example TRACHOMA):
-- they now belong to the listed type.
UPDATE calendar_campaign SET campaign_type = 'NTD_TRACHOMA'
WHERE campaign_type IN ('TRACHOMA', 'TRACHOMA_MDA', 'AZITHROMYCIN', 'AZITHROMYCIN_MDA', 'ZITHROMAX');

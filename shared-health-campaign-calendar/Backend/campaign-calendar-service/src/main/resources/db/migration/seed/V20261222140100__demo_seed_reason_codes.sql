-- DEMO DATA ONLY: reason codes for the saved demo clashes.
UPDATE calendar_clash SET reason_code = 'CLASH_OVERLAP',
       reason_params = '{"typeA": "SMC", "typeB": "POLIO", "sharedAreas": 1, "areaLevel": "District", "days": 6}'
 WHERE id = 'c1000000-0000-4000-8000-000000000001' AND reason_code IS NULL;
UPDATE calendar_clash SET reason_code = 'COMBINE_OVERLAP',
       reason_params = '{"typeA": "SMC", "typeB": "VITAMIN_A", "sharedAreas": 1, "areaLevel": "District", "days": 7}'
 WHERE id = 'c1000000-0000-4000-8000-000000000002' AND reason_code IS NULL;
UPDATE calendar_clash SET reason_code = 'COMBINE_WITHIN_WINDOW',
       reason_params = '{"typeA": "MEASLES_RUBELLA", "typeB": "DEWORMING", "sharedAreas": 1, "areaLevel": "District", "gapDays": 7, "windowDays": 14}'
 WHERE id = 'c1000000-0000-4000-8000-000000000003' AND reason_code IS NULL;

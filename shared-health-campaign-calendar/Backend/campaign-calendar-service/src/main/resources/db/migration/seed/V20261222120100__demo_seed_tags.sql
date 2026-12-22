-- DEMO DATA ONLY: tags and plan links on some demo campaigns.
UPDATE calendar_campaign SET tags = ARRAY['malaria', 'global fund'],
       plan_url = 'https://example.org/plans/smc-round-1'
 WHERE id = 'a1000000-0000-4000-8000-000000000001' AND tags = '{}';
UPDATE calendar_campaign SET tags = ARRAY['polio', 'gpei'] WHERE id = 'a1000000-0000-4000-8000-000000000002' AND tags = '{}';
UPDATE calendar_campaign SET tags = ARRAY['nutrition'] WHERE id = 'a1000000-0000-4000-8000-000000000003' AND tags = '{}';
UPDATE calendar_campaign SET tags = ARRAY['malaria'] WHERE id = 'a1000000-0000-4000-8000-000000000006' AND tags = '{}';

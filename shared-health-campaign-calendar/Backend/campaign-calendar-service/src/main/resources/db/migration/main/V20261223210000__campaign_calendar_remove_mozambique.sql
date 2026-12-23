-- The calendar supports India and Nigeria for now. The Mozambique campaigns were demo and test data (the demo seed
-- and campaigns tested on the sandbox): they are removed, with their places, codes, dates and overlap flags (the
-- tables that refer to a campaign delete with it). Runs after the demo seed, so a new database has none either.
DELETE FROM calendar_campaign
WHERE country_key = 'mozambique'
   OR tenant_id = 'mz'
   OR id IN ('a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002',
             'a1000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000004',
             'a1000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000006',
             'a1000000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000008',
             'a1000000-0000-4000-8000-000000000009', 'a1000000-0000-4000-8000-000000000010',
             'a1000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000012');

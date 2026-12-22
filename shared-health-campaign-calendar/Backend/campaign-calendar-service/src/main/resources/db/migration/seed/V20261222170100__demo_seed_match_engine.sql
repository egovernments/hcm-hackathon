-- DEMO DATA ONLY: interventions, stages and rounds for the demo campaigns, plus three campaigns that show the
-- match score ("Flagged_overlap_cases"). Saved flags are worked out by the match rules at startup
-- (calendar.recheck-on-startup in the demo profile), so the old yes/no ones go.
--
-- What the demo shows (scores worked out by hand; place 40 + dates 30 + interventions 30):
--   Polio NID (confirmed) + Vitamin A Moma & Mogovolas   both districts, 5 of 7 days, combinable  -> 91 STRONG, COMBINE
--   Polio (partner) + Vitamin A Moma & Mogovolas         both districts, 4 of 9 days, combinable  -> 83 STRONG, COMBINE
--   Polio NID + Polio (partner)                          same intervention, 3 of 10 days          -> 79 GOOD, SAME_INTERVENTION
--   Polio NID round 2 + Polio (partner)                  same intervention, 8 days apart          -> 77 GOOD, SAME_INTERVENTION
--   Polio NID round 2 + Vitamin A Moma & Mogovolas       combinable, 11 days apart                 -> 74 GOOD, COMBINE_WITHIN_WINDOW
--   Polio NID round 1 + round 2                          one series: never compared
--   Measles-Rubella + Deworming (Quelimane)              combinable, 8 days apart                  -> 77 GOOD, COMBINE_WITHIN_WINDOW
--   SMC + Vitamin A Angoche                              combinable, but 1 of 2 districts, 7 of 33 days -> 56: shown, not flagged
--   SMC + Polio NID (Moma)                               not combinable, not the same: nothing
--   Moma in February 2027                                5 campaigns -> busy-area notice

UPDATE calendar_campaign SET interventions = ARRAY[project_type] WHERE interventions = '{}';
UPDATE calendar_campaign SET owner_stage = 'CONFIRMED', series_id = 'polio-nid-2027'
 WHERE id = 'a1000000-0000-4000-8000-000000000002';
DELETE FROM calendar_clash WHERE id IN ('c1000000-0000-4000-8000-000000000001',
                                        'c1000000-0000-4000-8000-000000000002',
                                        'c1000000-0000-4000-8000-000000000003');

CREATE OR REPLACE FUNCTION pg_temp.cc_ms(ts TEXT) RETURNS BIGINT
    LANGUAGE sql IMMUTABLE AS $$ SELECT (EXTRACT(EPOCH FROM ts::timestamptz) * 1000)::BIGINT $$;

INSERT INTO calendar_campaign (id, tenant_id, source_system, external_id, campaign_number, name, project_type,
                               organisation_name, hierarchy_type, status, start_date, end_date,
                               additional_details, created_time, last_modified_time, interventions, owner_stage,
                               series_id, tags)
VALUES
 ('a1000000-0000-4000-8000-000000000009', 'mz', 'DHIS2', 'dhis2-demo-vita-02', NULL,
  'Vitamin A Supplementation - Moma & Mogovolas', 'VITAMIN_A', 'UNICEF', 'ADMIN', 'PLANNED',
  pg_temp.cc_ms('2027-02-04 00:00:00+00'), pg_temp.cc_ms('2027-02-09 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-09 00:00:00+00'), pg_temp.cc_ms('2026-12-09 00:00:00+00'),
  ARRAY['VITAMIN_A'], 'PLANNED', NULL, ARRAY['nutrition']),

 ('a1000000-0000-4000-8000-000000000010', NULL, 'MANUAL', 'manual-demo-polio-02', NULL,
  'Polio vaccination - Moma (partner)', 'POLIO', 'Rotary volunteers', NULL, 'PLANNED',
  pg_temp.cc_ms('2027-02-06 00:00:00+00'), pg_temp.cc_ms('2027-02-12 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-10 00:00:00+00'), pg_temp.cc_ms('2026-12-10 00:00:00+00'),
  ARRAY['POLIO'], 'PLANNED', NULL, ARRAY['immunisation']),

 ('a1000000-0000-4000-8000-000000000011', 'mz', 'HCM', 'hcm-demo-polio-nid-r2', 'CMP-2027-01-01-000111',
  'Polio NID - Nampula (round 2)', 'POLIO', 'WHO', 'ADMIN', 'PLANNED',
  pg_temp.cc_ms('2027-02-20 00:00:00+00'), pg_temp.cc_ms('2027-02-25 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-11 00:00:00+00'), pg_temp.cc_ms('2026-12-11 00:00:00+00'),
  ARRAY['POLIO'], 'PLANNED', 'polio-nid-2027', ARRAY['immunisation'])
ON CONFLICT DO NOTHING;

INSERT INTO calendar_campaign_boundary (campaign_id, boundary_code, boundary_type) VALUES
 ('a1000000-0000-4000-8000-000000000009', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000009', 'MZ_NAMPULA', 'Province'),
 ('a1000000-0000-4000-8000-000000000009', 'MZ_NAMPULA_MOMA', 'District'),
 ('a1000000-0000-4000-8000-000000000009', 'MZ_NAMPULA_MOGOVOLAS', 'District'),
 ('a1000000-0000-4000-8000-000000000010', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000010', 'MZ_NAMPULA', 'Province'),
 ('a1000000-0000-4000-8000-000000000010', 'MZ_NAMPULA_MOMA', 'District'),
 ('a1000000-0000-4000-8000-000000000010', 'MZ_NAMPULA_MOGOVOLAS', 'District'),
 ('a1000000-0000-4000-8000-000000000011', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000011', 'MZ_NAMPULA', 'Province'),
 ('a1000000-0000-4000-8000-000000000011', 'MZ_NAMPULA_MOMA', 'District'),
 ('a1000000-0000-4000-8000-000000000011', 'MZ_NAMPULA_MOGOVOLAS', 'District')
ON CONFLICT DO NOTHING;

-- DEMO DATA ONLY: with Niharika's "Hackathon Cases" rules (one campaign type per campaign: same type 30 points,
-- different 0), the demo shows (place 40 + dates 30 + type 30; worked out by the rules at startup):
--   Measles-Rubella catch-up + Measles-Rubella follow-up (DHIS2)   Quelimane, 7 of 12 days, same type   -> 88 STRONG
--   Polio NID + Polio vaccination (partner, self-reported)        Moma & Mogovolas, 3 of 10 days        -> 79 GOOD
--   Polio vaccination (partner) + Polio NID round 2               8 days apart, same type               -> 77 GOOD
--   Polio NID + Vitamin A Moma & Mogovolas                        5 of 7 days, different types          -> 61 GOOD
--   Polio NID round 1 + round 2                                   one owner's series: never compared
--   SMC + Vitamin A Angoche, MR + Deworming, SMC + Polio          different types, not close enough      -> no flag
--   Moma in February 2027                                         5 campaigns -> busy-area notice
-- HCM's project type LLIN (Bednet Distribution - Pemba) is matched to the type BEDNET through its aliases.

CREATE OR REPLACE FUNCTION pg_temp.cc_ms(ts TEXT) RETURNS BIGINT
    LANGUAGE sql IMMUTABLE AS $$ SELECT (EXTRACT(EPOCH FROM ts::timestamptz) * 1000)::BIGINT $$;

INSERT INTO calendar_campaign (id, tenant_id, source_system, external_id, campaign_number, name, project_type,
                               campaign_type, organisation_name, hierarchy_type, status, start_date, end_date,
                               additional_details, created_time, last_modified_time, owner_stage, tags)
VALUES
 ('a1000000-0000-4000-8000-000000000012', NULL, 'DHIS2', 'dhis2-demo-mr-02', NULL,
  'Measles-Rubella follow-up - Quelimane', 'measles-rubella', 'MEASLES_RUBELLA', 'Ministry of Health (EPI)', 'ADMIN',
  'PLANNED', pg_temp.cc_ms('2027-03-04 00:00:00+00'), pg_temp.cc_ms('2027-03-12 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-12 00:00:00+00'), pg_temp.cc_ms('2026-12-12 00:00:00+00'),
  'CONFIRMED', ARRAY['immunisation'])
ON CONFLICT DO NOTHING;

INSERT INTO calendar_campaign_boundary (campaign_id, boundary_code, boundary_type) VALUES
 ('a1000000-0000-4000-8000-000000000012', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000012', 'MZ_ZAMBEZIA', 'Province'),
 ('a1000000-0000-4000-8000-000000000012', 'MZ_ZAMBEZIA_QUELIMANE', 'District')
ON CONFLICT DO NOTHING;

-- DEMO DATA ONLY: the saved clashes of the demo campaigns, as the rules would save them.
--   SMC Round 1 + Polio NID        Moma       CLASH                  overlap 3-5 Feb (3 days)
--   SMC Round 1 + Vitamin A        Angoche    COMBINE                overlap 4-5 Feb (2 days)
--   Measles-Rubella + Deworming    Quelimane  COMBINE_WITHIN_WINDOW  7 free days between

CREATE OR REPLACE FUNCTION pg_temp.cc_ms(ts TEXT) RETURNS BIGINT
    LANGUAGE sql IMMUTABLE AS $$ SELECT (EXTRACT(EPOCH FROM ts::timestamptz) * 1000)::BIGINT $$;

INSERT INTO calendar_clash (id, tenant_id, campaign_low_id, campaign_high_id, type, status,
                            shared_boundaries, shared_boundary_count, overlap_start, overlap_end, overlap_days,
                            gap_days, reason, created_time, last_modified_time)
VALUES
 ('c1000000-0000-4000-8000-000000000001', 'mz',
  'a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002', 'CLASH', 'OPEN',
  ARRAY['MZ_NAMPULA_MOMA'], 1,
  pg_temp.cc_ms('2027-02-03 00:00:00+00'), pg_temp.cc_ms('2027-02-05 23:59:59.999+00'), 3, NULL,
  'Delivery dates overlap for 3 days in 1 shared district. SMC + POLIO is not a combinable pair.',
  pg_temp.cc_ms('2026-12-02 00:00:00+00'), pg_temp.cc_ms('2026-12-02 00:00:00+00')),

 ('c1000000-0000-4000-8000-000000000002', 'mz',
  'a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 'COMBINE', 'OPEN',
  ARRAY['MZ_NAMPULA_ANGOCHE'], 1,
  pg_temp.cc_ms('2027-02-04 00:00:00+00'), pg_temp.cc_ms('2027-02-05 23:59:59.999+00'), 2, NULL,
  'Delivery dates overlap for 2 days in 1 shared district. SMC + VITAMIN_A is a combinable pair, so the two can be delivered together.',
  pg_temp.cc_ms('2026-12-03 00:00:00+00'), pg_temp.cc_ms('2026-12-03 00:00:00+00')),

 ('c1000000-0000-4000-8000-000000000003', 'mz',
  'a1000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000005', 'COMBINE_WITHIN_WINDOW', 'OPEN',
  ARRAY['MZ_ZAMBEZIA_QUELIMANE'], 1,
  NULL, NULL, NULL, 7,
  'Delivery dates are 7 days apart in 1 shared district, within the 14-day window. MEASLES_RUBELLA + DEWORMING is a combinable pair, so aligning the dates could save a visit.',
  pg_temp.cc_ms('2026-12-05 00:00:00+00'), pg_temp.cc_ms('2026-12-05 00:00:00+00'))
ON CONFLICT (campaign_low_id, campaign_high_id) DO NOTHING;

INSERT INTO calendar_clash_history (clash_id, action, acting_campaign_id, acted_by, note, from_status, to_status, created_time)
SELECT c.id, 'FOUND', NULL, 'system', c.reason, NULL, 'OPEN', c.created_time
FROM calendar_clash c
WHERE c.id IN ('c1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002',
               'c1000000-0000-4000-8000-000000000003')
  AND NOT EXISTS (SELECT 1 FROM calendar_clash_history h WHERE h.clash_id = c.id);

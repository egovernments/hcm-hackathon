-- DEMO DATA ONLY: with whole campaign dates (no delivery cycles), SMC Round 1 runs 1 Feb - 5 Mar 2027,
-- so its saved clashes overlap longer than with its two delivery rounds.

CREATE OR REPLACE FUNCTION pg_temp.cc_ms(ts TEXT) RETURNS BIGINT
    LANGUAGE sql IMMUTABLE AS $$ SELECT (EXTRACT(EPOCH FROM ts::timestamptz) * 1000)::BIGINT $$;

-- SMC + Polio NID in Moma: Polio runs 3-8 Feb, all inside SMC's dates
UPDATE calendar_clash
   SET overlap_start = pg_temp.cc_ms('2027-02-03 00:00:00+00'),
       overlap_end   = pg_temp.cc_ms('2027-02-08 23:59:59.999+00'),
       overlap_days  = 6,
       reason = 'Campaign dates overlap for 6 days in 1 shared district. SMC + POLIO is not a combinable pair.'
 WHERE id = 'c1000000-0000-4000-8000-000000000001' AND overlap_days = 3;

-- SMC + Vitamin A in Angoche: Vitamin A runs 4-10 Feb, all inside SMC's dates
UPDATE calendar_clash
   SET overlap_start = pg_temp.cc_ms('2027-02-04 00:00:00+00'),
       overlap_end   = pg_temp.cc_ms('2027-02-10 23:59:59.999+00'),
       overlap_days  = 7,
       reason = 'Campaign dates overlap for 7 days in 1 shared district. SMC + VITAMIN_A is a combinable pair, so the two can be delivered together.'
 WHERE id = 'c1000000-0000-4000-8000-000000000002' AND overlap_days = 2;

-- Measles-Rubella + Deworming in Quelimane: same dates as before, new wording
UPDATE calendar_clash
   SET reason = 'Campaign dates are 7 days apart in 1 shared district, within the 14-day window. MEASLES_RUBELLA + DEWORMING is a combinable pair, so aligning the dates could save a visit.'
 WHERE id = 'c1000000-0000-4000-8000-000000000003' AND reason LIKE 'Delivery dates%';

-- history entries written by the earlier seed keep their wording, as history should

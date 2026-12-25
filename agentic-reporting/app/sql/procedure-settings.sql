-- Every limit behind the procedure checks (SOP anomalies), in one place. Change a value here and rebuild.
-- "expert" is the campaign expert on our team; "ours" is our own starting point, to be checked with them.
CREATE OR REPLACE TABLE procedure_setting (key VARCHAR, value DOUBLE, source VARCHAR, plain VARCHAR);
INSERT INTO procedure_setting VALUES
  ('fast_window_seconds', 60, 'expert', 'Length of the window in which records are counted, by the time on the phone'),
  ('fast_check', 3, 'expert', 'This many records by one distributor in the window is worth checking, if it happened often enough: see fast_check_times'),
  ('fast_check_times', 2, 'ours', 'Exactly that many counts only when it happened on at least this many occasions in the same round (one distributor, one cycle). To be confirmed'),
  ('fast_impossible', 4, 'expert', 'This many or more is not possible live. Once is enough'),
  ('spot_over', 3, 'expert', 'More records than this at one spot is counted as a crowded spot'),
  ('spot_minutes', 15, 'ours', 'Crowded in a short time: records of two or more households at one spot within this many minutes'),
  ('spot_share', 0.5, 'ours', 'Share of a distributor''s located records at one spot that is worth checking'),
  ('min_records', 10, 'ours', 'A distributor with fewer records than this is not judged on shares'),
  ('common_point_days', 3, 'ours', 'One spot used on at least this many days, with the share above, looks like a shared handover point. A camp is usually visited once'),
  ('no_location_share', 0.2, 'ours', 'Share of records without a location that is worth checking'),
  ('outside_hours_share', 0.2, 'ours', 'Share of records captured outside working hours that is worth checking');
-- Add (20, false) for a third radius: the build then adds near_20 and max_points_20; the pack needs their keys.
CREATE OR REPLACE TABLE procedure_radius (metres INTEGER, used_for_flags BOOLEAN);
INSERT INTO procedure_radius VALUES (5, true), (10, false);
-- Working hours by the phone's clock, confirmed by our campaign expert. The made-up country keeps UTC, so its offset is 0.
CREATE OR REPLACE TABLE procedure_hours (campaignid VARCHAR, starts_at DOUBLE, ends_at DOUBLE, utc_offset_hours DOUBLE);
INSERT INTO procedure_hours VALUES ('SMC-2026', 7, 17, 0), ('ITN-2026', 7, 17, 0);

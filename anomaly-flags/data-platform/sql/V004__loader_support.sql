-- V004: support for the snapshot loader (step 6). Run as anomaly_admin. No secrets.
--   * two more import_batch columns: the full aggregate manifest and the quarantine counts
--   * TEMPORARY on this database for anomaly_loader ONLY (the loader stages rows in temp tables; V001 revoked the PUBLIC default)
-- anomaly_engine gets no temp-table right and no new access.

DO $$
BEGIN
  IF current_user <> 'anomaly_admin' THEN
    RAISE EXCEPTION 'migrations must run as anomaly_admin (current_user=%)', current_user;
  END IF;
END $$;

ALTER TABLE src.import_batch ADD COLUMN IF NOT EXISTS manifest          jsonb;
ALTER TABLE src.import_batch ADD COLUMN IF NOT EXISTS quarantine_counts jsonb;

DO $$
BEGIN
  EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO anomaly_loader', current_database());
END $$;

INSERT INTO meta.schema_migrations (version, description) VALUES ('V004', 'loader support: manifest columns, loader temp tables')
  ON CONFLICT (version) DO NOTHING;

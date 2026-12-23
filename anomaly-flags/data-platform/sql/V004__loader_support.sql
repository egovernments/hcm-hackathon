-- V004: support for the snapshot loader (step 6). Run as anomaly_admin. No secrets.
--   * two more import_batch columns: the full aggregate manifest and the quarantine counts
--   * TEMPORARY on this database for anomaly_loader ONLY (the loader stages rows in temp tables; V001 revoked the PUBLIC default)
-- anomaly_engine gets no temp-table right and no new access.
--   * Stage 2B privacy correction. V002 (already applied, never edited) created columns the extraction no longer fills: the raw
--     beneficiary identifiers and everything residential-location related. They are replaced by one domain-separated
--     pseudonym column and removed. The block below REFUSES to run if any of those tables already holds rows, so this migration
--     can never silently destroy data; purge or restore deliberately first.

DO $$
BEGIN
  IF current_user <> 'anomaly_admin' THEN
    RAISE EXCEPTION 'migrations must run as anomaly_admin (current_user=%)', current_user;
  END IF;
END $$;

ALTER TABLE src.import_batch ADD COLUMN IF NOT EXISTS manifest          jsonb;
ALTER TABLE src.import_batch ADD COLUMN IF NOT EXISTS quarantine_counts jsonb;

-- Safe to re-run: each check only applies while the OLD object still exists, so a database that already went through this
-- block (and now legitimately holds rows) is not refused.
DO $$
DECLARE n bigint;
BEGIN
  IF to_regclass('src.address') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM (SELECT 1 FROM src.address LIMIT 1) s' INTO n;
    IF n > 0 THEN RAISE EXCEPTION 'V004 will not drop beneficiary/address objects that already hold rows'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'src' AND table_name = 'project_beneficiary'
             AND column_name IN ('beneficiaryid', 'beneficiaryclientreferenceid')) THEN
    EXECUTE 'SELECT count(*) FROM (SELECT 1 FROM src.project_beneficiary LIMIT 1) s' INTO n;
    IF n > 0 THEN RAISE EXCEPTION 'V004 will not drop beneficiary/address objects that already hold rows'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'src' AND table_name = 'project_task'
             AND column_name = 'addressid') THEN
    EXECUTE 'SELECT count(*) FROM (SELECT 1 FROM src.project_task LIMIT 1) s' INTO n;
    IF n > 0 THEN RAISE EXCEPTION 'V004 will not drop beneficiary/address objects that already hold rows'; END IF;
  END IF;
END $$;

ALTER TABLE src.project_beneficiary ADD COLUMN IF NOT EXISTS beneficiary_pseudo text;
ALTER TABLE src.project_beneficiary DROP COLUMN IF EXISTS beneficiaryid;
ALTER TABLE src.project_beneficiary DROP COLUMN IF EXISTS beneficiaryclientreferenceid;
CREATE INDEX IF NOT EXISTS ix_project_beneficiary_pseudo ON src.project_beneficiary (beneficiary_pseudo);
ALTER TABLE src.project_task DROP COLUMN IF EXISTS addressid;
DROP TABLE IF EXISTS src.address;

DO $$
BEGIN
  EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO anomaly_loader', current_database());
END $$;

INSERT INTO meta.schema_migrations (version, description) VALUES ('V004', 'loader support: manifest columns, loader temp tables; beneficiary pseudonym; no raw beneficiary ids or address data')
  ON CONFLICT (version) DO NOTHING;

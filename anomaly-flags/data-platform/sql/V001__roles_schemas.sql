-- V001: schemas, restricted roles, and the migration ledger.
-- MUST run as anomaly_admin (the bootstrap role created by the container). Contains NO passwords or secrets:
-- the application roles are created WITHOUT a password and cannot log in until a later, separately approved bootstrap
-- step sets their passwords from secrets held outside the repository (see README "Role passwords").

DO $$
BEGIN
  IF current_user <> 'anomaly_admin' THEN
    RAISE EXCEPTION 'migrations must run as anomaly_admin (current_user=%)', current_user;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS meta;   -- migration ledger; admin only
CREATE SCHEMA IF NOT EXISTS src;    -- imported HCM snapshot (replaceable); written only by anomaly_loader
CREATE SCHEMA IF NOT EXISTS app;    -- engine data (durable); written only by anomaly_engine

CREATE TABLE IF NOT EXISTS meta.schema_migrations (
  version     text PRIMARY KEY,
  description text NOT NULL,
  applied_at  timestamptz NOT NULL DEFAULT now(),
  applied_by  text NOT NULL DEFAULT current_user
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anomaly_loader') THEN
    CREATE ROLE anomaly_loader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anomaly_engine') THEN
    CREATE ROLE anomaly_engine LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10;
  END IF;
END $$;

ALTER ROLE anomaly_loader SET search_path = src;
ALTER ROLE anomaly_engine SET search_path = app;

-- Nobody but the owner gets anything by default.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO anomaly_loader, anomaly_engine', current_database());
END $$;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA meta, src, app FROM PUBLIC;

INSERT INTO meta.schema_migrations (version, description) VALUES ('V001', 'roles, schemas, migration ledger')
  ON CONFLICT (version) DO NOTHING;

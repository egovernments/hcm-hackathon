-- V003: least-privilege grants. Run as anomaly_admin. No secrets.
--   anomaly_loader : read/write src ONLY. No access to app or meta. Cannot create objects.
--   anomaly_engine : read src, read/write app. Cannot modify src. Cannot create objects. No access to meta.
-- Neither role is granted CREATE on any schema and neither is a superuser (see V001).

GRANT USAGE ON SCHEMA src TO anomaly_loader, anomaly_engine;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA src TO anomaly_loader;
GRANT SELECT ON ALL TABLES IN SCHEMA src TO anomaly_engine;

GRANT USAGE ON SCHEMA app TO anomaly_engine;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO anomaly_engine;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO anomaly_engine;

-- Tables created later by anomaly_admin (future migrations) get the same grants automatically.
ALTER DEFAULT PRIVILEGES FOR ROLE anomaly_admin IN SCHEMA src GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON TABLES TO anomaly_loader;
ALTER DEFAULT PRIVILEGES FOR ROLE anomaly_admin IN SCHEMA src GRANT SELECT ON TABLES TO anomaly_engine;
ALTER DEFAULT PRIVILEGES FOR ROLE anomaly_admin IN SCHEMA app GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anomaly_engine;
ALTER DEFAULT PRIVILEGES FOR ROLE anomaly_admin IN SCHEMA app GRANT USAGE, SELECT ON SEQUENCES TO anomaly_engine;

INSERT INTO meta.schema_migrations (version, description) VALUES ('V003', 'least-privilege grants')
  ON CONFLICT (version) DO NOTHING;

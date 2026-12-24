-- READ-ONLY verification of the role/grant model on a LIVE server (catalogue functions only; creates and changes nothing,
-- prints no data). Run as anomaly_admin after the migrations:  psql -U anomaly_admin -d anomaly -X -f scripts/verify_grants.sql
-- Every row must show ok = t, and the final line must say ALL CHECKS PASSED.
\set ON_ERROR_STOP on
\echo '== role attributes (all must be f)'
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolconnlimit,
       NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS ok
FROM pg_roles WHERE rolname IN ('anomaly_loader', 'anomaly_engine') ORDER BY 1;

\echo '== schema privileges (CREATE must be denied everywhere; USAGE only where intended)'
WITH r(role) AS (VALUES ('anomaly_loader'), ('anomaly_engine')),
     s(schema) AS (VALUES ('src'), ('app'), ('meta'), ('public')),
     want(role, schema) AS (VALUES ('anomaly_loader', 'src'), ('anomaly_engine', 'src'), ('anomaly_engine', 'app'))
SELECT r.role, s.schema,
       has_schema_privilege(r.role, s.schema, 'USAGE')  AS usage,
       has_schema_privilege(r.role, s.schema, 'CREATE') AS can_create,
       (has_schema_privilege(r.role, s.schema, 'USAGE') = EXISTS (SELECT 1 FROM want w WHERE w.role = r.role AND w.schema = s.schema))
       AND NOT has_schema_privilege(r.role, s.schema, 'CREATE') AS ok
FROM r CROSS JOIN s ORDER BY 1, 2;

\echo '== database privileges (only the loader may create temp tables; the engine may not)'
SELECT r.role, has_database_privilege(r.role, current_database(), 'CONNECT') AS can_connect,
       has_database_privilege(r.role, current_database(), 'TEMPORARY') AS can_temp,
       has_database_privilege(r.role, current_database(), 'CREATE') AS can_create_schema,
       has_database_privilege(r.role, current_database(), 'CONNECT')
         AND NOT has_database_privilege(r.role, current_database(), 'CREATE')
         AND has_database_privilege(r.role, current_database(), 'TEMPORARY') = (r.role = 'anomaly_loader')
         AS ok_after_v004
FROM (VALUES ('anomaly_loader'), ('anomaly_engine')) AS r(role) ORDER BY 1;
-- (before V004 is applied, can_temp is false for both and ok_after_v004 is expected to be f for the loader)

\echo '== table privileges, aggregated per role/schema/privilege (tables = how many exist, granted = how many the role holds)'
WITH roles(r) AS (VALUES ('anomaly_loader'), ('anomaly_engine')),
     privs(p) AS (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')),
     expected(r, s, p) AS (VALUES
       ('anomaly_loader', 'src', 'SELECT'), ('anomaly_loader', 'src', 'INSERT'), ('anomaly_loader', 'src', 'UPDATE'),
       ('anomaly_loader', 'src', 'DELETE'), ('anomaly_loader', 'src', 'TRUNCATE'),
       ('anomaly_engine', 'src', 'SELECT'),
       ('anomaly_engine', 'app', 'SELECT'), ('anomaly_engine', 'app', 'INSERT'), ('anomaly_engine', 'app', 'UPDATE'),
       ('anomaly_engine', 'app', 'DELETE')),
     tabs AS (SELECT n.nspname AS s, c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname IN ('src', 'app', 'meta') AND c.relkind IN ('r', 'p')),
     chk AS (SELECT roles.r, t.s, privs.p, count(*) AS tables,
                    count(*) FILTER (WHERE has_table_privilege(roles.r, t.oid, privs.p)) AS granted
             FROM roles CROSS JOIN privs CROSS JOIN tabs t GROUP BY 1, 2, 3)
SELECT chk.r AS role, chk.s AS schema, chk.p AS privilege, tables, granted,
       CASE WHEN EXISTS (SELECT 1 FROM expected e WHERE (e.r, e.s, e.p) = (chk.r, chk.s, chk.p)) THEN granted = tables
            ELSE granted = 0 END AS ok
FROM chk ORDER BY 1, 2, 3;

\echo '== summary'
WITH roles(r) AS (VALUES ('anomaly_loader'), ('anomaly_engine')),
     privs(p) AS (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')),
     bad AS (
       SELECT 1 FROM pg_roles WHERE rolname IN ('anomaly_loader', 'anomaly_engine')
         AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
       UNION ALL
       SELECT 1 FROM roles, (VALUES ('src'), ('app'), ('meta'), ('public')) s(n) WHERE has_schema_privilege(roles.r, s.n, 'CREATE')
       UNION ALL
       SELECT 1 FROM roles, privs, pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND n.nspname = 'meta' AND has_table_privilege(roles.r, c.oid, privs.p)
       UNION ALL
       SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('src', 'app')
          AND ( (n.nspname = 'src' AND has_table_privilege('anomaly_engine', c.oid, 'INSERT'))
             OR (n.nspname = 'src' AND has_table_privilege('anomaly_engine', c.oid, 'UPDATE'))
             OR (n.nspname = 'src' AND has_table_privilege('anomaly_engine', c.oid, 'DELETE'))
             OR (n.nspname = 'src' AND has_table_privilege('anomaly_engine', c.oid, 'TRUNCATE'))
             OR (n.nspname = 'app' AND has_table_privilege('anomaly_loader', c.oid, 'SELECT')) ))
SELECT CASE WHEN count(*) = 0 THEN 'ALL CHECKS PASSED (negative checks)' ELSE 'FAILED: ' || count(*) || ' violation(s)' END AS result FROM bad;

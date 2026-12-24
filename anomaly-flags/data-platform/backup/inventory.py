"""Aggregate inventory of a database (names, counts, flags). Taken at backup time (stored in the manifest) and again after a
restore; the two must match. Never returns row values: only names, row COUNTS, sequence positions and structure digests."""
from __future__ import annotations

import json

from .safety import Refused

EXPECTED_SCHEMAS = ("src", "app", "meta")
ALLOWED_EXTRA_SCHEMAS = ("public",)

INVENTORY_SQL = r"""
WITH us AS (
  SELECT n.oid, n.nspname, n.nspowner, n.nspacl FROM pg_namespace n
  WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'),
tabs AS (
  SELECT c.oid, us.nspname AS s, c.relname AS t, c.relowner, c.relacl FROM pg_class c JOIN us ON us.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p')),
db AS (SELECT datdba, datacl FROM pg_database WHERE datname = current_database()),
rid AS (
  SELECT nspowner AS o FROM us UNION SELECT relowner FROM tabs UNION SELECT datdba FROM db
  UNION SELECT (aclexplode(nspacl)).grantee FROM us WHERE nspacl IS NOT NULL
  UNION SELECT (aclexplode(relacl)).grantee FROM tabs WHERE relacl IS NOT NULL
  UNION SELECT (aclexplode(datacl)).grantee FROM db WHERE datacl IS NOT NULL),
roles AS (
  SELECT r.oid, r.rolname, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls, r.rolconnlimit,
         r.rolcanlogin FROM pg_roles r WHERE r.oid IN (SELECT o FROM rid WHERE o <> 0)),
cnt AS (
  SELECT s, t, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', s, t), false, true, '')))[1]::text::bigint AS n
  FROM tabs)
SELECT jsonb_build_object(
  'database_owner', (SELECT r.rolname FROM db JOIN pg_roles r ON r.oid = db.datdba),
  'schemas', (SELECT coalesce(jsonb_agg(nspname ORDER BY nspname), '[]') FROM us),
  'schema_owners', (SELECT coalesce(jsonb_object_agg(nspname, (SELECT rolname FROM pg_roles WHERE oid = us.nspowner)), '{}') FROM us),
  'tables', (SELECT coalesce(jsonb_object_agg(s || '.' || t, n), '{}') FROM cnt),
  'table_owners', (SELECT coalesce(jsonb_object_agg(s || '.' || t, (SELECT rolname FROM pg_roles WHERE oid = tabs.relowner)), '{}') FROM tabs),
  'columns', (SELECT coalesce(jsonb_object_agg(s || '.' || t, md5(coalesce(cols, ''))), '{}') FROM (
      SELECT tabs.s, tabs.t, (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text,
             ',' ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid = tabs.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols
      FROM tabs) x),
  'constraints', (SELECT coalesce(jsonb_object_agg(s || '.' || t, n), '{}') FROM (
      SELECT tabs.s, tabs.t, count(con.oid) AS n FROM tabs LEFT JOIN pg_constraint con ON con.conrelid = tabs.oid GROUP BY 1, 2) y),
  'sequences', (SELECT coalesce(jsonb_object_agg(schemaname || '.' || sequencename, last_value), '{}') FROM pg_sequences
      WHERE schemaname IN (SELECT nspname FROM us)),
  'roles', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', rolname, 'superuser', rolsuper, 'createdb', rolcreatedb,
      'createrole', rolcreaterole, 'replication', rolreplication, 'bypassrls', rolbypassrls, 'conn_limit', rolconnlimit,
      'can_login', rolcanlogin) ORDER BY rolname), '[]') FROM roles),
  'schema_privileges', (SELECT coalesce(jsonb_object_agg(r.rolname || '@' || us.nspname,
      (CASE WHEN has_schema_privilege(r.oid, us.oid, 'USAGE') THEN 'U' ELSE '' END) ||
      (CASE WHEN has_schema_privilege(r.oid, us.oid, 'CREATE') THEN 'C' ELSE '' END)), '{}') FROM roles r CROSS JOIN us),
  'table_privileges', (SELECT coalesce(jsonb_object_agg(r.rolname || '@' || sc.s || '@' || p.p,
      (SELECT (count(*) FILTER (WHERE has_table_privilege(r.oid, t2.oid, p.p)))::text || '/' || count(*)::text
       FROM tabs t2 WHERE t2.s = sc.s)), '{}')
      FROM roles r CROSS JOIN (SELECT DISTINCT s FROM tabs) sc
      CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(p)),
  'database_privileges', (SELECT coalesce(jsonb_object_agg(r.rolname,
      (CASE WHEN has_database_privilege(r.oid, current_database(), 'CONNECT') THEN 'c' ELSE '' END) ||
      (CASE WHEN has_database_privilege(r.oid, current_database(), 'TEMPORARY') THEN 't' ELSE '' END) ||
      (CASE WHEN has_database_privilege(r.oid, current_database(), 'CREATE') THEN 'C' ELSE '' END)), '{}') FROM roles r),
  'public_database_privileges', (SELECT coalesce((SELECT string_agg(privilege_type, ',' ORDER BY privilege_type)
      FROM db, aclexplode(db.datacl) WHERE grantee = 0), CASE WHEN (SELECT datacl FROM db) IS NULL THEN 'DEFAULT' ELSE '' END))
)::text
"""
HAS_LEDGER_SQL = "SELECT to_regclass('meta.schema_migrations') IS NOT NULL"
LEDGER_SQL = "SELECT coalesce(jsonb_agg(version ORDER BY version), '[]')::text FROM meta.schema_migrations"
DATABASES_SQL = "SELECT coalesce(jsonb_agg(datname ORDER BY datname), '[]')::text FROM pg_database WHERE NOT datistemplate"


def capture(runner, db: str) -> dict:
    try:
        inv = json.loads(runner.sql(db, INVENTORY_SQL).strip())
        has_ledger = runner.sql(db, HAS_LEDGER_SQL).strip() == "t"
        inv["migrations"] = json.loads(runner.sql(db, LEDGER_SQL).strip()) if has_ledger else None
    except (ValueError, TypeError):
        raise Refused("inventory_unreadable") from None
    return inv


def compare(expected: dict, actual: dict) -> list[str]:
    """Return the NAMES of the checks that failed (never values)."""
    failed = []

    def chk(name, ok):
        if not ok:
            failed.append(name)

    for key, name in (("schemas", "schemas"), ("schema_owners", "schema_ownership"), ("tables", "table_row_counts"),
                      ("table_owners", "table_ownership"), ("columns", "table_structure"), ("constraints", "constraints"),
                      ("sequences", "sequence_state"), ("roles", "roles"), ("schema_privileges", "schema_privileges"),
                      ("table_privileges", "table_privileges"), ("database_privileges", "database_privileges"),
                      ("public_database_privileges", "public_database_privileges"), ("database_owner", "database_owner"),
                      ("migrations", "migration_ledger")):
        chk(name, expected.get(key) == actual.get(key))
    return failed


def unexpected_schemas(inv: dict) -> list[str]:
    return sorted(set(inv.get("schemas", [])) - set(EXPECTED_SCHEMAS) - set(ALLOWED_EXTRA_SCHEMAS))

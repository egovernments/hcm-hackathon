"""STATIC checks of the migration files. These prove the SQL text says what we intend. They do NOT prove that a running
PostgreSQL enforces it: that is what tests/test_privileges_integration.py is for (skipped without a disposable instance)."""
import re
from pathlib import Path

from extract import allowlist as al

SQL = Path(__file__).resolve().parent.parent / "sql"
FILES = sorted(SQL.glob("V[0-9][0-9][0-9]__*.sql"))
TYPES = {"text": "text", "bigint": "bigint", "integer": "integer", "double": "double precision", "boolean": "boolean"}


def text(p):
    return p.read_text(encoding="utf-8")


def strip_comments(s):
    return re.sub(r"--[^\n]*", "", s)


def statements(s):
    s = re.sub(r"DO\s+\$\$.*?\$\$\s*;", "", strip_comments(s), flags=re.S | re.I)
    return [x.strip() for x in s.split(";") if x.strip()]


def test_migration_files_are_versioned_contiguous_and_self_recording():
    names = [f.name for f in FILES]
    assert names == ["V001__roles_schemas.sql", "V002__src_tables.sql", "V003__grants.sql", "V004__loader_support.sql"]
    for i, f in enumerate(FILES, 1):
        assert re.fullmatch(r"V\d{3}__[a-z0-9_]+\.sql", f.name)
        assert f"INSERT INTO meta.schema_migrations (version, description) VALUES ('V{i:03d}'" in text(f)
        assert "ON CONFLICT (version) DO NOTHING" in text(f)


def test_v001_refuses_to_run_as_anything_but_the_admin_role():
    t = text(FILES[0])
    assert "current_user <> 'anomaly_admin'" in t and "RAISE EXCEPTION" in t


def test_no_passwords_or_secrets_in_sql():
    for f in FILES:
        t = strip_comments(text(f))
        assert not re.search(r"\bPASSWORD\b", t, re.I), f.name
        assert not re.search(r"postgres(ql)?://", t, re.I)
        assert not re.search(r"\b[0-9a-f]{32,}\b", t, re.I)


def test_application_roles_are_least_privileged():
    t = strip_comments(text(FILES[0]))
    creates = re.findall(r"CREATE ROLE (\w+)([^;]*);", t)
    assert {n for n, _ in creates} == {"anomaly_loader", "anomaly_engine"}
    for _, opts in creates:
        for must in ("NOSUPERUSER", "NOCREATEDB", "NOCREATEROLE", "NOREPLICATION", "NOBYPASSRLS", "CONNECTION LIMIT"):
            assert must in opts
        assert not re.search(r"(?<!NO)\b(SUPERUSER|CREATEDB|CREATEROLE|REPLICATION|BYPASSRLS)\b", opts)
        assert "INHERIT" not in opts or "NOINHERIT" in opts


def test_public_is_locked_down_and_no_grant_to_public_or_create_or_all():
    t1 = strip_comments(text(FILES[0]))
    assert "REVOKE ALL ON SCHEMA public FROM PUBLIC" in t1
    assert "REVOKE ALL ON SCHEMA meta, src, app FROM PUBLIC" in t1
    assert "REVOKE ALL ON DATABASE %I FROM PUBLIC" in t1
    for f in FILES:
        t = strip_comments(text(f))
        assert not re.search(r"GRANT[^;]*\bTO\s+PUBLIC\b", t, re.I)
        assert not re.search(r"GRANT[^;]*\b(CREATE|ALL PRIVILEGES|ALL)\b[^;]*\bON\b", t.replace("ALL TABLES", "").replace("ALL SEQUENCES", ""), re.I)
        assert not re.search(r"\bWITH GRANT OPTION\b|\bADMIN OPTION\b|\bGRANT\s+anomaly_\w+\s+TO\b", t, re.I)


def grant_matrix(sql):
    m: dict = {}
    for st in statements(sql):
        g = re.fullmatch(r"GRANT\s+(.+?)\s+ON\s+(ALL TABLES IN SCHEMA|ALL SEQUENCES IN SCHEMA|SCHEMA)\s+(\w+)\s+TO\s+(.+)", st, re.S | re.I)
        d = re.fullmatch(r"ALTER DEFAULT PRIVILEGES FOR ROLE anomaly_admin IN SCHEMA (\w+) GRANT\s+(.+?)\s+ON (TABLES|SEQUENCES) TO\s+(.+)", st, re.S | re.I)
        if g:
            kind = {"ALL TABLES IN SCHEMA": "TABLES", "ALL SEQUENCES IN SCHEMA": "SEQUENCES", "SCHEMA": "SCHEMA"}[g.group(2).upper()]
            privs, schema, roles, bucket = g.group(1), g.group(3), g.group(4), "grants"
        elif d:
            schema, privs, kind, roles, bucket = d.group(1), d.group(2), d.group(3), d.group(4), "defaults"
        else:
            continue
        for role in [r.strip() for r in roles.split(",")]:
            m.setdefault(bucket, {}).setdefault((role, schema, kind), set()).update(p.strip().upper() for p in privs.split(","))
    return m


DML = {"SELECT", "INSERT", "UPDATE", "DELETE"}
EXPECTED = {
    ("anomaly_loader", "src", "SCHEMA"): {"USAGE"},
    ("anomaly_loader", "src", "TABLES"): DML | {"TRUNCATE"},
    ("anomaly_engine", "src", "SCHEMA"): {"USAGE"},
    ("anomaly_engine", "src", "TABLES"): {"SELECT"},
    ("anomaly_engine", "app", "SCHEMA"): {"USAGE"},
    ("anomaly_engine", "app", "TABLES"): DML,
    ("anomaly_engine", "app", "SEQUENCES"): {"USAGE", "SELECT"},
}


def test_grant_matrix_engine_cannot_write_src_and_loader_cannot_touch_app():
    m = grant_matrix(text(FILES[2]))
    assert m["grants"] == EXPECTED
    for key, privs in m["grants"].items():
        role, schema, kind = key
        assert schema != "meta"                                    # nobody but admin touches the ledger
        if role == "anomaly_engine" and schema == "src":
            assert not (privs & {"INSERT", "UPDATE", "DELETE", "TRUNCATE"})
        if role == "anomaly_loader":
            assert schema == "src"
    # future tables get exactly the same privileges as existing ones
    assert m["defaults"] == {k: v for k, v in EXPECTED.items() if k[2] != "SCHEMA"}


def v002_tables():
    t = strip_comments(text(FILES[1]))
    out = {}
    for name, body in re.findall(r"CREATE TABLE IF NOT EXISTS src\.(\w+) \((.*?)\n\);", t, re.S):
        cols = {}
        for line in body.split("\n"):
            line = line.strip().rstrip(",")
            if not line or line.startswith(("PRIMARY KEY", "CONSTRAINT")):
                continue
            c, ty = line.split(None, 2)[:2]
            cols[c] = ty if ty != "double" else "double precision"
        out[name] = cols
    return out


def effective_tables():
    """The src schema AFTER V004: V002 (immutable, already applied) plus the ADD/DROP statements of V004 that touch src tables."""
    t = v002_tables()
    v4 = strip_comments(text(FILES[3]))
    for tbl, col, ty in re.findall(r"ALTER TABLE src\.(\w+) ADD COLUMN IF NOT EXISTS (\w+)\s+(\w+)", v4):
        t[tbl][col] = ty
    for tbl, col in re.findall(r"ALTER TABLE src\.(\w+) DROP COLUMN IF EXISTS (\w+)", v4):
        t[tbl].pop(col, None)
    for tbl in re.findall(r"DROP TABLE IF EXISTS src\.(\w+)", v4):
        t.pop(tbl, None)
    return t


def test_the_src_schema_after_v004_matches_the_allowlist_exactly():
    a = al.load()
    t = effective_tables()
    assert set(t) == set(a.tables) | {"import_batch"}
    for name, tbl in a.tables.items():
        cols = {k: v for k, v in t[name].items() if not k.startswith("_")}
        expected = {c.target: TYPES[c.type] for c in tbl.columns} | {j.target: "jsonb" for j in tbl.json}
        assert cols == expected, name
        assert {"_batch_id", "_imported_at"} <= set(t[name])
        assert f"PRIMARY KEY ({[c.target for c in tbl.columns if c.name == tbl.pk][0]})" in text(FILES[1])


def test_the_src_schema_after_v004_has_no_raw_beneficiary_id_and_no_residential_location():
    t = effective_tables()
    assert "address" not in t
    assert "beneficiary_pseudo" in t["project_beneficiary"]
    forbidden = {"beneficiaryid", "beneficiaryclientreferenceid", "addressid", "latitude", "longitude", "locationaccuracy",
                 "localitycode", "wardcode"}
    for name, cols in t.items():
        assert not (forbidden & set(cols)), (name, forbidden & set(cols))


def test_v002_stores_no_raw_worker_ids_and_no_personal_columns():
    for name, cols in effective_tables().items():
        for c in cols:
            assert c not in {"createdby", "clientcreatedby", "staffid", "senderid", "receiverid"}, (name, c)
            if not c.startswith("_"):
                assert not al.FORBIDDEN_COLUMN_RE.search(c), (name, c)
    t = text(FILES[1]).lower()
    assert "worker_map" not in t and "raw_id" not in t and "mapping" not in t.replace("-- ", "")


def test_v002_does_not_touch_app_or_other_schemas():
    for st in statements(text(FILES[1])):
        assert not re.search(r"\b(app|meta|public)\.(?!schema_migrations)", st) or st.startswith("INSERT INTO meta.schema_migrations")


def test_verify_grants_script_is_read_only_catalogue_checks_only():
    t = strip_comments(text(SQL.parent / "scripts" / "verify_grants.sql"))
    body = "\n".join(l for l in t.splitlines() if not l.strip().startswith("\\"))
    assert re.match(r"^\s*(SELECT|WITH)\b", body, re.I)
    code = re.sub(r"'(?:[^']|'')*'", "''", body)        # privilege names inside string literals are data, not statements
    assert not re.search(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|GRANT|REVOKE|COPY|DO|SET|CALL)\b", code, re.I)
    assert "has_table_privilege" in body and "has_schema_privilege" in body
    assert "\\set ON_ERROR_STOP on" in t


def test_v004_adds_manifest_columns_and_a_loader_only_temp_right_and_removes_only_the_listed_privacy_objects():
    t = strip_comments(text(FILES[3]))
    assert "current_user <> 'anomaly_admin'" in t
    assert re.findall(r"ALTER TABLE (\S+) ADD COLUMN IF NOT EXISTS (\w+)\s+(\w+)", t) == [
        ("src.import_batch", "manifest", "jsonb"), ("src.import_batch", "quarantine_counts", "jsonb"),
        ("src.project_beneficiary", "beneficiary_pseudo", "text")]
    grants = re.findall(r"GRANT\s+(.+?)\s+ON\s+DATABASE\s+%I\s+TO\s+(\w+)", t)
    assert grants == [("TEMPORARY", "anomaly_loader")]                   # nobody else, nothing else
    # the ONLY destructive statements are the removal of the raw beneficiary ids and of the residential-location objects
    assert re.findall(r"ALTER TABLE (\S+) DROP COLUMN IF EXISTS (\w+)", t) == [
        ("src.project_beneficiary", "beneficiaryid"), ("src.project_beneficiary", "beneficiaryclientreferenceid"),
        ("src.project_task", "addressid")]
    assert re.findall(r"DROP TABLE IF EXISTS ([\w.]+)", t) == ["src.address"]
    assert not re.search(r"\bTRUNCATE\b|\bDELETE\b|\bPASSWORD\b|\bCASCADE\b", t, re.I)


def test_v004_refuses_to_drop_columns_from_tables_that_already_hold_rows():
    raw = text(FILES[3])
    assert raw.count("RAISE EXCEPTION 'V004 will not drop beneficiary/address objects that already hold rows'") == 3
    for tbl in ("src.address", "src.project_beneficiary", "src.project_task"):
        assert f"FROM {tbl} LIMIT 1" in raw                               # each affected table is checked for rows
    assert raw.index("will not drop beneficiary/address objects") < raw.index("DROP COLUMN IF EXISTS beneficiaryid")   # guard runs first
    # idempotent: every check applies only while the OLD object still exists
    assert "to_regclass('src.address') IS NOT NULL" in raw and raw.count("information_schema.columns") == 2

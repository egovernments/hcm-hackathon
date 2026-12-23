import inspect
import re
from pathlib import Path

import pytest

from extract import build_queries as bq
from extract import allowlist as al
from extract import run_extract
from extract import source_guard as sg

ALLOW = al.load()
SCOPE = bq.Scope(("P-1", "P-2"), 1_735_689_600_000, 1_736_294_400_000)
PERSONAL_WORDS = ["individual", "mobilenumber", "addressline", "householdheadname", "reasonifnotdelivered", "waybillnumber",
                  "uniquebeneficiaryid", "givenname", "identifierid", "emailid", "photo", "household_member"]


def test_every_generated_query_passes_the_guard_and_has_scope_and_cap():
    qs = bq.build_all(ALLOW)
    assert set(qs) == set(ALLOW.tables)
    for name, q in qs.items():
        sg.validate_statement(q, ALLOW)
        assert "WHERE" in q and "LIMIT (:'max_rows')" in q and "ORDER BY" in q, name


def test_only_kb_is_referenced_and_never_star_or_personal_names():
    for name, q in bq.build_all(ALLOW).items():
        refs = re.findall(r"\b(?:FROM|JOIN)\s+(\w+)\.(\w+)", q)
        assert refs and all(s == "kb" for s, _ in refs), name
        assert "*" not in q
        low = q.lower()
        for w in PERSONAL_WORDS:
            assert w not in low, (name, w)


def test_selected_plain_columns_are_exactly_the_allowlisted_ones():
    for name, t in ALLOW.tables.items():
        q = bq.build_query(ALLOW, name)
        select = q.split("\nFROM", 1)[0]
        got = set(re.findall(r"\bx\.(\w+)(?=,|$|\s)", select.split("jsonb_strip_nulls")[0]))
        assert got == {c.name for c in t.columns}, name


def test_no_schema_parameter_exists_anywhere():
    for fn in (bq.build_query, bq.build_all, bq.Scope, sg.validate_statement):
        assert "schema" not in " ".join(inspect.signature(fn).parameters)
    with pytest.raises(SystemExit):
        run_extract.main(["--schema", "public", "--project-id", "P", "--from-date", "2025-01-01", "--to-date", "2025-01-02"])


def test_scope_values_are_never_spliced_into_sql_and_go_to_psql_variables():
    for q in bq.build_all(ALLOW).values():
        assert "P-1" not in q and "1735689600000" not in q
    v = SCOPE.psql_variables()
    assert v == {"project_ids": "P-1,P-2", "from_ms": "1735689600000", "to_ms": "1736294400000", "max_rows": "200000"}


@pytest.mark.parametrize("kwargs", [
    dict(project_ids=(), from_ms=1, to_ms=2),
    dict(project_ids=("P'; DROP TABLE x;--",), from_ms=1, to_ms=2),
    dict(project_ids=("a,b",), from_ms=1, to_ms=2),
    dict(project_ids=("P", "P"), from_ms=1, to_ms=2),
    dict(project_ids=("P",) * 0 + tuple(f"P{i}" for i in range(51)), from_ms=1, to_ms=2),
    dict(project_ids=("P",), from_ms=5, to_ms=5),
    dict(project_ids=("P",), from_ms=9, to_ms=5),
    dict(project_ids=("P",), from_ms=0, to_ms=5),
    dict(project_ids=("P",), from_ms=1, to_ms=1 + 367 * bq.MS_PER_DAY),
    dict(project_ids=("P",), from_ms=1, to_ms=2, max_rows=0),
    dict(project_ids=("P",), from_ms=1, to_ms=2, max_rows=bq.HARD_MAX_ROWS + 1),
    dict(project_ids=("P",), from_ms="1", to_ms=2),
    dict(project_ids=("P",), from_ms=True, to_ms=2),
])
def test_bad_scopes_are_refused(kwargs):
    with pytest.raises(bq.ScopeError):
        bq.Scope(**kwargs).validate()
    with pytest.raises(bq.ScopeError):
        bq.Scope(**kwargs).psql_variables()


GOOD = bq.build_query(ALLOW, "project_target")


@pytest.mark.parametrize("sql", [
    "INSERT INTO kb.project_target (id) VALUES ('1')",
    "UPDATE kb.project_target SET id = '1' WHERE 1=1 LIMIT 1",
    "DELETE FROM kb.project_target WHERE id = '1'",
    "TRUNCATE kb.project_target",
    "DROP TABLE kb.project_target",
    "CREATE TABLE kb.x AS SELECT 1",
    "SELECT * FROM kb.project_target WHERE id = '1' LIMIT 1",
    "SELECT x.id FROM public.project_target AS x WHERE x.id = '1' LIMIT 1",
    "SELECT x.id FROM marts.project_target AS x WHERE x.id = '1' LIMIT 1",
    "SELECT x.id FROM kb.individual AS x WHERE x.id = '1' LIMIT 1",
    "SELECT x.id FROM kb.project_target AS x, kb.individual AS y WHERE x.id = '1' LIMIT 1",
    "SELECT x.id FROM kb.project_target AS x JOIN kb.individual y ON y.id = x.id WHERE x.id = '1' LIMIT 1",
    "SELECT x.id FROM project_target AS x WHERE x.id = '1' LIMIT 1",
    'SELECT x.id FROM "kb"."individual" AS x WHERE x.id = \'1\' LIMIT 1',
    "SELECT x.id FROM (SELECT 1) AS x WHERE x.id = '1' LIMIT 1",
    "SELECT x.id FROM kb.project_target AS x WHERE x.id = '1'",
    "SELECT x.id FROM kb.project_target AS x LIMIT 1",
    "SELECT x.id FROM kb.project_target AS x WHERE x.id = '1' LIMIT 1; DELETE FROM kb.project_target",
    "SELECT x.id FROM kb.project_target AS x WHERE x.id = '1' LIMIT 1 -- note",
    "SELECT x.id FROM kb.project_target AS x /* c */ WHERE x.id = '1' LIMIT 1",
    "SELECT x.id INTO newtable FROM kb.project_target AS x WHERE x.id = '1' LIMIT 1",
    "WITH a AS (DELETE FROM kb.project_target RETURNING id) SELECT 1",
    "COPY kb.project_target TO PROGRAM 'x'",
    "SELECT pg_read_file('/etc/passwd') FROM kb.project_target AS x WHERE x.id = '1' LIMIT 1",
    "SELECT x.id FROM kb.project_target AS x WHERE x.id = '1' LIMIT 1; SET ROLE postgres",
    "SELECT x.id FROM kb.project_target AS x WHERE x.id = '1' AND 1 = (SELECT 1 FROM kb.individual) LIMIT 1",
])
def test_guard_refuses_unsafe_statements(sql):
    with pytest.raises(sg.GuardError):
        sg.validate_statement(sql, ALLOW)


def test_guard_accepts_the_reference_query():
    sg.validate_statement(GOOD, ALLOW)


def test_session_env_is_read_only_tls_and_secret_free():
    e = sg.session_env()
    assert e["PGSSLMODE"] == "require" and "default_transaction_read_only=on" in e["PGOPTIONS"]
    assert "statement_timeout" in e["PGOPTIONS"]
    assert not any(k in e for k in ("PGPASSWORD", "PGUSER", "PGHOST", "PGDATABASE"))


def test_dry_run_cli_prints_sql_and_refuses_bad_input(capsys):
    assert run_extract.main(["--project-id", "P-1", "--from-date", "2025-01-01", "--to-date", "2025-01-08"]) == 0
    out = capsys.readouterr().out
    assert "DRY RUN" in out and "FROM kb.project_task" in out and "default_transaction_read_only=on" in out
    assert run_extract.main(["--project-id", "x'; drop", "--from-date", "2025-01-01", "--to-date", "2025-01-08"]) == 2
    assert run_extract.main(["--project-id", "P", "--from-date", "2025-01-08", "--to-date", "2025-01-01"]) == 2
    assert run_extract.main(["--project-id", "P", "--from-date", "2020-01-01", "--to-date", "2025-01-01"]) == 2
    assert run_extract.main(["--project-id", "P", "--from-date", "notadate", "--to-date", "2025-01-01"]) == 2


def test_extract_package_has_no_database_driver_or_network_code():
    """No driver, socket or HTTP client anywhere. The ONLY subprocess use is the local psql client, in exactly two places:
    loader.py (the local destination) and source.py (the read-only HCM source session). Everything else (run_extract, build_queries,
    source_guard, pipeline, snapshot, run_snapshot, the allow-list, transform, pseudonym...) can never connect to anything."""
    banned = re.compile(r"^\s*(import|from)\s+(psycopg\w*|socket|sqlalchemy|pg8000|asyncpg|requests|http\S*|ssl|urllib\.(request|error)\S*)\b", re.M)
    sub = re.compile(r"^\s*(import|from)\s+subprocess\b", re.M)
    for f in (Path(__file__).resolve().parent.parent / "extract").glob("*.py"):
        text = f.read_text(encoding="utf-8")
        assert not banned.search(text), f.name
        if f.name not in ("loader.py", "source.py"):
            assert not sub.search(text), f.name
            assert "urllib" not in text, f.name

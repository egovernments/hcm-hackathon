"""Stage 2C on REAL PostgreSQL 15.17 + the real psql client (disposable instances only; see real_pg_support / pg_test_guard):
  1. root cause: Windows psql stops reading stdin at U+001A  ->  now quarantined / refused before it can reach psql
  2. exit code 0 is not proof of commit: a script truncated before COMMIT is detected by the missing acknowledgement
  3. the documented V004 invocation (`--single-transaction -f -` with the file on stdin) is atomic
  4. a key mismatch through the real CLI is a REFUSAL (exit 2) that touches neither the source nor the destination
SKIPPED without the disposable instances."""
import subprocess
import sys

import pytest

import loader_fixtures as fx
import real_pg_support as rs
from extract import loader as ld
from extract.build_queries import Scope
from pg_helpers import ENABLED, MIGRATIONS, SKIP_REASON, db, dump_everything, psql, q, target  # noqa: F401 (db is a fixture)
from test_stage2c_unit import stored_text_columns
from test_real_pipeline_e2e import DATA_TABLES, cli, counts, dest, err_code, source  # noqa: F401 (fixtures)

pytestmark = pytest.mark.skipif(not ENABLED, reason=SKIP_REASON)
KEY = bytes(range(1, 33))
SCOPE = Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9)
needs_source = pytest.mark.skipif(not rs.SRC_ENABLED, reason=rs.SRC_SKIP)


# ------------------------------------------------------------------------------------------------ 1. U+001A
@pytest.mark.skipif(sys.platform != "win32", reason="the root cause is Windows text-mode stdin")
def test_root_cause_windows_psql_silently_stops_reading_its_script_at_u001a():
    script = b"SELECT 'before-marker';\n\x1a\nSELECT 'after-marker';\n"
    r = subprocess.run(["psql", target("postgres"), "-X", "-q", "-A", "-t"], input=script, capture_output=True)
    out = r.stdout.decode()
    assert "before-marker" in out and "after-marker" not in out            # everything after the byte is silently dropped...
    assert r.returncode == 0                                              # ...and the exit status is still success


@pytest.mark.parametrize("table,col", stored_text_columns(), ids=lambda v: v if isinstance(v, str) else None)
def test_u001a_in_each_stored_text_column_of_the_last_row_is_quarantined_on_real_psql_and_the_batch_completes(db, table, col):
    d = fx.rows()
    d[table][-1 if table != "stock" else 0][col] = "damaged\x1atext"
    m = ld.Loader(target(db), KEY).load(d, SCOPE)
    st = m["tables"][table]
    assert st["quarantined_rows"] == 1 and st["quarantine_by_reason"] == {f"{table}.{col}:control_char": 1}
    assert q(db, "SELECT status FROM src.import_batch") == ["COMPLETE"]
    assert int(q(db, f"SELECT count(*) FROM src.{table}")[0]) == st["accepted_rows"]       # exactly the accepted rows, none damaged
    assert "damaged" not in dump_everything(db).lower()
    assert not q(db, f"SELECT 1 FROM src.{table} WHERE position(chr(26) in {col}) > 0")


def test_the_final_column_of_a_row_and_the_first_row_are_covered_too(db):
    d = fx.rows()
    d["project_address"][0]["boundarytype"] = "x\x1a"                      # LAST column of the FIRST row (was a 42601 syntax error)
    d["project_address"][2]["boundary"] = "y\x1ay"                         # middle column of the last row (was 22P04)
    m = ld.Loader(target(db), KEY).load(d, SCOPE)
    assert m["tables"]["project_address"]["quarantined_rows"] == 2 and q(db, "SELECT count(*) FROM src.project_address") == ["1"]
    assert q(db, "SELECT status FROM src.import_batch") == ["COMPLETE"]


def test_the_hazard_is_closed_at_the_egress_even_if_validation_were_bypassed(db, monkeypatch):
    monkeypatch.setattr(ld, "validate_row", lambda table, row: None)
    d = fx.rows()
    d["project_address"][-1]["boundary"] = "x\x1ay"
    with pytest.raises(ld.LoaderError) as e:
        ld.Loader(target(db), KEY).load(d, SCOPE)
    assert e.value.code == "unsupported_control_character"
    assert q(db, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["0"]
    assert all(q(db, f"SELECT count(*) FROM src.{t}") == ["0"] for t in DATA_TABLES)


def test_normal_hostile_text_still_round_trips_exactly_through_the_real_loader(db):
    import hashlib
    texts = [h for h in rs.HOSTILE if len(h) <= ld.MAX_TEXT] + ["\x7f", "tab\tnl\ncr\r\ncr2\rend"]
    d = fx.rows()
    d["project_address"] = [{"id": f"PA-{i:02d}", "projectid": fx.P1, "boundary": t, "boundarytype": "VILLAGE"} for i, t in enumerate(texts)]
    d["project_address"].append({"id": "PA-NULL", "projectid": fx.P1, "boundary": None, "boundarytype": None})
    m = ld.Loader(target(db), KEY).load(d, SCOPE)
    unsupported = [t for t in texts if ld.UNSUPPORTED_CONTROL.search(t)]
    assert len(unsupported) == 1 and "\x01" in unsupported[0]               # only the control-character sample is refused
    stored = dict(r.split("|") for r in q(db, "SELECT id || '|' || coalesce(md5(boundary), 'NULL') FROM src.project_address"))
    want = {f"PA-{i:02d}": hashlib.md5(t.encode()).hexdigest() for i, t in enumerate(texts) if t not in unsupported}
    assert stored == want | {"PA-NULL": "NULL"}
    assert m["tables"]["project_address"]["quarantined_rows"] == 1


# ------------------------------------------------------------------------------------------------ 2. commit acknowledgement
class TruncatingTransport(ld.PsqlTransport):
    """psql whose stdin ends right before COMMIT -- what a swallowed byte or an interrupted pipe would do."""
    rcs: list = []

    def send(self, data: bytes) -> None:
        i = data.find(b"COMMIT;")
        super().send(data if i < 0 else data[:i])

    def finish(self):
        r = super().finish()
        type(self).rcs.append(r[0])
        return r


def test_a_script_cut_off_before_commit_exits_0_but_is_never_reported_as_loaded(db):
    TruncatingTransport.rcs = []
    loader = ld.Loader(target(db), KEY, transport_factory=lambda: TruncatingTransport(target(db)))
    with pytest.raises(ld.LoaderError) as e:
        loader.load(fx.rows(), SCOPE)
    assert e.value.code == "commit_unacknowledged"
    assert 0 in TruncatingTransport.rcs                                    # psql really did exit 0: the exit code alone proves nothing
    assert q(db, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["0"]
    assert all(q(db, f"SELECT count(*) FROM src.{t}") == ["0"] for t in DATA_TABLES)       # rolled back with the dropped connection
    assert q(db, "SELECT status, note FROM src.import_batch") == ["FAILED|failed:commit_unacknowledged"]


def test_the_acknowledgement_is_present_and_exact_on_a_real_successful_load(db):
    m = ld.Loader(target(db), KEY).load(fx.rows(), SCOPE)
    assert q(db, f"SELECT status FROM src.import_batch WHERE batch_id = '{m['batch_id']}'") == ["COMPLETE"]


# ------------------------------------------------------------------------------------------------ 3. documented V004 invocation
def documented(db, path, role="anomaly_admin"):
    """The README invocation: file on stdin, `-f -`, --single-transaction (a `-c SET ROLE` stands in for connecting as anomaly_admin)."""
    return subprocess.run(["psql", target(db), "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t", "--single-transaction",
                           "-c", f"SET ROLE {role};", "-f", "-"], input=path.read_bytes(), capture_output=True)


def fingerprint(db):
    return "\n".join(q(db, "SELECT table_schema||'.'||table_name||'.'||column_name FROM information_schema.columns "
                           "WHERE table_schema IN ('src','app','meta') ORDER BY 1")
                     + q(db, "SELECT 'idx:'||indexname FROM pg_indexes WHERE schemaname='src' ORDER BY 1")
                     + q(db, "SELECT 'ledger:'||version FROM meta.schema_migrations ORDER BY 1")
                     + q(db, "SELECT 'temp:'||has_database_privilege('anomaly_loader', current_database(), 'TEMPORARY')"))


def old_schema_db():
    import uuid
    name = "niramaya_test_" + uuid.uuid4().hex[:8]
    assert psql("postgres", f"CREATE DATABASE {name};").returncode == 0
    assert psql(name, "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anomaly_admin') THEN "
                      "CREATE ROLE anomaly_admin SUPERUSER; END IF; END $$;").returncode == 0
    for f in MIGRATIONS[:3]:
        assert documented(name, f).returncode == 0, f.name
    return name


@pytest.mark.parametrize("fail_after", ["ALTER TABLE src.import_batch ADD COLUMN IF NOT EXISTS quarantine_counts jsonb;",
                                        "ALTER TABLE src.project_beneficiary ADD COLUMN IF NOT EXISTS beneficiary_pseudo text;",
                                        "DROP TABLE IF EXISTS src.address;",
                                        "ON CONFLICT (version) DO NOTHING;"])
def test_the_documented_v004_invocation_leaves_no_partial_change_when_it_fails_anywhere(tmp_path, fail_after):
    name = old_schema_db()
    try:
        v4 = MIGRATIONS[3]
        text = v4.read_text(encoding="utf-8")
        assert fail_after in text
        bad = tmp_path / "V004_injected_failure.sql"
        bad.write_text(text.replace(fail_after, fail_after + "\nSELECT 1/0;", 1), encoding="utf-8")
        before = fingerprint(name)
        r = documented(name, bad)
        assert r.returncode == 3 and b"division by zero" in r.stderr
        assert fingerprint(name) == before                                   # nothing of V004 survived, not even the first ADD COLUMN
        assert documented(name, v4).returncode == 0                          # and the real migration then applies cleanly
        assert q(name, "SELECT version FROM meta.schema_migrations ORDER BY 1")[-1] == "V004"
    finally:
        psql("postgres", f"DROP DATABASE IF EXISTS {name};")


def test_the_old_documented_form_would_have_left_a_half_migrated_schema(tmp_path):
    """The README's previous invocation (stdin, ON_ERROR_STOP only): this is the defect being fixed."""
    name = old_schema_db()
    try:
        text = MIGRATIONS[3].read_text(encoding="utf-8")
        bad = tmp_path / "V004_injected_failure.sql"
        bad.write_text(text.replace("DROP TABLE IF EXISTS src.address;", "DROP TABLE IF EXISTS src.address;\nSELECT 1/0;", 1), encoding="utf-8")
        before = fingerprint(name)
        r = subprocess.run(["psql", target(name), "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t", "-c", "SET ROLE anomaly_admin;",
                            "-f", "-"], input=bad.read_bytes(), capture_output=True)
        assert r.returncode == 3 and fingerprint(name) != before               # columns already added/dropped: a partial migration
    finally:
        psql("postgres", f"DROP DATABASE IF EXISTS {name};")


# ------------------------------------------------------------------------------------------------ 4. key mismatch exit code
@needs_source
def test_a_key_mismatch_through_the_real_cli_is_a_refusal_that_touches_neither_source_nor_destination(dest, source):
    import json
    assert cli(dest, source)[0] == 0
    before = counts(dest)
    other = bytes(range(2, 34)).hex()
    # an unreachable source port proves the refusal came from the destination pre-check, before any source contact
    rc, out, err = cli(dest, source, key=other, env_over={"SRC_PGPORT": "1"})
    assert rc == 2 and out == ""
    assert json.loads(err.strip().splitlines()[-1]) == {"status": "REFUSED", "code": "key_fingerprint_mismatch"}
    assert counts(dest) == before
    assert q(dest, "SELECT status FROM src.import_batch") == ["COMPLETE"]      # no new batch and no FAILED audit row
    assert other not in err and source[1] not in err

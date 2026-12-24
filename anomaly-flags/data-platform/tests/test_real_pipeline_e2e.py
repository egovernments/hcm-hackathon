"""End-to-end: the real `extract.run_snapshot` CLI -> real psql source session (TLS, REPEATABLE READ READ ONLY) -> real loader (psql) ->
a freshly migrated DISPOSABLE destination, connecting as the least-privilege role `anomaly_loader`. Plus the failure paths and the
concurrent-scope protection, all against real PostgreSQL 15.17. Fabricated data only. Needs BOTH disposable instances
(source 127.0.0.1:55437, destination 127.0.0.1:55434); skipped otherwise. Never the persistent database, never HCM."""
import hashlib
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

import pytest

import loader_fixtures as fx
import real_pg_support as rs
from extract import loader as ld
from extract.build_queries import Scope
from extract.pseudonym import pseudonymize_beneficiary, pseudonymize_worker
from pg_helpers import ENABLED as DEST_UP, SKIP_REASON, db, dump_everything, psql, q, target  # noqa: F401 (db is a fixture)

pytestmark = pytest.mark.skipif(not (rs.SRC_ENABLED and DEST_UP), reason=rs.SRC_SKIP + " / " + SKIP_REASON)
DP = Path(__file__).resolve().parent.parent
KEY = bytes(range(1, 33))
KEYHEX = KEY.hex()
DATA_TABLES = ("project", "project_address", "project_target", "project_staff", "project_beneficiary", "project_task",
               "task_resource", "stock")


@pytest.fixture(scope="module")
def source():
    s = rs.make_source(fx.rows(), ctrl_z=False)       # U+001A has its own test below
    yield s
    rs.drop_source(s[0])


@pytest.fixture
def dest(db):
    # the roles are cluster-wide in the DISPOSABLE instance; give the loader login the throwaway password so the CLI can log in as it
    assert psql("postgres", f"ALTER ROLE anomaly_loader PASSWORD {rs.lit(os.environ['PGPASSWORD'])};").returncode == 0
    return db


def counts(db):
    return {t: int(q(db, f"SELECT count(*) FROM src.{t}")[0]) for t in DATA_TABLES}


def cli(dest_db, src, *args, key=KEYHEX, projects=(fx.P1,), env_over=None, dest_user="anomaly_loader"):
    sdb, spw, _ = src
    env = {**os.environ, **rs.src_env(sdb, spw), "PSEUDONYM_KEY": key,
           "DEST_PGURL": f"postgresql://{dest_user}@127.0.0.1:55434/{dest_db}"}
    env.pop("PGSSLMODE", None)
    env.update(env_over or {})
    a = [sys.executable, "-m", "extract.run_snapshot", "--execute", "--from-date", "2025-01-01", "--to-date", "2025-01-08"]
    for p in projects:
        a += ["--project-id", p]
    r = subprocess.run([*a, *args], cwd=DP, env=env, capture_output=True, text=True, encoding="utf-8", timeout=300)
    return r.returncode, r.stdout, r.stderr


def err_code(stderr):
    return json.loads(stderr.strip().splitlines()[-1])["code"]


def test_full_snapshot_import_through_the_real_cli_psql_tls_and_loader_role(dest, source):
    rc, out, err = cli(dest, source)
    assert rc == 0, err[-300:]
    summary = json.loads(out)
    assert summary["status"] == "COMPLETE" and summary["extraction"]["tls_mode"] == "require"
    assert summary["extraction"]["tls_verification"] == "encrypted_only" and summary["extraction"]["isolation"] == "repeatable read"
    expected = source[2]
    got = counts(dest)
    print("imported:", got)
    assert {t: got[t] for t in expected} == {t: expected[t] - quarantined for t, quarantined in
                                             ((t, summary["tables"][t]["quarantined_rows"]) for t in expected)}
    assert got["stock"] == 0 and got["project_task"] == expected["project_task"] and got["task_resource"] == expected["task_resource"]
    status = q(dest, "SELECT status, manifest->'extraction'->>'tls_verification', jsonb_typeof(quarantine_counts) FROM src.import_batch")
    assert status == ["COMPLETE|encrypted_only|object"]
    # engine role (read-only) can read what the loader wrote
    assert int(q(dest, "SELECT count(*) FROM src.project_task", role="anomaly_engine")[0]) == expected["project_task"]


def test_only_pseudonyms_reach_the_destination_and_joins_still_work(dest, source):
    rc, out, err = cli(dest, source)
    assert rc == 0, err[-300:]
    workers = {pseudonymize_worker(w, KEY) for w in (fx.WORKER_A, fx.WORKER_B)}
    assert set(q(dest, "SELECT DISTINCT createdby_pseudo FROM src.project_task")) == workers
    assert set(q(dest, "SELECT staff_pseudo FROM src.project_staff")) == workers
    bene = {pseudonymize_beneficiary(b, KEY) for b in fx.BENEFICIARY_IDS}
    assert set(q(dest, "SELECT beneficiary_pseudo FROM src.project_beneficiary")) == bene
    assert all(b.startswith("b1_") for b in bene) and not bene & workers          # separate HMAC domains
    n_tasks = int(q(dest, "SELECT count(*) FROM src.project_task")[0])
    assert int(q(dest, "SELECT count(*) FROM src.project_task t JOIN src.project_beneficiary b ON b.id = t.projectbeneficiaryid")[0]) == n_tasks
    assert int(q(dest, "SELECT count(*) FROM src.task_resource r JOIN src.project_task t ON t.id = r.taskid")[0]) == int(
        q(dest, "SELECT count(*) FROM src.task_resource")[0])
    # DUPLICATE_BENEFICIARY needs equality on the person: 3 distinct people behind the registrations
    assert int(q(dest, "SELECT count(DISTINCT beneficiary_pseudo) FROM src.project_beneficiary")[0]) == 3


def test_no_raw_identifier_coordinate_or_contact_detail_is_anywhere_in_the_destination_or_the_cli_output(dest, source):
    rc, out, err = cli(dest, source)
    assert rc == 0
    everything = (dump_everything(dest) + out + err).lower()
    for secret in (*[s for s in fx.RAW_SECRETS], rs.PHONE, rs.EMAIL, KEYHEX, os.environ["PGPASSWORD"], source[1], fx.MARK):
        assert secret.lower() not in everything, secret
    cols = q(dest, "SELECT table_name || '.' || column_name FROM information_schema.columns WHERE table_schema='src'")
    assert not [c for c in cols if any(w in c for w in ("latitude", "longitude", "addressid", "mobile", "email"))
                or c.endswith(".beneficiaryid") or c.endswith("beneficiaryclientreferenceid")]
    assert q(dest, "SELECT to_regclass('src.address')") == []                       # no address table at all
    leaked = q(dest, "SELECT 1 FROM src.project_task WHERE details::text ~* '(latitude|longitude|householdhead|name)' LIMIT 1")
    assert leaked == []


def test_awkward_text_survives_source_copy_and_destination_load_or_is_quarantined_never_corrupted(dest, source):
    rc, out, err = cli(dest, source)
    assert rc == 0, err[-300:]
    summary = json.loads(out)
    stored = dict(r.split("|") for r in q(dest, "SELECT id || '|' || coalesce(md5(boundary), 'NULL') FROM src.project_address"))
    md5 = lambda s: "NULL" if s is None else hashlib.md5(s.encode("utf-8")).hexdigest()   # noqa: E731
    want = {f"PA-H{i:02d}": md5(h) for i, h in enumerate(rs.HOSTILE)} | {"PA-NULL": "NULL"}
    missing = {k for k in want if k not in stored}
    print("address rows quarantined by the loader:", sorted(missing), "| counts:", summary["tables"]["project_address"])
    assert {k: v for k, v in stored.items() if k in want} == {k: v for k, v in want.items() if k in stored}   # whatever is stored is exact
    assert summary["tables"]["project_address"]["quarantined_rows"] == len(missing)                           # and the rest is accounted for


def test_a_u001a_character_in_source_text_never_yields_a_complete_batch_with_damaged_data(dest):
    """Windows psql reads stdin in text mode, where 0x1A is end-of-file. Whatever the loader does about it, it must never commit a
    batch holding truncated data: either the whole import fails closed (tables empty, no COMPLETE batch) or the value is stored whole.
    (Observed today: fail-closed with 22P04; see the stage report.)"""
    src = rs.make_source(fx.rows(), ctrl_z=True)
    try:
        rc, out, err = cli(dest, src)
        print("U+001A in source text ->", rc, err_code(err) if rc else "COMPLETE")
        complete = q(dest, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["1"]
        if complete:
            stored = q(dest, "SELECT boundary IS NOT NULL AND position(chr(26) in boundary) > 0 AND boundary LIKE 'ctl-z%end' "
                             "FROM src.project_address WHERE id='PA-CTLZ'")
            assert stored == ["t"] or stored == []             # whole, or (if a fix quarantines it) absent -- never truncated
        else:
            assert rc == 3 and counts(dest) == {t: 0 for t in DATA_TABLES}
    finally:
        rs.drop_source(src[0])


def test_identical_scope_may_be_imported_again_without_duplicates(dest, source):
    assert cli(dest, source)[0] == 0
    first = counts(dest)
    rc, out, err = cli(dest, source)
    assert rc == 0, err[-300:]
    assert counts(dest) == first
    assert q(dest, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["2"]


def test_a_different_scope_is_refused_before_the_source_is_contacted_and_nothing_changes(dest, source):
    assert cli(dest, source)[0] == 0
    before = counts(dest)
    # an unreachable source port: the refusal can only come from the destination-side preflight
    rc, out, err = cli(dest, source, projects=("PRJ-0002",), env_over={"SRC_PGPORT": "1"})
    assert rc == 2 and err_code(err) == "snapshot_scope_conflict", err[-300:]
    assert counts(dest) == before
    assert q(dest, "SELECT count(*) FROM src.import_batch") == ["1"]                   # no FAILED audit row either
    assert source[1] not in err and fx.MARK not in err.lower()


def test_a_different_pseudonymisation_key_is_refused_and_nothing_changes(dest, source):
    assert cli(dest, source)[0] == 0
    before = counts(dest)
    rc, out, err = cli(dest, source, key=bytes(range(2, 34)).hex())
    print("different key ->", rc, err_code(err))
    assert rc in (2, 3) and err_code(err) != "unexpected_error"
    assert counts(dest) == before and q(dest, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["1"]
    assert bytes(range(2, 34)).hex() not in err


def test_truncated_extract_rolls_everything_back_and_is_reported(dest, source):
    rc, out, err = cli(dest, source, "--max-rows", "2")
    print("truncation ->", rc, err_code(err))
    assert rc == 3 and "trunc" in err_code(err)
    assert counts(dest) == {t: 0 for t in DATA_TABLES}
    assert q(dest, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["0"]
    print("batches after truncation:", q(dest, "SELECT status FROM src.import_batch"))


def test_a_source_error_after_earlier_tables_streamed_rolls_the_whole_batch_back(dest):
    db2, pw2, exp = rs.make_source(fx.rows(), ctrl_z=False)
    try:
        rs.sql(db2, f"REVOKE SELECT ON kb.task_resource FROM {rs.reader_for(db2)};")         # project_task streams, task_resource fails
        rc, out, err = cli(dest, (db2, pw2, exp))
        print("source permission error ->", rc, err_code(err))
        assert rc == 3 and err_code(err) == "source_sqlstate_42501"
        assert counts(dest) == {t: 0 for t in DATA_TABLES}                                  # project_task rows did not survive
        assert q(dest, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["0"]
        assert pw2 not in err and db2 not in err
        # after the fault is repaired the same destination imports cleanly (nothing half-done was left behind)
        rs.sql(db2, f"GRANT SELECT ON kb.task_resource TO {rs.reader_for(db2)};")
        assert cli(dest, (db2, pw2, exp))[0] == 0 and counts(dest)["task_resource"] == exp["task_resource"]
    finally:
        rs.drop_source(db2)


def test_an_unreachable_source_fails_with_a_fixed_code_and_changes_nothing(dest, source):
    rc, out, err = cli(dest, source, env_over={"SRC_PGPORT": "1"})
    print("unreachable source ->", rc, err_code(err))
    assert rc == 3 and err_code(err) == "source_stream_incomplete"
    assert counts(dest) == {t: 0 for t in DATA_TABLES}


def test_the_cli_refuses_to_run_as_a_role_that_can_write_more_than_the_loader_would(dest, source):
    # the loader session runs SET ROLE anomaly_loader; connecting as the engine role (no src write rights) must fail cleanly
    assert psql("postgres", f"ALTER ROLE anomaly_engine PASSWORD {rs.lit(os.environ['PGPASSWORD'])};").returncode == 0
    rc, out, err = cli(dest, source, dest_user="anomaly_engine")
    print("engine role as loader ->", rc, err_code(err))
    assert rc != 0 and counts(dest) == {t: 0 for t in DATA_TABLES}


# ----------------------------------------------------------------------------------------------------- concurrency
SCOPE_A = Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9)
SCOPE_B = Scope((fx.P1,), fx.T0, fx.T0 + 10**9)


def race(dbname, scopes):
    results, barrier = [None] * len(scopes), threading.Barrier(len(scopes))

    def run(i, scope):
        barrier.wait()
        try:
            ld.Loader(target(dbname), KEY).load(fx.rows(), scope=scope)
            results[i] = "ok"
        except ld.LoaderError as e:
            results[i] = f"{type(e).__name__}:{e.code}"
    ths = [threading.Thread(target=run, args=(i, s)) for i, s in enumerate(scopes)]
    [t.start() for t in ths]
    [t.join(120) for t in ths]
    return results


@pytest.mark.parametrize("round_", range(4))
def test_two_simultaneous_loads_with_different_scopes_exactly_one_wins_and_data_is_clean(db, round_):
    res = race(db, [SCOPE_A, SCOPE_B] if round_ % 2 == 0 else [SCOPE_B, SCOPE_A])
    print("race:", res)
    assert sorted(res) == ["ScopeConflict:snapshot_scope_conflict", "ok"]
    assert q(db, "SELECT count(*) FROM src.import_batch") == ["1"]                       # the loser left no audit row
    assert q(db, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["1"]
    one = {"project_task": 4, "task_resource": 4, "project_beneficiary": 3}
    assert {t: int(q(db, f"SELECT count(*) FROM src.{t}")[0]) for t in one} == one       # exactly one load's worth, no mixture
    assert int(q(db, "SELECT count(*) FROM src.project")[0]) in (1, 2)


def test_two_simultaneous_loads_with_the_identical_scope_both_succeed_and_do_not_duplicate(db):
    res = race(db, [SCOPE_A, SCOPE_A])
    assert res == ["ok", "ok"]
    assert q(db, "SELECT count(*) FROM src.import_batch WHERE status='COMPLETE'") == ["2"]
    assert int(q(db, "SELECT count(*) FROM src.project_task")[0]) == 4

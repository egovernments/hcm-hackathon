"""ONE active snapshot scope. The loader refuses a new batch while a COMPLETE batch with a DIFFERENT scope exists (identical scope may be
re-run; failed/running batches never count). The guard lives in Loader.load() itself, not in the CLI. These tests use a scripted
destination: they prove WHAT the loader sends and how it reacts to the answers. They do NOT prove the SQL semantics on PostgreSQL (that is
tests/test_loader_integration.py, which needs a disposable instance and is skipped without one)."""
import inspect
import json
import re
from pathlib import Path

import pytest

import loader_fixtures as fx
import source_fakes as sf
from extract import build_queries as bq
from extract import loader as ld
from extract import snapshot
from extract.pipeline import run_snapshot
from extract import run_snapshot as run_snapshot_module
from extract.run_snapshot import main as cli_main
from extract.source import SourceConfig, SourceSession
from test_loader_unit import CONN, KEY, SCOPE, Fake, all_text, factory, loader
from test_pipeline import ENV as PIPE_ENV
from test_pipeline import codes

W = 10**9
A = bq.Scope((fx.P1, fx.P2), fx.T0, fx.T0 + W)
SRC_ENV = {k: v for k, v in PIPE_ENV.items() if k.startswith("SRC_")}


def conflict(scope):
    return loader(factory())._scope_conflict_sql(scope)


# ------------------------------------------------------------------------------------------------ what "different scope" means
def test_the_conflict_query_only_looks_at_complete_batches_and_compares_projects_and_window():
    sql = conflict(A)
    assert "status = 'COMPLETE'" in sql and "FAILED" not in sql and "RUNNING" not in sql
    assert "IS DISTINCT FROM" in sql and f"from_ms IS DISTINCT FROM {fx.T0}" in sql and f"to_ms IS DISTINCT FROM {fx.T0 + W}" in sql
    assert f"ARRAY['{fx.P1}','{fx.P2}']::text[]" in sql
    assert "max_rows" not in sql and "note" not in sql and "batch_id" not in sql          # not part of a scope's identity


def test_the_conflict_query_has_exactly_the_reviewed_shape():
    """Pinned verbatim: the SQL cannot be executed here, so its exact text is the thing under test (semantics: see integration tests)."""
    assert conflict(A) == (
        "SELECT 1 FROM src.import_batch WHERE status = 'COMPLETE' AND ("
        "(SELECT array_agg(p ORDER BY p) FROM unnest(scope_project_ids) AS p) IS DISTINCT FROM "
        f"ARRAY['{fx.P1}','{fx.P2}']::text[] OR from_ms IS DISTINCT FROM {fx.T0} OR to_ms IS DISTINCT FROM {fx.T0 + W})")


def test_key_conflicts_are_reported_before_scope_conflicts_when_both_exist():
    f = factory()
    loader(f).load(fx.rows(), A)
    pre = f.made[0].script
    assert pre.index("THEN 1") < pre.index("THEN 2") and pre.index("pseudonym_key_fp") < pre.index("scope_project_ids")


def test_project_order_does_not_matter_but_every_real_difference_does():
    assert conflict(bq.Scope((fx.P2, fx.P1), fx.T0, fx.T0 + W)) == conflict(A)               # same set, other order: identical scope
    assert conflict(bq.Scope((fx.P1, fx.P2), fx.T0, fx.T0 + W, max_rows=5000)) == conflict(A)  # the cap is not identity
    for other in (bq.Scope((fx.P1,), fx.T0, fx.T0 + W),                                      # subset
                  bq.Scope((fx.P1, fx.P2, "PRJ-0003"), fx.T0, fx.T0 + W),                    # superset
                  bq.Scope((fx.P1, fx.P2), fx.T0 + 1, fx.T0 + W),                            # shifted start
                  bq.Scope((fx.P1, fx.P2), fx.T0, fx.T0 + W - 1),                            # shifted end
                  bq.Scope(("PRJ-0003", "PRJ-0004"), fx.T0, fx.T0 + W)):                     # disjoint
        assert conflict(other) != conflict(A)


def test_the_loader_and_the_snapshot_readers_agree_on_what_a_scope_is():
    a, b = snapshot.active_batch_sql(A), conflict(A)
    for part in (f"ARRAY['{fx.P1}', '{fx.P2}']::text[]".replace(", ", ","), f"from_ms", f"to_ms"):
        assert part in b
    assert f"from_ms = {fx.T0}" in a and f"to_ms = {fx.T0 + W}" in a


# ------------------------------------------------------------------------------------------------ the guard in the real execution path
def test_an_identical_scope_may_be_run_again():
    f = factory(precheck_out="0\n")
    m = loader(f).load(fx.rows(), A)
    assert m["scope"]["project_ids"] == [fx.P1, fx.P2] and f.made[1].script.count("COMMIT;") == 1 and f.made[1].script.rstrip().endswith("AND status = 'COMPLETE';")


def test_a_different_scope_is_refused_by_load_itself_before_any_row_is_read_and_nothing_is_written():
    consumed = []

    def rows():
        consumed.append(1)
        yield from fx.rows()["project_address"]
    f = factory(precheck_out="2\n")
    with pytest.raises(ld.ScopeConflict) as e:
        loader(f).load({"project_address": rows()}, SCOPE)                  # a direct call: no CLI, no pipeline involved
    assert e.value.code == "snapshot_scope_conflict" == str(e.value) and isinstance(e.value, ld.LoaderError)
    assert consumed == [] and len(f.made) == 1                              # the source stream was never touched; one read-only query only
    text = all_text(f)
    assert "BEGIN" not in text and "COMMIT" not in text and "INSERT" not in text and "COPY" not in text


def test_the_key_conflict_still_wins_and_unexpected_answers_fail_closed():
    with pytest.raises(ld.KeyMismatch):
        loader(factory(precheck_out="1\n")).load(fx.rows(), A)
    for odd in ("", "3\n", "garbage\n", "0\n2\n", "-1\n", "00\n", " \n"):
        consumed = []

        def rows():
            consumed.append(1)
            yield from ()
        with pytest.raises(ld.LoaderError) as e:
            loader(factory(precheck_out=odd)).load({"project_address": rows()}, A)
        assert e.value.code == "precheck_unexpected_result" and consumed == [], repr(odd)


def test_the_check_is_repeated_atomically_inside_the_transaction_after_the_advisory_lock():
    f = factory()
    loader(f).load(fx.rows(), A)
    main = f.made[1].script
    guard = main.index("RAISE EXCEPTION 'scope'")
    assert main.index("pg_advisory_xact_lock") < guard < main.index("INSERT INTO src.import_batch")      # locked, then checked, then recorded
    assert f"ERRCODE = '{ld.SCOPE_CONFLICT_SQLSTATE}'" in main and ld.SCOPE_CONFLICT_SQLSTATE != ld.KEY_MISMATCH_SQLSTATE
    assert ("DO $$ BEGIN IF EXISTS (" + conflict(A) + f") THEN RAISE EXCEPTION 'scope' USING ERRCODE = '{ld.SCOPE_CONFLICT_SQLSTATE}'; "
            "END IF; END $$;\n") in main                                    # the complete, well-formed DO block
    assert conflict(A) in main and main.count("status = 'COMPLETE'") >= 1


def test_a_concurrent_load_that_slips_past_the_precheck_is_stopped_by_the_in_transaction_guard():
    f = factory(rc=3, err=f"ERROR:  {ld.SCOPE_CONFLICT_SQLSTATE}\n")
    with pytest.raises(ld.ScopeConflict) as e:
        loader(f).load(fx.rows(), A)
    assert e.value.code == "snapshot_scope_conflict"
    # the destination session is aborted (the server rolls the open transaction back) and no audit or follow-up session is started;
    # (a scripted destination cannot stop mid-script, so the COMMIT text is present in the bytes it was handed: only a real server
    # proves that the raised error prevents it from running, see the skipped integration tests)
    assert f.made[1].aborted and len(f.made) == 2


def test_the_precheck_sees_the_scope_of_the_batch_being_loaded_and_runs_before_the_key_dependent_work():
    f = factory()
    loader(f).load(fx.rows(), A)
    pre = f.made[0].script
    assert conflict(A) in pre and "SET ROLE anomaly_loader" in pre and "BEGIN" not in pre and "INSERT" not in pre


# ------------------------------------------------------------------------------------------------ bypass attempts
def test_there_is_no_parameter_flag_or_method_that_skips_replaces_or_purges():
    forbidden = {"force", "replace", "overwrite", "purge", "skip_guard", "skip_precheck", "allow_scope_change", "scope_check", "dry_run"}
    for fn in (ld.Loader.load, ld.Loader.preflight, ld.Loader.__init__, run_snapshot):
        assert not forbidden & set(inspect.signature(fn).parameters), fn
    public = [n for n, v in inspect.getmembers(ld.Loader, inspect.isfunction) if not n.startswith("_")]
    assert public == ["load", "preflight"]
    with pytest.raises(TypeError):
        loader(factory()).load(fx.rows(), A, force=True)
    with pytest.raises(TypeError):
        loader(factory()).load(fx.rows(), A, replace=True)


def test_the_loader_contains_no_statement_that_deletes_replaces_or_purges_stored_batches():
    text = inspect.getsource(ld)
    # (the only DROP is the loader's own TEMP staging table; the only UPDATEs touch the batch's own import_batch row)
    assert not re.search(r"\bDELETE\s+FROM\b|\bTRUNCATE\s+(TABLE\s+)?\w|\bDROP\s+(TABLE|SCHEMA)\s+(IF\s+EXISTS\s+)?src\.|"
                         r"\bUPDATE\s+src\.(?!import_batch)", text, re.I)
    for sql in (conflict(A), snapshot.active_batch_sql(A), snapshot.current_rows_sql("project_task", "3b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d")):
        assert re.match(r"\s*SELECT\b", sql)


def test_every_script_the_loader_sends_for_a_refused_load_is_read_only():
    f = factory(precheck_out="2\n")
    with pytest.raises(ld.ScopeConflict):
        loader(f).load(fx.rows(), A)
    assert re.search(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|CREATE|ALTER|COPY)\b", all_text(f)) is None


def test_a_missing_or_invalid_scope_cannot_be_used_to_dodge_the_check():
    f = factory()
    for bad in (None, {"project_ids": [fx.P1]}, "x", (fx.P1,)):
        with pytest.raises(ld.LoaderError) as e:
            loader(f).load(fx.rows(), bad)
        assert e.value.code == "scope_required"
        with pytest.raises(ld.LoaderError) as e2:
            loader(f).preflight(bad)
        assert e2.value.code == "scope_required"
    with pytest.raises(ld.LoaderError) as e3:
        loader(f).preflight(bq.Scope((), fx.T0, fx.T0 + 10))
    assert e3.value.code == "scope_invalid"
    assert f.made == []                                                       # refused before any connection


def test_a_scope_whose_values_were_forced_after_validation_is_still_validated_inside_load():
    s = bq.Scope((fx.P1,), fx.T0, fx.T0 + W)
    object.__setattr__(s, "project_ids", ("x'); DROP TABLE src.import_batch;--",))
    f = factory()
    with pytest.raises(ld.LoaderError) as e:
        loader(f).load(fx.rows(), s)
    assert e.value.code == "scope_invalid" and f.made == []


# ------------------------------------------------------------------------------------------------ pipeline and CLI
def test_the_pipeline_refuses_a_conflicting_scope_before_the_source_is_contacted():
    src = sf.FakeSource()
    session = SourceSession(A, SourceConfig.from_env(SRC_ENV), transport_factory=sf.factory_for(src))
    made = []

    def f():
        t = Fake(out="2\n")
        made.append(t)
        return t
    assert codes(run_snapshot, A, ld.Loader(CONN, KEY, transport_factory=f), session) == "snapshot_scope_conflict"
    assert not src.started and src.sent == []                                     # the source was never even opened
    assert len(made) == 1 and "BEGIN" not in made[0].script


def test_the_cli_reports_a_scope_conflict_as_a_refusal_with_a_fixed_message(capsys):
    src = sf.FakeSource()

    def f():
        return Fake(out="2\n")
    rc = cli_main(["--project-id", fx.P1, "--from-date", "2025-01-01", "--to-date", "2025-01-08", "--execute"], env=PIPE_ENV,
                  loader_factory=lambda env: ld.Loader(CONN, KEY, transport_factory=f),
                  session_factory=lambda scope, env, **kw: SourceSession(scope, SourceConfig.from_env(env),
                                                                         transport_factory=sf.factory_for(src)))
    out = json.loads(capsys.readouterr().err)
    assert rc == 2 and out["status"] == "REFUSED" and out["code"] == "snapshot_scope_conflict"
    assert "ONE active snapshot scope" in out["message"] and "Nothing was changed" in out["message"]
    assert not src.started


def test_the_one_scope_limitation_is_documented_where_readers_and_operators_will_look():
    assert "ONE ACTIVE SNAPSHOT SCOPE" in inspect.getdoc(snapshot) and "snapshot_scope_conflict" in inspect.getdoc(snapshot)
    assert "ONE active snapshot scope" in inspect.getdoc(run_snapshot_module)
    readme = (Path(__file__).resolve().parent.parent / "README.md").read_text(encoding="utf-8")
    assert "snapshot_scope_conflict" in readme and "batch-membership" in readme

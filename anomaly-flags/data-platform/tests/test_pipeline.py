"""Extraction -> loader flow, with a fabricated source and a scripted destination. No real database or HCM source is contacted."""
import json
import logging
import re
import subprocess

import pytest

import loader_fixtures as fx
import source_fakes as sf
from extract import allowlist as al
from extract import build_queries as bq
from extract import loader as ld
from extract import pipeline, snapshot
from extract.pipeline import PipelineError, build_loader, run_snapshot
from extract.pseudonym import key_fingerprint, pseudonymize_worker
from extract.run_snapshot import main as cli_main
from extract.source import SourceConfig, SourceError, SourceSession
from test_loader_unit import CONN, Fake, KEY, OTHER_KEY

ALLOW = al.load()
ENV = {"SRC_PGHOST": "hcm-source.zqxhost.example", "SRC_PGDATABASE": "zqxdatabase", "SRC_PGUSER": "zqxreader",
       "SRC_PGPASSWORD": "zqx-source-password-5521", "PSEUDONYM_KEY": KEY.hex(), "DEST_PGURL": CONN}
SECRETS = [ENV["SRC_PGHOST"], ENV["SRC_PGDATABASE"], ENV["SRC_PGUSER"], ENV["SRC_PGPASSWORD"], KEY.hex()]
CFG = SourceConfig.from_env(ENV)
SCOPE = bq.Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9)
MAIN_OUT = '{"project_task":{"inserted":4,"updated":0}}\n{}\n'


def dest(main_out=MAIN_OUT, **kw):
    """Scripted destination: the key pre-check runs twice (preflight, then inside load) and answers '0' (no conflicting key)."""
    made = []

    def f():
        t = Fake(out="0\n" if len(made) < 2 else main_out, **(kw if len(made) >= 2 else {}))
        made.append(t)
        return t
    f.made = made
    return f


def go(src=None, scope=SCOPE, key=KEY, df=None, session_kw=None, note=None):
    src = src or sf.FakeSource()
    df = df or dest()
    session = SourceSession(scope, CFG, transport_factory=sf.factory_for(src), **(session_kw or {}))
    loader = ld.Loader(CONN, key, transport_factory=df)
    return run_snapshot(scope, loader, session, note=note), src, df, session


def codes(fn, *a, **k):
    with pytest.raises(PipelineError) as e:
        fn(*a, **k)
    return e.value.code


def all_scripts(df):
    return "\n".join(t.script for t in df.made)


def main_script(df):
    return df.made[2].script


# ------------------------------------------------------------------------------------------------ the flow
def test_a_full_extraction_is_streamed_into_one_loader_batch_with_provenance_in_the_manifest():
    m, src, df, session = go(note="first snapshot")
    assert {t: d["received"] for t, d in m["tables"].items() if d["received"]} == {
        "project_task": 4, "task_resource": 4, "project": 2, "project_address": 3, "project_target": 1,
        "project_staff": 2, "project_beneficiary": 3}
    assert re.fullmatch(r"[0-9a-f-]{36}", m["batch_id"]) and m["pseudonym_key_fingerprint"] == key_fingerprint(KEY)
    ex = m["extraction"]
    assert ex["source_server_version"] == "15.17 (Debian 15.17-1.pgdg13+1)" and ex["isolation"] == "repeatable read"
    assert ex["read_only"] is True and ex["tls"] is True and ex["statement_timeout_s"] == 120 and ex["stock_extraction"] == "disabled"
    assert ex["extracted_at"] == session.extracted_at and "stock" not in ex["tables_extracted"]
    assert m["scope"] == {"project_ids": [fx.P1, fx.P2], "from_ms": fx.T0, "to_ms": fx.T0 + 10**9} and m["max_rows"] == 200_000
    assert all(re.fullmatch(r"[0-9a-f]{64}", d["id_checksum_sha256sum"]) for d in m["tables"].values())
    script = main_script(df)
    assert script.count("BEGIN;") == 1 and script.count("COMMIT;") == 1 and script.rstrip().endswith("AND status = 'COMPLETE';")
    assert "15.17 (Debian 15.17-1.pgdg13+1)" in script and "first snapshot" in script          # batch row carries version and note
    assert src.closed and src.polite_close


def test_the_flow_order_key_then_preflight_then_source_verification_then_rows():
    events = []

    class Src(sf.FakeSource):
        def start(self):
            events.append("source.start")
            super().start()

        def send(self, text):
            if text.startswith("COPY") and "rows" not in events:
                events.append("rows")
            super().send(text)

    class Dst(Fake):
        def send(self, data):
            if b"BEGIN;" in data and "loader.begin" not in events:
                events.append("loader.begin")
            super().send(data)
    made = []

    def df():
        t = Dst(out="0\n" if len(made) < 2 else MAIN_OUT)
        made.append(t)
        return t
    go(src=Src(), df=df)
    assert events == ["source.start", "loader.begin", "rows"]        # verified source first, then the loader transaction, then rows


# ------------------------------------------------------------------------------------------------ key handling
@pytest.mark.parametrize("env", [{}, {"PSEUDONYM_KEY": ""}, {"PSEUDONYM_KEY": "zz" * 32}, {"PSEUDONYM_KEY": "ab" * 8},
                                 {"PSEUDONYM_KEY": "00" * 32}, {"PSEUDONYM_KEY_FILE": "does/not/exist"},
                                 {"PSEUDONYM_KEY": "ab" * 32, "PSEUDONYM_KEY_FILE": "x"}])
def test_a_missing_or_invalid_pseudonym_key_fails_closed_before_anything_is_opened(env):
    assert codes(build_loader, {"DEST_PGURL": CONN, **env}) == "pseudonym_key_invalid"


def test_the_destination_must_be_configured_and_carry_no_password():
    assert codes(build_loader, {"PSEUDONYM_KEY": KEY.hex()}) == "destination_not_configured"
    assert codes(build_loader, {"PSEUDONYM_KEY": KEY.hex(), "DEST_PGURL": "postgresql://u:" + "pw" + "@h/d"}) == "conninfo_invalid"


def test_a_key_that_differs_from_an_earlier_batch_is_refused_before_the_source_is_contacted():
    src = sf.FakeSource()
    df = dest()
    df.made.clear()

    def refusing():
        t = Fake(out="1\n")                                          # an earlier COMPLETE batch used another key
        df.made.append(t)
        return t
    session = SourceSession(SCOPE, CFG, transport_factory=sf.factory_for(src))
    assert codes(run_snapshot, SCOPE, ld.Loader(CONN, OTHER_KEY, transport_factory=refusing), session) == "key_fingerprint_mismatch"
    assert not src.started and src.sent == [] and len(df.made) == 1
    assert "BEGIN;" not in all_scripts(df)


def test_key_fingerprint_is_recorded_per_batch_and_not_the_key():
    m, _, df, _ = go()
    assert m["pseudonym_key_fingerprint"] in main_script(df)
    assert KEY.hex() not in json.dumps(m) + all_scripts(df)


# ------------------------------------------------------------------------------------------------ source verification failures
def test_an_unsafe_source_session_stops_everything_before_the_loader_opens_a_batch():
    src = sf.FakeSource(state={"ro": "off"})
    df = dest()
    assert codes(go, src=src, df=df) == "source_not_read_only"
    assert len(df.made) == 1 and "BEGIN;" not in all_scripts(df) and src.closed        # only the key preflight ran
    assert not any("COPY" in x for x in src.sent)


# ------------------------------------------------------------------------------------------------ caps, truncation, rollback
def test_truncation_rejects_the_whole_extraction_and_never_commits_a_partial_table():
    cap = bq.Scope((fx.P1,), fx.T0, fx.T0 + 10**6, max_rows=3)
    lines = sf.fixture_lines()
    lines["project_address"] = lines["project_address"] + [sf.encode_row("project_address", dict(fx.rows()["project_address"][0], id="PA-EXTRA"))]   # cap + 1
    src, df = sf.FakeSource(lines=lines), dest()
    assert codes(go, src=src, scope=cap, df=df) == "truncated_extract"
    assert "COMMIT;" not in all_scripts(df) and df.made[2].aborted
    audit = df.made[3].script
    assert "'FAILED'" in audit and "failed:truncated_extract" in audit and "PA-" not in audit
    assert src.closed and not src.polite_close


def test_exactly_the_cap_is_accepted_and_the_default_cap_is_200000():
    cap = bq.Scope((fx.P1,), fx.T0, fx.T0 + 10**6, max_rows=4)
    m, *_ = go(scope=cap)                                             # largest table has exactly 4 rows
    assert m["max_rows"] == 4
    assert go()[0]["max_rows"] == bq.DEFAULT_MAX_ROWS == 200_000


def test_a_source_failure_mid_stream_rolls_the_batch_back_and_records_only_a_code():
    src, df = sf.FakeSource(fail_in=("project_task", 2), sqlstate="57014"), dest()
    assert codes(go, src=src, df=df) == "source_sqlstate_57014"
    assert "COMMIT;" not in all_scripts(df) and df.made[2].aborted
    assert "failed:source_or_internal_error" in df.made[3].script and "'FAILED'" in df.made[3].script
    assert src.closed


def test_a_destination_failure_is_reported_by_sqlstate_and_closes_the_source():
    src, df = sf.FakeSource(), dest(rc=3, err='ERROR:  22P02: invalid input syntax "ZQXWORKER-ALPHA-7781"')
    assert codes(go, src=src, df=df) == "22P02"
    assert src.closed and "ZQXWORKER" not in all_scripts(df).split("failed:")[-1]


def test_cancellation_still_closes_the_source(monkeypatch):
    src = sf.FakeSource()
    session = SourceSession(SCOPE, CFG, transport_factory=sf.factory_for(src))
    loader = ld.Loader(CONN, KEY, transport_factory=dest())
    monkeypatch.setattr(loader, "load", lambda *a, **k: (_ for _ in ()).throw(KeyboardInterrupt()))
    with pytest.raises(KeyboardInterrupt):
        run_snapshot(SCOPE, loader, session)
    assert src.closed


# ------------------------------------------------------------------------------------------------ privacy
RAW = fx.RAW_SECRETS + ["zqxnewtype"]


def surfaces(manifest, df, src, caplog, extra=""):
    return {"destination scripts": all_scripts(df), "manifest": json.dumps(manifest), "logs": caplog.text,
            "source statements": "\n".join(src.sent), "extra": extra}


def test_raw_worker_ids_never_reach_scripts_manifests_logs_or_quarantine_output(caplog):
    caplog.set_level(logging.DEBUG)
    rows = fx.poisoned()
    rows["stock"][0]["sendertype"] = "ZQXNEWTYPE"                      # an unknown party type: quarantined, never guessed
    src = sf.FakeSource(lines=sf.fixture_lines(rows))
    m, src, df, _ = go(src=src, session_kw={"include_stock": True, "stock_scope_verified": True})
    for where, text in surfaces(m, df, src, caplog).items():
        if where == "source statements":
            continue
        low = text.lower()
        for secret in RAW:
            assert secret.lower() not in low, (where, secret)
    assert m["tables"]["stock"]["quarantine_by_reason"] == {"stock.sender_ref:unknown_party_type": 1}


def test_errors_from_bad_source_values_name_the_column_but_never_the_value():
    lines = sf.fixture_lines()
    bad = lines["task_resource"][0].split("\t")
    bad[3] = "ZQXWORKER-ALPHA-7781"                                    # the quantity column holds a raw worker id by mistake
    lines["task_resource"][0] = "\t".join(bad)
    with pytest.raises(PipelineError) as e:
        go(src=sf.FakeSource(lines=lines))
    assert e.value.code == "source_bad_value:task_resource.quantity" and "ZQX" not in repr(e.value) + str(e.value)


def test_source_credentials_and_the_key_never_appear_in_any_output(caplog, capsys):
    caplog.set_level(logging.DEBUG)
    m, src, df, session = go()
    failing = [sf.FakeSource(state={"ssl": "false"}), sf.FakeSource(fail_in=("project_task", 1), sqlstate="57014")]
    errs = []
    for f in failing:
        try:
            go(src=f)
        except PipelineError as e:
            errs += [str(e), repr(e)]
    blob = json.dumps(m) + all_scripts(df) + caplog.text + "\n".join(errs) + repr(session) + repr(CFG) + "".join(capsys.readouterr())
    assert not any(s in blob for s in SECRETS)


def test_the_same_worker_gets_the_same_pseudonym_in_every_table():
    m, src, df, _ = go(session_kw={"include_stock": True, "stock_scope_verified": True})
    script = main_script(df)
    a = pseudonymize_worker(fx.WORKER_A, KEY)
    assert a in script and fx.WORKER_A.lower() not in script.lower()
    # as task creator, device creator, project staff and stock receiver (issue to WORKER_A)
    copy_blocks = {}
    for table in ("project_task", "project_staff", "stock"):
        block = script.split(f"COPY _stg_{table} ", 1)[1].split("\n\\.\n", 1)[0]
        copy_blocks[table] = block
        assert a in block, table
    assert copy_blocks["project_task"].count(a) >= 4 and copy_blocks["project_staff"].count(a) == 1
    b = pseudonymize_worker(fx.WORKER_B, KEY)
    assert b in copy_blocks["project_staff"] and b in copy_blocks["stock"]


# ------------------------------------------------------------------------------------------------ stock
def test_stock_is_not_extracted_by_default_and_needs_the_explicit_verification_flag():
    m, src, df, _ = go()
    assert not any("kb.stock" in x for x in src.sent)
    stock_block = main_script(df).split("COPY _stg_stock ", 1)[1].split("\n\\.\n", 1)[0]
    assert stock_block.endswith("FROM STDIN;")                       # the loader's staging COPY for stock is empty: no stock row was sent
    assert m["extraction"]["stock_extraction"] == "disabled" and m["tables"]["stock"]["received"] == 0
    with pytest.raises(SourceError) as e:
        SourceSession(SCOPE, CFG, include_stock=True)
    assert e.value.code == "stock_extraction_disabled"


def test_verified_stock_goes_through_the_existing_side_policy_and_is_last():
    m, src, df, _ = go(session_kw={"include_stock": True, "stock_scope_verified": True})
    s = m["tables"]["stock"]
    assert (s["received"], s["accepted_rows"], s["excluded_rows"]) == (5, 2, 3)
    assert m["extraction"]["stock_extraction"] == "enabled_verified" and m["extraction"]["tables_extracted"][-1] == "stock"
    assert s["stock_side_selection"]["policy_version"] == "v1"


# ------------------------------------------------------------------------------------------------ batch and re-extraction semantics
def test_every_extraction_is_its_own_batch_and_nothing_is_ever_deleted():
    m1, _, df1, _ = go()
    m2, _, df2, _ = go()
    assert m1["batch_id"] != m2["batch_id"]
    for m, df in ((m1, df1), (m2, df2)):
        script = main_script(df)
        assert script.count("INSERT INTO src.import_batch") == 1 and m["batch_id"] in script
        assert re.search(r"\b(DELETE\s+FROM|TRUNCATE)\b", script, re.I) is None                # absent records are never removed
        assert not re.search(r"UPDATE\s+src\.(?!import_batch)", script)                          # ... nor flagged: isdeleted is the source's own
        assert "isdeleted = " not in script.replace("isdeleted = EXCLUDED.isdeleted", "")        # only copied through from the source
    assert m1["batch_id"] not in main_script(df2)                                                # the old batch is not touched by the new one


def test_a_failed_extraction_never_becomes_the_active_batch():
    src, df = sf.FakeSource(fail_in=("task_resource", 1)), dest()
    with pytest.raises(PipelineError):
        go(src=src, df=df)
    main = main_script(df)
    assert "COMMIT;" not in main and df.made[2].aborted                 # rolled back as a whole
    sql = snapshot.active_batch_sql(SCOPE)
    assert "status = 'COMPLETE'" in sql and "FAILED" not in sql           # a FAILED audit row can never be selected


def test_the_snapshot_helpers_define_current_by_one_explicit_complete_batch():
    sql = snapshot.active_batch_sql(SCOPE)
    assert f"ARRAY['{fx.P1}', '{fx.P2}']::text[]" in sql and f"from_ms = {fx.T0}" in sql and "LIMIT 1" in sql
    other = snapshot.active_batch_sql(bq.Scope((fx.P2, fx.P1), fx.T0, fx.T0 + 10**9))          # same projects in another order
    assert other == sql
    assert snapshot.active_batch_sql(bq.Scope((fx.P1,), fx.T0, fx.T0 + 10**9)) != sql          # a different scope is a different snapshot
    b = "3b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
    cur = snapshot.current_rows_sql("project_task", b)
    assert f"t._batch_id = '{b}'::uuid" in cur and "*" not in cur and "t.createdby_pseudo" in cur and "t.createdby," not in cur
    for bad in ("not-a-uuid", "x'; DROP TABLE src.project_task;--", "", None):
        with pytest.raises(ValueError):
            snapshot.current_rows_sql("project_task", bad)
    with pytest.raises(ValueError):
        snapshot.current_rows_sql("individual", b)
    assert set(snapshot.SEMANTICS) == {"batch_identity", "active", "absent_records", "supported_scopes", "readers", "reconciliation"}
    assert "ONE active scope" in snapshot.SEMANTICS["supported_scopes"]
    assert "none implemented" in snapshot.SEMANTICS["reconciliation"]


# ------------------------------------------------------------------------------------------------ loader extensions used by the pipeline
def test_extraction_metadata_accepts_only_plain_values():
    assert ld.clean_extraction(None) == {} and ld.clean_extraction({}) == {}
    ok = {"extracted_at": "2026-12-23T05:20:58+00:00", "tls": True, "n": 5, "tables_extracted": ["a", "b"], "v": "15.17 (Debian 15.17-1)"}
    assert ld.clean_extraction(ok) == ok
    for bad in ({"url": "postgresql://u@h/db"}, {"mail": "a@b"}, {"x": {"nested": 1}}, {"Bad Key": 1}, {"k": "x" * 200},
                {"k": ["ok", {"o": 1}]}, {"k": 10**13}, {"k": None}, {f"k{i}": 1 for i in range(25)}, {"k": "line\nbreak"}):
        with pytest.raises(ld.LoaderError) as e:
            ld.clean_extraction(bad)
        assert e.value.code == "extraction_invalid"


def test_the_destination_psql_does_not_inherit_source_credentials_or_the_key(monkeypatch):
    seen = {}

    class P:
        stdin = stdout = stderr = None

        def __init__(self, args, **kw):
            seen["env"] = kw["env"]
    monkeypatch.setattr(subprocess, "Popen", P)
    for k, v in (("SRC_PGPASSWORD", "s1"), ("SRC_PGHOST", "h"), ("PSEUDONYM_KEY", "k"), ("PSEUDONYM_KEY_FILE", "f"), ("PGPASSWORD", "dest")):
        monkeypatch.setenv(k, v)
    ld.PsqlTransport(CONN).start()
    env = seen["env"]
    assert not [k for k in env if k.startswith(("SRC_PG", "PSEUDONYM_KEY"))] and env["PGPASSWORD"] == "dest"      # the destination's own stays


def test_preflight_takes_no_rows_and_only_runs_the_read_only_key_and_scope_checks():
    df = dest()
    loader = ld.Loader(CONN, KEY, transport_factory=df)
    loader.preflight(SCOPE)
    assert len(df.made) == 1 and "COPY" not in df.made[0].script and "BEGIN" not in df.made[0].script


# ------------------------------------------------------------------------------------------------ command line
def run_cli(args, env=None, src=None, df=None):
    called = {"session": 0}
    src = src or sf.FakeSource()

    def session_factory(scope, e, **kw):
        called["session"] += 1
        return SourceSession(scope, CFG, transport_factory=sf.factory_for(src), **kw)
    loader_factory = (lambda e: ld.Loader(CONN, KEY, transport_factory=df or dest())) if env is not None and "PSEUDONYM_KEY" in env else None
    base = ["--project-id", fx.P1, "--from-date", "2025-01-01", "--to-date", "2025-01-08"]
    return base, called, src, session_factory, loader_factory


def test_cli_defaults_to_a_dry_run_that_reads_no_environment_and_opens_nothing(capsys):
    base, called, src, sfac, lfac = run_cli([])
    assert cli_main(base, env=None, session_factory=sfac, loader_factory=lfac) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["mode"] == "DRY_RUN" and out["connects"] is False and "stock" not in out["tables"] and out["stock"] == "disabled"
    assert out["isolation"] == "REPEATABLE READ READ ONLY" and out["statement_timeout_s"] == 120 and called["session"] == 0
    assert len(out["stock_must_be_verified_first"]) >= 4


def test_cli_execute_without_a_key_is_refused_and_the_source_is_never_touched(capsys):
    base, called, src, sfac, lfac = run_cli([])
    assert cli_main(base + ["--execute"], env={"DEST_PGURL": CONN}, session_factory=sfac) == 2
    assert json.loads(capsys.readouterr().err) == {"status": "REFUSED", "code": "pseudonym_key_invalid"}
    assert called["session"] == 0 and src.sent == []


def test_cli_stock_needs_both_flags_and_scope_errors_are_refused(capsys):
    base, called, src, sfac, lfac = run_cli([])
    assert cli_main(base + ["--include-stock"], env={}, session_factory=sfac) == 2
    assert json.loads(capsys.readouterr().err)["code"] == "stock_extraction_disabled"
    assert cli_main(["--project-id", "x'; drop", "--from-date", "2025-01-01", "--to-date", "2025-01-08"]) == 2
    assert cli_main(base[:-1] + ["2024-01-01", "--max-rows", "0"]) == 2
    assert cli_main(base + ["--max-rows", str(bq.HARD_MAX_ROWS + 1)]) == 2
    assert cli_main(["--project-id", "P", "--from-date", "2020-01-01", "--to-date", "2025-01-01"]) == 2
    capsys.readouterr()


def test_cli_execute_runs_the_pipeline_and_prints_aggregates_only(capsys, caplog):
    caplog.set_level(logging.DEBUG)
    rows = fx.poisoned()
    src = sf.FakeSource(lines=sf.fixture_lines(rows))
    base, called, _, sfac, lfac = run_cli([], env=ENV, src=src)
    assert cli_main(base + ["--execute", "--note", "cli run"], env=ENV, session_factory=sfac, loader_factory=lfac) == 0
    cap = capsys.readouterr()
    out = json.loads(cap.out)
    assert out["status"] == "COMPLETE" and out["tables"]["project_task"]["accepted_rows"] == 4 and out["extraction"]["tls"] is True
    blob = (cap.out + cap.err + caplog.text).lower()
    assert not any(s.lower() in blob for s in RAW + SECRETS) and called["session"] == 1


@pytest.mark.parametrize("kw,expected_exit", [({"fail_in": ("project_task", 1), "sqlstate": "57014"}, 3), ({"state": {"ro": "off"}}, 3)])
def test_cli_reports_failures_with_a_code_and_exit_3(capsys, kw, expected_exit):
    base, called, src, sfac, lfac = run_cli([], env=ENV, src=sf.FakeSource(**kw))
    assert cli_main(base + ["--execute"], env=ENV, session_factory=sfac, loader_factory=lfac) == expected_exit
    err = json.loads(capsys.readouterr().err)
    assert err["status"] == "FAILED" and re.fullmatch(r"source_[a-z_0-9]+", err["code"]) and src.closed

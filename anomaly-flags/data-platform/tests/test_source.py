"""The HCM source extractor, tested with FABRICATED data and fake connections only. No test here contacts a database."""
import inspect
import json
import logging
import re
import subprocess
import sys
import time
from pathlib import Path

import pytest

import loader_fixtures as fx
import source_fakes as sf
from extract import allowlist as al
from extract import build_queries as bq
from extract import source as src
from extract import source_guard as sg
from extract.source import PsqlSourceTransport, SourceConfig, SourceError, SourceSession, column_layout, decode_line

ALLOW = al.load()
ENV = {"SRC_PGHOST": "hcm-source.zqxhost.example", "SRC_PGPORT": "6432", "SRC_PGDATABASE": "zqxdatabase", "SRC_PGUSER": "zqxreader",
       "SRC_PGPASSWORD": "zqx-source-password-5521"}
SECRETS = [ENV["SRC_PGHOST"], ENV["SRC_PGDATABASE"], ENV["SRC_PGUSER"], ENV["SRC_PGPASSWORD"]]
CFG = SourceConfig.from_env(ENV)
SCOPE = bq.Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9)
FAKE_PSQL = Path(__file__).resolve().parent / "fake_psql.py"


def make(fake=None, scope=SCOPE, **kw):
    fake = fake or sf.FakeSource()
    return SourceSession(scope, CFG, transport_factory=sf.factory_for(fake), **kw), fake


def drain(session):
    return {t: list(it) for t, it in session.tables().items()}


def code(fn, *a, **k):
    with pytest.raises(SourceError) as e:
        fn(*a, **k)
    return e.value.code


# ------------------------------------------------------------------------------------------------ configuration + TLS
def test_config_is_read_from_the_environment_and_validated():
    assert (CFG.host, CFG.port, CFG.dbname, CFG.user, CFG.sslmode) == (ENV["SRC_PGHOST"], 6432, "zqxdatabase", "zqxreader", "require")
    assert SourceConfig.from_env({**ENV, "SRC_PGPORT": "5432"}).port == 5432
    assert SourceConfig.from_env({k: v for k, v in ENV.items() if k != "SRC_PGPORT"}).port == 5432        # default
    assert CFG.libpq_env()["PGPASSWORD"] == ENV["SRC_PGPASSWORD"]


@pytest.mark.parametrize("name", ["SRC_PGHOST", "SRC_PGDATABASE", "SRC_PGUSER", "SRC_PGPASSWORD"])
def test_missing_connection_settings_are_refused_without_naming_values(name):
    env = {k: v for k, v in ENV.items() if k != name}
    assert code(SourceConfig.from_env, env) == "source_config_invalid"


@pytest.mark.parametrize("bad", [{"SRC_PGHOST": "bad host"}, {"SRC_PGHOST": "x;rm -rf"}, {"SRC_PGPORT": "abc"}, {"SRC_PGPORT": "0"},
                                 {"SRC_PGPORT": "70000"}, {"SRC_PGDATABASE": "a b"}, {"SRC_PGUSER": "u'; drop"},
                                 {"SRC_PGPASSWORD": "line1\nline2"}, {"SRC_PGPASSWORD": "x" * 300}, {"SRC_PGPASSWORD": ""}])
def test_malformed_connection_settings_are_refused(bad):
    assert code(SourceConfig.from_env, {**ENV, **bad}) == "source_config_invalid"


def test_require_is_the_default_as_documented_by_the_organisers_and_verify_full_is_the_only_other_mode():
    assert SourceConfig.from_env(ENV).sslmode == "require" == src.DEFAULT_TLS_MODE
    assert src.TLS_MODES == ("require", "verify-full")
    assert SourceConfig.from_env({**ENV, "SRC_PGSSLMODE": "require"}).sslmode == "require"
    assert SourceConfig.from_env({**ENV, "SRC_PGSSLMODE": "verify-full", "SRC_PGSSLROOTCERT": sf.FAKE_CA}).sslmode == "verify-full"


@pytest.mark.parametrize("mode", ["disable", "allow", "prefer", "verify-ca", "", "REQUIRE", "Verify-Full", "none", "require ", "verify-full "])
def test_plaintext_and_every_other_ssl_mode_is_refused_with_no_override(mode):
    assert code(SourceConfig.from_env, {**ENV, "SRC_PGSSLMODE": mode, "SRC_PGSSLROOTCERT": sf.FAKE_CA}) == "source_tls_required"


def test_a_config_never_reveals_its_values_in_repr_str_or_format():
    for text in (repr(CFG), str(CFG), f"{CFG}", "%s" % (CFG,), f"{[CFG]}"):
        assert not any(s in text for s in SECRETS), text


@pytest.mark.parametrize("state,expected", [
    ({"ssl": "false"}, "source_tls_not_in_use"), ({"ssl": "unknown"}, "source_tls_not_in_use"), ({"ssl": ""}, "source_tls_not_in_use"),
])
def test_tls_must_actually_be_in_use_not_merely_requested(state, expected):
    s, fake = make(sf.FakeSource(state=state))
    assert code(s.start) == expected
    assert not any("COPY" in x for x in fake.sent) and fake.closed


# ------------------------------------------------------------------------------------------------ read-only transaction
def test_the_session_opens_one_repeatable_read_read_only_transaction_with_a_120_second_timeout():
    s, fake = make()
    s.start()
    assert fake.sent[:3] == ["\\set ON_ERROR_STOP on", "\\set VERBOSITY sqlstate", "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"]
    assert "SET LOCAL statement_timeout = '120s';" in fake.sent
    assert sum(x.startswith("BEGIN") for x in fake.sent) == 1                      # ONE transaction for the whole extraction
    assert any("RAISE EXCEPTION 'unsafe session'" in x for x in fake.sent)         # server-side proof, aborts the script
    assert s.state == {"read_only": "on", "isolation": "repeatable read", "tls": "true"}
    assert sg.STATEMENT_TIMEOUT_S == 120 and "statement_timeout=120000" in sg.session_env()["PGOPTIONS"]
    assert "default_transaction_read_only=on" in sg.session_env()["PGOPTIONS"]
    s.close()


@pytest.mark.parametrize("state,expected", [
    ({"ro": "off"}, "source_not_read_only"), ({"ro": ""}, "source_not_read_only"),
    ({"iso": "read_committed"}, "source_not_snapshot_isolated"), ({"iso": "serializable"}, "source_not_snapshot_isolated"),
    ({"timeout": "0"}, "source_timeout_not_set"), ({"timeout": "30s"}, "source_timeout_not_set"), ({"timeout": "10min"}, "source_timeout_not_set"),
])
def test_state_is_verified_before_any_extraction_query_is_sent(state, expected):
    s, fake = make(sf.FakeSource(state=state))
    assert code(lambda: list(s.tables()["project_task"])) == expected
    assert not any("COPY" in x or "kb." in x for x in fake.sent), "an extraction query was sent on an unverified session"
    assert fake.closed and s.failure_code == expected


def test_a_120s_spelled_timeout_is_also_accepted_and_the_version_is_recorded():
    s, _ = make(sf.FakeSource(state={"timeout": "120s"}))
    s.start()
    assert s.server_version == "15.17 (Debian 15.17-1.pgdg13+1)" and s.extracted_at.endswith("+00:00")


def test_a_failure_while_starting_the_transport_closes_it_and_reports_a_code():
    s, fake = make(sf.FakeSource(start_error="source_client_unavailable"))
    assert code(s.start) == "source_client_unavailable"


def test_a_stalled_handshake_times_out_with_a_code():
    class Stalled(sf.FakeSource):
        def readline(self, timeout):
            raise SourceError("source_timeout")
    s, fake = make(Stalled())
    assert code(s.start) == "source_timeout" and fake.closed


# ------------------------------------------------------------------------------------------------ allow-list and parameters
def test_callers_cannot_supply_sql_tables_or_columns():
    params = list(inspect.signature(SourceSession.__init__).parameters)
    assert params == ["self", "scope", "config", "transport_factory", "allow", "include_stock", "stock_scope_verified", "clock"]
    assert not {"sql", "query", "table", "tables", "columns", "select", "where"} & set(params)
    assert [m for m, _ in inspect.getmembers(SourceSession, inspect.isfunction) if not m.startswith("_")] == [
        "close", "extraction_meta", "start", "tables"]


def test_every_statement_sent_belongs_to_the_closed_vocabulary_and_contains_no_scope_values():
    s, fake = make()
    drain(s)
    s.close()
    assert fake.sent
    for stmt in fake.sent:
        sg.validate_script_statement(stmt, ALLOW, s._marker)
    blob = "\n".join(fake.sent)
    assert fx.P1 not in blob and fx.P2 not in blob and str(fx.T0) not in blob            # values never travel as SQL text
    assert fake.variables == SCOPE.psql_variables() == {"project_ids": f"{fx.P1},{fx.P2}", "from_ms": str(fx.T0),
                                                         "to_ms": str(fx.T0 + 10**9), "max_rows": "200000"}
    assert re.search(r"(?i)\b(insert|update|delete|truncate|drop|alter|create|grant)\b",
                     "\n".join(x for x in fake.sent if x.startswith("COPY"))) is None


def test_the_script_only_reads_allow_listed_tables_and_columns_and_never_personal_ones():
    s, fake = make()
    drain(s)
    copies = [x for x in fake.sent if x.startswith("COPY")]
    assert [re.search(r"FROM kb\.(\w+) AS x", c).group(1) for c in copies] == s.table_names
    blob = "\n".join(copies).lower()
    for personal in ("individual", "householdheadname", "mobilenumber", "addressline", "emailid", "photo", "reasonifnotdelivered",
                     "uniquebeneficiaryid", "select *", "kb.household", "user_location", "user_action"):
        assert personal not in blob, personal


def test_a_statement_outside_the_vocabulary_is_refused_before_it_is_sent():
    s, fake = make()
    s.start()
    for hostile in ("DROP TABLE kb.project;", "COPY kb.individual TO STDOUT;", "\\! calc", "DELETE FROM kb.project;",
                    "COPY (\nSELECT 1\n) TO STDOUT WITH (FORMAT text);"):
        assert code(s._send, hostile) == "source_statement_refused"
    assert not any("DROP" in x or "individual" in x or "calc" in x for x in fake.sent)


@pytest.mark.parametrize("scope", [
    bq.Scope((), fx.T0, fx.T0 + 10**6), bq.Scope(tuple(f"P{i}" for i in range(51)), fx.T0, fx.T0 + 10**6),
    bq.Scope(("P'; DROP TABLE x;--",), fx.T0, fx.T0 + 10**6), bq.Scope((fx.P1,), fx.T0, fx.T0 + 367 * bq.MS_PER_DAY),
    bq.Scope((fx.P1,), fx.T0 + 10, fx.T0), bq.Scope((fx.P1,), fx.T0, fx.T0 + 10**6, max_rows=0),
    bq.Scope((fx.P1,), fx.T0, fx.T0 + 10**6, max_rows=bq.HARD_MAX_ROWS + 1), bq.Scope((fx.P1,), fx.T0, fx.T0 + 10**6, max_rows=None),
    bq.Scope((fx.P1,), fx.T0, fx.T0 + 10**6, max_rows=True),
])
def test_scope_limits_are_enforced_before_any_connection_is_created(scope):
    calls = []
    assert code(SourceSession, scope, CFG, transport_factory=lambda *a: calls.append(a)) == "scope_invalid"
    assert calls == []
    assert code(SourceSession, {"project_ids": [fx.P1]}, CFG) == "scope_required"


def test_the_limits_themselves_are_allowed_and_the_defaults_are_what_was_agreed():
    assert (bq.MAX_PROJECTS, bq.MAX_WINDOW_DAYS, bq.DEFAULT_MAX_ROWS, bq.HARD_MAX_ROWS) == (50, 366, 200_000, 2_000_000)
    ok = bq.Scope(tuple(f"P{i}" for i in range(50)), fx.T0, fx.T0 + 366 * bq.MS_PER_DAY, max_rows=bq.HARD_MAX_ROWS)
    SourceSession(ok, CFG, transport_factory=lambda *a: None)


def test_every_query_fetches_one_row_more_than_the_cap_and_project_beneficiary_is_project_scoped_only():
    s, fake = make()
    drain(s)
    by = {re.search(r"FROM kb\.(\w+) AS x", c).group(1): c for c in fake.sent if c.startswith("COPY")}
    assert all("LIMIT (:'max_rows')::bigint + 1" in c for c in by.values())
    where = lambda c: c.split("\nWHERE ", 1)[1]
    assert "createdtime" not in where(by["project_beneficiary"]) and ":'project_ids'" in where(by["project_beneficiary"])
    assert ":'from_ms'" in where(by["project_task"]) and ":'to_ms'" in where(by["project_task"])
    assert ":'from_ms'" in where(by["task_resource"])                  # children are limited through their in-window tasks


# ------------------------------------------------------------------------------------------------ decoding
@pytest.mark.parametrize("name", [n for n in ALLOW.tables])
def test_every_fabricated_table_round_trips_through_the_text_format(name):
    t = ALLOW.tables[name]
    for row in fx.rows().get(name, []):
        got = decode_line(t, sf.encode_row(name, row))
        assert got == {key: row.get(key) for key, _ in column_layout(t)}


SAMPLE = al.Table("sample", "by_project", "id", tuple(al.Column(n, ty, n) for n, ty in (
    ("id", "text"), ("num1", "double"), ("num2", "double"), ("cnt", "integer"), ("kind", "text"), ("note", "text"), ("tail", "text"))), ())
# a synthetic table (NOT an allow-list table) so the double/integer/escape decoding stays covered after `address` left the allow-list


def test_null_empty_string_and_escapes_are_distinguished():
    t = SAMPLE
    base = {"id": "A1", "num1": 1.5, "num2": -2.0, "cnt": 7, "kind": None, "note": "", "tail": "x"}
    for text in ("", "plain", "a\tb", "line1\nline2", "back\\slash", "\\N", "\\.", "\r\n", "tab\there", "\x08\x0c\x0b"):
        row = dict(base, note=text)
        assert decode_line(t, sf.encode_table_row(t, row))["note"] == text
    got = decode_line(t, sf.encode_table_row(t, base))
    assert got["kind"] is None and got["note"] == "" and got["num1"] == 1.5 and got["cnt"] == 7


@pytest.mark.parametrize("line", [
    "A1\t1.5\t2.0\t7\tx\ty",                                   # one column short
    "A1\t1.5\t2.0\t7\tx\ty\tz\tEXTRA",                         # one column too many
    "A1\tZQXSECRET\t2.0\t7\tx\ty\tz",                          # not a number
    "A1\t1.5\t2.0\t7.5\tx\ty\tz",                              # not an integer
    "A1\t1.5\t2.0\t7\tx\ty\\q\tz",                             # unknown escape
])
def test_malformed_lines_fail_closed_with_a_code_that_names_no_value(line):
    c = code(decode_line, SAMPLE, line)
    assert re.fullmatch(r"source_bad_(value:sample\.\w+|row_shape:sample)", c) and "ZQXSECRET" not in c


def test_booleans_and_json_are_strict():
    t = ALLOW.tables["task_resource"]
    base = {"id": "R1", "taskid": "T1", "productvariantid": "V", "quantity": 3, "isdelivered": True, "createdtime": 1,
            "lastmodifiedtime": 2, "isdeleted": False}
    assert decode_line(t, sf.encode_row("task_resource", base))["isdelivered"] is True
    assert code(decode_line, t, sf.encode_row("task_resource", base).replace("\tt\t", "\tmaybe\t")) == "source_bad_value:task_resource.isdelivered"
    tt = ALLOW.tables["project_task"]
    line = sf.encode_row("project_task", fx.rows()["project_task"][0]).split("\t")
    line[-1] = '["not","an","object"]'
    assert code(decode_line, tt, "\t".join(line)) == "source_bad_value:project_task.details"
    line[-1] = "{not json ZQXSECRET"
    assert code(decode_line, tt, "\t".join(line)) == "source_bad_value:project_task.details"


# ------------------------------------------------------------------------------------------------ streaming and caps
def test_nothing_is_sent_or_opened_until_the_first_row_is_requested():
    s, fake = make()
    tables = s.tables()
    assert fake.sent == [] and not fake.started
    next(tables["project_task"])
    assert fake.started and fake.sent


def test_rows_are_streamed_lazily_one_line_at_a_time():
    many = {"project_task": [sf.encode_row("project_task", dict(fx.rows()["project_task"][0], id=f"T{i}")) for i in range(500)]}
    s, fake = make(sf.FakeSource(lines=many))
    it = s.tables()["project_task"]
    base = None
    for i in range(1, 51):
        next(it)
        base = base if base is not None else fake.served - 1
        assert fake.served - (i + base) <= 1, "the source was read ahead of the consumer"      # at most the next marker/line
    assert fake.served < 100                                                                    # 450 rows were never pulled


def test_tables_must_be_consumed_in_allow_list_order():
    s, fake = make()
    gens = s.tables()
    assert code(next, gens["task_resource"]) == "source_out_of_order" and fake.closed is False
    s.close()
    assert fake.closed


def test_a_misbehaving_stream_cannot_exceed_the_cap_plus_the_one_truncation_probe():
    cap = bq.Scope((fx.P1,), fx.T0, fx.T0 + 10**6, max_rows=3)
    lines = {"project": [sf.encode_row("project", dict(fx.rows()["project"][0], id=f"A{i}")) for i in range(5)]}
    s, _ = make(sf.FakeSource(lines=lines), scope=cap)
    gens = s.tables()
    list(gens["project_task"])
    list(gens["task_resource"])
    assert code(lambda: list(gens["project"])) == "source_row_limit_violated"
    lines4 = {"project": lines["project"][:4]}                              # exactly cap + 1: passed on, the loader rejects it
    s2, _ = make(sf.FakeSource(lines=lines4), scope=cap)
    g2 = s2.tables()
    list(g2["project_task"]), list(g2["task_resource"])
    assert len(list(g2["project"])) == 4


@pytest.mark.parametrize("kw,expected", [
    ({"fail_in": ("project_task", 2), "sqlstate": "57014"}, "source_sqlstate_57014"),
    ({"fail_in": ("project_task", 2)}, "source_stream_incomplete"),
    ({"raise_in": ("project_task", 1)}, "source_timeout"),
    ({"fail_in": ("project_task", 0), "sqlstate": "42501"}, "source_sqlstate_42501"),
])
def test_interrupted_streams_fail_with_a_safe_code(kw, expected):
    s, fake = make(sf.FakeSource(**kw))
    assert code(lambda: list(s.tables()["project_task"])) == expected
    assert s.failure_code == expected
    s.close()
    assert fake.closed and not fake.polite_close                            # a failed session is killed, not ended politely


def test_a_stream_that_does_not_begin_with_the_expected_marker_is_a_protocol_error():
    class NoBegin(sf.FakeSource):
        def send(self, text):
            if text.endswith("BEGIN project_task"):
                self.sent.append(text)
                return
            super().send(text)
    s, _ = make(NoBegin())
    assert code(lambda: list(s.tables()["project_task"])) == "source_protocol_error"


# ------------------------------------------------------------------------------------------------ resource cleanup
def test_success_ends_the_transaction_politely_and_closes_once_and_close_is_idempotent():
    s, fake = make()
    drain(s)
    s.close()
    s.close()
    assert fake.closed and fake.polite_close and fake.sent[-2:] == ["ROLLBACK;", "\\q"]
    assert code(s.start) == "source_session_closed"


def test_context_manager_closes_on_failure_early_exit_and_cancellation():
    fake = sf.FakeSource(fail_in=("project_task", 1))
    with pytest.raises(SourceError):
        with make(fake)[0] as s:
            list(s.tables()["project_task"])
    assert fake.closed

    fake2 = sf.FakeSource()
    with make(fake2)[0] as s:
        next(s.tables()["project_task"])                                    # consumer walks away after one row
    assert fake2.closed and not fake2.polite_close

    fake3 = sf.FakeSource()
    with pytest.raises(KeyboardInterrupt):
        with make(fake3)[0] as s:
            next(s.tables()["project_task"])
            raise KeyboardInterrupt
    assert fake3.closed


def test_a_failed_handshake_leaves_nothing_open():
    s, fake = make(sf.FakeSource(state={"ro": "off"}))
    with pytest.raises(SourceError):
        s.start()
    assert fake.closed and s._t is None


# ------------------------------------------------------------------------------------------------ credentials and logs
def test_no_failure_path_reveals_connection_details(caplog):
    caplog.set_level(logging.DEBUG)
    seen = []
    for kw in ({"state": {"ro": "off"}}, {"fail_in": ("project_task", 1), "sqlstate": "57014"}, {"start_error": "source_client_unavailable"},
               {"state": {"ssl": "false"}}):
        s, fake = make(sf.FakeSource(**kw))
        try:
            with s:
                list(s.tables()["project_task"])
        except SourceError as e:
            seen += [str(e), repr(e), e.code]
        seen += [repr(s), str(s.extraction_meta())]
    blob = "\n".join(seen) + caplog.text
    assert not any(secret in blob for secret in SECRETS)


def test_extraction_metadata_is_plain_aggregate_provenance():
    s, _ = make()
    s.start()
    meta = s.extraction_meta()
    assert set(meta) == {"extracted_at", "source_server_version", "isolation", "read_only", "tls", "statement_timeout_s",
                         "stock_extraction", "tables_extracted", "tls_verification", "tls_mode"}
    assert meta["tls_verification"] == "encrypted_only" and meta["tls_mode"] == "require"      # `require` encrypts; it does not verify
    assert meta["isolation"] == "repeatable read" and meta["tls"] is True and meta["stock_extraction"] == "disabled"
    assert "stock" not in meta["tables_extracted"] and meta["statement_timeout_s"] == 120


# ------------------------------------------------------------------------------------------------ stock safeguards
def test_stock_is_off_by_default_and_cannot_be_enabled_without_an_explicit_verification_flag():
    calls = []
    assert code(SourceSession, SCOPE, CFG, transport_factory=lambda *a: calls.append(1), include_stock=True) == "stock_extraction_disabled"
    assert calls == []
    s, fake = make()
    assert "stock" not in s.table_names and "stock" not in s.tables()
    drain(s)
    assert not any("kb.stock" in x for x in fake.sent)
    assert len(src.STOCK_VERIFICATION_REQUIRED) >= 4 and all(isinstance(x, str) and x for x in src.STOCK_VERIFICATION_REQUIRED)


def test_when_verified_stock_is_enabled_it_comes_last_and_uses_the_reviewed_query_only():
    s, fake = make(include_stock=True, stock_scope_verified=True)
    s.start()
    assert s.table_names[-1] == "stock" and s.extraction_meta()["stock_extraction"] == "enabled_verified"
    drain(s)
    stock_copy = [x for x in fake.sent if x.startswith("COPY") and "kb.stock" in x]
    assert len(stock_copy) == 1 and stock_copy[0].split("\n", 1)[1].rsplit("\n", 1)[0] == bq.build_query(ALLOW, "stock")


# ------------------------------------------------------------------------------------------------ the real psql subprocess plumbing
@pytest.fixture
def psql(tmp_path, monkeypatch):
    def configure(tables=None, state=None, **extra):
        scn = {"state": dict(sf.GOOD_STATE, **(state or {})), "tables": tables if tables is not None else sf.fixture_lines(), **extra}
        (tmp_path / "scn.json").write_text(json.dumps(scn))
        monkeypatch.setenv("FAKE_PSQL_SCENARIO", str(tmp_path / "scn.json"))
        monkeypatch.setenv("FAKE_PSQL_REPORT", str(tmp_path / "report.json"))
    transports = []

    def factory(cfg, variables):
        t = PsqlSourceTransport(cfg, variables, psql_cmd=(sys.executable, str(FAKE_PSQL)))
        transports.append(t)
        return t
    configure.factory, configure.transports, configure.report = factory, transports, lambda: json.loads((tmp_path / "report.json").read_text())
    return configure


def real_session(psql, **kw):
    return SourceSession(kw.pop("scope", SCOPE), CFG, transport_factory=psql.factory, **kw)


def test_the_real_transport_streams_the_same_rows_and_passes_secrets_only_through_the_environment(psql, monkeypatch):
    for k, v in (("PGHOST", "ambient.example"), ("PGPASSWORD", "ambient-secret"), ("PGSERVICE", "ambient"),
                 ("SRC_PGPASSWORD", ENV["SRC_PGPASSWORD"]), ("PSEUDONYM_KEY", "ab" * 32)):
        monkeypatch.setenv(k, v)
    psql()
    s = real_session(psql)
    got = drain(s)
    s.close()
    assert {t: len(r) for t, r in got.items()} == {t: len(r) for t, r in fx.rows().items() if t != "stock"}
    rep = psql.report()
    assert rep["env"]["PGSSLMODE"] == "require" and "PGSSLROOTCERT" not in rep["env"]
    assert "default_transaction_read_only=on" in rep["env"]["PGOPTIONS"]
    assert "statement_timeout=120000" in rep["env"]["PGOPTIONS"] and rep["env"]["PGAPPNAME"] == "niramaya-snapshot-extract"
    assert rep["env"]["PGHOST"] == ENV["SRC_PGHOST"] and rep["env"]["PGPORT"] == "6432" and rep["env"]["PGUSER"] == "zqxreader"
    assert rep["env"]["PGPASSWORD"] == "<set>"
    assert "PGSERVICE" not in rep["env"] and "SRC_PGPASSWORD" not in rep["env"] and "PSEUDONYM_KEY" not in rep["env"]   # nothing ambient leaks
    argv = " ".join(rep["argv"])
    assert ENV["SRC_PGPASSWORD"] not in argv and ENV["SRC_PGHOST"] not in argv and "ambient" not in argv
    assert "ON_ERROR_STOP=1" in argv and f"project_ids={fx.P1},{fx.P2}" in argv and "max_rows=200000" in argv


def test_windows_style_line_endings_from_psql_are_handled(psql):
    psql(eol="\r\n")
    s = real_session(psql)
    got = drain(s)
    s.close()
    assert got["project_task"][0]["id"] == "TASK-1" and not got["project_task"][0]["id"].endswith("\r")


def test_a_psql_failure_surfaces_only_its_sqlstate(psql, caplog):
    caplog.set_level(logging.DEBUG)
    psql(die_in=["project_task", 2])
    s = real_session(psql)
    with pytest.raises(SourceError) as e:
        list(s.tables()["project_task"])
    s.close()
    assert e.value.code == "source_sqlstate_57014"
    assert "secret-row-fragment" not in str(e.value) + caplog.text and not any(x in caplog.text for x in SECRETS)


def test_a_hung_source_times_out_and_closing_kills_the_child_promptly(psql, monkeypatch):
    monkeypatch.setattr(src, "LINE_TIMEOUT_S", 1.0)
    psql(hang_in="task_resource")
    s = real_session(psql)
    gens = s.tables()
    list(gens["project_task"])
    t0 = time.time()
    with pytest.raises(SourceError) as e:
        list(gens["task_resource"])
    assert e.value.code == "source_timeout"
    proc = psql.transports[0]._proc
    s.close()
    assert time.time() - t0 < 15 and proc.poll() is not None


def test_closing_early_terminates_the_child_process_and_threads(psql):
    psql()
    s = real_session(psql)
    next(s.tables()["project_task"])
    proc = psql.transports[0]._proc
    assert proc.poll() is None
    s.close()
    assert proc.poll() is not None and all(not t.is_alive() for t in psql.transports[0]._threads)


def test_a_missing_psql_client_is_reported_as_a_code():
    t = PsqlSourceTransport(CFG, {}, psql_cmd=("no-such-psql-binary-zqx",))
    with pytest.raises(SourceError) as e:
        t.start()
    assert e.value.code == "source_client_unavailable" and "zqx" not in str(e.value)


def test_unsafe_state_from_the_real_transport_is_refused_before_any_query(psql):
    psql(state={"ro": "off"})
    s = real_session(psql)
    assert code(s.start) == "source_not_read_only"
    assert psql.transports[0]._proc.poll() is not None

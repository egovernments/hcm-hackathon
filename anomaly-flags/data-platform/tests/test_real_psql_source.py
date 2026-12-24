"""The extraction session against a REAL PostgreSQL 15.17 (a disposable, SSL-enabled instance with a FABRICATED `kb` schema), driven
through the real psql subprocess: handshake and READY/END markers, COPY text escaping, variable interpolation, TLS, timeouts and
cleanup. Nothing here touches the HCM source, the persistent database or any shared service (see real_pg_support).
SKIPPED unless the disposable source instance is configured."""
import os
import socket
import threading
import time

import pytest

import loader_fixtures as fx
import real_pg_support as rs
from extract import allowlist as al
from extract.build_queries import Scope
from extract.source import PsqlSourceTransport, SourceConfig, SourceError, SourceSession
from extract.source_guard import preamble, table_statements

pytestmark = pytest.mark.skipif(not rs.SRC_ENABLED, reason=rs.SRC_SKIP)
SCOPE = Scope((fx.P1,), fx.T0, rs.EDGE_WINDOW_END)
CA = os.environ.get("NIRAMAYA_TEST_SRC_CA_FILE")
WRONG_CA = os.environ.get("NIRAMAYA_TEST_SRC_WRONG_CA_FILE")
MARKER = "ab" * 16


@pytest.fixture(scope="module")
def clean():
    db, pw, expected = rs.make_source()
    yield db, pw, expected
    rs.drop_source(db)


@pytest.fixture(scope="module")
def poisoned():
    db, pw, expected = rs.make_source(fx.poisoned())
    yield db, pw, expected
    rs.drop_source(db)


def make_session(src, scope=SCOPE, factory=None, **over):
    db, pw, _ = src
    return SourceSession(scope, SourceConfig.from_env(rs.src_env(db, pw, **over)), transport_factory=factory)


class Rec:
    def __init__(self):
        self.made = []

    def __call__(self, cfg, variables):
        t = PsqlSourceTransport(cfg, variables)
        self.made.append(t)
        return t


def backends(db):
    return rs.sql("postgres", f"SELECT count(*) FROM pg_stat_activity WHERE datname='{db}' "
                              f"AND application_name='niramaya-snapshot-extract'")[0]


def wait_no_backends(db, seconds=8):
    end = time.time() + seconds
    while time.time() < end:
        if backends(db) == "0":
            return True
        time.sleep(0.3)
    return False


def checksums(db):
    out = {}
    for t in al.load().tables:
        out[t] = rs.sql(db, f"SELECT coalesce(md5(string_agg(x::text, '|' ORDER BY id)), 'empty') FROM kb.{t} x")[0]
    for t in ("address", "individual"):
        out[t] = rs.sql(db, f"SELECT md5(string_agg(x::text, '|' ORDER BY id)) FROM kb.{t} x")[0]
    return out


def scans(db):
    rows = rs.sql(db, "SELECT relname, coalesce(seq_scan,0)+coalesce(idx_scan,0) FROM pg_stat_user_tables WHERE schemaname='kb'")
    return {r.split("|")[0]: int(r.split("|")[1]) for r in rows}


# ----------------------------------------------------------------------------------------------------- streamed data
@pytest.fixture(scope="module")
def streamed(poisoned):
    db, pw, expected = poisoned
    before_sum, _ = checksums(db), time.sleep(2.5)
    before_scans = scans(db)
    s = make_session(poisoned)
    with s:
        s.start()
        data = {name: list(it) for name, it in s.tables().items()}
    time.sleep(2.5)
    after_scans = scans(db)                                             # read BEFORE checksums(): that helper scans address/individual itself
    after_sum = checksums(db)
    return {"data": data, "before_sum": before_sum, "after_sum": after_sum, "before_scans": before_scans,
            "after_scans": after_scans, "expected": expected, "meta": s.extraction_meta()}


def test_every_enabled_table_streams_exactly_the_in_scope_rows(streamed):
    got = {t: len(r) for t, r in streamed["data"].items()}
    assert "stock" not in got                                          # stock is OFF by default
    assert got == streamed["expected"]
    ids = lambda t: {r["id"] for r in streamed["data"][t]}             # noqa: E731
    assert ids("project") == {fx.P1}
    assert ids("project_task") == {"TASK-1", "TASK-2", "TASK-3", "TASK-4", "TASK-EDGE-FROM"}   # from inclusive, to exclusive
    assert not ids("task_resource") & {"RES-X1", "RES-X2", "RES-X3"}      # resources of out-of-scope tasks never leave the source
    assert "PA-OTHER" not in ids("project_address")


def test_only_allow_listed_columns_and_json_keys_leave_the_source(streamed):
    allow = al.load()
    for name, rows in streamed["data"].items():
        t = allow.tables[name]
        want = {c.name for c in t.columns} | {j.target for j in t.json}
        for r in rows:
            assert set(r) == want, name
    approved = {k.name for j in allow.tables["project_task"].json for k in j.keys}
    for r in streamed["data"]["project_task"]:
        assert set(r["details"]) <= approved
    text = repr(streamed["data"]).lower()
    for secret in (fx.PERSON, "ZQXPERSON", "ramesh kumar", rs.PHONE, rs.EMAIL, fx.ADDRESS_ID, *fx.COORDS, "zqxbcr", "uniquebeneficiaryid",
                   "householdhead", "latitude", "longitude"):
        assert secret.lower() not in text, secret
    assert fx.WORKER_A.lower() in text and fx.BENEFICIARY_IDS[0].lower() in text      # positive control: raw ids ARE in the raw stream
    # the garbage under approved JSON keys was neutralised by the server-side filter, not passed through
    assert all(not isinstance(r["details"].get("cycleIndex"), str) for r in streamed["data"]["project_task"])


def test_forbidden_source_tables_are_never_read_and_the_source_is_unchanged(streamed):
    b, a = streamed["before_scans"], streamed["after_scans"]
    assert a["project_task"] > b["project_task"]                        # positive control: the statistics do register our reads
    assert a["address"] == b["address"] and a["individual"] == b["individual"]
    assert streamed["before_sum"] == streamed["after_sum"]              # nothing in the source was modified


def test_copy_text_escaping_round_trips_exactly_through_real_psql(streamed):
    got = {r["id"]: r["boundary"] for r in streamed["data"]["project_address"] if r["id"].startswith("PA-H") or r["id"] in ("PA-NULL", "PA-CTLZ")}
    want = {f"PA-H{i:02d}": h for i, h in enumerate(rs.HOSTILE)} | {"PA-NULL": None, "PA-CTLZ": rs.CTRL_Z_TEXT}   # U+001A is fine on the SOURCE side
    assert got == want
    assert got["PA-NULL"] is None and got["PA-H10"] == "" and got["PA-H05"] == "\\N"      # NULL, empty string and a literal \N differ


def test_manifest_provenance_records_tls_mode_honestly(streamed):
    m = streamed["meta"]
    assert m["tls_mode"] == "require" and m["tls_verification"] == "encrypted_only" and m["tls"] is True
    assert m["isolation"] == "repeatable read" and m["read_only"] is True and m["source_server_version"].startswith("15.17")


# ----------------------------------------------------------------------------------------------------- session state
def test_the_server_sees_a_tls_read_only_snapshot_session_and_it_disappears_on_close(clean):
    db = clean[0]
    s = make_session(clean)
    try:
        s.start()
        row = rs.sql("postgres", f"SELECT a.usename, a.application_name, a.state, a.backend_xid IS NULL, l.ssl, l.version "
                                 f"FROM pg_stat_activity a JOIN pg_stat_ssl l USING (pid) WHERE a.datname='{db}' "
                                 f"AND a.application_name='niramaya-snapshot-extract'")
        assert len(row) == 1
        user, app, state, no_xid, ssl, ver = row[0].split("|")
        assert (user, app, state, no_xid, ssl) == (rs.reader_for(db), "niramaya-snapshot-extract", "idle in transaction", "t", "t")
        assert ver.startswith("TLSv1.")
    finally:
        s.close()
    assert wait_no_backends(db), "the source backend survived session close"


def test_closing_mid_stream_kills_psql_and_the_backend_ends(clean):
    db = clean[0]
    rec = Rec()
    s = make_session(clean, factory=rec)
    s.start()
    it = s.tables()["project_task"]
    assert next(it)["id"]                                               # one row consumed, the rest still pending
    s.close()
    assert rec.made[0]._proc.poll() is not None                         # the psql child is gone
    assert wait_no_backends(db)
    s.close()                                                           # idempotent


def test_ambient_libpq_variables_cannot_downgrade_or_redirect_the_source_session(clean, monkeypatch):
    for k, v in {"PGSSLMODE": "disable", "PGPASSWORD": "wrong-ambient", "PGHOST": "203.0.113.1", "PGPORT": "1", "PGUSER": "nobody",
                 "PGDATABASE": "postgres", "PGOPTIONS": "-c default_transaction_read_only=off"}.items():
        monkeypatch.setenv(k, v)
    with make_session(clean) as s:
        s.start()
        assert s.state["tls"] == "true" and s.state["read_only"] == "on"


def test_a_scale_of_sixty_thousand_rows_streams_with_back_pressure(clean):
    db, pw, expected = rs.make_source()
    try:
        rs.sql(db, "INSERT INTO kb.project_task (id, projectid, status, createdtime, isdeleted) "
                   "SELECT 'BULK-' || lpad(g::text, 6, '0'), 'PRJ-0001', 'X', %d + 10 + g, false FROM generate_series(1, 60000) g;" % fx.T0)
        with make_session((db, pw, expected)) as s:
            s.start()
            tables = s.tables()
            for name, it in tables.items():
                if name != "project_task":
                    list(it)
                    continue
                n, last = 0, ""
                for r in it:                                            # consumed lazily: the bounded queue throttles psql
                    assert r["id"] >= last
                    last, n = r["id"], n + 1
                assert n == expected["project_task"] + 60000
    finally:
        rs.drop_source(db)


def test_max_rows_plus_one_truncation_probe_works_in_the_real_limit_clause(clean):
    with make_session(clean, scope=Scope((fx.P1,), fx.T0, rs.EDGE_WINDOW_END, max_rows=2)) as s:
        s.start()
        got = {name: len(list(it)) for name, it in s.tables().items()}
    assert got["project_address"] == 3 and got["project_task"] == 3 and got["project_target"] == 1   # exactly max_rows + 1


def test_stock_query_is_valid_sql_against_the_real_schema_when_explicitly_enabled(clean):
    db, pw, _ = clean
    s = SourceSession(SCOPE, SourceConfig.from_env(rs.src_env(db, pw)), include_stock=True, stock_scope_verified=True)
    with s:
        s.start()
        tables = s.tables()
        for name, it in tables.items():                      # one shared stream: earlier tables must be consumed first
            rows = list(it)
            if name == "stock":
                assert len(rows) == 5 and all(r["referenceidtype"] == "PROJECT" for r in rows)   # the stock SQL runs against the real schema


# ----------------------------------------------------------------------------------------------------- interpolation
def raw_run(src, variables, table="project_task"):
    """Drive the transport by hand with hostile psql variables (bypassing Scope validation). Returns (rows, sqlstate_or_None)."""
    db, pw, _ = src
    t = PsqlSourceTransport(SourceConfig.from_env(rs.src_env(db, pw)), variables)
    t.start()
    rows, ended = [], False
    try:
        for st in preamble(MARKER):
            t.send(st)
        while t.readline(60) != f"NMT-{MARKER} READY":
            pass
        for st in table_statements(al.load(), table, MARKER):
            t.send(st)
        assert t.readline(60) == f"NMT-{MARKER} BEGIN {table}"
        while True:
            line = t.readline(60)
            if line is None:
                break
            if line == f"NMT-{MARKER} END {table}":
                ended = True
                break
            rows.append(line)
        return rows, (None if ended else t.error_code())
    finally:
        t.close()


BASE = {"project_ids": fx.P1, "from_ms": str(fx.T0), "to_ms": str(rs.EDGE_WINDOW_END), "max_rows": "100"}


def test_scope_values_are_psql_variables_never_sql_text(clean):
    rows, err = raw_run(clean, BASE)
    assert len(rows) == 5 and err is None                                   # control: the same hand-driven path works
    rows, err = raw_run(clean, {**BASE, "project_ids": "PRJ-0001') OR ('1'='1"})
    assert rows == [] and err is None                                       # one literal id that matches nothing, not a tautology
    rows, err = raw_run(clean, {**BASE, "project_ids": "x'; DROP TABLE kb.project_task; --"})
    assert rows == [] and err is None
    assert rs.sql(clean[0], "SELECT count(*) FROM kb.project_task")[0] != "0"
    rows, err = raw_run(clean, {**BASE, "from_ms": "0 OR 1=1"})
    assert rows == [] and err == "22P02"                                    # a non-number is refused by the server, not evaluated
    rows, err = raw_run(clean, {**BASE, "max_rows": "1; SELECT pg_sleep(30)"})
    assert rows == [] and err == "22P02"


# ----------------------------------------------------------------------------------------------------- failures and TLS
def refuses(src_env, expect_codes, secrets_to_hide, **kw):
    s = SourceSession(SCOPE, SourceConfig.from_env(src_env), **kw)
    t0 = time.time()
    with pytest.raises(SourceError) as ei:
        s.start()
    s.close()
    assert ei.value.code in expect_codes, ei.value.code
    shown = f"{ei.value!s} {ei.value!r} {ei.value.code}"
    for secret in secrets_to_hide:
        assert secret not in shown
    return ei.value.code, time.time() - t0


def test_a_server_without_tls_is_refused_under_require(clean):
    from pg_helpers import ENABLED as DEST_UP
    if not DEST_UP:
        pytest.skip("destination instance (a convenient non-TLS server) not configured")
    env = {"SRC_PGHOST": "127.0.0.1", "SRC_PGPORT": "55434", "SRC_PGDATABASE": "postgres", "SRC_PGUSER": "postgres",
           "SRC_PGPASSWORD": os.environ["PGPASSWORD"], "SRC_PGSSLMODE": "require"}
    code, _ = refuses(env, {"source_stream_incomplete", "source_transport_closed"}, [os.environ["PGPASSWORD"], "127.0.0.1"])
    print("non-TLS server ->", code)


def test_plaintext_modes_are_refused_before_psql_is_even_started(clean):
    for mode in ("disable", "allow", "prefer", "verify-ca"):
        with pytest.raises(SourceError) as ei:
            SourceConfig.from_env(rs.src_env(clean[0], clean[1], SRC_PGSSLMODE=mode))
        assert ei.value.code == "source_tls_required"


def test_wrong_password_fails_with_a_fixed_code_and_leaks_nothing(clean):
    db, pw, _ = clean
    code, _ = refuses(rs.src_env(db, "wrong-" + pw), {"source_stream_incomplete", "source_transport_closed"}, [pw, "wrong-", db])
    print("wrong password ->", code)


def test_a_server_that_accepts_but_never_answers_times_out_and_psql_is_cleaned_up(clean):
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(5)
    held = []
    stop = threading.Event()

    def accept():
        srv.settimeout(0.5)
        while not stop.is_set():
            try:
                held.append(srv.accept()[0])
            except OSError:
                pass
    th = threading.Thread(target=accept, daemon=True)
    th.start()
    try:
        env = rs.src_env(clean[0], clean[1], SRC_PGPORT=str(srv.getsockname()[1]))
        rec = Rec()
        s = SourceSession(SCOPE, SourceConfig.from_env(env), transport_factory=rec)
        t0 = time.time()
        with pytest.raises(SourceError) as ei:
            s.start()
        took = time.time() - t0
        print("silent server ->", ei.value.code, f"after {took:.1f}s")
        assert ei.value.code in {"source_stream_incomplete", "source_timeout"} and took < 90
        assert rec.made[0]._proc.poll() is not None                     # no orphaned psql
    finally:
        stop.set()
        th.join(2)
        for c in held:
            c.close()
        srv.close()


@pytest.mark.skipif(not (CA and WRONG_CA), reason="NIRAMAYA_TEST_SRC_CA_FILE / NIRAMAYA_TEST_SRC_WRONG_CA_FILE not set")
def test_verify_full_accepts_the_matching_ca_and_host_and_rejects_mismatches(clean):
    db, pw, _ = clean
    good = rs.src_env(db, pw, SRC_PGHOST="localhost", SRC_PGSSLMODE="verify-full", SRC_PGSSLROOTCERT=CA)
    with SourceSession(SCOPE, SourceConfig.from_env(good)) as s:
        s.start()
        m = s.extraction_meta()
        assert m["tls_mode"] == "verify-full" and m["tls_verification"] == "verified"
    for over in ({"SRC_PGHOST": "127.0.0.1"},                           # certificate is for CN=localhost: host name mismatch
                 {"SRC_PGSSLROOTCERT": WRONG_CA}):                      # a different CA: chain does not verify
        code, _ = refuses({**good, **over}, {"source_stream_incomplete", "source_transport_closed"}, [pw, CA, WRONG_CA])
        print("verify-full mismatch ->", over.keys(), code)

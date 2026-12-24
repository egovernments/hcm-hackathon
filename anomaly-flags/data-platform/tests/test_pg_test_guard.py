from pathlib import Path

import pytest

from pg_test_guard import UnsafeTarget, assert_disposable_target as guard

OK = "postgresql://postgres@127.0.0.1:55434/postgres"


def test_accepts_only_the_disposable_instance():
    for url in (OK, "postgresql://postgres@localhost:55434/postgres", "postgres://postgres@[::1]:55434/niramaya_test_ab12"):
        guard(url, {})


@pytest.mark.parametrize("url", [
    "postgresql://postgres@127.0.0.1:55433/postgres",                 # the persistent container's port
    "postgresql://anomaly_admin@127.0.0.1:55433/anomaly",
    "postgresql://postgres@127.0.0.1:55434/anomaly",                  # persistent DB name, right port
    "postgresql://postgres@127.0.0.1:55434/ANOMALY",
    "postgresql://postgres@127.0.0.1:55434/%61nomaly",                # percent-encoded name
    "postgresql://postgres@127.0.0.1:55434/postgres?port=55433",      # override via query string
    "postgresql://postgres@127.0.0.1:55434/postgres?dbname=anomaly",
    "postgresql://postgres@127.0.0.1:55434/postgres?host=db.example.com",
    "postgresql://postgres@127.0.0.1/postgres",                       # no port -> would default to 5432
    "postgresql://postgres@127.0.0.1:5432/postgres",                  # the native PostgreSQL service
    "postgresql://postgres@127.0.0.1:55432/postgres",                 # another project's configured port
    "postgresql://postgres@db.example.com:55434/postgres",            # not loopback
    "postgresql://postgres@10.0.0.5:55434/postgres",
    "postgresql://postgres@/postgres",                                # unix socket / no host
    "postgresql://postgres:" + "secret" + "@127.0.0.1:55434/postgres",          # embedded password
    "mysql://postgres@127.0.0.1:55434/postgres",
    "postgresql://postgres@127.0.0.1:notaport/postgres",
    "postgresql://postgres@127.0.0.1:99999999/postgres",
    "", None,
])
def test_refuses_everything_else(url):
    with pytest.raises(UnsafeTarget):
        guard(url, {})


def test_environment_cannot_smuggle_the_persistent_target_in():
    with pytest.raises(UnsafeTarget):
        guard("postgresql://postgres@127.0.0.1/postgres", {"PGPORT": "55433"})
    with pytest.raises(UnsafeTarget):
        guard("postgresql://postgres@127.0.0.1:55434", {"PGDATABASE": "anomaly"})
    with pytest.raises(UnsafeTarget):
        guard(OK, {"PGSERVICE": "anything"})
    with pytest.raises(UnsafeTarget):
        guard(OK, {"PGSERVICEFILE": "x"})


def test_refusal_messages_never_echo_the_url_or_credentials():
    for url in ("postgresql://user:" + "hunter2hunter2" + "@127.0.0.1:55433/anomaly", "postgresql://postgres@127.0.0.1:55433/anomaly"):
        with pytest.raises(UnsafeTarget) as e:
            guard(url, {})
        assert "hunter2" not in str(e.value) and "postgresql://" not in str(e.value)


def test_integration_test_file_enforces_the_guard_before_any_database_work_and_never_names_the_persistent_volume():
    src = (Path(__file__).parent / "test_privileges_integration.py").read_text(encoding="utf-8")
    assert "assert_disposable_target" in src
    assert src.index("assert_disposable_target(") < src.index("CREATE DATABASE")
    assert "niramaya_anomaly_pgdata" not in src
    # every psql invocation re-checks the target it is about to use
    body = src.split("def psql(", 1)[1].split("@pytest.fixture", 1)[0]
    assert "assert_disposable_target(target)" in body or "assert_disposable_target(URL)" in body

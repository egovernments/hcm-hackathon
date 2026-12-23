"""ClickHouse retries in the daily insights DAG: a busy or unreachable server is retried, a wrong query is not.
No ClickHouse is needed."""
import urllib.error

import pytest
from supervisor_next_best_action import clickhouse_retry


@pytest.fixture
def no_wait(monkeypatch):
    monkeypatch.setattr(clickhouse_retry, "WAITS", (1, 2, 3))
    waited = []
    monkeypatch.setattr(clickhouse_retry.time, "sleep", waited.append)
    return waited


def flaky(*errors):
    calls = []

    def query(sql, params):
        calls.append(sql)
        if len(calls) <= len(errors):
            raise errors[len(calls) - 1]
        return [{"ok": 1}]
    return query, calls


def test_too_many_queries_is_retried_with_growing_waits(no_wait):
    busy = RuntimeError("Code: 202. DB::Exception: Too many simultaneous queries. (TOO_MANY_SIMULTANEOUS_QUERIES)")
    query, calls = flaky(busy, busy)
    assert clickhouse_retry.retrying(query, log=lambda m: None)("SELECT 1", {}) == [{"ok": 1}]
    assert len(calls) == 3 and no_wait == [1, 2]


def test_an_unreachable_server_is_retried(no_wait):
    query, calls = flaky(urllib.error.URLError("refused"), TimeoutError())
    assert clickhouse_retry.retrying(query, log=lambda m: None)("SELECT 1", {}) == [{"ok": 1}]
    assert len(calls) == 3


def test_a_wrong_query_fails_at_once(no_wait):
    query, calls = flaky(RuntimeError("Code: 47. DB::Exception: Unknown identifier"))
    with pytest.raises(RuntimeError, match="Code: 47"):
        clickhouse_retry.retrying(query, log=lambda m: None)("SELECT x", {})
    assert len(calls) == 1 and no_wait == []


def test_it_gives_up_after_the_last_wait(no_wait):
    busy = RuntimeError("Code: 202. busy")
    query, calls = flaky(busy, busy, busy, busy, busy)
    with pytest.raises(RuntimeError, match="202"):
        clickhouse_retry.retrying(query, log=lambda m: None)("SELECT 1", {})
    assert len(calls) == 4 and no_wait == [1, 2, 3]

from types import SimpleNamespace

import pytest

from app import clickhouse


def test_parameters_are_quoted_and_escaped():
    assert clickhouse.quote_list(["a", "b'); DROP TABLE x --"]) == "('a','b\\'); DROP TABLE x --')"


@pytest.mark.parametrize(("host", "scheme"), [("db.example", "https"), ("localhost", "http")])
def test_credentials_only_cross_a_network_encrypted(monkeypatch, host, scheme):
    sent = {}

    def post(url, **kwargs):
        sent["url"] = url
        return SimpleNamespace(status_code=200, text='{"data": []}')

    monkeypatch.setattr(clickhouse, "env", lambda name, default="": host if name == "CLICKHOUSE_HOST" else default)
    monkeypatch.setattr(clickhouse.httpx, "post", post)
    clickhouse.query("SELECT 1")
    assert sent["url"].startswith(scheme + "://")


def test_database_error_text_is_not_passed_on(monkeypatch):
    reply = SimpleNamespace(status_code=500, text="secret row value", headers={})
    monkeypatch.setattr(clickhouse, "env", lambda name, default="": "db.example")
    monkeypatch.setattr(clickhouse.httpx, "post", lambda url, **kwargs: reply)
    with pytest.raises(clickhouse.ClickHouseError) as error:
        clickhouse.query("SELECT 1")
    assert "secret" not in str(error.value)

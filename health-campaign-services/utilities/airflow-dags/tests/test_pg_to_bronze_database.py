"""pg_to_bronze writes into the database HCM_CH_DATABASE names (default analytics), never into a hard-coded one,
and its ClickHouse client uses HTTPS when the Connection's extra says secure."""
from types import SimpleNamespace

from hcm_analytics_fakes import load_dag_module


def test_default_database_is_analytics(monkeypatch):
    monkeypatch.delenv("HCM_CH_DATABASE", raising=False)
    pgb = load_dag_module(monkeypatch, "pg_to_bronze")
    assert pgb.DB == "analytics"
    assert pgb.EXTRA_TABLES["boundary_relationship"]["bronze_table"] == "analytics.stg_boundary_relationship"


def test_bronze_tables_move_into_the_configured_database(monkeypatch):
    monkeypatch.setenv("HCM_CH_DATABASE", "team_ws")
    pgb = load_dag_module(monkeypatch, "pg_to_bronze")
    assert pgb.DB == "team_ws"
    assert pgb._in_db("analytics.stg_household") == "team_ws.stg_household"
    assert pgb._in_db("stg_household") == "team_ws.stg_household"
    assert all(t["bronze_table"].startswith("team_ws.") for t in pgb.EXTRA_TABLES.values())


def _client_kwargs(monkeypatch, extra):
    pgb = load_dag_module(monkeypatch, "pg_to_bronze")
    conn = SimpleNamespace(host="ch", port=443, login="u", password="p", extra_dejson=extra)
    seen = {}
    monkeypatch.setattr(pgb, "BaseHook", SimpleNamespace(get_connection=lambda _id: conn))
    monkeypatch.setattr(pgb.clickhouse_connect, "get_client", lambda **kw: seen.update(kw) or "client")
    assert pgb._admin_client("team_ws") == "client"
    return seen


def test_client_uses_https_when_the_connection_says_secure(monkeypatch):
    seen = _client_kwargs(monkeypatch, {"secure": "true"})
    assert seen["secure"] is True
    assert seen["database"] == "team_ws"


def test_client_stays_on_http_without_secure(monkeypatch):
    assert _client_kwargs(monkeypatch, {})["secure"] is False

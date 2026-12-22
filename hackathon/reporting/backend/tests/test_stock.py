from app import config, stock
from tests.helpers import spec


def flow(**kw):
    base = {
        "holder": "h1",
        "product": "SPAQ 1",
        "holder_name": "Holder",
        "supplier": "Facility",
        "received": 0,
        "issued": 0,
        "returned_in": 0,
        "returned_out": 0,
        "lost": 0,
        "in_transit": 0,
    }
    codes = {f"{a}_code": a for a in ("country", "state", "lga", "ward", "health_facility")}
    return {**base, **codes, **kw}


def test_user_balance_takes_off_returns_and_administered():
    used = [{"holder": "h1", "product": "SPAQ 1", "administered": 70, "username": "u", "name_of_user": "n"}]
    row = stock._pivot([flow(received=100, returned_out=10, in_transit=5)], used, True)[0]["row"]
    assert (row["spaq1_returned"], row["spaq1_in_hand"], row["spaq2_in_hand"]) == (10, 20, 0)


def test_facility_balance_adds_user_returns_and_takes_off_returns_sent_up():
    row = stock._pivot([flow(received=100, issued=60, returned_in=8, returned_out=3, lost=2)], [], False)[0]["row"]
    assert (row["spaq1_returned"], row["spaq1_in_hand"]) == (5, 43)


def test_stock_is_linked_through_the_project():
    sql = stock.flow_sql()
    assert "s.project_id IN (SELECT project_id FROM analytics.project_entity" in sql
    assert "s.campaign_number" not in sql


def test_stock_masks_user_details_by_default(monkeypatch):
    used = {"holder": "h1", "product": "SPAQ 1", "administered": 1, "username": "user-123", "name_of_user": "Test User"}
    monkeypatch.setattr(
        stock.clickhouse,
        "query",
        lambda sql, params=None: [used] if "project_task_entity" in sql else [flow(received=1)],
    )
    monkeypatch.setattr(config, "SHOW_PERSONAL_DATA", False)
    result = stock.run(spec(dataset="stock_user", columns=["username", "name_of_user"]))
    assert result["rows"] == [{"username": "***123", "name_of_user": "T*** U***"}]


def test_stock_holder_without_tasks_is_still_named(monkeypatch):
    monkeypatch.setattr(
        stock.clickhouse, "query", lambda sql, params=None: [] if "project_task_entity" in sql else [flow(received=1)]
    )
    monkeypatch.setattr(config, "SHOW_PERSONAL_DATA", True)
    result = stock.run(spec(dataset="stock_user", columns=["username"]))
    assert result["rows"] == [{"username": "Holder"}]

import pytest
from pydantic import ValidationError

from app import config, lists, lookups
from tests.helpers import spec


def listing(**kw):
    return spec(dataset="stock_transactions", **kw)


def test_child_list_masks_personal_details_by_default(monkeypatch):
    row = {"username": "user-123", "child": "r1", "given_on": "2026-07-23"}
    monkeypatch.setattr(lists.clickhouse, "query", lambda sql, params=None: [dict(row)])
    monkeypatch.setattr(lookups, "people", lambda refs, p: {"r1": {"name": "Test Child", "dob": "2024-07-01"}})
    monkeypatch.setattr(config, "SHOW_PERSONAL_DATA", False)
    s = spec(dataset="child_list", columns=["child_name", "username", "age_months"])
    result = lists.ListReport("child_list").run(s)
    assert result["rows"] == [{"child_name": "T*** C***", "username": "***123", "age_months": 24}]


def test_values_stay_out_of_list_sql():
    s = listing(columns=["date"], area_filters=[{"level": "ward", "names": ["x'; DROP TABLE y"]}])
    sql, params = lists.ListReport("stock_transactions").build(s, [["CODE_1"]], 10)
    assert "DROP" not in sql and "CODE_1" not in sql and params["area0"] == ["CODE_1"]


def test_only_user_holders_are_masked(monkeypatch):
    row = {"from_name": "Town Clinic", "from_type": "Health Facility", "to_name": "Test User", "to_type": "STAFF"}
    monkeypatch.setattr(lists.clickhouse, "query", lambda sql, params=None: [dict(row)])
    monkeypatch.setattr(config, "SHOW_PERSONAL_DATA", False)
    result = lists.ListReport("stock_transactions").run(listing(columns=["from_name", "to_name"]))
    assert result["rows"] == [{"from_name": "Town Clinic", "to_name": "T*** U***"}]


def test_screen_is_one_page_and_the_file_is_everything(monkeypatch):
    monkeypatch.setattr(lists.clickhouse, "query", lambda sql, params=None: [{"date": "d"}] * 3)
    engine, s = lists.ListReport("stock_transactions"), listing(columns=["date"])
    assert len(engine.run(s, limit=2)["rows"]) == 2
    assert len(engine.run_all(s)["rows"]) == 3


def test_mapped_reports_reject_filters_they_cannot_apply():
    listing(columns=["date"], last_days=7)
    for bad in ({"cycles": [4]}, {"area_filters": [{"level": "community", "names": ["a"]}]}):
        with pytest.raises(ValidationError):
            listing(columns=["date"], **bad)

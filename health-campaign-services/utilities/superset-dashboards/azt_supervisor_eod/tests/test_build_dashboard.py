"""What build_dashboard.py would send to Superset, checked without one: chart() and the REST calls are replaced
by recorders."""
import re

import pytest

import build_dashboard as bd

DATASETS = {k: i for i, k in enumerate(("team_day", "sync_hour", "card", "actions", "locality", "routes",
                                        "legend", "points"), 1)}
VIEW = {"latitude": 14.7, "longitude": 76.2, "zoom": 9, "bearing": 0, "pitch": 0}
LAYER_KEYS = ["l_route", "l_treated", "l_later", "l_nt", "l_ref"]


@pytest.fixture
def built(monkeypatch):
    charts, calls, ids = {}, [], iter(range(100, 200))

    def chart(key, name, viz, ds_id, params):
        charts[key] = {"id": next(ids), "name": name, "viz": viz, "ds": ds_id, "params": params}
        return charts[key]["id"]

    def api(method, path, body=None):
        calls.append((method, path, body))
        return {"result": {"uuid": f"uuid-{path}"}, "id": 7}

    monkeypatch.setattr(bd, "chart", chart)
    monkeypatch.setattr(bd, "api", api)
    monkeypatch.setattr(bd, "find", lambda resource, col, value: None)
    return bd.build_charts(DATASETS, VIEW), charts, calls


def test_map_combines_the_five_layer_charts(built):
    c, charts, _ = built
    assert charts["map"]["viz"] == "deck_multi"
    assert charts["map"]["params"]["deck_slices"] == [charts[k]["id"] for k in LAYER_KEYS] == c["layers"]
    assert charts["map"]["params"]["viewport"] == VIEW


def test_map_layers_are_capped_so_the_manager_view_fits_in_browser_memory(built):
    _, charts, _ = built
    assert charts["l_route"]["params"]["row_limit"] == 1000
    assert {charts[k]["params"]["row_limit"] for k in LAYER_KEYS[1:]} == {10000}


def test_every_chart_is_on_the_page_except_the_map_layers(built):
    c, _, _ = built
    position = bd.layout(c)
    on_page = {n["meta"]["chartId"] for n in position.values() if isinstance(n, dict) and n.get("type") == "CHART"}
    assert on_page == {v for k, v in c.items() if k != "layers"}
    assert not on_page & set(c["layers"])          # Superset would append them at the bottom of the page


def test_filters_default_to_the_given_day_and_have_no_round_filter(built):
    c, _, _ = built
    ids = sorted(v for k, v in c.items() if k != "layers")
    native = {f["id"]: f for f in bd.filters(DATASETS, ids, (c["findings"], c["legend"]), c["map"],
                                             {"day": "R3 · Day 04"})}
    assert "NATIVE_FILTER-sup-round" not in native
    assert native["NATIVE_FILTER-sup-day"]["defaultDataMask"]["filterState"]["value"] == ["R3 · Day 04"]
    assert native["NATIVE_FILTER-sup-day"]["cascadeParentIds"] == []
    assert native["NATIVE_FILTER-sup-lga"]["cascadeParentIds"] == []
    layers = native["NATIVE_FILTER-sup-layers"]
    assert layers["targets"][0]["datasetId"] == DATASETS["legend"] and layers["chartsInScope"] == [c["map"]]


def test_supervisors_are_limited_to_their_own_facility(built):
    _, _, calls = built
    bd.rls([1, 2], sup_role=5)
    ((method, path, body),) = calls
    assert (method, path) == ("POST", "rowlevelsecurity/")
    assert body["roles"] == [5] and body["tables"] == [1, 2] and body["filter_type"] == "Regular"
    assert "su_azt_user_facility" in body["clause"] and "{{ current_username() }}" in body["clause"]


def test_card_trend_column_does_not_clash_with_superset_time_alias():
    # Superset names the time column trend_date; a real column of that name broke the cards (ClickHouse 215).
    sql = "\n".join(line for line in bd.CARD_TREND_SQL.splitlines() if not line.lstrip().startswith("--"))
    assert "AS trend_ts" in sql and not re.search(r"\bAS\s+trend_date\b", sql)


def test_every_data_dataset_is_limited_to_the_campaign_and_round():
    scope = f"campaign_number = '{bd.CAMPAIGN_NUMBER}' AND cycle_no = {bd.ROUND}"
    assert bd.scoped_sql("su_azt_team_day").endswith(f"FROM analytics.su_azt_team_day WHERE {scope}")
    assert f"t.campaign_number = '{bd.CAMPAIGN_NUMBER}' AND t.cycle_no = {bd.ROUND}" in bd.CARD_TREND_SQL


def test_campaign_and_round_come_from_the_environment(monkeypatch):
    import importlib
    monkeypatch.setenv("AZT_CAMPAIGN_NUMBER", "CMP-TEST-1")
    monkeypatch.setenv("AZT_ROUND", "2")
    try:
        assert importlib.reload(bd).scoped_sql("su_azt_routes").endswith("campaign_number = 'CMP-TEST-1' AND cycle_no = 2")
    finally:
        monkeypatch.delenv("AZT_CAMPAIGN_NUMBER")
        monkeypatch.delenv("AZT_ROUND")
        importlib.reload(bd)

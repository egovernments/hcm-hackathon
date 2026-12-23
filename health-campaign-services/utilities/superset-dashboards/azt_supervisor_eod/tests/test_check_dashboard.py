"""check_dashboard.py against a fake HTTP layer (build_dashboard's urllib opener replaced): a healthy dashboard
exits 0, and a chart or map layer whose query fails (HTTP error from the chart-data API) makes the check exit 1,
after the other charts are still checked. Also checks what each chart query is sent with."""
import io
import json
import urllib.error

import build_dashboard as b
import check_dashboard as cd
import pytest

FILTERS = [{"chartsInScope": [1, 2], "defaultDataMask": {"extraFormData": {
    "filters": [{"col": "round_label", "op": "IN", "val": ["Round 2"]}]}}}, {"chartsInScope": [3]}]
CHARTS = [
    {"id": 1, "slice_name": "Children treated", "form_data": {"viz_type": "big_number", "metric": "treated",
                                                             "x_axis": "trend_date", "datasource": "11__table"}},
    {"id": 2, "slice_name": "Teams", "form_data": {
        "viz_type": "table", "groupby": ["team"], "metrics": ["visits"], "datasource": "12__table",
        "adhoc_filters": [{"clause": "WHERE", "sqlExpression": "treated > 0"}]}},
    {"id": 3, "slice_name": "Map", "form_data": {"viz_type": "deck_multi", "deck_slices": [31]}},
]
LAYER = {"slice_name": "Visits layer", "params": json.dumps({"viz_type": "deck_scatter", "datasource": "13__table"})}


class Response:
    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return json.dumps(self.payload).encode()


class FakeOpener:
    """Answers Superset's REST API; chart-data requests for the datasets in `broken` fail with HTTP 400."""

    def __init__(self, broken=()):
        self.broken, self.chart_data = set(broken), []

    def open(self, req, timeout=None):
        path = req.full_url.split("/api/v1/", 1)[1]
        body = json.loads(req.data) if req.data else None
        if path == "security/login":
            return Response({"access_token": "tok"})
        if path == "security/csrf_token/":
            return Response({"result": "csrf"})
        if path == f"dashboard/{b.SLUG}":
            return Response({"result": {"json_metadata": json.dumps({"native_filter_configuration": FILTERS})}})
        if path == f"dashboard/{b.SLUG}/charts":
            return Response({"result": CHARTS})
        if path == "chart/31":
            return Response({"result": LAYER})
        if path == "chart/data":
            self.chart_data.append(body)
            if int(body["datasource"]["id"]) in self.broken:
                raise urllib.error.HTTPError(req.full_url, 400, "Bad Request", {},
                                             io.BytesIO(b'{"message": "ClickHouse error: Code 47 Unknown column"}'))
            return Response({"result": [{"rowcount": 2, "data": [{"health_facility": "Alpha HC"},
                                                                 {"health_facility": "Beta HC"}]}]})
        raise AssertionError(f"unexpected request {req.get_method()} {path}")


@pytest.fixture
def check(monkeypatch):
    monkeypatch.setattr(b, "HEADERS", {})
    monkeypatch.setenv("CHECK_USER", "sup_hf_01")
    monkeypatch.setenv("CHECK_PASSWORD", "pw")

    def run(broken=()):
        opener = FakeOpener(broken)
        monkeypatch.setattr(b, "op", opener)
        with pytest.raises(SystemExit) as done:
            cd.main()
        return done.value.code, opener
    return run


def test_healthy_dashboard_passes(check, capsys):
    code, opener = check()
    assert code == 0
    assert [q["datasource"]["id"] for q in opener.chart_data] == ["11", "12", "13"]   # map checked layer by layer
    out = capsys.readouterr().out
    assert "ERROR" not in out and out.count("facilities    2") == 3


def test_a_broken_chart_fails_the_check_but_the_rest_are_still_checked(check, capsys):
    code, opener = check(broken={12})
    assert code == 1
    assert len(opener.chart_data) == 3
    out = capsys.readouterr().out
    assert "chart   2 Teams" in out and "ERROR HTTP 400" in out and "Unknown column" in out


def test_a_broken_map_layer_fails_the_check(check, capsys):
    code, _ = check(broken={13})
    assert code == 1
    assert "chart  31 Visits layer" in capsys.readouterr().out


def test_queries_carry_the_default_filters_in_scope_and_the_facility_column(check):
    _, opener = check()
    card, table, layer = (q["queries"][0] for q in opener.chart_data)
    assert card["filters"] == table["filters"] == [{"col": "round_label", "op": "IN", "val": ["Round 2"]}]
    assert layer["filters"] == []                                    # the map is not in the round filter's scope
    assert "health_facility" in card["columns"] and "health_facility" in table["columns"]
    assert card["columns"][0]["timeGrain"] == "P1D" and table["extras"] == {"where": "treated > 0"}
    assert layer["columns"] == ["latitude", "longitude"] and layer["metrics"] == []


def test_logs_in_as_the_given_user(check):
    check()
    assert b.HEADERS["Authorization"] == "Bearer tok" and b.HEADERS["X-CSRFToken"] == "csrf"

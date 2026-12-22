import io
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from pydantic import ValidationError

from app import agent, config, export, lists, lookups, report, scope, stock
from app.main import app
from app.spec import ReportSpec


@pytest.fixture(autouse=True)
def campaign(monkeypatch):
    monkeypatch.setattr(config, "TENANT", "t")
    monkeypatch.setattr(config, "CAMPAIGN", "c")
    monkeypatch.setattr(
        report, "campaign_info", lambda: {"latest_cycle": 4, "first_date": "2026-04-01", "last_date": "2026-07-24"}
    )
    monkeypatch.setattr(report, "estimate_rows", lambda spec: 10)
    monkeypatch.setattr(report, "find_areas", lambda level, search="": ["Somewhere"])


def spec(**kw):
    return ReportSpec(**{"columns": ["ward", "target", "reached", "coverage_pct"], **kw})


def test_unknown_column_rejected():
    with pytest.raises(ValidationError):
        spec(columns=["ward", "password"])


def test_dimension_cannot_be_a_measure_filter():
    with pytest.raises(ValidationError):
        spec(measure_filters=[{"key": "ward", "op": "=", "value": 1}])


def test_latest_cycle_is_assumed_and_said():
    resolved, notes = report.resolve(spec())
    assert resolved.cycles == [4]
    assert any("cycle 4" in n for n in notes)


def test_dates_cannot_add_up_cycles():
    with pytest.raises(report.ReportError):
        report.resolve(spec(last_days=3))


def test_values_are_parameters_not_sql_text():
    s = spec(
        cycles=[4],
        area_filters=[{"level": "lga", "names": ["x'; DROP TABLE y"]}],
        measure_filters=[{"key": "coverage_pct", "op": "<", "value": 80}],
    )
    sql, params = report.build(s, [["CODE_1"]])
    assert "DROP" not in sql and "CODE_1" not in sql
    assert params["area0"] == ["CODE_1"] and params["m0"] == 80 and params["depth"] == 4


def test_filter_below_grouping_reads_targets_at_the_filter_level():
    s = spec(cycles=[4], area_filters=[{"level": "community", "names": ["a"]}])
    assert report.build(s, [["C"]])[1]["depth"] == 6


def test_preview_sample_has_only_chosen_columns():
    assert set(report.sample_rows(["ward", "coverage_pct"])[0]) == {"ward", "coverage_pct"}


class FakeClient:
    """Stands in for the Anthropic client and records what was sent."""

    def __init__(self, *replies):
        self.replies, self.sent = list(replies), []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.sent.append([m for m in kwargs["messages"]])
        return self.replies.pop(0)


def reply(name, args, call_id="t1"):
    block = SimpleNamespace(type="tool_use", name=name, input=args, id=call_id)
    return SimpleNamespace(stop_reason="tool_use", content=[block])


def test_question_then_answer_returns_tool_result():
    client = FakeClient(
        reply("ask_user", {"question": "Which level?", "options": ["Ward"]}),
        reply("refuse", {"reason": "Not available."}, "t2"),
    )
    session = {}
    assert agent.chat(session, "coverage", None, client)["type"] == "question"
    assert agent.chat(session, "ward", None, client)["type"] == "refusal"
    assert client.sent[1][-1]["content"][0]["tool_use_id"] == "t1"


def test_bad_spec_is_sent_back_to_claude():
    bad = {"columns": ["nonsense"]}
    client = FakeClient(reply("propose_report", bad), reply("refuse", {"reason": "no"}, "t2"))
    assert agent.chat({}, "x", None, client)["type"] == "refusal"
    assert client.sent[1][-1]["content"][0]["is_error"] is True


def test_failed_turn_leaves_session_unchanged():
    client = FakeClient(SimpleNamespace(stop_reason="refusal", content=[]))
    session = {}
    with pytest.raises(agent.AgentError):
        agent.chat(session, "x", None, client)
    assert session == {}


def test_child_columns_only_in_child_list():
    with pytest.raises(ValidationError):
        spec(columns=["child_name"])
    assert spec(dataset="child_list", columns=["child_name"]).columns == ["child_name"]


def said(*texts):
    return [{"role": "user", "content": [{"type": "text", "text": t}]} for t in texts]


def test_proposal_needs_the_users_own_words():
    basis = {"report_type": "coverage", "area": "by ward", "period": "latest cycle"}
    with pytest.raises(ValueError, match="period"):
        agent.check_basis(basis, spec(cycles=[4]), said("coverage by ward"), None)
    agent.check_basis(basis, spec(cycles=[4]), said("coverage by ward", "Latest cycle"), None)


def test_vague_words_do_not_settle_the_report_type():
    basis = {"report_type": "performance", "area": "ward", "period": "cycle 4"}
    with pytest.raises(ValueError, match="report type"):
        agent.check_basis(basis, spec(cycles=[4]), said("ward performance cycle 4"), None)


def test_refinement_keeps_what_is_on_screen():
    on_screen = spec(cycles=[4]).model_dump(mode="json")
    refined = spec(cycles=[4], sort=[{"key": "coverage_pct", "dir": "asc"}])
    agent.check_basis({}, refined, said("lowest first"), on_screen)


def test_scope_defaults_validates_and_overrides():
    assert scope.use(None, None) == ("t", "c")
    assert scope.use("so", "ABC-1") == ("so", "ABC-1")
    assert report._base_params()["campaign"] == "ABC-1"
    with pytest.raises(ValueError):
        scope.use("so", None)
    with pytest.raises(ValueError):
        scope.use("so", "x' OR 1=1")


def test_stock_has_no_period_and_only_its_own_filters():
    with pytest.raises(ValidationError):
        spec(dataset="stock_user", columns=["username"], cycles=[4])
    with pytest.raises(ValidationError):
        spec(
            dataset="stock_user", columns=["username"], measure_filters=[{"key": "coverage_pct", "op": "<", "value": 1}]
        )
    spec(dataset="stock_user", columns=["username"], measure_filters=[{"key": "spaq1_in_hand", "op": "<", "value": 0}])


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


def test_stock_proposal_needs_the_holder_choice_but_no_period():
    s = spec(dataset="stock_user", columns=["username"])
    with pytest.raises(ValueError, match="area"):
        agent.check_basis({"report_type": "stock"}, s, said("stock in hand"), None)
    agent.check_basis({"report_type": "stock", "area": "by user"}, s, said("stock in hand by user"), None)


def test_other_host_names_are_refused_and_headers_are_set():
    assert TestClient(app, base_url="http://attacker.example").get("/").status_code == 400
    response = TestClient(app, base_url="http://localhost").get("/")
    assert response.status_code == 200
    assert "default-src 'self'" in response.headers["content-security-policy"]
    assert response.headers["cache-control"] == "no-store"


def test_request_fields_are_bounded():
    for bad in ({"cycles": [999]}, {"title": "x" * 201}, {"sort": [{"key": "ward"}] * 11}):
        with pytest.raises(ValidationError):
            spec(**bad)


def test_stock_holder_without_tasks_is_still_named(monkeypatch):
    monkeypatch.setattr(
        stock.clickhouse, "query", lambda sql, params=None: [] if "project_task_entity" in sql else [flow(received=1)]
    )
    monkeypatch.setattr(config, "SHOW_PERSONAL_DATA", True)
    result = stock.run(spec(dataset="stock_user", columns=["username"]))
    assert result["rows"] == [{"username": "Holder"}]


RESULT = {
    "title": "T",
    "logic": ["How"],
    "columns": [{"key": "a", "label": "A"}, {"key": "n", "label": "N"}],
    "rows": [{"a": "=1+1", "n": -5}, {"a": None, "n": 2}],
}


def test_csv_stops_text_running_as_a_formula_but_keeps_numbers():
    lines = export.to_csv(RESULT).decode("utf-8-sig").splitlines()
    assert lines == ["A,N", "'=1+1,-5", ",2"]


def test_excel_keeps_text_as_text_and_explains_itself():
    book = load_workbook(io.BytesIO(export.to_xlsx(RESULT)))
    cell = book["Report"]["A2"]
    assert (cell.value, cell.data_type, book["Report"]["B2"].value) == ("=1+1", "s", -5)
    assert book["About"]["A3"].value == "How"


def test_export_endpoint_names_the_file_without_campaign_details(monkeypatch):
    monkeypatch.setattr(report, "run", lambda s: {**RESULT, "spec": s.model_dump(mode="json")})
    client = TestClient(app, base_url="http://localhost")
    response = client.post("/reports/export?format=csv", json={"columns": ["ward"]})
    assert response.status_code == 200
    assert response.headers["content-disposition"].startswith('attachment; filename="distribution-')
    assert client.post("/reports/export?format=pdf", json={"columns": ["ward"]}).status_code == 422


def test_campaigns_are_listed_with_their_names(monkeypatch):
    answers = [
        [{"campaign": "N-1", "latest_cycle": 1, "last_date": "2026-01-01"}],
        [{"campaign": "N-1", "name": "Name"}],
    ]
    monkeypatch.setattr(report.clickhouse, "query", lambda sql, params=None: answers.pop(0))
    assert report.list_campaigns("t")[0]["name"] == "Name"


def test_campaign_list_needs_only_a_valid_tenant(monkeypatch):
    asked = []
    monkeypatch.setattr(report, "list_campaigns", lambda tenant: asked.append(tenant) or [])
    client = TestClient(app, base_url="http://localhost")
    assert client.get("/campaigns", headers={"X-Tenant-Id": "so"}).status_code == 200
    assert client.get("/campaigns", headers={"X-Tenant-Id": "x' OR 1=1"}).status_code == 422
    assert asked == ["so"]


def test_all_transactions_needs_no_area():
    s = spec(dataset="stock_transactions", columns=["date", "ward"])
    words = "show all the stock transactions"
    agent.check_basis({"report_type": "stock transactions", "period": "all the stock"}, s, said(words), None)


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


def test_long_id_lists_are_batched(monkeypatch):
    sent = []
    monkeypatch.setattr(lookups.clickhouse, "query", lambda sql, params=None: sent.append(sql) or [])
    lookups.people({str(i) for i in range(lookups.ID_BATCH + 1)}, {})
    assert len(sent) == 2


@pytest.mark.parametrize("name", list(lists.REPORT_MAP))
def test_every_mapped_report_builds_a_query_for_all_its_columns(name):
    source = lists.REPORT_MAP[name]
    s = spec(dataset=name, columns=list(source["columns"]))
    sql, params = lists.ListReport(name).build(s, [], 10)
    assert "{where}" not in sql and params["campaign"]
    assert all("sql" in c or "lookup" in c for c in source["columns"].values())
    assert {j for c in source["columns"].values() if (j := c.get("join"))} <= set(source.get("joins", {}))


def test_values_stay_out_of_list_sql():
    s = listing(columns=["date"], area_filters=[{"level": "ward", "names": ["x'; DROP TABLE y"]}])
    sql, params = lists.ListReport("stock_transactions").build(s, [["CODE_1"]], 10)
    assert "DROP" not in sql and "CODE_1" not in sql and params["area0"] == ["CODE_1"]


def test_mapped_reports_reject_filters_they_cannot_apply():
    listing(columns=["date"], last_days=7)
    for bad in ({"cycles": [4]}, {"area_filters": [{"level": "community", "names": ["a"]}]}):
        with pytest.raises(ValidationError):
            listing(columns=["date"], **bad)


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


def test_the_map_has_no_names_yaml_turns_into_booleans():
    def walk(node):
        if isinstance(node, dict):
            assert all(isinstance(key, str) for key in node), list(node)
            for value in node.values():
                walk(value)

    walk(lists.REPORT_MAP)

from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app import agent, childlist, config, report, scope
from app.spec import ReportSpec


@pytest.fixture(autouse=True)
def campaign(monkeypatch):
    monkeypatch.setattr(config, "TENANT", "t")
    monkeypatch.setattr(config, "CAMPAIGN", "c")
    monkeypatch.setattr(report, "campaign_info", lambda: {"latest_cycle": 4, "first_date": "2026-04-01", "last_date": "2026-07-24"})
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
    s = spec(cycles=[4], area_filters=[{"level": "lga", "names": ["x'; DROP TABLE y"]}],
             measure_filters=[{"key": "coverage_pct", "op": "<", "value": 80}])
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
    client = FakeClient(reply("ask_user", {"question": "Which level?", "options": ["Ward"]}),
                        reply("refuse", {"reason": "Not available."}, "t2"))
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


def test_child_list_masks_personal_details_by_default(monkeypatch):
    task = {"id": "1", "child": "r1", "country": "K", "state": "S", "lga": "L", "ward": "W", "health_facility": "H", "community": "C",
            "date": "2026-07-23", "cycle": 4, "dose": 1, "gender": "x", "product": "p", "status": "s",
            "quantity": 1, "username": "user-123", "name_of_user": "N", "latitude": 1.0, "longitude": 2.0}
    monkeypatch.setattr(childlist.clickhouse, "query", lambda sql, params=None: [task])
    monkeypatch.setattr(childlist, "_people", lambda refs, p: {"r1": {"name": "Test Child", "dob": "2024-07-01"}})
    monkeypatch.setattr(config, "SHOW_PERSONAL_DATA", False)
    result = childlist.run(spec(dataset="child_list", columns=["child_name", "username", "age_months"]))
    assert result["rows"] == [{"child_name": "T*** C***", "username": "***123", "age_months": 24}]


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

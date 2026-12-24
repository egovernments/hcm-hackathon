"""The assistant (docs/database.md, Ch 15): Claude asks for tools, our code runs them, nothing is stored.

The story of tests/fixtures/messy_microplan.csv: 1,166 nets in HA Alpha + 975 in HA Beta = 2,141. A buffer of
10% in HA Beta is 2 / 1.1 = 1.8181 people per net: 1,950 / 1.8181 = 1,073 nets there, 2,239 in the plan.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import MicroplanStatus
from app.adapters.llm import Reply, ToolCall
from app.adapters.llm.fake import FakeLLM
from app.services.assistant import basic
from app.services.assistant.agent import NOT_SURE, ROUNDS, TOO_LONG
from app.services.assistant.numbers import known_numbers, made_up, numbers_in
from app.services.assistant.tools import TOOLS
from tests.api import ME, change_log, set_status
from tests.plans import Json, Plan


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    built = Plan(client, plan_id).story()
    built.build()
    return built


def wants(tool: str, /, **given: Any) -> Reply:
    """Claude asks for a tool."""
    call = ToolCall("tu_1", tool, given)
    return Reply("", [call], [{"type": "tool_use", "id": call.id, "name": tool, "input": given}])


def says(text: str) -> Reply:
    return Reply(text, [], [{"type": "text", "text": text}])


def ask(plan: Plan, question: str, before: list[Json] | None = None) -> Json:
    body = {"question": question, "before": before or []}
    return dict(plan._ok(plan.client.post(f"{plan.url}/ask", json=body, headers=ME)))


def tool_result(fake_llm: FakeLLM) -> Json:
    """What the last tool gave Claude."""
    return dict(fake_llm.heard[-1][-1]["content"][0])


def test_the_answer_comes_from_the_tools(plan: Plan, fake_llm: FakeLLM) -> None:
    fake_llm.replies = [wants("plan_numbers"), says("The plan needs 2,141 nets.")]
    assert ask(plan, "How many nets?") == {
        "text": "The plan needs 2,141 nets.",
        "looked_at": ["the numbers of the plan"],
        "proposal": None,
        "by_ai": True,
    }
    first, second = fake_llm.heard
    assert first == [{"role": "user", "content": "How many nets?"}]
    assert second[:2] == [*first, {"role": "assistant", "content": wants("plan_numbers").content}]
    assert '"HA Beta"' in tool_result(fake_llm)["content"]


def test_the_conversation_goes_on(plan: Plan, fake_llm: FakeLLM) -> None:
    fake_llm.replies = [says("Yes, 975.")]
    ask(plan, "Sure?", [{"question": "Nets in HA Beta?", "answer": "975 nets."}])
    assert [(m["role"], m["content"]) for m in fake_llm.heard[0]] == [
        ("user", "Nets in HA Beta?"),
        ("assistant", "975 nets."),
        ("user", "Sure?"),
    ]


def test_a_buffer_is_worked_out_and_only_the_user_makes_it(plan: Plan, fake_llm: FakeLLM) -> None:
    before = change_log(plan.client, plan.plan_id)
    fake_llm.replies = [
        wants("try_more_nets", area="ha beta", percent=10),
        says("HA Beta would get a buffer: 2,239 nets instead of 2,141."),
    ]
    proposal = ask(plan, "Add 10% buffer stock in HA Beta")["proposal"]
    assert proposal["what"] == "10% more nets (people per net), HA Beta: 2 → 1.818"
    nets = next(t for t in proposal["totals"] if t["field"] == "nets")
    assert (nets["before"], nets["after"]) == (2141, 2239)
    assert plan.finals("Site Beta 1", "nets") == [975]
    assert change_log(plan.client, plan.plan_id) == before

    body = {"changes": proposal["changes"], "reason": "Add 10% buffer stock in HA Beta"}
    plan._ok(plan.client.post(f"{plan.url}/rates/apply", json=body, headers=ME))
    assert plan.finals("Site Beta 1", "nets") == [1073]
    assert plan.finals("Site Alpha 1", "nets") == [1166]


@pytest.mark.parametrize(
    ("given", "value"), [({"value": 1000}, 1000), ({"percent": 20}, 1500), ({"percent": -20}, 1000)]
)
def test_any_standard_figure_can_be_tried(
    plan: Plan, fake_llm: FakeLLM, given: dict[str, float], value: float
) -> None:
    fake_llm.replies = [wants("try_figure", key="net_cost", **given), says("That changes the cost.")]
    proposal = ask(plan, "What if a net costs something else?")["proposal"]
    assert proposal["changes"] == [{"key": "net_cost", "location_id": None, "value": value}]


@pytest.mark.parametrize(
    ("call", "problem"),
    [
        (wants("try_more_nets", area="HA Nowhere", percent=10), "no health area 'HA Nowhere'"),
        (wants("try_figure", key="nothing", value=1), "no figure 'nothing'"),
        (wants("try_figure", key="net_cost"), "a value or a percent"),
        (wants("try_more_nets", percent=-100), "greater than -100"),
        (wants("plan_numbers", sort_by="colour"), "sort_by must be one of"),
        (wants("delete_everything"), "delete_everything"),
    ],
)
def test_claude_hears_what_went_wrong(plan: Plan, fake_llm: FakeLLM, call: Reply, problem: str) -> None:
    fake_llm.replies = [call, says("That does not work.")]
    answer = ask(plan, "Do it")
    assert (answer["looked_at"], answer["proposal"]) == ([], None)
    result = tool_result(fake_llm)
    assert result["is_error"] is True
    assert problem in result["content"]


def test_every_tool_answers(plan: Plan, fake_llm: FakeLLM) -> None:
    inputs: dict[str, dict[str, Any]] = {
        "find_place": {"name": "Kalgoa 1"},
        "try_figure": {"key": "net_cost", "value": 1000},
        "try_more_nets": {"percent": 5},
    }
    for name in TOOLS:
        fake_llm.replies = [wants(name, **inputs.get(name, {})), says("Here it is.")]
        assert ask(plan, "?")["looked_at"] == [TOOLS[name].label]
        assert tool_result(fake_llm)["is_error"] is False


def test_a_number_that_no_tool_gave_is_not_shown(plan: Plan, fake_llm: FakeLLM) -> None:
    fake_llm.replies = [wants("plan_numbers"), says("About 7,777 nets."), says("2,141 nets.")]
    assert ask(plan, "How many nets?")["text"] == "2,141 nets."
    assert "7777" in fake_llm.heard[-1][-1]["content"]

    fake_llm.replies = [wants("try_more_nets", percent=5), says("7,777 nets."), says("Really 7,777.")]
    answer = ask(plan, "5% more nets")
    assert (answer["text"], answer["proposal"]) == (NOT_SURE, None)


def test_it_does_not_look_things_up_for_ever(plan: Plan, fake_llm: FakeLLM) -> None:
    fake_llm.replies = [wants("plan_numbers")] * (ROUNDS + 5)
    assert ask(plan, "Hm?")["text"] == TOO_LONG
    assert len(fake_llm.heard) == ROUNDS + 1


@pytest.mark.parametrize(
    ("question", "words"),
    [
        ("Which wards have the biggest gap?", "nothing to compare the plan with"),
        ("What does the plan cost?", "Total cost: 2,978,050"),
        ("What do I still have to decide?", "open"),
        ("Add 10% buffer stock in HA Beta", "HA Beta: 2 → 1.818"),
        ("Add 10% more nets", "the whole plan: 2 → 1.818"),
        ("Add 10% buffer stock in HA Nowhere", "no health area"),
        ("Tell me a joke", basic.ONLY_THESE),
    ],
)
def test_without_the_ai_the_common_questions_still_work(plan: Plan, question: str, words: str) -> None:
    answer = ask(plan, question)
    assert words in answer["text"]
    assert answer["by_ai"] is False
    assert (answer["proposal"] is not None) == ("→" in words)


def test_the_gaps_without_the_ai(plan: Plan) -> None:
    plan.golden()
    assert "HA Beta: +" in ask(plan, "Which areas have the biggest gap?")["text"]


def test_a_final_plan_answers_but_proposes_nothing(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert "Total cost" in ask(plan, "What does it cost?")["text"]
    assert ask(plan, "Add 10% more nets")["proposal"] is None


@pytest.mark.parametrize("body", [{"question": ""}, {"question": "x" * 501}, {"question": "a", "more": 1}])
def test_a_question_has_limits(client: TestClient, plan_id: str, body: Json) -> None:
    assert client.post(f"/microplans/{plan_id}/ask", json=body, headers=ME).status_code == 422


def test_only_for_plans_that_exist(client: TestClient) -> None:
    assert client.post("/microplans/mp_nope/ask", json={"question": "a"}, headers=ME).status_code == 404


def test_numbers_are_read_as_people_write_them() -> None:
    assert numbers_in("4,751 people, 1 040 nets, 12.5% and 3") == {4751, 1040, 12.5, 3}
    known = known_numbers([{"a": 22.06, "rows": ["x", "y"], "ok": True}], ["add 10%"])
    assert made_up("22.1% of 2 with 10%", known) == []
    assert made_up("1 and 22.2", known) == [1, 22.2]

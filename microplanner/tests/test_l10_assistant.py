"""The assistant (docs/database.md, Ch 15): Claude asks for tools, our code runs them, nothing is stored.

The story of tests/fixtures/messy_microplan.csv: 1,166 nets in HA Alpha + 975 in HA Beta = 2,141. A buffer of
10% in HA Beta is 2 / 1.1 = 1.8181 people per net: 1,950 / 1.8181 = 1,073 nets there, 2,239 in the plan.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import MicroplanStatus
from app.adapters.llm import Reply, ToolCall
from app.adapters.llm.fake import FakeLLM
from app.services.assistant import agent, basic
from app.services.assistant.agent import NOT_SURE, ROUNDS, TOO_LONG
from app.services.assistant.desk import alike
from app.services.assistant.numbers import known_numbers, made_up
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
        "proposals": [],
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


def tries(*changes: Json) -> Reply:
    return wants("try_changes", changes=list(changes))


def proposed(plan: Plan, fake_llm: FakeLLM, *calls: Reply) -> list[Json]:
    fake_llm.replies = [*calls, says("That is what changes.")]
    return list(ask(plan, "What if?")["proposals"])


def make(plan: Plan, changes: list[Json], value: str = "value") -> None:
    """What the button does, or the one that takes it back."""
    sent = [{"key": c["key"], "location_id": c["location_id"], "value": c[value]} for c in changes]
    plan._ok(
        plan.client.post(f"{plan.url}/rates/apply", json={"changes": sent, "reason": "Asked"}, headers=ME)
    )


def nets(proposal: Json) -> tuple[float, float]:
    total = next(t for t in proposal["totals"] if t["field"] == "nets")
    return total["before"], total["after"]


def test_a_buffer_is_worked_out_and_only_the_user_makes_it(plan: Plan, fake_llm: FakeLLM) -> None:
    before = change_log(plan.client, plan.plan_id)
    fake_llm.replies = [
        tries({"figure": "nets", "area": "ha beta", "percent": 10}),
        says("HA Beta would get a buffer: 2,239 nets instead of 2,141."),
    ]
    [proposal] = ask(plan, "Add 10% buffer stock in HA Beta")["proposals"]
    [change] = proposal["changes"]
    assert (change["area"], change["key"], change["more_nets_percent"]) == ("HA Beta", "people_per_net", 10)
    assert (change["before"], change["value"], change["undo"]) == (2, 1.8181, None)
    assert nets(proposal) == (2141, 2239)
    assert plan.finals("Site Beta 1", "nets") == [975]
    assert change_log(plan.client, plan.plan_id) == before

    make(plan, proposal["changes"])
    assert plan.finals("Site Beta 1", "nets") == [1073]
    assert plan.finals("Site Alpha 1", "nets") == [1166]
    make(plan, proposal["changes"], "undo")
    assert plan.finals("Site Beta 1", "nets") == [975]


def test_a_buffer_for_the_whole_plan_reaches_an_area_with_its_own_figure(
    plan: Plan, fake_llm: FakeLLM
) -> None:
    [own] = proposed(plan, fake_llm, tries({"figure": "nets", "area": "HA Beta", "percent": 10}))
    make(plan, own["changes"])
    [proposal] = proposed(plan, fake_llm, tries({"figure": "nets", "percent": 10}))
    assert [(c["area"], c["before"], c["value"], c["undo"]) for c in proposal["changes"]] == [
        (None, 2, 1.8181, 2),
        ("HA Beta", 1.8181, 1.6528, 1.8181),
    ]
    make(plan, proposal["changes"])
    make(plan, proposal["changes"], "undo")
    assert plan.finals("Site Beta 1", "nets") == [1073]


def test_a_new_value_for_the_whole_plan_says_which_areas_keep_their_own(
    plan: Plan, fake_llm: FakeLLM
) -> None:
    [own] = proposed(plan, fake_llm, tries({"figure": "people_per_net", "area": "HA Beta", "value": 1.5}))
    make(plan, own["changes"])
    [proposal] = proposed(plan, fake_llm, tries({"figure": "people_per_net", "value": 1.8}))
    assert [c["area"] for c in proposal["changes"]] == [None]
    assert '"these_health_areas_keep_their_own_figure": ["HA Beta"]' in tool_result(fake_llm)["content"]


def test_changes_asked_for_together_are_one_change(plan: Plan, fake_llm: FakeLLM) -> None:
    [proposal] = proposed(
        plan,
        fake_llm,
        tries(
            {"figure": "nets", "percent": 5},
            {"figure": "nets", "area": "HA Beta", "percent": 10},
            {"figure": "net_cost", "value": 1000},
        ),
    )
    assert [(c["key"], c["area"], c["more_nets_percent"]) for c in proposal["changes"]] == [
        ("net_cost", None, None),
        ("people_per_net", None, 5),
        ("people_per_net", "HA Beta", 10),
    ]


def test_alternatives_are_offered_side_by_side(plan: Plan, fake_llm: FakeLLM) -> None:
    five, ten = ({"figure": "nets", "percent": p} for p in (5, 10))
    proposals = proposed(plan, fake_llm, tries(five), tries(ten), tries(five))
    assert [p["changes"][0]["more_nets_percent"] for p in proposals] == [5, 10]


@pytest.mark.parametrize(
    "change", [{"figure": "nets", "percent": 0}, {"figure": "people_per_net", "value": 2}]
)
def test_a_change_that_changes_nothing_is_not_offered(plan: Plan, fake_llm: FakeLLM, change: Json) -> None:
    assert proposed(plan, fake_llm, tries(change)) == []
    assert tool_result(fake_llm)["is_error"] is False


@pytest.mark.parametrize(
    ("given", "value"), [({"value": 1000}, 1000), ({"percent": 20}, 1500), ({"percent": -20}, 1000)]
)
def test_any_standard_figure_can_be_tried(
    plan: Plan, fake_llm: FakeLLM, given: dict[str, float], value: float
) -> None:
    [proposal] = proposed(plan, fake_llm, tries({"figure": "net_cost", **given}))
    [change] = proposal["changes"]
    assert (change["key"], change["location_id"], change["value"]) == ("net_cost", None, value)


def test_claude_hears_what_became_of_a_change(plan: Plan, fake_llm: FakeLLM) -> None:
    fake_llm.replies = [says("Press the button below that answer.")]
    shown = [{"what": "10% more nets", "state": "open"}, {"what": "5 days", "state": "made"}]
    ask(plan, "Yes, do it", [{"question": "10% more?", "answer": "That is more.", "changes": shown}])
    question, answer, last = fake_llm.heard[0]
    assert (question["content"], answer["content"]) == ("10% more?", "That is more.")
    assert last["content"].splitlines() == [
        "[The change “10% more nets” is shown below that answer with a button, not made.]",
        "[The change “5 days” was made by the planner.]",
        "Yes, do it",
    ]


@pytest.mark.parametrize(
    ("operation", "numbers", "result"),
    [
        ("add", [1166, 975], 2141),
        ("subtract", [1166, 975], 191),
        ("multiply", [1166, 2], 2332),
        ("divide", [975, 2], 487.5),
        ("percent_of", [975, 2141], 45.54),
    ],
)
def test_sums_are_done_by_our_code(
    plan: Plan, fake_llm: FakeLLM, operation: str, numbers: list[float], result: float
) -> None:
    fake_llm.replies = [
        wants("plan_numbers"),
        wants("calculate", operation=operation, numbers=numbers),
        says(f"That is {result:g}."),
    ]
    assert ask(plan, "Work it out, with 2")["text"] == f"That is {result:g}."


@pytest.mark.parametrize(
    ("given", "problem"),
    [
        ({"operation": "add", "numbers": [7777, 2]}, "7777 is in no tool result"),
        ({"operation": "divide", "numbers": [2, 0]}, "divided by 0"),
        ({"operation": "percent_of", "numbers": [2, 2, 2]}, "takes two numbers"),
    ],
)
def test_a_sum_needs_known_numbers(plan: Plan, fake_llm: FakeLLM, given: Json, problem: str) -> None:
    fake_llm.replies = [wants("calculate", **given), says("That does not work.")]
    ask(plan, "Take 2 and 0")
    assert problem in tool_result(fake_llm)["content"]


def test_a_village_comes_with_what_the_others_say_about_it(plan: Plan, fake_llm: FakeLLM) -> None:
    plan.golden()
    fake_llm.replies = [wants("find_place", name="Kalgoa 1"), says("Here it is.")]
    ask(plan, "How far is Kalgoa 1 from the last campaign?")
    [found] = json.loads(tool_result(fake_llm)["content"])["found"]
    assert found["name"] == "Kalgoa 1"
    assert found["people_in_other_sources"]["last_campaign"].keys() == {"people", "gap_percent"}


@pytest.mark.parametrize(
    ("call", "problem"),
    [
        (tries({"figure": "nets", "area": "HA Nowhere", "percent": 10}), "no health area 'HA Nowhere'"),
        (tries({"figure": "nothing", "value": 1}), "no figure 'nothing'"),
        (tries({"figure": "net_cost"}), "a value or a percent"),
        (tries({"figure": "nets", "value": 5}), "for nets give a percent"),
        (tries({"figure": "nets", "percent": -100}), "greater than -100"),
        (tries(*[{"figure": "nets", "percent": p} for p in (5, 10)]), "asked for twice"),
        (wants("plan_numbers", sort_by="colour"), "sort_by must be one of"),
        (wants("delete_everything"), "delete_everything"),
    ],
)
def test_claude_hears_what_went_wrong(plan: Plan, fake_llm: FakeLLM, call: Reply, problem: str) -> None:
    fake_llm.replies = [call, says("That does not work.")]
    answer = ask(plan, "Do it")
    assert (answer["looked_at"], answer["proposals"]) == ([], [])
    result = tool_result(fake_llm)
    assert result["is_error"] is True
    assert problem in result["content"]


def test_every_tool_answers(plan: Plan, fake_llm: FakeLLM) -> None:
    inputs: dict[str, dict[str, Any]] = {
        "find_place": {"name": "Kalgoa 1"},
        "try_changes": {"changes": [{"figure": "net_cost", "value": 1000}]},
        "calculate": {"operation": "add", "numbers": [2, 2]},
    }
    for name in TOOLS:
        fake_llm.replies = [wants(name, **inputs.get(name, {})), says("Here it is.")]
        assert ask(plan, "2?")["looked_at"] == [TOOLS[name].label]
        assert tool_result(fake_llm)["is_error"] is False


def test_a_number_that_no_tool_gave_is_not_shown(plan: Plan, fake_llm: FakeLLM) -> None:
    fake_llm.replies = [wants("plan_numbers"), says("About 7,777 nets."), says("2,141 nets.")]
    assert ask(plan, "How many nets?")["text"] == "2,141 nets."
    assert "7,777" in fake_llm.heard[-1][-1]["content"]

    fake_llm.replies = [says("7,777 nets."), says("Really 7,777.")]
    assert ask(plan, "How many?")["text"] == NOT_SURE
    # What our code worked out stays right, whatever Claude says about it.
    buffer = tries({"figure": "nets", "percent": 5})
    fake_llm.replies = [buffer, says("7,777 nets."), says("Really 7,777.")]
    answer = ask(plan, "5% more nets")
    assert (answer["text"], len(answer["proposals"])) == (basic.WORKED_OUT, 1)


def test_claude_can_say_which_limit_was_not_kept(plan: Plan, fake_llm: FakeLLM) -> None:
    fake_llm.replies = [tries({"figure": "nets", "percent": 5000}), says("At most 1,000% is possible.")]
    assert ask(plan, "Add 5000% buffer")["text"] == "At most 1,000% is possible."
    assert tool_result(fake_llm)["is_error"] is True


def test_it_does_not_look_things_up_for_ever(plan: Plan, fake_llm: FakeLLM) -> None:
    fake_llm.replies = [wants("plan_numbers")] * (ROUNDS + 5)
    assert ask(plan, "Hm?")["text"] == TOO_LONG
    assert len(fake_llm.heard) == ROUNDS + 1


def test_a_slow_ai_is_not_waited_for_for_ever(
    plan: Plan, fake_llm: FakeLLM, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(agent, "SECONDS", -1)
    fake_llm.replies = [says("Too late.")]
    answer = ask(plan, "What does the plan cost?")
    assert answer["by_ai"] is False
    assert "Total cost" in answer["text"]


@pytest.mark.parametrize(
    ("question", "words"),
    [
        ("Which wards have the biggest gap?", "nothing to compare the plan with"),
        ("What does the plan cost?", "Total cost: 2,978,050"),
        ("What do I still have to decide?", "open"),
        ("Add 10% buffer stock in HA Beta", basic.WORKED_OUT),
        ("Add 10% more nets", basic.WORKED_OUT),
        ("Add 0% more nets", "changes nothing"),
        ("Add 10% buffer stock in HA Nowhere", "no health area"),
        ("Tell me a joke", basic.ONLY_THESE),
    ],
)
def test_without_the_ai_the_common_questions_still_work(plan: Plan, question: str, words: str) -> None:
    answer = ask(plan, question)
    assert words in answer["text"]
    assert answer["by_ai"] is False
    assert bool(answer["proposals"]) == (words == basic.WORKED_OUT)


def test_the_gaps_without_the_ai(plan: Plan) -> None:
    plan.golden()
    assert "HA Beta: +" in ask(plan, "Which areas have the biggest gap?")["text"]


def test_a_final_plan_answers_but_proposes_nothing(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert "Total cost" in ask(plan, "What does it cost?")["text"]
    assert ask(plan, "Add 10% more nets")["proposals"] == []


@pytest.mark.parametrize(
    "body", [{"question": ""}, {"question": "  "}, {"question": "x" * 501}, {"question": "a", "more": 1}]
)
def test_a_question_has_limits(client: TestClient, plan_id: str, body: Json) -> None:
    assert client.post(f"/microplans/{plan_id}/ask", json=body, headers=ME).status_code == 422


@pytest.mark.parametrize(
    ("name", "places"),
    [("ha alpha", [0]), ("HA Alpa", [0]), ("Site 1", [2]), ("Site 3", []), ("Sitee 2", [3]), ("Nowhere", [])],
)
def test_places_are_found_by_a_name_like_theirs(name: str, places: list[int]) -> None:
    assert alike(name, ["HA Alpha", "HA Beta", "Site 1", "Site 2"]) == places


def test_only_for_plans_that_exist(client: TestClient) -> None:
    assert client.post("/microplans/mp_nope/ask", json={"question": "a"}, headers=ME).status_code == 404


@pytest.mark.parametrize(
    "written",
    [
        "2,141",
        "2.141",
        "2 141",
        "2\u202f141",
        "2141",
        "22.1%",
        "22,1 %",
        "1,16,600",
        "Site 1 975 nets",
        "10 to 2",
    ],
)
def test_numbers_are_read_as_people_write_them(written: str) -> None:
    results = [{"nets": 2141, "gap": 22.06, "people": 116600, "site": 975, "rows": ["x", "y"], "ok": True}]
    assert made_up(written, known_numbers(results, ["add 10% in Site 1"])) == []


@pytest.mark.parametrize("written", ["2,142", "22.2", "1 976", "0.5"])
def test_other_numbers_are_made_up(written: str) -> None:
    assert made_up(f"It is {written}.", known_numbers([{"nets": 2141, "gap": 22.06}], [])) == [written]

"""The nine checks, a plan that becomes final, and one that is opened again (Ch 13.1 and 13.2)."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text, update
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import IntegrityCheck, IssueSeverity, LocationValue, RowStatus, SheetRow
from app.domain.actor import Actor
from app.services.history.change_log import record
from tests.plans import Plan
from tests.workbooks import Rows

HARD = [
    "cell_round_trip", "row_accounting", "population_total", "difference_explained", "rollup_match",
    "ai_wrote_no_numbers", "no_blocking_issues",
]  # fmt: skip


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    """The story, built."""
    built = Plan(client, plan_id).story()
    built.build()
    return built


def _village(plan: Plan) -> dict[str, Any]:
    return {
        "command": "add_settlement",
        "name": "Tikem Sud",
        "health_area_id": plan.place("HA Beta")["id"],
        "served_by_id": plan.place("Site Beta 1")["id"],
        "population": 470,
        "boundary_code": "TST_B_V3",
    }


def _numbers(checks: dict[str, Any]) -> dict[str, tuple[Any, Any]]:
    return {name: (c["expected"], c["actual"]) for name, c in checks.items()}


def test_story_first_blocked_then_final(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    """Ch 13.2: run 1 stops at the missing village, run 2 passes."""
    plan.override("Kalgoa 1", "population", 1040, "Golden set is more recent")
    missing = plan.suggest(session_factory, "missing_from_file", _village(plan), IssueSeverity.BLOCKING)
    seq = plan.log()[-1]["seq"]
    assert plan.failed() == ["no_blocking_issues"]
    checks = plan.checks()
    assert list(checks) == [*HARD[:4], "subtotal_match", *HARD[4:], "coverage"]
    assert _numbers(checks) == {
        "cell_round_trip": (20, 20),
        "row_accounting": (11, {"kept": 6, "skipped": 5}),
        "population_total": (4281, 4281),
        "difference_explained": (140, 140),
        "subtotal_match": (1, 1),
        "rollup_match": (6, 6),
        "ai_wrote_no_numbers": (0, 0),
        "no_blocking_issues": (0, 1),
        "coverage": (None, {"villages": 6, "matched_to_hcm": 5, "on_the_map": 0}),
    }
    assert checks["no_blocking_issues"]["failures"][0]["issue_id"] == missing["id"]
    assert {(c["run"], c["change_log_seq"]) for c in checks.values()} == {(1, seq)}
    last = plan.log()[-1]
    assert (last["command"], last["after"], last["payload"]["failed"]) == (
        "finalise", "run 1: blocked", ["no_blocking_issues"],
    )  # fmt: skip

    plan.decide(missing, "accepted")
    assert plan.failed() == []
    numbers = _numbers(plan.checks())
    assert numbers["population_total"] == (4281, 4281)
    assert numbers["difference_explained"] == (610, 610)
    assert numbers["coverage"][1] == {"villages": 7, "matched_to_hcm": 6, "on_the_map": 0}
    assert plan.finals("Site Alpha 1", "population", "bales") == [2471, 25]
    assert plan.finals("Site Beta 1", "population", "bales") == [2420, 25]
    assert [(e["command"], e["after"]) for e in plan.log()[-3:]] == [
        ("finalise", "run 2: passed"),
        ("export", "version 1"),
        ("change_status", "final"),
    ]
    with session_factory() as db:
        assert db.query(IntegrityCheck).count() == 18  # the blocked run is kept


def test_a_final_plan_does_not_change(plan: Plan) -> None:
    assert plan.failed() == []
    assert plan.client.post(f"{plan.url}/finalise", headers={"X-User-Id": "u1"}).status_code == 409
    assert plan.patch("Kalgoa 1", "population", value=5).status_code == 409
    assert plan.patch_rate("nets_per_bale", 40).status_code == 409
    assert plan.post_build().status_code == 409
    assert plan.client.post(f"{plan.url}/plan/reopen", headers={"X-User-Id": "u1"}).status_code == 409
    suggestion = plan.issues("transport_suggestion")[0]
    assert plan.decide(suggestion, "rejected").status_code == 409  # it is in the files as open


def test_open_a_final_plan_again(plan: Plan) -> None:
    early = plan.reopen_review()
    assert (early.status_code, "only a final plan" in early.json()["detail"]) == (409, True)
    plan.finalise()
    assert plan.reopen_review("  ").status_code == 422
    opened = plan.reopen_review("Two villages were counted again")
    assert opened.json()["status"] == "issue_review"
    assert plan.log()[-1]["reason"] == "Two villages were counted again"
    plan.override("Kalgoa 1", "population", 1000)
    assert plan.failed() == []
    assert {c["run"] for c in plan.checks().values()} == {2}


def test_only_a_built_plan_can_be_final(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id).story()
    assert plan.client.post(f"{plan.url}/finalise", headers={"X-User-Id": "u1"}).status_code == 409
    assert plan.checks() == {}


# ---------------------------------------------------------------- each check finds its own fault
def _run(sessions: sessionmaker[Session], *statements: Any) -> None:
    with sessions() as db:
        for statement in statements:
            db.execute(statement)
        db.commit()


def _value(place: dict[str, Any], field: str) -> Any:
    return update(LocationValue).where(LocationValue.id == f"{place['id']}:{field}")


def test_a_number_that_is_not_in_its_cell(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    kalgoa = plan.place("Kalgoa 1")
    _run(session_factory, _value(kalgoa, "distance_to_site_km").values(file_value=3))
    assert plan.failed() == ["cell_round_trip"]
    assert plan.checks()["cell_round_trip"]["failures"] == [
        {
            "location_id": kalgoa["id"], "place": "Kalgoa 1", "field": "distance_to_site_km", "cell": "F4",
            "in_plan": 3, "in_cell": 0,
        }
    ]  # fmt: skip
    [issue] = plan.issues("totals_mismatch")
    assert (issue["severity"], issue["status"]) == ("blocking", "open")
    assert "cell_round_trip: expected 20, found 19" in issue["message"]
    assert plan.decide(issue, "accepted").status_code == 409  # only a passing check closes it

    _run(session_factory, _value(kalgoa, "distance_to_site_km").values(file_value=0))
    assert plan.failed() == []
    assert plan.issues("totals_mismatch")[0]["status"] == "accepted"


@pytest.mark.parametrize(
    "change",
    [
        {"source_column": "F"},  # a cell of another field
        {"filled_down_from": "D5"},
        {"source_column": "Z"},
    ],
)
def test_a_number_that_points_to_the_wrong_cell(
    plan: Plan, session_factory: sessionmaker[Session], change: dict[str, str]
) -> None:
    _run(session_factory, _value(plan.place("Kalgoa 1"), "population").values(**change))
    assert plan.failed() == ["cell_round_trip"]


def test_the_right_number_in_a_column_that_means_something_else(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    """F4 says 0, but it is a distance."""
    kalgoa = _value(plan.place("Kalgoa 1"), "population")
    _run(session_factory, kalgoa.values(source_column="F", file_value=0))
    assert "cell_round_trip" in plan.failed()


def test_a_copied_value_is_read_from_the_cell_above(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    """Dembe's "urban" stands in E4, three rows up."""
    _run(session_factory, _value(plan.place("Dembe"), "residence_type").values(filled_down_from="E8"))
    assert plan.failed() == ["cell_round_trip"]
    assert plan.checks()["cell_round_trip"]["failures"][0]["in_cell"] == "rural"


def test_a_lost_row(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    row = plan.place("Dembe")["id"]
    _run(session_factory, text("UPDATE location SET sheet_row_id = NULL WHERE id = :id").bindparams(id=row))
    assert plan.failed() == ["row_accounting"]
    assert plan.checks()["row_accounting"]["failures"] == [
        {"sheet": "messy_microplan", "rows": 11, "kept": 6, "skipped": 5, "villages": 5}
    ]


def test_a_row_without_an_answer(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    pending = {"status": RowStatus.PENDING, "skip_reason": None}
    _run(session_factory, update(SheetRow).where(SheetRow.row_number == 7).values(**pending))
    assert plan.failed() == ["row_accounting"]


def test_people_who_are_not_in_the_plan(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    dembe = plan.place("Dembe")
    _run(session_factory, _value(dembe, "population").values(file_value=60))
    assert plan.failed() == ["cell_round_trip", "population_total", "rollup_match"]
    assert _numbers(plan.checks())["population_total"] == (4281, 3741)


def test_a_change_nobody_made(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    plan.override("Kalgoa 1", "population", 1040)
    kalgoa = _value(plan.place("Kalgoa 1"), "population")
    _run(session_factory, kalgoa.values(user_value=1041))
    assert plan.failed() == ["difference_explained", "rollup_match"]
    check = plan.checks()["difference_explained"]
    assert (check["expected"], check["actual"]) == (141, 140)
    assert check["failures"][0]["place"] == "Kalgoa 1"


def test_a_site_that_does_not_add_up(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    _run(session_factory, _value(plan.place("Site Alpha 1"), "nets").values(computed_value=1167))
    assert plan.failed() == ["rollup_match"]
    [failure] = plan.checks()["rollup_match"]["failures"]
    assert (failure["place"], failure["field"], failure["site"], failure["villages"]) == (
        "Site Alpha 1", "nets", 1167, 1166,
    )  # fmt: skip


def test_the_ai_never_writes_a_number(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    with session_factory() as db:
        record(db, plan.plan_id, Actor.agent(), "set_override", target_table="location_value", after=5)
        db.commit()
    assert plan.failed() == ["ai_wrote_no_numbers"]


# ---------------------------------------------------------------- changes that are explained
def test_own_numbers_do_not_break_the_checks(plan: Plan) -> None:
    """A user's total for a site, a choice for the file and an empty site are all fine."""
    plan.override("Site Alpha 1", "population", 9999)
    plan.override("Kalgoa 1", "population", 1040)
    plan.choose("Kalgoa 1", "population", "file")
    plan.override("Kalgoa 2", "population", 831)  # the same as in the file
    plan.add_site("Site Alpha 2", "HA Alpha")
    assert plan.failed() == []
    assert _numbers(plan.checks())["difference_explained"] == (0, 0)


def test_the_difference_after_a_corrected_file(client: TestClient, plan_id: str) -> None:
    """The change 900 -> 1040 was logged; against the new file, which says 950, it is only +90."""
    plan = Plan(client, plan_id)
    rows: Rows = [["HA Alpha", "Site A", "Kalgoa 1", 900], ["HA Alpha", "Site A", "Kalgoa 2", 831]]
    file = plan.villages(rows)
    plan.build()
    plan.override("Kalgoa 1", "population", 1040)
    plan.add_village("Dembe", "HA Alpha", "Site A", 610)
    plan.override("Dembe", "population", 600)
    plan.villages([["HA Alpha", "Site A", "Kalgoa 1", 950], rows[1]], replaces_file_id=file)
    plan.build()
    assert plan.failed() == []
    numbers = _numbers(plan.checks())
    assert (numbers["population_total"], numbers["difference_explained"]) == ((1781, 1781), (690, 690))


# ---------------------------------------------------------------- totals in the file
A, B = "HA Alpha", "HA Beta"
TOTALS: Rows = [
    [A, "Site 1", "V1", 100],
    [A, "Site 1", "V2", 200],
    [None, "Total Site 1", None, 300],
    [A, "Site 2", "V3", 50],
    [None, "Total Site 2", None, 50],
    ["Total HA Alpha", None, None, 350],
    [B, "Site 3", "V4", 1000],
    ["Total HA Beta", None, None, 1000],
    ["Total HA Alpha", None, None, 350],  # once more, at the end
    ["Grand total", None, None, 1350],
]


def test_totals_that_fit(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.villages([["Total", None, None, 1350], *TOTALS, ["Total", None, None, "see above"]])
    plan.build()
    assert plan.issues("subtotal_differs") == []
    assert plan.failed() == []
    assert _numbers(plan.checks())["subtotal_match"] == (7, 7)


def test_a_total_that_does_not_fit_is_only_a_warning(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    rows = [list(r) for r in TOTALS]
    rows[2][3] = 420  # a village of 120 people is missing above it
    file = plan.villages(rows)
    plan.build()
    [warning] = plan.issues("subtotal_differs")
    assert warning["severity"] == "warning"
    assert "D4 says 420, the villages have 300" in warning["message"]
    assert plan.failed() == []
    check = plan.checks()["subtotal_match"]
    assert (check["is_hard"], check["passed"], check["expected"], check["actual"]) == (False, False, 6, 5)
    assert check["failures"] == [{"sheet": "Villages", "cell": "D4", "in_file": 420, "villages": 300}]

    plan.reopen_review()
    plan.villages([*rows[:2], [A, "Site 1", "V5", 120], *rows[2:5]], replaces_file_id=file)
    plan.build()
    assert plan.issues("subtotal_differs")[0]["status"] == "accepted"  # closed by the engine

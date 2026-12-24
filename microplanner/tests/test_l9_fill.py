"""The page of the person in the field: what their link opens, saving and sending (Ch 14)."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.api.main import create_app
from app.core.config import get_settings
from tests.api import ME, change_log
from tests.collecting import ALPHA, ALPHA_ANSWER, BETA_ANSWER, Collecting, Field, answers, days, village


@pytest.fixture
def ready(collecting: Collecting) -> Collecting:
    return collecting.ready()


# ---------------------------------------------------------------- the link
def test_a_link_opens_its_own_health_area_and_nothing_more(ready: Collecting) -> None:
    body = ready.field("HA Alpha").open()
    assert (body["health_area"], body["person_name"], body["deadline"]) == (
        "HA Alpha",
        "Test Person",
        days(7),
    )
    assert {v["code"]: v["name"] for v in body["villages"]} == ALPHA
    assert (body["state"], body["can_edit"], body["save_number"]) == ("opened", True, 0)
    assert body["answers"] == answers({})
    assert "Beta" not in str(body) and "TST_B" not in str(body) and ready.plan_id not in str(body)


def test_a_wrong_link_opens_nothing(ready: Collecting) -> None:
    area, number, signature = ready.areas()["HA Alpha"]["token"].split(".")
    other = ready.areas()["HA Beta"]["id"]
    wrong = [
        "",
        "x",
        f"{area}.{number}",
        f"{area}.{number}.{signature[:-1]}",
        f"{area}.2.{signature}",  # a link that does not exist yet
        f"{other}.{number}.{signature}",  # another health area
        f"{area}.{number}.{'A' * 43}",
        f"{area}.{number}.{signature}e",
    ]
    details = set()
    for token in wrong:
        field = Field(ready.client, token)
        for response in (
            field.get(),
            field.save(ALPHA_ANSWER, save_number=0),
            field.submit(ALPHA_ANSWER, save_number=0),
            field.not_mine(),
        ):
            assert response.status_code == 404, token
            details.add(response.json()["detail"])
    assert len(details) == 1  # never says why
    assert ready.client.get("/fill").status_code == 422
    assert ready.states() == {"HA Alpha": "link_ready", "HA Beta": "link_ready"}


def test_links_of_another_server_do_not_work(ready: Collecting, monkeypatch: pytest.MonkeyPatch) -> None:
    field = ready.field("HA Alpha")
    monkeypatch.setattr(get_settings(), "link_secret", SecretStr("another-invented-secret-for-the-tests"))
    assert field.get().status_code == 404


@pytest.fixture
def public(ready: Collecting, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    """The same plans on a server with an access password."""
    monkeypatch.setattr(get_settings(), "access_password", SecretStr("invented-password-1"))
    state = ready.client.app.state  # type: ignore[attr-defined]
    app = create_app(state.session_factory, state.boundaries, state.file_store, state.llm)
    with TestClient(app) as client:
        yield client


def test_the_field_needs_no_password_and_gets_nowhere_else(ready: Collecting, public: TestClient) -> None:
    field = Field(public, ready.areas()["HA Alpha"]["token"])
    assert field.open()["health_area"] == "HA Alpha"
    assert field.save(ALPHA_ANSWER).status_code == 200
    for path in (
        f"/microplans/{ready.plan_id}",
        f"/microplans/{ready.plan_id}/collection",
        "/fill/",
        "/fill/x",
    ):
        response = public.get(path, headers=ME | field.headers, follow_redirects=False)
        assert response.status_code == 401, path


# ---------------------------------------------------------------- save and go on later
def test_a_half_filled_form_is_kept(ready: Collecting) -> None:
    field = ready.field("HA Alpha")
    half = answers({"TST_A_V1": village("9oo", "School"), "TST_A_V2": {"population": None}})
    assert field.save(half).json() == {"save_number": 1}
    body = field.open()
    assert body["answers"]["villages"] == {
        "TST_A_V1": {"population": "9oo", "site": "School"},
        "TST_A_V2": {},
    }
    assert (body["state"], ready.states()["HA Alpha"]) == ("started", "started")
    area = ready.areas()["HA Alpha"]
    assert ready.done("GET", f"collection/areas/{area['id']}/answer")["rounds"] == []  # not sent, not shown


def test_the_planner_sees_how_far_a_draft_is_but_not_its_numbers(ready: Collecting) -> None:
    def progress() -> tuple[int | None, int | None]:
        area = ready.areas()["HA Alpha"]
        return area["villages_done"], area["people"]

    field = ready.field("HA Alpha")
    assert progress() == (None, None)
    draft = answers({"TST_A_V1": village(900), "TST_A_V2": village("9oo")}, empty=["TST_A_V3"])
    assert field.save(draft).status_code == 200
    assert progress() == (2, None)  # "9oo" is not a number yet
    field.submitted(ALPHA_ANSWER)
    assert progress() == (3, 900 + 831 + 455)
    ready.send_back("HA Alpha")
    field.save(draft)
    assert progress() == (2, None)


def test_an_old_copy_of_the_page_does_not_overwrite_a_newer_one(ready: Collecting) -> None:
    field = ready.field("HA Alpha")
    field.save(answers({"TST_A_V1": village(1)}), save_number=0)
    for call in (field.save, field.submit):
        response = call(ALPHA_ANSWER, save_number=0)
        assert response.status_code == 409 and "load the page again" in response.json()["detail"]
    assert field.save(answers({"TST_A_V1": village(2)}), save_number=1).json() == {"save_number": 2}


@pytest.mark.parametrize(
    "answer",
    [
        {"villages": {"TST_A_V1": {"population": "x" * 501}}},
        {"villages": {"TST_A_V1": {"population": "a\u0000b"}}},
        {"villages": {"TST_A_V1": {"population": [1]}}},
        {"villages": {"a b": {}}},
        {"sites": [{}] * 201},
        {"more": 1},
    ],
)
def test_what_is_no_answer_at_all_is_not_stored(ready: Collecting, answer: Any) -> None:
    assert ready.field("HA Alpha").save(answer).status_code == 422
    assert ready.states()["HA Alpha"] == "opened"


def test_not_a_number_is_not_stored(ready: Collecting) -> None:
    field = ready.field("HA Alpha")
    body = '{"save_number": 0, "answers": {"villages": {"TST_A_V1": {"population": NaN}}}}'
    headers = field.headers | {"Content-Type": "application/json"}
    assert ready.client.put("/fill", content=body, headers=headers).status_code == 422


# ---------------------------------------------------------------- send
def test_an_answer_that_was_sent_can_only_be_read(ready: Collecting) -> None:
    field = ready.field("HA Alpha")
    sent = field.submitted(ALPHA_ANSWER)
    assert (sent["state"], sent["can_edit"], sent["answers"]) == ("submitted", False, ALPHA_ANSWER)
    for response in (field.save(ALPHA_ANSWER), field.submit(ALPHA_ANSWER), field.not_mine()):
        assert response.status_code == 409 and "sent already" in response.json()["detail"]
    entry = change_log(ready.client, ready.plan_id)[-1]
    area = ready.areas()["HA Alpha"]
    assert (entry["command"], entry["actor_type"], entry["actor_id"]) == (
        "submit_answer",
        "field",
        area["id"],
    )


SITE = [{"name": "School"}]
FULL = {code: village(10, "School") for code in ALPHA}
HERE = {"lat": 10.1, "lon": 15.2}


@pytest.mark.parametrize(
    ("answer", "why"),
    [
        (answers({"TST_A_V1": village(5)}), "Dembé: not answered yet; Kalgoa 2: not answered yet"),
        (
            answers(FULL | {"TST_A_V1": {"site": "School"}}, sites=SITE),
            "Kalgoa 1: People living there is missing",
        ),
        (
            answers(FULL | {"TST_A_V1": village("9oo", "School")}, sites=SITE),
            "People living there must be a whole",
        ),
        (
            answers(FULL | {"TST_A_V1": village(0, "School")}, sites=SITE),
            "Kalgoa 1: People living there must be 1",
        ),
        (answers(FULL | {"TST_B_V1": village(5, "School")}, sites=SITE), "TST_B_V1 is not a village of this"),
        (answers(FULL | {"TST_A_V1": village(5, "Church")}, sites=SITE), "a site that is not in the list"),
        (answers(FULL, sites=[*SITE, {"name": "Church"}]), "Church: no village uses this site"),
        (answers(FULL, sites=[*SITE, {"name": "school"}]), "two sites have this name"),
        (answers(FULL, sites=[{"name": "School", "transport_mode": "rocket"}]), "must be one of the choices"),
        (answers(FULL, sites=[{"transport_mode": "cart"}]), "Site 1: Name is missing"),
        (
            answers(FULL, sites=SITE, new_villages=[village(5, "School", name="Dembe", **HERE)]),
            "Dembe: is in the list",
        ),
        (
            answers(FULL, sites=SITE, new_villages=[village(5, "School", name="New")]),
            "New: Latitude, Longitude is missing",  # HCM can't say where it is
        ),
        (answers({}, empty=list(ALPHA)), "Somebody must live"),
        (
            answers(
                {c: village(10, "Ask 0800 000 000 0") for c in ALPHA}, sites=[{"name": "Ask 0800 000 000 0"}]
            ),
            "leave out phone numbers",
        ),
    ],
)
def test_what_is_wrong_is_said_in_words(ready: Collecting, answer: Any, why: str) -> None:
    response = ready.field("HA Alpha").submit(answer)
    assert response.status_code == 422, response.text
    detail = response.json()["detail"]
    assert why in detail
    said = detail.split("; ")
    assert len(said) == len(set(said)), "nothing is said twice"
    assert ready.states()["HA Alpha"] == "opened"  # nothing was kept or sent


def test_a_long_list_of_mistakes_is_cut(ready: Collecting) -> None:
    detail = ready.field("HA Alpha").submit(answers({c: {} for c in ALPHA}, sites=[{}] * 4)).json()["detail"]
    assert detail.endswith("... and 2 more")


# ---------------------------------------------------------------- sent back
def test_a_corrected_answer_is_a_new_round(ready: Collecting) -> None:
    field = ready.field("HA Alpha")
    field.submitted(ALPHA_ANSWER)
    assert ready.send_back("HA Alpha", "  Is Kalgoa 2 right? ").status_code == 200
    body = field.open()
    assert (body["state"], body["can_edit"], body["comment"]) == ("sent_back", True, "Is Kalgoa 2 right?")
    assert body["answers"] == ALPHA_ANSWER  # they go on from what they sent
    corrected = ALPHA_ANSWER | {
        "villages": ALPHA_ANSWER["villages"] | {"TST_A_V2": village(800, "Site Alpha 1")}
    }
    field.submitted(corrected)
    area = ready.areas()["HA Alpha"]
    assert (area["state"], area["round"]) == ("submitted", 2)
    first, second = ready.done("GET", f"collection/areas/{area['id']}/answer")["rounds"]
    assert (first["answers"], first["decision"], first["comment"]) == (
        ALPHA_ANSWER,
        "sent_back",
        "Is Kalgoa 2 right?",
    )
    assert (second["answers"], second["decision"]) == (corrected, None)


def test_the_planner_decides_only_about_an_answer_that_was_sent(ready: Collecting) -> None:
    assert ready.accept("HA Beta").status_code == 409
    ready.field("HA Beta").save(BETA_ANSWER)
    assert ready.accept("HA Beta").status_code == 409  # still a draft
    ready.field("HA Beta").submitted(BETA_ANSWER)
    assert ready.send_back("HA Beta", "  ").status_code == 422
    assert ready.accept("HA Beta").json()["state"] == "accepted"
    assert ready.accept("HA Beta").status_code == 409
    assert ready.send_back("HA Beta").json()["state"] == "sent_back"
    assert ready.send_back("HA Beta").status_code == 409


# ---------------------------------------------------------------- not my area
def test_this_is_not_my_area(ready: Collecting) -> None:
    field = ready.field("HA Alpha")
    assert field.not_mine("Ask 0800 000 0000").status_code == 422
    assert field.not_mine(" I work in  Beta ").status_code == 204
    assert field.get().status_code == 404
    area = ready.areas()["HA Alpha"]
    assert (area["state"], area["said_not_mine"], area["not_mine_note"]) == ("nobody", True, "I work in Beta")
    ready.assign("HA Alpha", "Test Person")  # the planner may still choose the same one
    area = ready.areas()["HA Alpha"]
    assert (area["state"], area["said_not_mine"], area["not_mine_note"]) == ("link_ready", False, None)

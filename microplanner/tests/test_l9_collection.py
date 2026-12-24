"""The planner's side of a collection: the form, the people and their links (docs/database.md, Ch 14)."""

from __future__ import annotations

import io
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import update

from app.adapters.db.models import Collection
from app.core.config import get_settings
from tests.api import ME, change_log, post_file
from tests.collecting import ALPHA_ANSWER, Collecting, Field, answers, days, village
from tests.workbooks import Rows, xlsx

PERSON = "Test Person"


# ---------------------------------------------------------------- start
def test_a_new_collection_knows_every_health_area(collecting: Collecting) -> None:
    body = collecting.collection()
    assert body["code"].startswith("TES-") and len(body["code"]) == 9
    assert (body["deadline"], body["form"], body["links_are_ready"]) == (None, None, False)
    assert collecting.states() == {"HA Alpha": "nobody", "HA Beta": "nobody"}
    plan = collecting.client.get(collecting.url).json()
    assert (plan["data_source"], plan["status"]) == ("collect", "draft")


def test_a_plan_about_one_health_area_asks_only_that_one(client: TestClient, link_secret: None) -> None:
    assert Collecting.start(client, boundary="TST_HA_A").states() == {"HA Alpha": "nobody"}


def test_plans_come_from_files_unless_the_planner_says_so(client: TestClient, plan_id: str) -> None:
    assert client.get(f"/microplans/{plan_id}").json()["data_source"] == "files"
    response = client.get(f"/microplans/{plan_id}/collection")
    assert response.status_code == 409 and "made from files" in response.json()["detail"]


def test_a_server_without_a_secret_can_not_collect(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "link_secret", None)
    [template] = client.get("/campaign-templates").json()
    body = {"name": "X", "campaign_template_id": template["id"], "boundary_code": "TST_DIST"}
    response = client.post("/microplans", json=body | {"data_source": "collect"}, headers=ME)
    assert response.status_code == 409 and "MP_LINK_SECRET" in response.json()["detail"]
    assert client.get("/microplans", headers=ME).json() == []  # not half a plan either


def test_files_and_a_form_do_not_mix(collecting: Collecting) -> None:
    response = post_file(collecting.client, collecting.plan_id, "a.csv", b"Village,Population\nA,1\n")
    assert response.status_code == 409 and "with a form" in response.json()["detail"]
    assert collecting.call("POST", "mapping").status_code == 409


# ---------------------------------------------------------------- the form
def test_the_form_starts_from_the_campaign_template(collecting: Collecting) -> None:
    offered = collecting.done("GET", "form/templates")
    assert [t["code"] for t in offered["templates"]] == ["quick", "standard", "full"]
    assert offered["site_questions"] == ["transport_mode", "access", "depot_distance_km", "facility_type"]
    assert offered["always_required"] == ["population"]
    form = collecting._ok(collecting.put_form(own=[{"label": "Market day", "kind": "text"}]))
    assert [q["key"] for q in form["layout"]["villages"]][-1] == "own_1"
    assert collecting.collection()["form"] == form


def test_a_finished_form_changes_only_as_a_new_version(collecting: Collecting) -> None:
    collecting.ready()
    response = collecting.put_form(["population"])
    assert response.status_code == 409 and "finished" in response.json()["detail"]
    assert collecting.call("POST", "form/finish").status_code == 409
    token = collecting.areas()["HA Alpha"]["token"]

    assert collecting.done("POST", "form/change")["version"] == 2
    assert collecting.areas()["HA Alpha"]["token"] is None  # nobody gets half a form
    assert Field(collecting.client, token).get().status_code == 404
    collecting._ok(collecting.put_form(["population"], own=[]))
    collecting.done("POST", "form/finish")
    assert collecting.areas()["HA Alpha"]["token"] == token  # the same link, the new form
    assert [q["key"] for q in collecting.field("HA Alpha").open()["layout"]["villages"]] == ["population"]


def test_a_form_somebody_started_stays(collecting: Collecting) -> None:
    collecting.ready().field("HA Alpha").save(answers({"TST_A_V1": village(5)}))
    response = collecting.call("POST", "form/change")
    assert response.status_code == 409 and "1 answer(s)" in response.json()["detail"]


@pytest.mark.parametrize("body", [{"fields": ["site"]}, {"based_on": "polio"}, {"required": ["nets"]}])
def test_a_form_that_makes_no_sense_is_refused(collecting: Collecting, body: dict[str, Any]) -> None:
    assert collecting.put_form(**body).status_code == 422
    assert collecting.collection()["form"] is None


# ---------------------------------------------------------------- people and links
def test_a_link_needs_a_person_a_finished_form_and_a_deadline(collecting: Collecting) -> None:
    def token() -> str | None:
        found: str | None = collecting.areas()["HA Alpha"]["token"]
        return found

    collecting.assign("HA Alpha", f"  {PERSON} ")
    assert collecting.areas()["HA Alpha"]["person_name"] == PERSON
    # The message can come first. It is no day, so there is still no link, and the state says so.
    collecting.done("PUT", "collection", {"deadline": None, "message": "Please count"})
    assert collecting.states() == {"HA Alpha": "no_link_yet", "HA Beta": "nobody"} and token() is None
    collecting.put_form()
    collecting.done("POST", "form/finish")
    assert token() is None
    collecting.done("PUT", "collection", {"deadline": days(3), "message": " Please  count again "})
    assert token() is not None and collecting.states()["HA Alpha"] == "link_ready"
    assert collecting.areas()["HA Beta"]["token"] is None
    assert collecting.collection()["message"] == "Please count again"


def test_another_person_gets_another_link(collecting: Collecting) -> None:
    first = collecting.ready().field("HA Alpha")
    first.open()
    assert collecting.states() == {"HA Alpha": "opened", "HA Beta": "link_ready"}
    collecting.assign("HA Alpha", PERSON)  # the same one: nothing changes
    assert first.get().status_code == 200
    collecting.assign("HA Alpha", "Somebody Else")
    assert first.get().status_code == 404
    assert collecting.states()["HA Alpha"] == "link_ready"
    assert collecting.field("HA Alpha").open()["person_name"] == "Somebody Else"
    collecting.assign("HA Alpha", None)
    assert collecting.states()["HA Alpha"] == "nobody"


def test_a_link_can_be_replaced_or_switched_off(collecting: Collecting) -> None:
    first = collecting.ready().field("HA Alpha")
    collecting.area("HA Alpha", "POST", "/new-link", {})
    assert first.get().status_code == 404
    second = collecting.field("HA Alpha")
    assert second.get().status_code == 200
    collecting.area("HA Alpha", "POST", "/new-link", {"is_on": False})
    assert second.get().status_code == 404
    assert (collecting.states()["HA Alpha"], collecting.areas()["HA Alpha"]["token"]) == ("link_off", None)


def test_after_the_deadline_an_area_is_late_but_still_welcome(
    collecting: Collecting, monkeypatch: pytest.MonkeyPatch
) -> None:
    collecting.ready()
    response = collecting.call("PUT", "collection", {"deadline": days(-1)})
    assert response.status_code == 422 and "in the past" in response.json()["detail"]
    response = collecting.call("PUT", "collection", {"deadline": None})
    assert response.status_code == 422 and "choose a day" in response.json()["detail"]
    collecting.done("PUT", "collection", {"deadline": days(0)})
    assert not collecting.areas()["HA Alpha"]["is_late"]  # today still counts
    _make_late(collecting)
    assert collecting.areas()["HA Alpha"]["is_late"]
    field = collecting.field("HA Alpha")
    assert field.open()["is_late"]
    field.submitted(ALPHA_ANSWER)
    assert not collecting.areas()["HA Alpha"]["is_late"]


def test_saving_again_and_again_does_not_fill_the_history(collecting: Collecting) -> None:
    for own in ("Market day", "Market days", "Market days"):
        assert collecting.put_form(own=[{"label": own, "kind": "text"}]).status_code == 200
    for _ in range(2):
        collecting.done("PUT", "collection", {"deadline": days(3), "message": "Please count"})
    commands = [row["command"] for row in change_log(collecting.client, collecting.plan_id)]
    assert (commands.count("set_form"), commands.count("set_collection")) == (1, 1)
    assert collecting.collection()["form"]["layout"]["villages"][-1]["label"] == "Market days"


def _make_late(collecting: Collecting) -> None:
    app: Any = collecting.client.app
    with app.state.session_factory() as db:
        db.execute(update(Collection).values(deadline=date(2020, 1, 1)))
        db.commit()


# ---------------------------------------------------------------- people from Excel
def read_list(collecting: Collecting) -> list[list[Any]]:
    response = collecting.client.get(f"{collecting.url}/collection/people")
    sheet = load_workbook(io.BytesIO(response.content)).active
    return [[c.value for c in row] for row in sheet.iter_rows()]


def upload(collecting: Collecting, rows: Rows, name: str = "people.xlsx") -> Any:
    files = {"file": (name, xlsx({"People": rows}))}
    return collecting.client.post(f"{collecting.url}/collection/people", files=files, headers=ME)


def test_the_list_of_people_goes_out_and_comes_back(collecting: Collecting) -> None:
    rows = read_list(collecting)
    assert rows == [
        ["Health area", "Code", "Person"],
        ["HA Alpha", "TST_HA_A", None],
        ["HA Beta", "TST_HA_B", None],
    ]
    rows[1][2] = PERSON
    assert upload(collecting, rows).json() == {"assigned": 1, "problems": []}
    assert collecting.states() == {"HA Alpha": "no_link_yet", "HA Beta": "nobody"}


def test_the_list_has_only_who_is_missing(collecting: Collecting) -> None:
    collecting.assign("HA Alpha", PERSON)
    assert read_list(collecting) == [["Health area", "Code", "Person"], ["HA Beta", "TST_HA_B", None]]


def test_people_are_found_by_the_name_of_the_area_and_nothing_else_is_read(collecting: Collecting) -> None:
    rows = [
        ["Our people"],
        ["Email", "Health Area", "Name of person"],
        ["a@example.org", "ha alpha", "First Person"],
        ["b@example.org", "HA Alpha", "Second Person"],
        ["c@example.org", "HA Gamma", "Third Person"],
        ["d@example.org", "HA Beta", "d@example.org"],
    ]
    assert upload(collecting, rows).json() == {
        "assigned": 1,
        "problems": [
            "Row 4: HA Alpha is in the file twice",
            "Row 5: this health area is not in the plan",
            "Row 6: only the name is kept: please leave out phone numbers and e-mail addresses",
        ],
    }
    assert collecting.areas()["HA Alpha"]["person_name"] == "First Person"
    assert "example.org" not in str(collecting.collection())


@pytest.mark.parametrize("rows", [[["Area", "Phone"], ["HA Alpha", "1"]], [["x"]]])
def test_a_list_without_the_right_headers_is_refused(collecting: Collecting, rows: Rows) -> None:
    response = upload(collecting, rows)
    assert response.status_code == 422 and "Health area, Code, Person" in response.json()["detail"]


# ---------------------------------------------------------------- the history
def test_the_history_never_has_the_name_of_a_person(collecting: Collecting) -> None:
    collecting.ready()
    log = change_log(collecting.client, collecting.plan_id)
    commands = [e["command"] for e in log]
    assert commands == [
        "create_microplan",
        "set_form",
        "finish_form",
        "set_collection",
        "assign_person",
        "assign_person",
    ]
    assert PERSON not in str(log)
    response = collecting.area("HA Alpha", "PUT", body={"person_name": "x@example.org"})
    assert response.status_code == 422 and "only the name" in response.json()["detail"]

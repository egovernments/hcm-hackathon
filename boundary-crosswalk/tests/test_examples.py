import pytest
from fastapi.testclient import TestClient

from app.errors import CrosswalkError
from app.main import create_app
from app.schemas import ExamplesRequest
from app.settings import load_settings
from tests.conftest import TENANT
from tests.test_service import make


@pytest.fixture
def client():
    return TestClient(create_app(load_settings({"RECORDS_ENABLED": "true"})))


@pytest.fixture
def examples(client):
    return client.post("/examples", json={"tenantId": TENANT}).json()


def test_the_seed_tenant_has_three_question_cards_and_a_five_step_tour(examples):
    assert examples["dataIs"].startswith("made up") and "note" not in examples
    assert [card["tool"] for card in examples["cards"]] == ["compare", "translate", "footprint"]
    assert [step["id"] for step in examples["tour"]] == [
        "shared-villages",
        "three-campaigns",
        "no-shared-codes",
        "planned-against-recorded",
        "same-villages",
    ]
    for step in examples["tour"]:
        assert step["question"].endswith("?") and step["whatThisMeans"] and step["title"]


def test_every_example_is_a_call_the_service_answers(client, examples):
    for step in [*examples["cards"], *examples["tour"][:4]]:
        body = {"tenantId": TENANT, **step["call"]["body"]}
        answer = client.post(step["call"]["path"], json=body)
        assert answer.status_code == 200, step["id"]
        assert answer.json()["dataIs"].startswith("made up")


def test_the_tour_shows_what_its_titles_promise(client, examples):
    def run(step_id):
        step = next(s for s in examples["tour"] if s["id"] == step_id)
        return client.post(
            step["call"]["path"], json={"tenantId": TENANT, **step["call"]["body"]}
        ).json()

    shared = run("shared-villages")
    assert (shared["source"], shared["matrix"][0]["sharedUnits"]) == ("shared codes", 1)
    three = run("three-campaigns")
    everywhere = next(zone for zone in three["zones"] if len(zone["subjects"]) == 3)
    assert (everywhere["units"], everywhere["overlapDays"]) == (2, 12)
    assert any(len(zone["subjects"]) == 1 for zone in three["zones"])  # one runs alone somewhere
    shapes = run("no-shared-codes")
    assert (
        shapes["source"] == "geometry" and shapes["trees"][0]["commonWith"][0]["sharedLeaves"] == 0
    )
    planned = run("planned-against-recorded")
    assert (planned["source"], planned["intended"]["units"]) == ("project tasks", 9)
    assert (
        planned["intendedNotObserved"]["units"] > 0 and planned["observedNotIntended"]["units"] > 0
    )


def test_names_cover_every_area_tree_and_level_the_seed_trees_have(client, examples):
    names = examples["names"]
    for tree in ("HEALTH", "LOGISTICS", "SCHOOLS", "WATER"):
        assert tree in names["trees"]
        todo = [None]
        while todo:
            parent = todo.pop()
            body = {"tenantId": TENANT, "hierarchyType": tree, "limit": 100}
            page = client.post(
                "/browse", json={**body, **({"parent": parent} if parent else {})}
            ).json()
            for child in page["children"]:
                assert child["code"] in names["areas"], child["code"]
                assert child["boundaryType"] in names["levels"], child["boundaryType"]
                if child["hasChildren"]:
                    todo.append(child["code"])


def test_the_real_example_holds_words_only(examples):
    real = examples["realExample"]
    assert set(real) == {"title", "intro", "fine", "coarse", "lesson"}
    assert not any(character.isdigit() for text in real.values() for character in text)


def test_a_tenant_that_is_not_seed_data_has_no_examples(client):
    assert client.post("/examples", json={"tenantId": "real"}).status_code == 404
    service, _ = make()
    service.seed_tenants = frozenset()
    with pytest.raises(CrosswalkError) as error:
        service.examples(ExamplesRequest(tenantId=TENANT))
    assert error.value.status == 404


def test_the_match_panel_is_described_by_the_seed_file_and_its_call_is_answered(client, examples):
    panel = examples["match"]
    assert examples["tour"][-1]["panel"] == "match" and "call" not in examples["tour"][-1]
    assert panel["reference"]["hierarchyType"] == "ADMIN"
    assert [(o["hierarchyType"], o["selected"]) for o in panel["others"]] == [
        ("HEALTH", True),
        ("CENSUS", False),
    ]
    sides = [{"hierarchyType": panel["reference"]["hierarchyType"]}]
    sides += [{"hierarchyType": other["hierarchyType"]} for other in panel["others"]]
    body = {"tenantId": panel["tenantId"], "sides": sides, "includeMatrix": True}
    answer = client.post("/match", json=body)
    assert answer.status_code == 200 and answer.json()["dataIs"].startswith("made up")
    assert all("matrix" in row for row in answer.json()["pairs"] if row["basis"] == "shape overlap")


def test_without_the_tenant_it_reads_the_panel_and_its_tour_step_are_left_out():
    with TestClient(create_app(load_settings({"SEED_DIR_EXTRA": ""}))) as alone:
        shown = alone.post("/examples", json={"tenantId": TENANT}).json()
    assert "match" not in shown and len(shown["tour"]) == 4

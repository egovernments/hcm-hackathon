import pytest
from fastapi.testclient import TestClient

from app.errors import CrosswalkError
from app.main import create_app
from app.schemas import Signed, TranslateRequest
from app.settings import load_settings
from tests.conftest import TENANT
from tests.test_service import CheckedSource, make


def suggest(service, token="administrator"):
    return service.suggest(Signed(tenantId=TENANT, RequestInfo={"authToken": token}))


def test_the_example_is_a_unit_one_level_above_the_lowest_and_a_second_map_at_two_levels():
    service, _ = make({"SUGGEST_MIN_LEAVES": "3", "SUGGEST_MAX_LEAVES": "3"})
    picked = suggest(service)
    assert picked["subject"]["hierarchyType"] == "HEALTH"
    assert (
        picked["subject"]["boundaryType"] == "HEALTH_FACILITY"
        and picked["subject"]["leafUnits"] == 3
    )
    assert picked["subject"]["code"] in {"HF_ALDER", "HF_BIRCH", "HF_CEDAR", "HF_DOVE"}
    assert picked["target"] == {
        "hierarchyType": "LOGISTICS",
        "fine": "DISTRIBUTION_HUB",
        "coarse": "DEPOT_REGION",
    }


def test_the_pick_is_the_same_every_time_and_can_be_restated_at_both_levels():
    service, _ = make()
    first, second = suggest(service), suggest(service)
    assert first == second
    for level in (first["target"]["fine"], first["target"]["coarse"]):
        target = {"hierarchyType": first["target"]["hierarchyType"], "boundaryType": level}
        subject = {key: first["subject"][key] for key in ("hierarchyType", "code")}
        answer = service.translate(
            TranslateRequest(tenantId=TENANT, subject=subject, target=target)
        )
        assert answer["units"]


def test_with_no_unit_of_the_wanted_size_the_nearest_in_size_is_picked():
    service, _ = make()  # the default asks for 15 to 25 leaf units; the seed has 3 at most
    assert suggest(service)["subject"]["leafUnits"] == 3
    big, _ = make({"SUGGEST_MIN_LEAVES": "1", "SUGGEST_MAX_LEAVES": "1"})
    assert suggest(big)["subject"]["leafUnits"] == 3


def test_the_example_passes_the_same_access_check_as_every_other_call():
    service, source = make(source_type=CheckedSource)
    suggest(service)
    for token in ("supervisor", "made-up", ""):
        with pytest.raises(CrosswalkError) as error:
            suggest(service, token)
        assert error.value.status == 401
    with pytest.raises(CrosswalkError, match="name the hierarchy type"):
        suggest(service, "distributor")  # may read a tree, but cannot list the maps to pick from


def test_a_tenant_with_fewer_than_two_maps_has_no_example(tmp_path):
    client = TestClient(create_app(load_settings({"SEED_DIR": str(tmp_path)})))
    assert client.post("/suggest", json={"tenantId": "nowhere"}).status_code == 404
    seeded = TestClient(create_app(load_settings({})))
    answer = seeded.post("/suggest", json={"tenantId": TENANT}).json()
    assert answer["dataIs"].startswith("made up") and answer["subject"]["code"]


def test_no_more_trees_are_tried_than_the_cache_may_hold():
    service, source = make({"TREE_CACHE_MAX_TREES": "1"}, source_type=CheckedSource)
    with pytest.raises(CrosswalkError) as error:
        suggest(service)  # one tree is not enough for an example, and no second one is loaded
    assert (error.value.status, source.tree_calls) == (404, 1)

import json

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import load_settings
from tests.conftest import TENANT


@pytest.fixture
def client():
    return TestClient(create_app(load_settings({"RECORDS_ENABLED": "true"})))


def post(client, path, **body):
    return client.post(path, json={"tenantId": TENANT, **body})


def test_health_says_where_the_data_comes_from(client):
    assert client.get("/health").json() == {
        "status": "ok",
        "dataFrom": "seed",
        "seedTenants": ["demo", "three-maps", "villages"],
        "cachedTrees": 0,
        "cacheHits": 0,
        "treeLoads": 0,
    }


def test_footprint_of_a_district(client):
    response = post(client, "/footprint", subject={"hierarchyType": "HEALTH", "code": "D_EAST"})
    assert response.status_code == 200
    body = response.json()
    assert (body["units"], body["source"], body["subject"]["boundaryType"]) == (
        6,
        "shared codes",
        "DISTRICT",
    )
    assert "atoms" not in body


def test_compare_three_subjects_from_three_trees(client):
    subjects = [
        {"hierarchyType": "HEALTH", "code": "D_EAST", "label": "district"},
        {"hierarchyType": "LOGISTICS", "code": "HUB_2", "label": "hub"},
        {"hierarchyType": "SCHOOLS", "code": "C_RIVER", "label": "school"},
    ]
    body = post(client, "/compare", subjects=subjects, includeAtoms=True).json()
    everyone = next(z for z in body["zones"] if len(z["subjects"]) == 3)
    assert everyone["atoms"] == ["V05"]
    assert len(body["matrix"]) == 3
    assert client.get("/health").json()["cachedTrees"] == 3


def test_locate_and_translate(client):
    located = post(client, "/locate", code="V09", hierarchyTypes="all").json()
    parents = {t["hierarchyType"]: t["path"][-2]["code"] for t in located["trees"] if t["found"]}
    assert [t["hierarchyType"] for t in located["trees"] if not t["found"]] == ["WATER"]
    assert parents == {"HEALTH": "HF_CEDAR", "LOGISTICS": "HUB_3", "SCHOOLS": "C_HILL"}
    translated = post(
        client,
        "/translate",
        subject={"hierarchyType": "LOGISTICS", "code": "HUB_3"},
        target={"hierarchyType": "HEALTH", "boundaryType": "HEALTH_FACILITY"},
    ).json()
    assert [(u["code"], u["sharedUnits"]) for u in translated["units"]] == [
        ("HF_DOVE", 3),
        ("HF_BIRCH", 1),
        ("HF_CEDAR", 1),
    ]


def test_errors_have_one_shape(client):
    missing = post(client, "/footprint", subject={"hierarchyType": "HEALTH", "code": "NOPE"})
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "NOT_FOUND"
    assert post(client, "/compare", subjects=[]).status_code == 422
    assert post(client, "/locate", code="V01", hierarchyTypes=["../x"]).status_code == 422
    assert post(client, "/locate", code="V01", hierarchyTypes=["ROADS"]).status_code == 404


def test_trees_with_no_common_codes_are_not_compared(tmp_path):
    def tree(name, leaf):
        node = {"code": "TOP", "boundaryType": "TOP", "children": [{"code": leaf, "children": []}]}
        body = {"TenantBoundary": [{"hierarchyType": name, "boundary": [node]}]}
        (tmp_path / "t" / f"relationships-{name}.json").write_text(json.dumps(body))
        return {"hierarchyType": name, "boundaryHierarchy": []}

    (tmp_path / "t").mkdir()
    definitions = {"BoundaryHierarchy": [tree("ONE", "A1"), tree("TWO", "B1")]}
    (tmp_path / "t" / "definitions.json").write_text(json.dumps(definitions))
    client = TestClient(create_app(load_settings({"SEED_DIR": str(tmp_path)})))
    subjects = [{"hierarchyType": "ONE", "code": "TOP"}, {"hierarchyType": "TWO", "code": "TOP"}]
    body = client.post("/compare", json={"tenantId": "t", "subjects": subjects}).json()
    assert body["comparable"] is False
    assert "share no leaf codes" in body["reason"]
    assert (body["zones"], body["matrix"]) == ([], [])
    assert body["trees"][0]["commonWith"][0]["sharedLeaves"] == 0
    target = {"hierarchyType": "TWO", "boundaryType": "TOP"}
    request = {"tenantId": "t", "subject": subjects[0], "target": target}
    assert client.post("/translate", json=request).json()["comparable"] is False


def test_live_mode_asks_for_a_token_before_calling_hcm():
    client = TestClient(create_app(load_settings({"HCM_URL": "https://<hcm-host>"})))
    response = post(client, "/locate", code="V01", hierarchyTypes=["HEALTH"])
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "NOT_SIGNED_IN"


def test_campaign_and_project_subjects_over_http(client):
    subjects = [
        {
            "kind": "campaign",
            "rootProjectId": "bn-root",
            "hierarchyType": "HEALTH",
            "label": "nets",
        },
        {"kind": "project", "projectId": "smc-hub2", "label": "hub project"},
        {"hierarchyType": "SCHOOLS", "code": "C_RIVER", "label": "school"},
    ]
    window = {"from": "2026-03-01", "to": "2026-03-31"}
    response = post(client, "/compare", subjects=subjects, window=window)
    assert response.status_code == 200
    body = response.json()
    assert [s["kind"] for s in body["subjects"]] == ["campaign", "project", "boundary"]
    everyone = next(z for z in body["zones"] if len(z["subjects"]) == 3)
    assert (everyone["units"], everyone["overlapDays"]) == (2, 12)
    assert body["outsideWindow"] == []
    assert post(client, "/footprint", subject={"kind": "household"}).status_code == 422
    assert post(client, "/footprint", subject={"kind": "campaign"}).status_code == 422


def test_records_mode_over_http(client):
    subjects = [
        {"hierarchyType": "HEALTH", "code": "HF_ALDER", "label": "facility"},
        {"hierarchyType": "WATER", "code": "SCHEME_A", "label": "scheme"},
    ]
    body = post(client, "/compare", subjects=subjects, mode="records").json()
    assert (body["source"], body["comparable"]) == ("records", True)
    assert body["matrix"][0]["sharedUnits"] == 2
    footprint = post(client, "/footprint", subject=subjects[0], mode="records").json()
    assert (footprint["intended"]["units"], footprint["observed"]["units"]) == (3, 3)
    assert post(client, "/compare", subjects=subjects, mode="guess").status_code == 422


def test_geometry_mode_over_http(client):
    subject = {"hierarchyType": "HEALTH", "code": "HF_DOVE"}
    body = post(
        client, "/footprint", subject=subject, mode="geometry", pointRadiusMetres=900
    ).json()
    assert (body["source"], body["atomKind"], body["pointRadiusMetres"]) == (
        "geometry",
        "H3 cell",
        900,
    )
    assert (
        post(
            client, "/footprint", subject=subject, mode="geometry", pointRadiusMetres=0
        ).status_code
        == 422
    )

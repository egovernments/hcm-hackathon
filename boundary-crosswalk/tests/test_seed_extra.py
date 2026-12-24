"""A second folder of made-up tenants, served beside the first."""

import json

from fastapi.testclient import TestClient

import app.main as main
from app.settings import ROOT, load_settings
from app.sources import SeedSource, seed_tenants

SIDES = [{"hierarchyType": "ADMIN"}, {"hierarchyType": "HEALTH"}, {"hierarchyType": "CENSUS"}]
LIVE = {"HCM_URL": "https://<hcm-host>"}


def client(env=None):
    return TestClient(main.create_app(load_settings(env or {})))


def test_by_default_the_village_tenants_are_served_after_demo_and_listed_as_made_up():
    with client() as served:
        assert served.get("/health").json()["seedTenants"] == ["demo", "three-maps", "villages"]
        listed = served.post("/tenants", json={}).json()["tenants"]
    assert [tenant["id"] for tenant in listed] == ["demo", "three-maps", "villages"]
    assert {(t["kind"], t["signIn"], t["answeredFrom"]) for t in listed} == {
        ("seed", "not needed", "made-up seed data")
    }


def test_every_answer_about_them_carries_the_made_up_marker_and_needs_no_sign_in():
    with client() as served:
        matched = served.post("/match", json={"tenantId": "three-maps", "sides": SIDES})
        browsed = served.post("/browse", json={"tenantId": "villages"})
        demo = served.post("/browse", json={"tenantId": "demo"})
    assert matched.status_code == 200 and matched.json()["measures"]["places"] == [6, 7, 7]
    for answer in (matched, browsed, demo):
        assert answer.json()["dataIs"].startswith("made up")
    assert browsed.json()["hierarchyTypes"] == ["ADMIN", "HEALTH"]
    assert len(demo.json()["hierarchyTypes"]) == 4  # demo is as it was


def test_an_empty_setting_serves_the_first_folder_alone():
    with client({"SEED_DIR_EXTRA": ""}) as served:
        assert served.get("/health").json()["seedTenants"] == ["demo"]
        refused = served.post("/match", json={"tenantId": "three-maps", "sides": SIDES})
    assert refused.status_code == 404 and "dataIs" not in refused.json()


def test_with_hcm_they_are_served_only_when_seed_data_is_kept_available():
    with client(LIVE) as served:
        assert served.get("/health").json()["seedTenants"] == []
    with client({**LIVE, "SEED_WITH_HCM": "true"}) as served:
        assert served.get("/health").json()["seedTenants"] == ["demo", "three-maps", "villages"]
        matched = served.post("/match", json={"tenantId": "three-maps", "sides": SIDES})
    assert matched.status_code == 200 and matched.json()["dataIs"].startswith("made up")


def test_a_tenant_in_both_folders_is_read_from_the_first_only(tmp_path):
    for folder, level in (("one", "FIRST"), ("two", "SECOND")):
        tenant = tmp_path / folder / "same"
        tenant.mkdir(parents=True)
        definitions = {"BoundaryHierarchy": [{"hierarchyType": level}]}
        (tenant / "definitions.json").write_text(json.dumps(definitions))
    (tmp_path / "two" / "same" / "examples.json").write_text('{"cards": []}')
    assert seed_tenants(tmp_path / "one", tmp_path / "two", tmp_path / "none") == ("same",)
    source = SeedSource(tmp_path / "one", tmp_path / "two")
    assert source.hierarchy_definitions("same", {}) == [{"hierarchyType": "FIRST"}]
    assert source.examples("same") is None  # not pieced together from the second folder


def test_the_setting_names_a_folder_beside_the_first():
    settings = load_settings({})
    assert settings.seed_dirs == (ROOT / "seed", ROOT / "seed-villages")
    assert load_settings({"SEED_DIR": "seed-villages"}).seed_dirs == (ROOT / "seed-villages",)

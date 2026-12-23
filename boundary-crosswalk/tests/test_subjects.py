import pytest

from app.sources import all_projects
from app.subjects import (
    campaign_footprint,
    leaf_projects,
    project_footprint,
    trees_holding_all,
)
from tests.conftest import TENANT
from tests.test_tree import load


@pytest.fixture
def trees(seed):
    return {name: load(seed, name) for name in ("HEALTH", "LOGISTICS", "SCHOOLS")}


def campaign(seed, root_id):
    return all_projects(seed.projects(TENANT, [root_id], True, {}))


def kinds(footprint):
    return {finding.kind: finding.count for finding in footprint.findings}


def test_a_project_covers_the_leaves_of_its_one_boundary(seed, trees):
    (project,) = seed.projects(TENANT, ["bn-birch"], False, {})
    footprint = project_footprint(trees["HEALTH"], project, None, "request")
    assert footprint.atoms == {"V04", "V05", "V06"}
    assert footprint.describe() == {
        "label": "project:bn-birch",
        "kind": "project",
        "hierarchyType": "HEALTH",
        "code": "HF_BIRCH",
        "boundaryType": "HEALTH_FACILITY",
        "units": 3,
        "source": "shared codes",
        "hierarchyTypeFrom": "request",
        "projects": 1,
        "activeFrom": "2026-03-01",
        "activeTo": "2026-03-31",
    }


def test_a_campaign_is_placed_by_its_projects_without_children_not_by_its_root(seed, trees):
    projects = campaign(seed, "bn-root")
    assert {p["id"] for p in leaf_projects(projects)} == {"bn-alder", "bn-birch", "bn-cedar"}
    footprint = campaign_footprint(trees["HEALTH"], projects, "bn-root", "bednets", "request")
    assert footprint.kind == "campaign"
    assert len(footprint.atoms) == 9  # the root sits on the whole country: 12 villages
    assert footprint.atoms == trees["HEALTH"].all_leaves - trees["HEALTH"].leaves_of("HF_DOVE")
    assert kinds(footprint) == {"gap": 3}
    assert footprint.describe()["projectsPlacingUnits"] == 3
    assert (footprint.code, footprint.boundary_type) == ("NOR", "COUNTRY")


def test_a_campaign_given_as_a_set_of_projects_has_no_root_and_no_gap(seed, trees):
    projects = seed.projects(TENANT, ["bn-east", "bn-alder", "bn-cedar"], False, {})
    footprint = campaign_footprint(trees["HEALTH"], projects, None, "some", "request")
    assert footprint.atoms == {"V01", "V02", "V03", "V07", "V08", "V09"}  # bn-east is a parent
    assert kinds(footprint) == {}
    assert footprint.code is None


def test_projects_outside_the_tree_and_overlapping_projects_are_findings(seed, trees):
    projects = seed.projects(TENANT, ["bn-alder", "bn-east", "smc-hub1", "open-dove"], False, {})
    projects[1] = {**projects[1], "parent": None}
    projects[0] = {**projects[0], "parent": None}
    footprint = campaign_footprint(trees["HEALTH"], projects, None, "mixed", "request")
    assert kinds(footprint) == {"project not placed": 1, "projects overlap": 3, "dates differ": 4}
    assert footprint.period[1] is None  # one project has no end date
    assert footprint.describe()["activeTo"] is None


def test_the_hierarchy_type_is_the_single_tree_that_holds_every_project(seed, trees):
    every = list(trees.values())
    named = [t.hierarchy_type for t in trees_holding_all(campaign(seed, "bn-root"), every)]
    assert named == ["HEALTH"]
    (root,) = seed.projects(TENANT, ["bn-root"], False, {})
    assert len(trees_holding_all([root], every)) == 3  # the country code is in all three
    assert trees_holding_all([{"id": "x"}], every) == []
    wrong_level = {"id": "y", "address": {"boundary": "HF_BIRCH", "boundaryType": "DISTRICT"}}
    assert trees_holding_all([wrong_level], every) == []

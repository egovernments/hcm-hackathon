import pytest

from app.errors import CrosswalkError
from app.project_db import DatabaseProjects
from app.sources import all_projects
from app.subjects import campaign_footprint, leaf_projects
from app.tree import build_tree
from app.tree_db import DatabaseTrees, nest
from tests.test_records_db import ENV, database
from tests.test_tree_db import ROWS, Hcm

START, END = 1772323200000, 1775001599000
ROOT = ("r", None, "r", START, END, "Campaign", "LLIN", "COUNTRY", "Country")
BELOW = [
    ("t1", "g", "r.g.t1", START, END, "Town A", "LLIN", "TOWN_A", "Town"),
    ("g", "r", "r.g", START, END, "Region", "LLIN", "REGION", "Region"),
    ("t2", "g", "r.g.t2", START, 0, "Town B", "LLIN", "TOWN_B", "Town"),
]


class Rows:
    """Answers the by-id query with the root and the prefix query with what is below it."""

    def __init__(self, env=ENV):
        self.db, self.settings, self.seen = database(env=env)
        self.calls = []
        self.db.rows = self.rows

    def rows(self, query, params, what):
        text = " ".join(query.as_string(None).split())
        self.calls.append((text, params))
        return BELOW[: params[1]] if "LIKE" in text else [ROOT]


def test_projects_come_back_in_the_project_services_shape():
    rows = Rows()
    (project,) = DatabaseProjects(rows.settings, rows.db).projects("t1", ["r"], False)
    assert project == {
        "id": "r",
        "tenantId": "t1",
        "name": "Campaign",
        "projectType": "LLIN",
        "parent": None,
        "projectHierarchy": "r",
        "startDate": START,
        "endDate": END,
        "address": {"boundary": "COUNTRY", "boundaryType": "Country"},
    }
    query, params = rows.calls[0]
    assert 'FROM "schema_one"."project" p LEFT JOIN "schema_one"."project_address" a' in query
    assert "p.isdeleted IS NOT TRUE AND p.id = ANY(%s)" in query and params == (["r"],)


def test_descendants_are_found_by_the_hierarchy_path_and_listed_flat():
    rows = Rows()
    (root,) = DatabaseProjects(rows.settings, rows.db).projects("t1", ["r"], True)
    assert [p["id"] for p in root["descendants"]] == ["t1", "g", "t2"]
    query, params = rows.calls[1]
    assert "p.projecthierarchy LIKE %s LIMIT %s" in query
    assert params == ("r.%", rows.settings.max_campaign_projects + 1)
    projects = all_projects([root])
    assert {p["id"] for p in leaf_projects(projects)} == {"t1", "t2"}
    tree = build_tree("t1", "AREAS", nest(ROWS))
    footprint = campaign_footprint(tree, projects, "r", "c", "request")
    assert footprint.atoms == {"TOWN_A", "TOWN_B"} and footprint.period[1] is None


def test_a_root_with_more_projects_than_the_cap_is_refused():
    rows = Rows({**ENV, "MAX_CAMPAIGN_PROJECTS": "2"})
    with pytest.raises(CrosswalkError, match="more than 2 projects") as error:
        DatabaseProjects(rows.settings, rows.db).projects("t1", ["r"], True)
    assert error.value.status == 422


def test_a_path_with_pattern_characters_is_searched_literally():
    rows = Rows()
    rows.rows = lambda query, params, what: (
        rows.calls.append(params) or [("a_b%", None, "a_b%", START, END, "n", "t", "C", "L")]
    )
    rows.db.rows = rows.rows
    DatabaseProjects(rows.settings, rows.db).projects("t1", ["a_b%"], True)
    assert rows.calls[1][0] == "a\\_b\\%.%"


def test_projects_of_a_copied_tenant_are_behind_the_same_household_check():
    rows = Rows()
    hcm = Hcm(rows.settings.seed_dir)
    source = DatabaseTrees(rows.settings, rows.db, hcm)
    assert source.projects("t1", ["r"], False, {"authToken": "administrator"})[0]["id"] == "r"
    with pytest.raises(CrosswalkError) as error:
        source.projects("t1", ["r"], False, {"authToken": "supervisor"})
    assert (error.value.status, hcm.asked_tenants, len(rows.calls)) == (403, ["home", "home"], 1)

import pytest

from app.cache import TreeCache
from app.errors import CrosswalkError
from app.schemas import CompareRequest, FootprintRequest
from app.service import Crosswalk
from app.sources import RoutedSource
from app.tree import build_tree
from app.tree_db import DatabaseTrees, nest
from tests.test_records_db import database
from tests.test_service import CheckedSource

ROWS = [
    ("TOWN_B", "Town", "REGION"),
    ("COUNTRY", "Country", None),
    ("REGION", "Region", "COUNTRY"),
    ("TOWN_A", "Town", "REGION"),
]


class Hcm(CheckedSource):
    """HCM as it answers for a tenant it serves; it is never asked for the copied tenant."""

    def __init__(self, seed_dir):
        super().__init__(seed_dir)
        self.asked_tenants = []

    def confirm_records_access(self, tenant, request_info):
        self.asked_tenants.append(tenant)
        super().confirm_records_access(tenant, request_info)


def copied():
    db, settings, seen = database(rows=ROWS)
    hcm = Hcm(settings.seed_dir)
    return DatabaseTrees(settings, db, hcm), hcm, settings, seen


def test_rows_become_the_boundary_services_nested_nodes():
    (root,) = nest(ROWS)
    assert (root["code"], root["boundaryType"]) == ("COUNTRY", "Country")
    assert [town["code"] for town in root["children"][0]["children"]] == ["TOWN_A", "TOWN_B"]
    tree = build_tree("t1", "AREAS", nest(ROWS))
    assert tree.levels == ("Country", "Region", "Town")
    assert tree.leaves_of("COUNTRY") == {"TOWN_A", "TOWN_B"}


def test_a_node_whose_parent_is_missing_or_itself_becomes_a_root():
    roots = nest([("A", "L1", "GONE"), ("B", "L1", "B"), ("C", "L2", "A")])
    assert [node["code"] for node in roots] == ["A", "B"]


def test_the_tree_is_read_by_tenant_and_hierarchy_type_from_the_named_table():
    source, hcm, _, seen = copied()
    sign_in = {"authToken": "administrator"}
    assert source.relationships("t1", "AREAS", sign_in)[0]["code"] == "COUNTRY"
    assert 'FROM "public"."boundary_relationship"' in seen["query"]
    assert "tenantid = %s AND hierarchytype = %s" in seen["query"]
    assert seen["params"] == ("t1", "AREAS")
    assert hcm.asked_tenants == ["home"]


@pytest.mark.parametrize("token", ["supervisor", "made-up", ""])
def test_a_caller_hcm_refuses_households_in_the_home_tenant_gets_nothing(token):
    source, hcm, _, seen = copied()
    sign_in = {"authToken": token}
    calls = (
        lambda: source.relationships("t1", "AREAS", sign_in),
        lambda: source.hierarchy_definitions("t1", sign_in),
        lambda: source.confirm_access("t1", "AREAS", "Country", sign_in),
        lambda: source.confirm_records_access("t1", sign_in),
    )
    for call in calls:
        with pytest.raises(CrosswalkError) as error:
            call()
        assert error.value.status == 403
    assert "query" not in seen and set(hcm.asked_tenants) == {"home"}


def test_an_unknown_hierarchy_type_is_not_found():
    db, settings, _ = database(rows=[])
    empty = DatabaseTrees(settings, db, Hcm(settings.seed_dir))
    with pytest.raises(CrosswalkError) as error:
        empty.relationships("t1", "NOPE", {"authToken": "administrator"})
    assert error.value.status == 404


def test_the_service_serves_copied_and_hcm_tenants_side_by_side():
    source, hcm, settings, seen = copied()
    routed = RoutedSource(hcm, dict.fromkeys(settings.database_tenants, source))
    service = Crosswalk(settings, routed, TreeCache(4, 60))
    sign_in = {"authToken": "administrator"}
    subject = {"hierarchyType": "AREAS", "code": "REGION"}
    for _ in range(2):  # the second time the tree is cached and the caller is checked again
        result = service.footprint(
            FootprintRequest(tenantId="t1", RequestInfo=sign_in, subject=subject)
        )
    assert (result["units"], result["subject"]["boundaryType"]) == (2, "Region")
    assert (len(seen["queries"]), hcm.asked_tenants) == (1, ["home", "home"])
    served = service.compare(
        CompareRequest(
            tenantId="demo",
            RequestInfo=sign_in,
            subjects=[
                {"hierarchyType": "HEALTH", "code": "HF_BIRCH"},
                {"hierarchyType": "LOGISTICS", "code": "HUB_1"},
            ],
        )
    )
    assert served["comparable"] is True and len(seen["queries"]) == 1
    with pytest.raises(CrosswalkError) as error:
        service.footprint(
            FootprintRequest(
                tenantId="t1", RequestInfo={"authToken": "supervisor"}, subject=subject
            )
        )
    assert error.value.status == 403


def test_a_copied_tenants_geometry_is_read_by_code_behind_the_same_check():
    db, settings, seen = database(rows=[("TOWN_A", {"type": "Point", "coordinates": [2.0, 3.0]})])
    hcm = Hcm(settings.seed_dir)
    source = DatabaseTrees(settings, db, hcm)
    found = source.boundaries("t1", ["TOWN_A", "TOWN_B"], {"authToken": "administrator"})
    assert found == [
        {
            "code": "TOWN_A",
            "tenantId": "t1",
            "geometry": {"type": "Point", "coordinates": [2.0, 3.0]},
        }
    ]
    assert 'SELECT code, geometry FROM "public"."boundary" WHERE tenantid = %s' in seen["query"]
    assert seen["params"] == ("t1", ["TOWN_A", "TOWN_B"])
    seen.clear()
    with pytest.raises(CrosswalkError) as error:
        source.boundaries("t1", ["TOWN_A"], {"authToken": "made-up"})
    assert error.value.status == 403 and "query" not in seen

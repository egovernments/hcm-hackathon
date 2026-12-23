import pytest

from app.cache import TreeCache
from app.errors import CrosswalkError
from app.records import Observer, SeedRecords
from app.schemas import CompareRequest, FootprintRequest, LocateRequest, TranslateRequest
from app.service import Crosswalk
from app.settings import load_settings
from app.sources import SeedSource
from tests.conftest import TENANT

# What the sandbox showed for three roles: may search (definitions, relationships, households).
ROLES = {
    "administrator": (True, True, True),
    "distributor": (False, True, True),
    "supervisor": (False, False, False),
    "mapper": (True, True, False),  # made up: may read trees, may not search households
}


class CheckedSource(SeedSource):
    """The seed data behind HCM's per-call access rules, counting the calls it receives."""

    name = "checked"

    def __init__(self, seed_dir):
        super().__init__(seed_dir)
        self.definition_calls = 0
        self.tree_calls = 0
        self.probes = []
        self.record_probes = 0
        self.geometry_calls = 0

    def _allow(self, request_info, call):
        if not ROLES.get(request_info.get("authToken"), (False, False, False))[call]:
            raise CrosswalkError(401, "NOT_AUTHORISED", "HCM refused the sign-in")

    def hierarchy_definitions(self, tenant, request_info):
        self.definition_calls += 1
        self._allow(request_info, 0)
        return super().hierarchy_definitions(tenant, request_info)

    def relationships(self, tenant, hierarchy_type, request_info):
        self._allow(request_info, 1)
        self.tree_calls += 1
        return super().relationships(tenant, hierarchy_type, request_info)

    def boundaries(self, tenant, codes, request_info):
        """Like the real call, this answers any caller: it is not an access check."""
        self.geometry_calls += 1
        return super().boundaries(tenant, codes, request_info)

    def confirm_records_access(self, tenant, request_info):
        self.record_probes += 1
        if not ROLES.get(request_info.get("authToken"), (False, False, False))[2]:
            raise CrosswalkError(403, "RECORDS_NOT_ALLOWED", "HCM refused the household search")

    def confirm_access(self, tenant, hierarchy_type, top_level, request_info):
        self.probes.append((hierarchy_type, top_level))
        self._allow(request_info, 1)


def make(env=None, source_type=SeedSource):
    settings = load_settings({"RECORDS_ENABLED": "true", **(env or {})})
    source = source_type(settings.seed_dir)
    cache = TreeCache(settings.tree_cache_max_trees, settings.tree_cache_seconds)
    observer = Observer(settings, SeedRecords(settings.seed_dir))
    service = Crosswalk(settings, source, cache, observer)
    service.seed_tenants = frozenset({TENANT})
    return service, source


def subject(hierarchy_type, code, label=None):
    return {"hierarchyType": hierarchy_type, "code": code, "label": label}


def compare(service, subjects, token="administrator", **extra):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subjects": subjects}
    return service.compare(CompareRequest(**request, **extra))


PAIR = [subject("HEALTH", "HF_BIRCH", "facility"), subject("LOGISTICS", "HUB_1", "hub")]


def locate(service, token, hierarchy_types):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "code": "V05"}
    return service.locate(LocateRequest(**request, hierarchyTypes=hierarchy_types))


@pytest.mark.parametrize("cached", [False, True])
def test_a_caller_allowed_both_calls_is_served(cached):
    service, source = make(source_type=CheckedSource)
    if cached:
        compare(service, PAIR)
    assert compare(service, PAIR, token="administrator")["comparable"] is True
    assert len(locate(service, "administrator", "all")["trees"]) == 4


@pytest.mark.parametrize("cached", [False, True])
def test_a_caller_allowed_relationships_only_is_served_without_definitions(cached):
    service, source = make(source_type=CheckedSource)
    if cached:
        compare(service, PAIR)
    result = compare(service, PAIR, token="distributor")
    assert result["matrix"][0]["sharedUnits"] == 1
    assert result["subjects"][0]["boundaryType"] == "HEALTH_FACILITY"
    assert source.definition_calls == 0
    assert locate(service, "distributor", ["HEALTH"])["trees"][0]["found"] is True
    with pytest.raises(CrosswalkError, match="name the hierarchy type") as error:
        locate(service, "distributor", "all")
    assert error.value.status == 401


@pytest.mark.parametrize("cached", [False, True])
@pytest.mark.parametrize("token", ["supervisor", "made-up", ""])
def test_a_caller_allowed_neither_call_is_refused(cached, token):
    service, source = make(source_type=CheckedSource)
    if cached:
        compare(service, PAIR)
    loaded = source.tree_calls
    with pytest.raises(CrosswalkError) as error:
        compare(service, PAIR, token=token)
    assert error.value.status == 401
    assert source.tree_calls == loaded
    with pytest.raises(CrosswalkError):
        locate(service, token, "all")


def test_access_is_checked_for_every_tree_on_every_request_and_trees_load_once():
    service, source = make(source_type=CheckedSource)
    for _ in range(3):
        compare(service, PAIR)
    assert (source.definition_calls, source.tree_calls) == (0, 2)
    assert source.probes == [("HEALTH", "COUNTRY"), ("LOGISTICS", "COUNTRY")] * 2


def test_compare_names_its_source_and_returns_zones_and_matrix():
    service, _ = make()
    result = compare(service, PAIR)
    assert (result["source"], result["atomKind"], result["weightedBy"]) == (
        "shared codes",
        "leaf code",
        "units",
    )
    assert result["comparable"] is True
    assert {tuple(z["subjects"]): z["units"] for z in result["zones"]} == {
        ("hub",): 3,
        ("facility",): 2,
        ("facility", "hub"): 1,
    }
    assert result["matrix"][0]["shareOfBInA"] == 0.25
    assert "atoms" not in result["zones"][0]


def test_atoms_are_listed_only_on_request_and_within_the_allowance():
    service, _ = make({"MAX_ATOMS_RETURNED": "4"})
    result = compare(service, PAIR, includeAtoms=True)
    assert [z["atoms"] for z in result["zones"]] == [["V01", "V02", "V07"], ["V05"], []]
    assert result["atomsTruncated"] is True
    footprint = service.footprint(
        FootprintRequest(tenantId=TENANT, subject=subject("HEALTH", "D_EAST"), includeAtoms=True)
    )
    assert (footprint["units"], len(footprint["atoms"]), footprint["atomsTruncated"]) == (
        6,
        4,
        True,
    )


def test_partly_shared_trees_compare_and_say_how_much_is_common():
    service, _ = make()
    result = compare(service, [subject("HEALTH", "D_WEST"), subject("SCHOOLS", "C_HILL")])
    assert result["comparable"] is True
    shares = {t["hierarchyType"]: t["commonWith"][0]["shareOfLeaves"] for t in result["trees"]}
    assert shares == {"HEALTH": round(5 / 12, 4), "SCHOOLS": round(5 / 7, 4)}
    assert result["matrix"][0]["sharedUnits"] == 2


@pytest.mark.parametrize(
    "subjects,status,text",
    [
        ([subject("HEALTH", "NOR")] * 2, 422, "same label"),
        ([subject("HEALTH", "NOR"), subject("ROADS", "NOR")], 404, "ROADS"),
        ([subject("HEALTH", "NOR"), subject("HEALTH", "HUB_1")], 404, "HUB_1"),
        ([subject("HEALTH", "NOR", str(i)) for i in range(3)], 422, "at most 2"),
    ],
)
def test_requests_that_cannot_be_answered_say_why(subjects, status, text):
    service, _ = make({"MAX_SUBJECTS": "2"})
    with pytest.raises(CrosswalkError) as error:
        compare(service, subjects)
    assert error.value.status == status
    assert text in error.value.message


def test_an_unknown_tenant_is_not_found():
    service, _ = make()
    with pytest.raises(CrosswalkError) as error:
        service.locate(LocateRequest(tenantId="nowhere", code="V01", hierarchyTypes="all"))
    assert error.value.status == 404


def test_locate_all_is_bounded_by_the_cache_cap():
    service, _ = make({"TREE_CACHE_MAX_TREES": "2"})
    with pytest.raises(CrosswalkError) as error:
        service.locate(LocateRequest(tenantId=TENANT, code="V05", hierarchyTypes="all"))
    assert error.value.status == 422
    named = LocateRequest(tenantId=TENANT, code="V05", hierarchyTypes=["HEALTH", "SCHOOLS"])
    assert [t["found"] for t in service.locate(named)["trees"]] == [True, True]


def test_translate_restates_a_facility_in_hubs():
    service, _ = make()
    request = TranslateRequest(
        tenantId=TENANT,
        subject=subject("HEALTH", "HF_ALDER"),
        target={"hierarchyType": "LOGISTICS", "boundaryType": "DISTRIBUTION_HUB"},
    )
    result = service.translate(request)
    assert result["comparable"] is True
    assert [(u["code"], u["sharedUnits"]) for u in result["units"]] == [("HUB_1", 2), ("HUB_2", 1)]

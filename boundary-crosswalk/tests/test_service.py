import pytest

from app.cache import TreeCache
from app.errors import CrosswalkError
from app.schemas import CompareRequest, FootprintRequest, LocateRequest, TranslateRequest
from app.service import Crosswalk
from app.settings import load_settings
from app.sources import SeedSource
from tests.conftest import TENANT


class CheckedSource(SeedSource):
    """The seed data behind a sign-in check, counting the calls it receives."""

    name = "checked"

    def __init__(self, seed_dir):
        super().__init__(seed_dir)
        self.definition_calls = 0
        self.tree_calls = 0
        self.probes = []

    def hierarchy_definitions(self, tenant, request_info):
        self.definition_calls += 1
        if request_info.get("authToken") != "good":
            raise CrosswalkError(401, "NOT_AUTHORISED", "HCM refused the sign-in")
        return super().hierarchy_definitions(tenant, request_info)

    def relationships(self, tenant, hierarchy_type, request_info):
        self.tree_calls += 1
        return super().relationships(tenant, hierarchy_type, request_info)

    def confirm_access(self, tenant, hierarchy_type, top_level, request_info):
        self.probes.append((hierarchy_type, top_level))
        if request_info.get("role") == "definitions only":
            raise CrosswalkError(403, "NOT_AUTHORISED", "HCM refused the sign-in")


def make(env=None, source_type=SeedSource):
    settings = load_settings(env or {})
    source = source_type(settings.seed_dir)
    cache = TreeCache(settings.tree_cache_max_trees, settings.tree_cache_seconds)
    return Crosswalk(settings, source, cache), source


def subject(hierarchy_type, code, label=None):
    return {"hierarchyType": hierarchy_type, "code": code, "label": label}


def compare(service, subjects, token="good", **extra):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subjects": subjects}
    return service.compare(CompareRequest(**request, **extra))


PAIR = [subject("HEALTH", "HF_BIRCH", "facility"), subject("LOGISTICS", "HUB_1", "hub")]


def test_a_cached_tree_is_not_served_to_a_caller_hcm_refuses():
    service, source = make(source_type=CheckedSource)
    compare(service, PAIR)
    assert source.tree_calls == 2
    for token in ("stolen", ""):
        with pytest.raises(CrosswalkError) as error:
            compare(service, PAIR, token=token)
        assert error.value.status == 401
    assert source.tree_calls == 2


def test_a_cached_tree_is_not_served_to_a_caller_who_may_only_read_definitions():
    service, source = make(source_type=CheckedSource)
    compare(service, PAIR)
    assert source.probes == []  # the first caller loaded the trees with their own sign-in
    request = CompareRequest(
        tenantId=TENANT,
        RequestInfo={"authToken": "good", "role": "definitions only"},
        subjects=PAIR,
    )
    with pytest.raises(CrosswalkError) as error:
        service.compare(request)
    assert error.value.status == 403
    assert source.probes == [("HEALTH", "COUNTRY")]
    assert source.tree_calls == 2


def test_the_sign_in_is_checked_on_every_request_and_trees_are_loaded_once():
    service, source = make(source_type=CheckedSource)
    for _ in range(3):
        compare(service, PAIR)
    assert (source.definition_calls, source.tree_calls) == (3, 2)
    assert len(source.probes) == 4  # one per tree on each of the two later requests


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

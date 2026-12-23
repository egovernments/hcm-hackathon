import pytest

from app.errors import CrosswalkError
from app.schemas import CompareRequest, FootprintRequest, TranslateRequest
from tests.conftest import TENANT
from tests.test_service import CheckedSource, make

FACILITY = {"hierarchyType": "HEALTH", "code": "HF_ALDER", "label": "facility"}  # V01 V02 V03
SCHEME = {"hierarchyType": "WATER", "code": "SCHEME_A", "label": "scheme"}  # W01 W02


def compare(service, subjects, token="administrator", **extra):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subjects": subjects}
    return service.compare(CompareRequest(**request, **extra))


def footprint(service, subject, **extra):
    return service.footprint(FootprintRequest(tenantId=TENANT, subject=subject, **extra))


def zones(result):
    return {tuple(z["subjects"]): z for z in result["zones"]}


def test_trees_with_no_common_code_are_compared_by_where_their_records_are():
    service, _ = make()
    result = compare(service, [FACILITY, SCHEME])
    assert (result["source"], result["atomKind"], result["weightedBy"]) == (
        "records",
        "H3 cell",
        "records",
    )
    assert (result["comparable"], result["cellResolution"], result["minimumCount"]) == (True, 8, 5)
    assert result["trees"][0]["commonWith"][0]["sharedLeaves"] == 0
    # the scheme's records sit in the cells of V01, V02 and V04; the facility's in V01 V02 V03
    both = zones(result)[("facility", "scheme")]
    assert (both["units"], both["records"]) == (2, {"facility": 40, "scheme": 16})
    assert zones(result)[("facility",)]["units"] == 1
    (row,) = result["matrix"]
    assert (row["sharedUnits"], row["onlyInA"], row["onlyInB"]) == (2, 1, 1)
    assert (row["shareOfAInB"], row["shareOfBInA"]) == (round(40 / 60, 4), round(16 / 21, 4))
    assert (row["sharedRecordsOfA"], row["sharedRecordsOfB"]) == (40, 16)


def test_shared_codes_stay_the_first_choice_and_records_can_be_asked_for():
    service, _ = make()
    hub = {"hierarchyType": "LOGISTICS", "code": "HUB_1", "label": "hub"}  # V01 V02 V04 V07
    assert compare(service, [FACILITY, hub])["source"] == "shared codes"
    by_records = compare(service, [FACILITY, hub], mode="records")
    assert by_records["source"] == "records"
    assert zones(by_records)[("facility", "hub")]["units"] == 2
    assert by_records["subjects"][0]["intendedUnits"] == 3
    refused = compare(service, [FACILITY, SCHEME], mode="shared codes")
    assert refused["comparable"] is False and refused["zones"] == []


def test_a_footprint_by_records_returns_intended_and_observed_side_by_side():
    service, _ = make()
    dove = {"hierarchyType": "HEALTH", "code": "HF_DOVE"}  # V10 has records; V11 none; V12 two
    result = footprint(service, dove, mode="records", includeAtoms=True)
    assert result["intended"] == {
        "source": "shared codes",
        "atomKind": "leaf code",
        "units": 3,
        "atoms": ["V10", "V11", "V12"],
        "atomsTruncated": False,
    }
    assert (result["observed"]["units"], result["observed"]["records"]) == (1, 20)
    assert result["observed"]["atomKind"] == "H3 cell" and len(result["observed"]["atoms"]) == 1
    assert result["intendedNotObserved"] == {
        "atomKind": "leaf code",
        "units": 2,
        "atoms": ["V11", "V12"],
    }
    assert result["observedNotIntended"] is None and "geometry" in result["observedNotIntendedNote"]
    found = {f["kind"]: f["count"] for f in result["findings"]}
    assert found == {"intended, not observed": 2, "cells below minimum": 2}
    assert "observed" not in footprint(service, dove)


def test_no_count_below_the_minimum_is_ever_returned():
    service, _ = make()
    everything = [
        {"hierarchyType": "HEALTH", "code": "NOR", "label": "a"},
        {"hierarchyType": "SCHOOLS", "code": "NOR", "label": "b"},
        {"hierarchyType": "WATER", "code": "WNOR", "label": "c"},
    ]
    result = compare(service, everything, mode="records")
    counts = [n for zone in result["zones"] for n in zone["records"].values()]
    assert counts and min(counts) >= result["minimumCount"]
    kinds = {f["kind"] for f in result["findings"]}
    # four records of one supply area have no usable coordinates: too few to mention
    assert "cells below minimum" in kinds and "records not located" not in kinds


def test_records_mode_is_refused_where_it_is_not_set_up_or_too_large():
    service, _ = make({"RECORDS_MAX_CODES": "4"})
    with pytest.raises(CrosswalkError, match="at most 4 boundary codes") as error:
        compare(service, [FACILITY, SCHEME])
    assert error.value.status == 422
    service.observer = None
    assert compare(service, [FACILITY, SCHEME])["comparable"] is False
    with pytest.raises(CrosswalkError, match="switched off or not set up"):
        compare(service, [FACILITY, SCHEME], mode="records")


def test_records_are_read_only_for_trees_the_caller_may_read():
    service, _ = make(source_type=CheckedSource)
    compare(service, [FACILITY, SCHEME])  # an administrator fills both caches
    with pytest.raises(CrosswalkError) as error:
        compare(service, [FACILITY, SCHEME], token="supervisor")
    assert error.value.status == 401
    assert compare(service, [FACILITY, SCHEME], token="distributor")["source"] == "records"


def test_a_household_search_with_the_callers_sign_in_gates_every_records_read():
    service, source = make(source_type=CheckedSource)
    for _ in range(2):  # the second time everything is cached: the probe still runs
        compare(service, [FACILITY, SCHEME])
    assert source.record_probes == 2
    for request in (
        lambda: compare(service, [FACILITY, SCHEME], token="mapper"),
        lambda: footprint(service, FACILITY, mode="records", RequestInfo={"authToken": "mapper"}),
    ):
        with pytest.raises(CrosswalkError) as error:
            request()
        assert (error.value.status, error.value.code) == (403, "RECORDS_NOT_ALLOWED")
    # the same caller is still served what needs no records
    hub = {"hierarchyType": "LOGISTICS", "code": "HUB_1", "label": "hub"}
    assert compare(service, [FACILITY, hub], token="mapper")["source"] == "shared codes"
    assert source.record_probes == 4


def test_records_mode_is_off_unless_a_setting_turns_it_on():
    service, source = make({"RECORDS_ENABLED": "false"}, source_type=CheckedSource)
    assert compare(service, [FACILITY, SCHEME])["comparable"] is False
    with pytest.raises(CrosswalkError, match="switched off") as error:
        compare(service, [FACILITY, SCHEME], mode="records")
    assert (error.value.status, source.record_probes) == (422, 0)


def test_campaigns_keep_their_dates_when_compared_by_records():
    service, _ = make()
    nets = {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH", "label": "n"}
    result = compare(service, [nets, {**SCHEME, "label": "s"}])
    assert zones(result)[("n", "s")]["overlapDays"] == 31
    assert result["subjects"][0]["activeFrom"] == "2026-03-01"


def test_shares_weighted_by_households_count_households_only():
    service, _ = make()
    hub = {"hierarchyType": "LOGISTICS", "code": "HUB_1", "label": "hub"}  # V01 V02 V04 V07
    everything = compare(service, [FACILITY, hub], mode="records")
    homes = compare(service, [FACILITY, hub], mode="records", recordsKind="households")
    assert (everything["weightedBy"], everything["recordsKind"]) == ("records", "all")
    assert (homes["weightedBy"], homes["recordsKind"]) == ("households", "households")
    assert zones(everything)[("facility", "hub")]["records"] == {"facility": 40, "hub": 40}
    assert zones(homes)[("facility", "hub")]["records"] == {"facility": 12, "hub": 12}
    assert homes["matrix"][0]["shareOfAInB"] == round(12 / 18, 4)
    with pytest.raises(ValueError):
        CompareRequest(tenantId=TENANT, subjects=[FACILITY, hub], recordsKind="people")


def translate(service, subject, hierarchy_type, level, token="administrator", **extra):
    request = TranslateRequest(
        tenantId=TENANT,
        RequestInfo={"authToken": token},
        subject=subject,
        target={"hierarchyType": hierarchy_type, "boundaryType": level},
        **extra,
    )
    return service.translate(request)


def test_a_facility_is_restated_in_the_units_of_a_tree_that_shares_no_code():
    service, _ = make()
    result = translate(service, FACILITY, "WATER", "WATER_SCHEME")
    assert (result["source"], result["comparable"]) == ("records", True)
    assert (result["targetCodesLookedThrough"], result["targetCodesSharingCells"]) == (3, 2)
    (scheme,) = result["units"]  # SCHEME_B has records, but none in the facility's cells
    assert scheme == {
        "code": "SCHEME_A",
        "boundaryType": "WATER_SCHEME",
        "sharedUnits": 2,
        "unitSize": 3,
        "shareOfSubjectInUnit": round(40 / 60, 4),
        "shareOfUnitInSubject": round(16 / 21, 4),
        "records": {"subject": 40, "unit": 16},
    }
    assert (result["subjectUnits"], result["subjectUnitsInNoTargetUnit"]) == (3, 1)


def test_translating_by_records_is_gated_and_checked_like_the_other_calls():
    service, _ = make(source_type=CheckedSource)
    with pytest.raises(CrosswalkError) as error:
        translate(service, FACILITY, "WATER", "WATER_SCHEME", token="mapper")
    assert error.value.status == 403
    with pytest.raises(CrosswalkError, match="no boundaries of type VILLAGE"):
        translate(service, FACILITY, "WATER", "VILLAGE")
    by_code = translate(service, FACILITY, "LOGISTICS", "DISTRIBUTION_HUB")
    assert by_code["source"] == "shared codes"
    off, _ = make({"RECORDS_ENABLED": "false"})
    assert translate(off, FACILITY, "WATER", "WATER_SCHEME")["comparable"] is False

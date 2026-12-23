import pytest

from app.errors import CrosswalkError
from app.records import SeedRecords, observed_from_tasks
from app.schemas import CompareRequest, FootprintRequest, TranslateRequest
from app.subjects import campaign_footprint
from tests.conftest import TENANT
from tests.test_service import CheckedSource, make
from tests.test_tree import load

NETS = {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH", "label": "nets"}
SIGN_IN = {"authToken": "administrator"}


def footprint(service, subject, token="administrator", **extra):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subject": subject}
    return service.footprint(
        FootprintRequest(**request, mode="records", recordsKind="tasks", includeAtoms=True, **extra)
    )


def found(result):
    return {finding["kind"]: finding["count"] for finding in result["findings"]}


def test_a_campaign_is_placed_by_its_own_tasks():
    service, _ = make()
    result = footprint(service, NETS)
    assert (result["source"], result["weightedBy"], result["recordsKind"]) == (
        "project tasks",
        "tasks",
        "tasks",
    )
    assert result["countsAre"] == "rounded down to a multiple of 5"
    # tasks: V01 12, V02 8, V04 9, V05 7, and V07 6 filed by the Birch project; each is shown
    # rounded down to a multiple of five: 10 + 5 + 5 + 5 + 5
    assert (result["observed"]["units"], result["observed"]["records"]) == (5, 30)
    assert result["intended"]["units"] == 9
    assert result["intendedNotObserved"]["atoms"] == ["V03", "V06", "V08", "V09"]
    assert found(result)["cells below minimum"] == 2  # V03 has 3 tasks, V08 has 2


def test_tasks_filed_outside_their_own_projects_boundary_are_observed_not_intended():
    service, _ = make()
    result = footprint(service, NETS)
    # V07 belongs to the Cedar facility; six tasks there were filed by the Birch project
    assert result["observedNotIntended"] == {
        "atomKind": "leaf code",
        "units": 1,
        "records": 5,
        "atoms": ["V07"],
    }
    assert found(result)["observed, not intended"] == 1
    assert "observedNotIntendedNote" not in result
    birch = footprint(service, {"kind": "project", "projectId": "bn-birch"})
    assert birch["observedNotIntended"]["atoms"] == ["V07"]
    alder = footprint(service, {"kind": "project", "projectId": "bn-alder"})
    assert alder["observedNotIntended"] == {
        "atomKind": "leaf code",
        "units": 0,
        "records": 0,
        "atoms": [],
    }


def test_the_date_window_filters_tasks_by_the_day_they_were_done():
    service, _ = make()
    early = footprint(service, NETS, window={"from": "2026-03-01", "to": "2026-03-12"})
    assert (early["observed"]["units"], early["observed"]["records"]) == (3, 20)  # V01 V02 V04
    assert early["observedNotIntended"]["units"] == 0
    late = footprint(service, NETS, window={"from": "2026-03-26"})
    assert (late["observed"]["units"], late["observedNotIntended"]["atoms"]) == (1, ["V07"])
    one_day = footprint(service, NETS, window={"from": "2026-03-12", "to": "2026-03-12"})
    assert one_day["observed"]["records"] == 5  # nine tasks that day, shown as five


def test_tasks_on_a_project_above_the_childless_ones_are_still_read():
    """On real data tasks sit one level above the lowest projects. Here the district project
    has children, and a task filed on it must count for the campaign."""
    service, _ = make()
    rows = [("bn-east", "V06", 2.0, 2.0, 11)]
    service.observer._source.task_bins = lambda tenant, ids, span: rows if "bn-east" in ids else []
    result = footprint(service, NETS)
    assert (result["observed"]["records"], result["observedNotIntended"]["units"]) == (10, 0)
    assert "V06" not in result["intendedNotObserved"]["atoms"]


def test_no_task_count_below_the_minimum_is_returned():
    service, _ = make({"RECORDS_MIN_COUNT": "7"})
    result = footprint(service, NETS)
    assert result["observed"]["records"] == 7 * 4  # V01 V02 V04 V05; V07's six are too few
    assert result["observedNotIntended"] == {
        "atomKind": "leaf code",
        "units": 0,
        "records": 0,
        "atoms": [],
    }


def test_two_campaigns_are_compared_by_their_own_tasks_within_a_window():
    service, _ = make()
    smc = {
        "kind": "campaign",
        "rootProjectId": "smc-root",
        "hierarchyType": "LOGISTICS",
        "label": "smc",
    }
    request = CompareRequest(
        tenantId=TENANT,
        RequestInfo=SIGN_IN,
        subjects=[NETS, smc],
        mode="records",
        recordsKind="tasks",
        window={"from": "2026-03-01", "to": "2026-03-31"},
    )
    result = service.compare(request)
    zones = {tuple(zone["subjects"]): zone for zone in result["zones"]}
    # both have tasks shown in the cells of V01 and V04
    assert zones[("nets", "smc")]["records"] == {"nets": 15, "smc": 10}
    assert (result["source"], result["weightedBy"]) == ("project tasks", "tasks")
    assert result["matrix"][0]["shareOfBInA"] == 1.0


def test_a_campaign_is_restated_in_another_trees_units_by_its_tasks():
    service, _ = make()
    request = TranslateRequest(
        tenantId=TENANT,
        RequestInfo=SIGN_IN,
        subject=NETS,
        target={"hierarchyType": "WATER", "boundaryType": "WATER_SCHEME"},
        mode="records",
        recordsKind="tasks",
    )
    result = service.translate(request)
    shares = {row["code"]: row["shareOfSubjectInUnit"] for row in result["units"]}
    # shown tasks: V01 10 (scheme A only), V02 5 (A 7 and B 14), V04 5 (A only); V05, V07 unplaced
    assert shares["SCHEME_A"] == round((10 + 5 / 3 + 5) / 30, 4)
    assert shares["SCHEME_B"] == round((10 / 3) / 30, 4)
    assert result["unplaced"]["records"] == 10


def test_tasks_need_a_project_or_campaign_and_pass_the_same_gate():
    service, source = make(source_type=CheckedSource)
    with pytest.raises(CrosswalkError, match="tasks belong to projects") as error:
        footprint(service, {"hierarchyType": "HEALTH", "code": "HF_BIRCH"})
    assert error.value.status == 422
    with pytest.raises(CrosswalkError) as error:
        footprint(service, NETS, token="mapper")
    assert (error.value.status, error.value.code) == (403, "RECORDS_NOT_ALLOWED")
    off, _ = make({"RECORDS_ENABLED": "false"})
    with pytest.raises(CrosswalkError, match="switched off"):
        footprint(off, NETS)


DAY = 86_400_000
MARCH_1 = 20513 * DAY  # 2026-03-01 in epoch milliseconds


def shown(seed, settings, project_ids, span=(None, None), minimum=5):
    """Released tasks per cell, and per code outside its project, for a set of projects."""
    tree = load(seed, "HEALTH")
    projects = seed.projects(TENANT, project_ids, False, {})
    intended = campaign_footprint(tree, projects, None, "some", "request")
    rows = SeedRecords(settings.seed_dir).task_bins(TENANT, project_ids, span)
    observed, _, outside = observed_from_tasks(intended, tree, rows, 8, minimum)
    return observed.weights, outside


def differences(first, second):
    return {abs(first.get(key, 0) - second.get(key, 0)) for key in first.keys() | second.keys()}


def test_two_windows_a_day_apart_cannot_be_subtracted_to_show_a_few_tasks(seed, settings):
    """Two tasks were filed in V01 the day after ten were. Unrounded, the two answers would
    differ by exactly those two."""
    every = ["bn-alder", "bn-birch", "bn-cedar", "smc-hub1", "smc-hub2"]
    seen = set()
    for day in range(31):
        until = MARCH_1 + (day + 1) * DAY - 1
        today = shown(seed, settings, every, (None, until))
        tomorrow = shown(seed, settings, every, (None, until + DAY))
        seen |= differences(today[0], tomorrow[0]) | differences(today[1], tomorrow[1])
    assert seen - {0} and all(difference % 5 == 0 for difference in seen)
    through_5th = shown(seed, settings, ["bn-alder"], (None, MARCH_1 + 5 * DAY - 1))[0]
    through_6th = shown(seed, settings, ["bn-alder"], (None, MARCH_1 + 6 * DAY - 1))[0]
    assert list(through_5th.values()) == list(through_6th.values()) == [10]


def test_two_overlapping_sets_of_projects_cannot_be_subtracted_either(seed, settings):
    """Hub 2's project has three tasks in V03, where the Alder project also has three."""
    sets = [
        ["bn-alder"],
        ["bn-alder", "smc-hub2"],
        ["bn-alder", "smc-hub1"],
        ["bn-alder", "smc-hub1", "smc-hub2"],
        ["bn-alder", "bn-birch"],
        ["bn-birch", "smc-hub1"],
    ]
    answers = [shown(seed, settings, ids) for ids in sets]
    for first in answers:
        for second in answers:
            for difference in differences(first[0], second[0]) | differences(first[1], second[1]):
                assert difference % 5 == 0


def test_rounding_follows_the_minimum_setting(seed, settings):
    cells, outside = shown(seed, settings, ["bn-alder", "bn-birch"], minimum=4)
    assert sorted(cells.values()) == [4, 4, 8, 8, 12] and outside == {"V07": 4}

"""What differs between campaign types in the records: later doses, codes without levels, and limits without a share. Made-up data only."""
import pytest
from conftest import DAY, FAC
from test_facts import MS, source  # noqa: F401

from engine import brief, facts, ruleset

SMC = {**ruleset.from_file("mdms/rules/mr-dn-default.json"), "campaignNumber": "camp-3", "campaignType": "SMC", "startDate": "2026-02-12", "plannedDays": 4, "previousRounds": []}


def later_doses(server):
    """The doses for day 2 and 3 of the 7 children of camp-3, saved in the same minute as dose 1."""
    server.insert("project_task_entity", [{"tenant_id": "kb", "project_type": "SMC", "campaign_number": "camp-3", "project_id": "p-camp-3", "task_id": f"later-{i}-{n}", "boundary_code": FAC + "_1", "last_modified_time": 1,
                                           "created_by": "w-camp-3", "administration_status": "DELIVERED", "delivery_comments": "", "project_beneficiary_client_reference_id": f"camp-3-c{i}",
                                           "created_time": MS(DAY + "T10:00:00"), "synced_time_stamp": DAY + " 06:00:00", "task_dates": DAY} for i in range(7) for n in (2, 3)])


def test_later_doses_are_not_visits(source, server):  # noqa: F811
    later_doses(server)
    f = facts.load(source, SMC, DAY)
    w = f["worker_day"][0]
    assert (w["visits"], w["given"], w["burst_records"], f["area_day"][0]["visits"], f["facility_day"][0]["repeats"]) == (7, 7, 7, 7, 0)


def test_without_the_list_of_later_doses_every_record_is_a_visit(source, server):  # noqa: F811
    later_doses(server)
    status = {k: v for k, v in SMC["status"].items() if k != "laterDoses"}
    assert facts.load(source, {**SMC, "status": status}, DAY)["worker_day"][0]["visits"] == 7 * 3


@pytest.mark.parametrize("facility, community, outside", [("Xy12ab", "Zw34cd", 0), ("IN_X_1_1_9", "IN_X_1_1_9_4", 0), ("IN_X_1_1_9", FAC + "_1", 7)])
def test_outside_the_area_is_judged_only_when_codes_have_levels(source, server, facility, community, outside):  # noqa: F811
    for table, code in (("project_entity", facility), ("project_task_entity", community)):
        server.command(f"ALTER TABLE {table} UPDATE boundary_code = '{code}' WHERE campaign_number = 'camp-3' SETTINGS mutations_sync = 1")
    assert facts.load(source, SMC, DAY)["worker_day"][0]["outside"] == outside


def test_a_limit_without_a_share_does_not_show_zero_percent():
    assert brief.limit("REFUSALS_TODAY", {"min_count": 2, "min_rate": 0}) == "from 2"
    assert brief.limit("REFUSALS_TODAY", {"min_count": 2, "min_rate": 0.1}) == "from 2, and from 10%"

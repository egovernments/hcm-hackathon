"""The queries on the campaign data, on made-up tables in a real ClickHouse engine: three campaigns work in the same facility on the same days."""
import threading
from datetime import datetime

import pytest
from conftest import DAY, FAC, RULES

from engine import facts

TABLES = {
    "project_entity": "project_id String, boundary_code String, tenant_id String, overall_target UInt32, target_type String, start_date Int64, project_type String, campaign_number String",
    "project_task_entity": "task_id String, boundary_code String, last_modified_time Int64, created_by String, user_name LowCardinality(String), project_id String, administration_status String, delivery_comments String, "
                           "project_beneficiary_client_reference_id String, created_time Int64, synced_time_stamp DateTime('UTC'), tenant_id String, task_dates Date, project_type String, campaign_number String",
    "project_beneficiary_entity": "client_reference_id String, beneficiary_client_reference_id String, project_id String, tenant_id String, is_deleted Bool, date_of_registration Int64, synced_time_stamp DateTime('UTC'), "
                                  "project_type String, campaign_number String",
    "household_member_entity": "individual_client_reference_id String, date_of_birth Int64, last_modified_time Int64, boundary_code String, tenant_id String, synced_time_stamp DateTime('UTC')",
    "stock_entity": "id String, project_id String, product_name String, event_type String, physical_count Float64, additional_fields String, tenant_id String, task_dates Date, synced_time_stamp DateTime('UTC'), "
                    "project_type String, campaign_number String",
    "stock_reconciliation_entity": "project_id String, facility_id String, product_name String, physical_count Float64, calculated_count Float64, last_modified_time Int64, product_variant_id String, tenant_id String, "
                                   "task_dates Date, is_deleted Bool, synced_time_stamp DateTime('UTC'), project_type String, campaign_number String",
    "boundary_hierarchy_localization_dim": "code String, value String, tenant_id String, module String"}
LOGIN = {"camp-1": "team_01", "camp-2": "6|aGVsbG8=", "camp-3": ""}      # readable, encrypted by the source, missing
SHOWN = {"camp-1": {"w-camp-1": "team_01"}, "camp-2": {"w-camp-2": "TM-5F33CDD2"}, "camp-3": {}}      # TM-: the code the Superset dashboards make from the same login
MS = lambda text: int(datetime.fromisoformat(text + "+05:30").timestamp() * 1000)


@pytest.fixture
def source(server):
    """camp-1 (AZT, 3 children), camp-2 (AZT, 5 children) and camp-3 (SMC, 7 children)."""
    lock = threading.Lock()

    class OneAtATime:                       # chdb takes one query at a time
        def query(self, q):
            with lock:
                return server.query(q)
    for name, cols in TABLES.items():
        server.command(f"CREATE TABLE {name} ({cols}) ENGINE = Memory")
    for camp, kind, n in (("camp-1", "AZT", 3), ("camp-2", "AZT", 5), ("camp-3", "SMC", 7)):
        own = {"tenant_id": "kb", "project_type": kind, "campaign_number": camp, "project_id": "p-" + camp}
        server.insert("project_entity", [{**own, "boundary_code": FAC, "overall_target": n * 100, "target_type": "INDIVIDUAL", "start_date": MS("2026-02-12T00:00:00")}])
        server.insert("project_task_entity", [{**own, "task_id": f"{camp}-{i}", "boundary_code": FAC + "_1", "last_modified_time": 1, "created_by": "w-" + camp, "user_name": LOGIN[camp], "administration_status": "ADMINISTRATION_SUCCESS",
                                               "delivery_comments": "", "project_beneficiary_client_reference_id": f"{camp}-c{i}", "created_time": MS(DAY + "T10:00:00"), "synced_time_stamp": DAY + " 06:00:00", "task_dates": DAY}
                                              for i in range(n) for _ in range(2)])                                    # the source holds each task twice
        server.insert("project_beneficiary_entity", [{**own, "client_reference_id": f"{camp}-c{i}", "beneficiary_client_reference_id": f"{camp}-h{i}", "is_deleted": False, "date_of_registration": MS(DAY + "T09:00:00"),
                                                      "synced_time_stamp": DAY + " 06:00:00"} for i in range(n + 2)])     # two children have no dose
        server.insert("household_member_entity", [{"individual_client_reference_id": f"{camp}-h{i}", "date_of_birth": MS("2024-02-01T00:00:00"), "last_modified_time": 1, "boundary_code": FAC + "_1", "tenant_id": "kb",
                                                   "synced_time_stamp": DAY + " 06:00:00"} for i in range(n + 2)])
        server.insert("stock_entity", [{**own, "id": "s-" + camp, "product_name": "AZT", "event_type": "RECEIVED", "physical_count": n, "additional_fields": "{}", "task_dates": DAY, "synced_time_stamp": DAY + " 06:00:00"}])
        server.insert("stock_reconciliation_entity", [{**own, "facility_id": "f", "product_name": "AZT", "physical_count": n, "calculated_count": n, "last_modified_time": 1, "product_variant_id": "v", "task_dates": DAY,
                                                       "is_deleted": False, "synced_time_stamp": DAY + " 06:00:00"}])
    server.insert("boundary_hierarchy_localization_dim", [{"code": FAC, "value": "Old Town", "tenant_id": "kb", "module": "hcm-boundary-admin"}])
    yield OneAtATime()
    for name in TABLES:
        server.command(f"DROP TABLE {name}")


def numbers(f):
    given = lambda rows: sum(r["given"] for r in rows)
    return {"projects": len(f["projects"]), "target": f["targets"][0]["target"], "facility": given(f["facility_day"]), "area": given(f["area_day"]), "total": given(f["area_total"]), "workers": len(f["worker_day"]),
            "registered": sum(r["registered"] for r in f["missed"]), "missed": sum(r["missed"] for r in f["missed"]), "stock": sum(r["moved"] for r in f["stock"]), "counted": sum(r["counted"] for r in f["stock_count"])}


@pytest.mark.parametrize("campaign, kind, n", [("camp-1", "AZT", 3), ("camp-2", "AZT", 5), ("camp-3", "SMC", 7)])
def test_each_campaign_sees_only_its_own_records(source, campaign, kind, n):
    f = facts.load(source, {**RULES, "campaignNumber": campaign, "campaignType": kind}, DAY)
    assert numbers(f) == {"projects": 1, "target": n * 100, "facility": n, "area": n, "total": n, "workers": 1, "registered": n + 2, "missed": 2, "stock": n, "counted": n}
    assert {t["worker"]: t["login"] for t in f["teams"]} == SHOWN[campaign]
    assert f["places"] == [{"code": FAC, "name": "Old Town"}]


def test_a_number_that_the_data_does_not_have_means_all_of_that_type(source):
    f = facts.load(source, {**RULES, "campaignNumber": "state-round"}, DAY)
    assert numbers(f)["projects"] == 2 and numbers(f)["area"] == 3 + 5


def test_the_evening_run_sees_only_records_that_had_arrived(source):
    early = facts.load(source, RULES | {"campaignNumber": "camp-1"}, DAY, DAY + " 11:00:00")
    late = facts.load(source, RULES | {"campaignNumber": "camp-1"}, DAY, DAY + " 12:00:00")
    assert early["partial"] and early["area_day"] == [] and sum(r["given"] for r in late["area_day"]) == 3 and late["team_sync"][0]["last_sync"] == DAY

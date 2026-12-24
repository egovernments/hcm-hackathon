"""The planner need not type who answers: HCM's staff or the last plan says it (docs/database.md, Ch 14.4)."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from demo_staff import add_demo_staff
from fastapi.testclient import TestClient
from load_hcm_tables import Files, LoadError, Tenant, load
from sqlalchemy import Connection, text
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.hcm.tables import HcmTables, StaffMember
from app.adapters.storage import LocalFileStore
from app.api.main import create_app
from app.core.config import get_settings
from tests.api import change_log
from tests.collecting import Collecting
from tests.conftest import FIXTURES

AMINA, BRUNO, CLARA = "Amina Demo", "Bruno Demo", "Clara Demo"
WORKER, SUPERVISOR = "HEALTH_FACILITY_WORKER", "TEAM_SUPERVISOR"


@pytest.fixture
def connection(session_factory: sessionmaker[Session]) -> Connection:
    """The one connection of this test: what is changed here, the app can read."""
    connection = session_factory.kw["bind"]
    assert isinstance(connection, Connection)
    return connection


@pytest.fixture
def tenant() -> Tenant:
    settings = get_settings()
    return Tenant(settings.hcm_tenant_id, settings.hcm_hierarchy_type, settings.hcm_locale)


@pytest.fixture
def hcm(connection: Connection, tenant: Tenant, session_factory: sessionmaker[Session]) -> HcmTables:
    """HA Alpha has Amina, HA Beta has Bruno."""
    load(connection, tenant, Files(FIXTURES / "boundaries.json"))
    assert add_demo_staff(connection, tenant) == 2
    return HcmTables(session_factory, get_settings())


@pytest.fixture
def with_hcm(
    hcm: HcmTables,
    session_factory: sessionmaker[Session],
    boundaries: StaticBoundarySource,
    file_store: LocalFileStore,
    link_secret: None,
) -> Iterator[TestClient]:
    app = create_app(session_factory, boundaries, file_store, hcm=hcm)
    with TestClient(app) as client:
        yield client


def second_person(connection: Connection, name: str = CLARA) -> None:
    """Somebody else works in HA Alpha as well."""
    for statement in (
        "INSERT INTO hcm.eg_hrms_employee (id, uuid, code, active, tenantid, createdby, createddate) "
        "SELECT 9, 'user-9', 'DEMO_9', true, tenantid, 'test', 0 FROM hcm.eg_hrms_employee WHERE id = 1",
        "INSERT INTO hcm.eg_hrms_jurisdiction SELECT 'j-9', 'user-9', hierarchy, boundarytype, boundary, "
        "tenantid, 'test', 0, true FROM hcm.eg_hrms_jurisdiction WHERE boundary = 'TST_HA_A'",
        "INSERT INTO hcm.eg_user SELECT 9, 'user-9', :name, true, tenantid FROM hcm.eg_user WHERE id = 1",
        "INSERT INTO hcm.eg_userrole_v1 SELECT 'TEAM_SUPERVISOR', role_tenantid, 9, user_tenantid "
        "FROM hcm.eg_userrole_v1 WHERE user_id = 1",
    ):
        connection.execute(text(statement), {"name": name} if ":name" in statement else {})


# ---------------------------------------------------------------- HCM's staff
def test_a_new_plan_has_the_people_of_hcm(with_hcm: TestClient) -> None:
    plan = Collecting.start(with_hcm)
    assert plan.people() == {"HA Alpha": (AMINA, "hcm"), "HA Beta": (BRUNO, "hcm")}
    assert plan.states() == {"HA Alpha": "no_link_yet", "HA Beta": "no_link_yet"}
    [_, filled] = change_log(with_hcm, plan.plan_id)
    assert (filled["command"], filled["after"]) == ("fill_people", "2 people")
    assert "Demo" not in str(filled)  # never a name


def test_two_people_for_one_area_are_a_choice(with_hcm: TestClient, connection: Connection) -> None:
    second_person(connection)
    plan = Collecting.start(with_hcm)
    assert plan.people() == {"HA Alpha": (None, None), "HA Beta": (BRUNO, "hcm")}
    assert plan.candidates()["TST_HA_A"] == [(AMINA, "hcm", [WORKER]), (CLARA, "hcm", [SUPERVISOR])]
    chosen = plan.area("HA Alpha", "PUT", body={"hcm_user_id": "user-9"}).json()
    assert (chosen["person_name"], chosen["person_source"]) == (CLARA, "hcm")


def test_two_people_with_one_name_are_two_people(with_hcm: TestClient, connection: Connection) -> None:
    second_person(connection, AMINA)
    plan = Collecting.start(with_hcm)
    [first, second] = plan.call("GET", "collection/candidates").json()[0]["people"]
    for person, number in ((first, 1), (first, 1), (second, 2)):
        plan.area("HA Alpha", "PUT", body={"hcm_user_id": person["hcm_user_id"]})
        link = connection.execute(
            text("SELECT link_number FROM collection_area WHERE boundary_code = 'TST_HA_A'")
        ).scalar_one()
        assert link == number  # another person, another link


@pytest.mark.parametrize("body", [{"hcm_user_id": "somebody"}, {"hcm_user_id": "x", "person_name": "Y"}])
def test_only_somebody_hcm_knows_there_is_from_hcm(with_hcm: TestClient, body: dict[str, str]) -> None:
    plan = Collecting.start(with_hcm)
    assert plan.area("HA Alpha", "PUT", body=body).status_code == 422
    assert plan.people()["HA Alpha"] == (AMINA, "hcm")


def test_the_planner_has_the_last_word(with_hcm: TestClient) -> None:
    plan = Collecting.start(with_hcm)
    plan.assign("HA Alpha", "Test Person")
    plan.assign("HA Beta", None)
    assert plan.people() == {"HA Alpha": ("Test Person", "planner"), "HA Beta": (None, None)}
    plan.done("POST", "collection/people/fill")  # only when the planner asks, and only where nobody is
    assert plan.people() == {"HA Alpha": ("Test Person", "planner"), "HA Beta": (BRUNO, "hcm")}


def test_who_said_not_mine_is_not_offered_again(with_hcm: TestClient) -> None:
    plan = Collecting.start(with_hcm)
    plan._ok(plan.put_form())
    plan.done("POST", "form/finish")
    plan.done("PUT", "collection", {"deadline": "2999-01-01"})
    plan.field("HA Alpha").not_mine()
    assert "TST_HA_A" not in plan.candidates() and "TST_HA_B" in plan.candidates()
    plan.done("POST", "collection/people/fill")
    assert plan.states()["HA Alpha"] == "nobody"


# ---------------------------------------------------------------- what is not used
@pytest.mark.parametrize(
    "change",
    [
        "UPDATE hcm.eg_user SET active = false WHERE id = 1",
        "UPDATE hcm.eg_hrms_employee SET active = false WHERE id = 1",
        "UPDATE hcm.eg_hrms_jurisdiction SET isactive = false WHERE boundary = 'TST_HA_A'",
        "UPDATE hcm.eg_hrms_jurisdiction SET tenantid = 'other' WHERE boundary = 'TST_HA_A'",
        "UPDATE hcm.eg_user SET name = '123456|bm90IGEgbmFtZQ==' WHERE id = 1",  # encrypted
        "UPDATE hcm.eg_user SET name = 'Amina +235 66 12 34 56' WHERE id = 1",
    ],
)
def test_people_who_left_or_can_not_be_read_are_left_out(
    with_hcm: TestClient, connection: Connection, change: str
) -> None:
    connection.execute(text(change))
    assert Collecting.start(with_hcm).people() == {"HA Alpha": (None, None), "HA Beta": (BRUNO, "hcm")}


def test_hcm_without_staff_tables_is_fine(with_hcm: TestClient, connection: Connection) -> None:
    connection.execute(text("DROP TABLE hcm.eg_userrole_v1"))
    plan = Collecting.start(with_hcm)
    assert plan.people() == {"HA Alpha": (None, None), "HA Beta": (None, None)}
    assert plan.candidates() == {}


def test_staff_needs_the_right_to_the_columns_it_reads(hcm: HcmTables, connection: Connection) -> None:
    """The recommended rights of SECURITY.md: single columns, so never the passwords."""
    [member] = hcm.staff(["TST_HA_A"])
    assert member == StaffMember(member.user_id, AMINA, (WORKER,), "TST_HA_A")
    connection.execute(text("CREATE ROLE mp_reader_of_the_tests"))
    connection.execute(text("GRANT USAGE ON SCHEMA hcm TO mp_reader_of_the_tests"))
    connection.execute(text("SET LOCAL ROLE mp_reader_of_the_tests"))
    assert hcm.staff(["TST_HA_A"]) == []
    connection.execute(text("RESET ROLE"))
    for table, columns in {
        "eg_hrms_jurisdiction": "employeeid, boundary, tenantid, isactive",
        "eg_hrms_employee": "uuid, active",
        "eg_user": "id, uuid, name, active, tenantid",
        "eg_userrole_v1": "user_id, user_tenantid, role_code",
    }.items():
        connection.execute(text(f"GRANT SELECT ({columns}) ON hcm.{table} TO mp_reader_of_the_tests"))
    connection.execute(text("SET LOCAL ROLE mp_reader_of_the_tests"))
    assert hcm.staff(["TST_HA_A"]) == [member]
    connection.execute(text("RESET ROLE"))


# ---------------------------------------------------------------- the last plan
def test_without_hcm_the_last_plan_knows_the_people(collecting: Collecting, connection: Connection) -> None:
    collecting.assign("HA Alpha", "First Person")
    # A test is one transaction, so without this both plans were made at the same moment.
    connection.execute(text("UPDATE collection_area SET created_at = created_at - interval '1 day'"))
    second = Collecting.start(collecting.client)
    assert second.people() == {"HA Alpha": ("First Person", "last_plan"), "HA Beta": (None, None)}
    second.assign("HA Alpha", "Second Person")
    third = Collecting.start(collecting.client)
    assert third.people()["HA Alpha"] == ("Second Person", "last_plan")
    assert collecting.people()["HA Alpha"] == ("First Person", "planner")


def test_hcm_knows_better_than_the_last_plan(with_hcm: TestClient, connection: Connection) -> None:
    Collecting.start(with_hcm).assign("HA Beta", "Test Person")
    assert Collecting.start(with_hcm).people()["HA Beta"] == (BRUNO, "hcm")
    # Amina has left HCM, so the last plan does not bring her back; the person typed there is still known.
    connection.execute(text("UPDATE hcm.eg_user SET active = false"))
    assert Collecting.start(with_hcm).people() == {
        "HA Alpha": (None, None),
        "HA Beta": ("Test Person", "last_plan"),
    }


# ---------------------------------------------------------------- the demo
def test_demo_staff_never_goes_into_a_real_hcm(
    connection: Connection, tenant: Tenant, hcm: HcmTables
) -> None:
    before = hcm.staff(["TST_HA_A", "TST_HA_B"])
    # A health area without villages does not make its district one.
    connection.execute(
        text(
            "INSERT INTO hcm.boundary_relationship (id, tenantid, code, hierarchytype, boundarytype, parent, "
            "ancestralmaterializedpath, createdtime, createdby) SELECT 'empty', tenantid, 'TST_HA_C', "
            "hierarchytype, boundarytype, parent, ancestralmaterializedpath, createdtime, createdby "
            "FROM hcm.boundary_relationship WHERE code = 'TST_HA_A'"
        )
    )
    assert add_demo_staff(connection, tenant) == 2
    assert hcm.staff(["TST_HA_A", "TST_HA_B"]) == before  # the same people again
    connection.execute(text("COMMENT ON SCHEMA hcm IS NULL"))
    with pytest.raises(LoadError, match="left alone"):
        add_demo_staff(connection, tenant)

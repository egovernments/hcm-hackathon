"""The app reads HCM's own tables: boundaries, area search, and a build that takes the rest by itself."""

from __future__ import annotations

import csv
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from invented_points import households
from load_hcm_tables import Files, Tenant, load
from sqlalchemy import Connection, text
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.hcm.tables import HcmTables, RegisteredHousehold
from app.adapters.llm.fake import FakeLLM
from app.adapters.storage import LocalFileStore
from app.api.main import create_app
from app.core.config import ConfigurationError, get_settings
from app.services.outside_data.from_hcm import HOUSEHOLDS_LABEL, OUTLINES_LABEL, last_campaign
from app.services.outside_data.households import UNREADABLE
from tests.api import ME
from tests.collecting import Collecting
from tests.conftest import FIXTURES
from tests.plans import Plan
from tests.shapes import squares

VILLAGES = [f"TST_{area}_V{n}" for area in "AB" for n in (1, 2, 3)]


@pytest.fixture
def connection(session_factory: sessionmaker[Session], monkeypatch: pytest.MonkeyPatch) -> Connection:
    """The one connection of this test: what is loaded here, the app can read."""
    monkeypatch.setattr(get_settings(), "hcm_boundary_file", None)
    connection = session_factory.kw["bind"]
    assert isinstance(connection, Connection)
    return connection


@pytest.fixture
def story_files(tmp_path: Path) -> Files:
    """HCM knows the households of the story's last campaign and its outlines."""
    path = tmp_path / "households.csv"
    with path.open("w", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["household_id", "village_code", "lat", "lon", "members"])
        for n, r in enumerate(csv.DictReader(households().decode().splitlines())):
            writer.writerow([f"H{n:05}", r["boundary_code"], r["latitude"], r["longitude"], r["people"]])
    return Files(
        FIXTURES / "boundaries.json",
        outlines=FIXTURES / "shapes.geojson",
        households=path,
        registered_on=date(2025, 6, 1),
    )


def tenant(**other: str) -> Tenant:
    settings = get_settings()
    return Tenant(
        other.get("tenant", settings.hcm_tenant_id), settings.hcm_hierarchy_type, settings.hcm_locale
    )


@pytest.fixture
def hcm(connection: Connection, story_files: Files, session_factory: sessionmaker[Session]) -> HcmTables:
    load(connection, tenant(), story_files)
    return HcmTables(session_factory, get_settings())


@pytest.fixture
def app_client(
    hcm: HcmTables,
    session_factory: sessionmaker[Session],
    file_store: LocalFileStore,
    fake_llm: FakeLLM,
) -> Iterator[TestClient]:
    """The app as it starts on a server: nothing says where the boundaries are."""
    app = create_app(session_factory, file_store=file_store, llm=fake_llm)
    with TestClient(app) as client:
        app.state.population_grid = app.state.roofs = None
        yield client


@pytest.fixture
def plan(app_client: TestClient) -> Plan:
    templates = app_client.get("/campaign-templates").json()
    [template] = [t for t in templates if t["code"] == "llin_mass_campaign"]
    body = {"name": "LLIN 2026", "campaign_template_id": template["id"], "boundary_code": "TST_DIST"}
    response = app_client.post("/microplans", json=body, headers=ME)
    assert response.status_code == 201, response.text
    return Plan(app_client, response.json()["id"]).story()


# ---------------------------------------------------------------- boundaries
def test_the_tables_say_the_same_as_the_file(hcm: HcmTables, boundaries: StaticBoundarySource) -> None:
    def everything(source: Any, code: str) -> dict[str, Any]:
        return {n.code: n for n in source.descendants(code)}

    for code in ("TST_DIST", "TST_HA_A", "TST_A_V1"):
        assert everything(hcm, code) == everything(boundaries, code)
    assert hcm.descendants("NOWHERE") == []
    assert hcm.node("TST_A_V3") == boundaries.node("TST_A_V3")
    assert hcm.node("NOWHERE") is None
    assert hcm.levels() == boundaries.levels() == ["District", "HealthArea", "Village"]


def test_the_schema_is_a_setting(
    hcm: HcmTables,
    connection: Connection,
    session_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A server can have the tables of each state in a schema of its own."""
    expected = hcm.descendants("TST_DIST")
    connection.execute(text("ALTER SCHEMA hcm RENAME TO one_state"))
    monkeypatch.setattr(get_settings(), "hcm_schema", "one_state")
    state = HcmTables(session_factory, get_settings())
    state.check()
    assert state.descendants("TST_DIST") == expected
    assert len(state.households(VILLAGES, limit=9)) == 9
    assert connection.scalar(text("SHOW search_path")) != "one_state"  # only for HCM's own queries


def test_parents_come_before_children(hcm: HcmTables) -> None:
    seen: set[str | None] = {None}
    for node in hcm.descendants("TST_DIST"):
        assert node.parent_code in seen
        seen.add(node.code)


def test_a_boundary_without_a_name_shows_its_code(hcm: HcmTables, connection: Connection) -> None:
    connection.execute(text("DELETE FROM hcm.message WHERE code = 'TST_A_V1'"))
    node = hcm.node("TST_A_V1")
    assert node is not None and node.name == "TST_A_V1"


def test_another_tenant_is_not_read(hcm: HcmTables, connection: Connection) -> None:
    for table in ("boundary_relationship", "boundary", "household"):
        connection.execute(text(f"UPDATE hcm.{table} SET tenantid = 'somebody_else'"))
    assert hcm.descendants("TST_DIST") == [] and hcm.find("alpha", limit=5) == []
    assert hcm.households(VILLAGES, limit=9) == [] and hcm.outlines(VILLAGES) == {}


@pytest.mark.parametrize(
    ("change", "problem"),
    [
        ("DROP SCHEMA hcm CASCADE", "load_hcm_tables.py"),
        ("DROP TABLE hcm.facility", r"schema hcm: facility\)"),
        ("UPDATE hcm.boundary_hierarchy SET tenantid = 'other'", "MP_HCM_TENANT_ID"),
    ],
)
def test_the_app_does_not_start_without_hcm(
    hcm: HcmTables,
    connection: Connection,
    session_factory: sessionmaker[Session],
    file_store: LocalFileStore,
    change: str,
    problem: str,
) -> None:
    connection.execute(text(change))
    with (
        pytest.raises(ConfigurationError, match=problem),
        TestClient(create_app(session_factory, file_store=file_store)),
    ):
        pass


# ---------------------------------------------------------------- the search for an area
@pytest.mark.parametrize(
    ("search", "codes"),
    [
        ("Test District", ["TST_DIST"]),
        ("tst_ha_b", ["TST_HA_B"]),
        ("ha", ["TST_HA_A", "TST_HA_B"]),
        ("ALPHA", ["TST_HA_A"]),
        ("HA Alhpa", ["TST_HA_A"]),  # a typing error
        ("Kalgoa", []),  # a village
        ("nothing like it", []),
        ("--", []),
    ],
)
def test_search_an_area(app_client: TestClient, search: str, codes: list[str]) -> None:
    response = app_client.get("/boundaries/search", params={"q": search})
    assert response.status_code == 200
    assert [a["code"] for a in response.json()] == codes


def test_a_result_says_where_it_is(app_client: TestClient) -> None:
    [found] = app_client.get("/boundaries/search", params={"q": "ha", "limit": 1}).json()
    assert found == {
        "code": "TST_HA_A",
        "name": "HA Alpha",
        "boundary_type": "HealthArea",
        "path": ["Test District"],
        "has_places": True,
    }
    assert app_client.get("/boundaries/search", params={"q": "h"}).status_code == 422


def test_search_also_works_with_a_boundary_file(client: TestClient) -> None:
    [found] = client.get("/boundaries/search", params={"q": "beta"}).json()
    assert (found["code"], found["path"]) == ("TST_HA_B", ["Test District"])


# ---------------------------------------------------------------- the build
def test_a_build_takes_everything_from_hcm(plan: Plan) -> None:
    """The same gaps as with uploaded files (test_l6_compare.py), and nobody uploaded any."""
    assert plan.datasets() == {}
    plan.build()
    sets = plan.datasets()
    golden, outlines = sets["hcm_golden_set"], sets["boundary_shapes"]
    assert (golden["label"], golden["data_year"], golden["record_count"], golden["loaded_by"]) == (
        HOUSEHOLDS_LABEL, 2025, 924, "engine",
    )  # fmt: skip
    assert (outlines["label"], outlines["record_count"]) == (OUTLINES_LABEL, 6)
    assert plan.gaps("hcm_golden_set")["Kalgoa 1"] == (1040, 15.6)
    assert {"source_gap_golden", "missing_from_file"} <= plan.open_issues()


def test_only_changed_data_is_loaded_again(plan: Plan, connection: Connection) -> None:
    plan.build()
    before = plan.datasets()
    plan.reopen()
    plan.build()
    assert {s: d["id"] for s, d in plan.datasets().items()} == {s: d["id"] for s, d in before.items()}
    plan.reopen()
    connection.execute(text("UPDATE hcm.household SET numberofmembers = 9 WHERE id = 'H00000'"))
    plan.build()
    after = plan.datasets()
    assert after["hcm_golden_set"]["id"] != before["hcm_golden_set"]["id"]
    assert after["boundary_shapes"]["id"] == before["boundary_shapes"]["id"]


def test_what_hcm_no_longer_has_goes(plan: Plan, connection: Connection) -> None:
    plan.build()
    plan.reopen()
    connection.execute(text("UPDATE hcm.household SET isdeleted = true"))
    connection.execute(text("UPDATE hcm.boundary SET geometry = NULL"))
    plan.build()
    assert plan.datasets() == {}
    assert "source_gap_golden" not in plan.open_issues()


def test_a_file_of_a_user_is_not_replaced(plan: Plan) -> None:
    plan.golden(b"boundary_code,latitude,longitude,people\nTST_A_V1,,,5\n", label="My own list")
    plan.shapes(squares(TST_A_V1=(10.10, 15.20, 2)))
    plan.build()
    sets = plan.datasets()
    assert (sets["hcm_golden_set"]["label"], sets["hcm_golden_set"]["record_count"]) == ("My own list", 1)
    assert sets["boundary_shapes"]["record_count"] == 1


def test_too_many_households(plan: Plan, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "max_household_rows", 923)
    response = plan.post_build()
    assert response.status_code == 422 and "MP_MAX_HOUSEHOLD_ROWS" in response.json()["detail"]


def test_a_refused_build_loads_nothing(plan: Plan) -> None:
    plan.build()
    rows = len(plan.log())
    assert plan.post_build().status_code == 409  # reopen it first
    assert len(plan.log()) == rows


# ---------------------------------------------------------------- one campaign, not all of them
NEWEST = datetime(2025, 6, 30, tzinfo=UTC)


def registered(days_ago: int, people: int | None = 4) -> RegisteredHousehold:
    return RegisteredHousehold("TST_A_V1", people, 10.1, 15.2, NEWEST - timedelta(days=days_ago))


def test_households_of_an_earlier_campaign_do_not_count_twice() -> None:
    households, year = last_campaign([registered(0), registered(365), registered(366), registered(1, None)])
    assert (len(households.used), year) == (2, 2025)
    assert households.skipped == {"of_an_earlier_campaign": 1, UNREADABLE: 1}


def test_no_households() -> None:
    assert last_campaign([])[0].used == []


# ---------------------------------------------------------------- collecting data
def test_the_field_sees_no_number_of_a_few_households(
    app_client: TestClient, connection: Connection, link_secret: None
) -> None:
    connection.execute(
        text(
            "UPDATE hcm.household SET isdeleted = true WHERE id IN (SELECT h.id FROM hcm.household h "
            "JOIN hcm.address a ON a.id = h.addressid WHERE a.localitycode = 'TST_A_V1' OFFSET 4)"
        )
    )
    collecting = Collecting.start(app_client).ready()
    villages = {v["name"]: v["last_people"] for v in collecting.field("HA Alpha").open()["villages"]}
    assert villages == {"Dembé": 590, "Kalgoa 1": None, "Kalgoa 2": 845}
    facts = {f["boundary_code"]: f["last_people"] for f in collecting.call("GET", "collection/facts").json()}
    assert facts["TST_HA_A"] == 590 + 845  # or the difference would tell


def test_the_field_sees_last_campaign_and_the_planner_a_map(
    app_client: TestClient, connection: Connection, link_secret: None
) -> None:
    copy = "(SELECT geometry FROM hcm.boundary WHERE code = 'TST_A_V1')"
    connection.execute(text(f"UPDATE hcm.boundary SET geometry = {copy} WHERE code = 'TST_HA_A'"))
    collecting = Collecting.start(app_client).ready()
    villages = {v["name"]: v["last_people"] for v in collecting.field("HA Alpha").open()["villages"]}
    assert villages == {"Dembé": 590, "Kalgoa 1": 1040, "Kalgoa 2": 845}
    facts = {f.pop("boundary_code"): f for f in collecting.call("GET", "collection/facts").json()}
    assert facts["TST_HA_A"] == {"villages": 3, "last_people": 590 + 1040 + 845}
    assert facts["TST_HA_B"]["villages"] == 3
    [outline] = collecting.done("GET", "collection/map")["features"]
    assert (outline["properties"], outline["geometry"]["type"]) == ({"code": "TST_HA_A"}, "Polygon")
    assert collecting.field("HA Alpha").open()["outline"] == outline["geometry"]  # only their own area
    assert collecting.field("HA Beta").open()["outline"] is None

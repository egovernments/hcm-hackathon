"""The copy of HCM's tables for a computer without HCM (scripts/load_hcm_tables.py)."""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import date
from pathlib import Path

import pytest
from load_hcm_tables import Files, LoadError, Tenant, load, unknown_localities
from openpyxl import Workbook
from sqlalchemy import Connection, Engine, inspect

from tests.conftest import FIXTURES

TENANT = Tenant("tst", "ADMIN", "en_IN")
BOUNDARIES = FIXTURES / "boundaries.json"
HEADER = "household_id,village_code,lat,lon,members\n"


@pytest.fixture
def connection(db_engine: Engine) -> Iterator[Connection]:
    with db_engine.connect() as connection:
        outer = connection.begin()
        yield connection
        outer.rollback()


def households(folder: Path, rows: str) -> Files:
    path = folder / "households.csv"
    path.write_text(HEADER + rows, encoding="utf-8")
    return Files(BOUNDARIES, households=path, registered_on=date(2024, 6, 1))


def workbook(folder: Path, sheet: str = "microplan_facility", latitude: object = 10.1) -> Path:
    book = Workbook()
    people, facilities = book.active, book.create_sheet(sheet)
    people.title = "User List"
    people.append(["Name", "Password"])
    facilities.append(
        [
            "facility_code",
            "facility_name",
            "facility_type",
            "facility_status",
            "boundary_code",
            "facility_capacity_bales",
            "transport_used",
            "latitude",
            "longitude",
        ]
    )
    facilities.append(
        ["F1", "Hub One", "Distribution Hub", "Permanent", "TST_HA_A", 40, "pickup", latitude, 15.2]
    )
    facilities.append(["F2", "Hub Two", "Distribution Hub", "Temporary", "TST_HA_B", None, None])
    path = folder / "plan.xlsx"
    book.save(path)
    return path


def ask(connection: Connection, query: str) -> list[tuple[object, ...]]:
    return [tuple(row) for row in connection.exec_driver_sql(query)]


def test_the_tree_is_stored_as_hcm_stores_it(connection: Connection) -> None:
    count = load(connection, TENANT, Files(BOUNDARIES))
    assert count == {"boundary_hierarchy": 1, "boundary": 9, "boundary_relationship": 9, "message": 9}
    assert ask(
        connection,
        "SELECT code, boundarytype, parent, ancestralmaterializedpath FROM hcm.boundary_relationship "
        "WHERE code IN ('TST_DIST', 'TST_HA_A', 'TST_A_V3') "
        "ORDER BY length(ancestralmaterializedpath) NULLS FIRST",
    ) == [
        ("TST_DIST", "District", None, None),
        ("TST_HA_A", "HealthArea", "TST_DIST", "TST_DIST"),
        ("TST_A_V3", "Village", "TST_HA_A", "TST_DIST|TST_HA_A"),
    ]
    assert ask(connection, "SELECT message, module, locale FROM hcm.message WHERE code = 'TST_A_V3'") == [
        ("Dembé", "hcm-boundary-admin", "en_IN")
    ]
    [(levels,)] = ask(connection, "SELECT boundaryhierarchy FROM hcm.boundary_hierarchy")
    assert [(level["boundaryType"], level["parentBoundaryType"]) for level in levels] == [  # type: ignore[attr-defined]
        ("District", None),
        ("HealthArea", "District"),
        ("Village", "HealthArea"),
    ]


def test_an_outline_belongs_to_its_boundary(connection: Connection, tmp_path: Path) -> None:
    load(connection, TENANT, Files(BOUNDARIES, outlines=FIXTURES / "shapes.geojson"))
    [(kind,)] = ask(connection, "SELECT geometry->>'type' FROM hcm.boundary WHERE code = 'TST_A_V1'")
    assert kind == "Polygon"
    assert ask(connection, "SELECT count(*), count(geometry) FROM hcm.boundary") == [
        (9, 6)
    ]  # the 7th is a neighbour


@pytest.mark.parametrize(
    ("code", "kind", "problem"),
    [("OTHER", "Polygon", "no shape has"), ("TST_DIST", "Point", "not a polygon")],
)
def test_an_outline_nobody_can_use_is_refused(
    connection: Connection, tmp_path: Path, code: str, kind: str, problem: str
) -> None:
    path = tmp_path / "shapes.geojson"
    feature = {"properties": {"code": code}, "geometry": {"type": kind, "coordinates": []}}
    path.write_text(json.dumps({"features": [feature]}), encoding="utf-8")
    with pytest.raises(LoadError, match=problem):
        load(connection, TENANT, Files(BOUNDARIES, outlines=path))


def test_households_have_their_address_village_and_date(connection: Connection, tmp_path: Path) -> None:
    files = households(tmp_path, "H1,TST_A_V1,10.10289,15.20418,5\nH2,TST_A_V2,,,3\n")
    assert load(connection, TENANT, files)["household"] == 2
    assert ask(
        connection,
        "SELECT h.id, h.numberofmembers, a.localitycode, a.latitude, a.longitude, h.isdeleted, h.createdtime "
        "FROM hcm.household h JOIN hcm.address a ON a.id = h.addressid ORDER BY h.id",
    ) == [
        ("H1", 5, "TST_A_V1", 10.10289, 15.20418, False, 1717200000000),
        ("H2", 3, "TST_A_V2", None, None, False, 1717200000000),
    ]
    assert unknown_localities(connection) == 0


def test_a_household_of_an_unknown_village_is_counted(connection: Connection, tmp_path: Path) -> None:
    load(connection, TENANT, households(tmp_path, "H1,TST_A_V1,,,5\nH2,NOWHERE,,,3\n"))
    assert unknown_localities(connection) == 1


@pytest.mark.parametrize(
    ("row", "problem"),
    [
        ("H2,TST_A_V1,ten,15.2,5", "row 3: a number"),
        ("H2,TST_A_V1,95,15.2,5", "row 3: a number"),
        ("H2,TST_A_V1,10.1,15.2", "row 3: a number"),
        ("H2,TST_A_V1,10.1,15.2,0", "row 3: no id"),
        ("H2,,10.1,15.2,5", "row 3: no id"),
        ("H1,TST_A_V1,10.1,15.2,5", "row 3: this household is there twice"),
    ],
)
def test_a_broken_household_names_the_row_and_not_the_value(
    connection: Connection, tmp_path: Path, row: str, problem: str
) -> None:
    with pytest.raises(LoadError, match=problem) as error:
        load(connection, TENANT, households(tmp_path, f"H1,TST_A_V1,10.1,15.2,5\n{row}\n"))
    assert "TST_A_V1" not in str(error.value)


def test_households_need_a_date_and_their_columns(connection: Connection, tmp_path: Path) -> None:
    path = tmp_path / "households.csv"
    path.write_text("household_id,village_code\n", encoding="utf-8")
    with pytest.raises(LoadError, match="no column lat, lon, members"):
        load(connection, TENANT, Files(BOUNDARIES, households=path, registered_on=date(2024, 6, 1)))


def test_a_date_is_required_with_households(connection: Connection, tmp_path: Path) -> None:
    files = households(tmp_path, "")
    with pytest.raises(LoadError, match="--registered-on"):
        load(connection, TENANT, Files(BOUNDARIES, households=files.households))


def test_facilities_come_from_their_sheet_only(connection: Connection, tmp_path: Path) -> None:
    assert load(connection, TENANT, Files(BOUNDARIES, facilities=workbook(tmp_path)))["facility"] == 2
    assert ask(
        connection,
        "SELECT f.id, f.name, f.usage, f.ispermanent, f.storagecapacity, a.localitycode, "
        "a.latitude, a.longitude FROM hcm.facility f JOIN hcm.address a ON a.id = f.addressid ORDER BY f.id",
    ) == [
        ("F1", "Hub One", "Distribution Hub", True, 40, "TST_HA_A", 10.1, 15.2),
        ("F2", "Hub Two", "Distribution Hub", False, None, "TST_HA_B", None, None),
    ]


def test_a_workbook_without_the_sheet_is_refused(connection: Connection, tmp_path: Path) -> None:
    with pytest.raises(LoadError, match='no sheet "microplan_facility"'):
        load(connection, TENANT, Files(BOUNDARIES, facilities=workbook(tmp_path, "Sites")))


@pytest.mark.parametrize("latitude", ["north", 95, None])
def test_a_facility_with_half_a_position_is_refused(
    connection: Connection, tmp_path: Path, latitude: object
) -> None:
    files = Files(BOUNDARIES, facilities=workbook(tmp_path, latitude=latitude))
    with pytest.raises(LoadError, match="row 2: the position"):
        load(connection, TENANT, files)


def test_a_second_load_must_be_asked_for(connection: Connection) -> None:
    load(connection, TENANT, Files(BOUNDARIES))
    before = ask(connection, "SELECT id, code FROM hcm.boundary ORDER BY code")
    with pytest.raises(LoadError, match="--replace"):
        load(connection, TENANT, Files(BOUNDARIES))
    load(connection, TENANT, Files(BOUNDARIES), replace=True)
    assert ask(connection, "SELECT id, code FROM hcm.boundary ORDER BY code") == before


def test_tables_of_somebody_else_are_never_replaced(connection: Connection) -> None:
    connection.exec_driver_sql("CREATE SCHEMA hcm")
    with pytest.raises(LoadError, match="left alone"):
        load(connection, TENANT, Files(BOUNDARIES), replace=True)


def test_our_own_tables_do_not_move(connection: Connection) -> None:
    before = ask(connection, "SHOW search_path"), inspect(connection).get_table_names()
    load(connection, TENANT, Files(BOUNDARIES))
    assert (ask(connection, "SHOW search_path"), inspect(connection).get_table_names()) == before

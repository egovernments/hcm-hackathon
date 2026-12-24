"""The outlines of HCM's boundaries, from a GeoJSON file (Ch 10.9)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import BoundaryShape, MicroplanStatus
from app.core.config import get_settings
from app.core.errors import InvalidInputError
from app.services.buildings.geojson import read_shapes
from tests.api import set_status
from tests.plans import Plan
from tests.shapes import feature, geojson, square, squares

A1 = (10.10, 15.20, 2.0)
SQUARE = square(*A1)


# ---------------------------------------------------------------- the file
def test_one_place_in_several_parts() -> None:
    shapes = read_shapes(
        "a.GeoJSON", geojson(feature("V1", SQUARE), feature("V1", [SQUARE, SQUARE], "MultiPolygon"))
    )
    assert {code: len(parts) for code, parts in shapes.by_code.items()} == {"V1": 3}
    assert shapes.skipped == {}


@pytest.mark.parametrize("key", ["boundary_code", "boundaryCode", "HCM Code", "CODE"])
def test_how_the_code_may_be_called(key: str) -> None:
    assert list(read_shapes("a.json", geojson(feature(" V1 ", SQUARE, key=key))).by_code) == ["V1"]


def test_a_ring_without_its_last_point_is_closed() -> None:
    [[ring]] = read_shapes("a.json", geojson(feature("V1", [SQUARE[0][:-1]]))).by_code["V1"]
    assert ring[0] == ring[-1] and len(ring) == 5


@pytest.mark.parametrize(
    ("bad", "reason"),
    [
        (feature(None, SQUARE), "without_a_code"),
        (feature("", SQUARE), "without_a_code"),
        (feature("x" * 65, SQUARE), "without_a_code"),
        (feature("V\u0000", SQUARE), "without_a_code"),
        (feature("V2", SQUARE) | {"properties": {"code": "V2", "boundary_code": "V3"}}, "without_a_code"),
        (feature("V2", SQUARE) | {"properties": None}, "without_a_code"),
        (feature("V2", [15.2, 10.1], "Point"), "not_an_area"),
        (feature("V2", SQUARE) | {"geometry": None}, "not_an_area"),
        (feature("V2", None), "broken_shape"),
        (feature("V2", []), "broken_shape"),
        (feature("V2", [SQUARE[0][:2]]), "broken_shape"),
        (feature("V2", [[[15, 10], [15], [16, 11], [15, 10]]]), "broken_shape"),
        (feature("V2", [[["15", "10"], [15, 11], [16, 11], [15, 10]]]), "broken_shape"),
        (feature("V2", [[[float("nan"), 10], [15, 11], [16, 11], [15, 10]]]), "broken_shape"),
        (feature("V2", [[[True, 10], [15, 11], [16, 11], [15, 10]]]), "broken_shape"),
    ],
)
def test_shapes_that_are_left_out(bad: Any, reason: str) -> None:
    """The others are still used."""
    shapes = read_shapes("a.json", geojson(feature("V1", SQUARE), bad))
    assert (list(shapes.by_code), shapes.skipped) == (["V1"], {reason: 1})


@pytest.mark.parametrize(
    ("name", "data", "why"),
    [
        ("a.zip", squares(V1=A1), "must be a GeoJSON file"),
        ("a.json", b"\xff\xfe", "not GeoJSON"),
        ("a.json", b"[" * 200_000, "not GeoJSON"),
        ("a.json", b"[]", "FeatureCollection"),
        ("a.json", b'{"type": "FeatureCollection"}', "FeatureCollection"),
        ("a.json", geojson(), "no shape of this file"),
        ("a.json", geojson(1, None), "no shape of this file"),
        ("a.json", geojson(feature(None, SQUARE)), "1 without a code"),
        (
            "a.json",
            geojson(feature("V1", [[[500000, 1100000], [1, 1], [2, 2], [1, 1]]])),
            "latitude and long",
        ),
        ("a.json", geojson(feature("V1", [[[10**400, 1], [1, 1], [2, 2], [1, 1]]])), "latitude and long"),
    ],
)
def test_files_that_are_refused(name: str, data: bytes, why: str) -> None:
    with pytest.raises(InvalidInputError, match=why):
        read_shapes(name, data)


# ---------------------------------------------------------------- in a plan
@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    """Shapes can be loaded before there is any file."""
    return Plan(client, plan_id)


def test_load_shapes(plan: Plan, db: Session) -> None:
    data = squares(TST_A_V1=A1, TST_HA_B=(10.25, 15.36, 12), TST_DIST=(10.18, 15.3, 50))
    dataset = plan.shapes(data, licence=" CC BY  4.0 ")
    assert {k: dataset[k] for k in ("source", "record_count", "skipped", "licence", "loaded_by")} == {
        "source": "boundary_shapes",
        "record_count": 3,
        "skipped": {},
        "licence": "CC BY 4.0",
        "loaded_by": "u_91c2",
    }
    village = db.scalars(select(BoundaryShape).where(BoundaryShape.boundary_code == "TST_A_V1")).one()
    assert (village.boundary_name, village.boundary_type) == ("Kalgoa 1", "Village")
    assert village.path == {"District": "TST_DIST", "HealthArea": "TST_HA_A", "Village": "TST_A_V1"}
    area = select(func.ST_Area(func.geography(BoundaryShape.shape))).where(BoundaryShape.id == village.id)
    assert db.scalar(area) == pytest.approx(4e6, rel=0.01)
    entry = plan.log()[-1]
    assert (entry["command"], entry["payload"]["shapes"]) == ("load_reference_data", 3)
    assert plan.open_issues() == set()  # a village in its health area is no overlap


def test_the_newest_file_counts(plan: Plan, db: Session) -> None:
    plan.shapes(squares(TST_A_V1=A1, TST_A_V2=(10.12, 15.215, 1)))
    plan.shapes(squares(TST_A_V1=A1))
    assert list(db.scalars(select(BoundaryShape.boundary_code))) == ["TST_A_V1"]
    assert list(plan.datasets()) == ["boundary_shapes"]
    assert plan.remove_shapes().status_code == 204
    assert db.scalar(select(func.count()).select_from(BoundaryShape)) == 0
    assert plan.remove_shapes().status_code == 404


def test_overlapping_villages(plan: Plan) -> None:
    """Half of the smaller one is in both."""
    plan.shapes(squares(TST_A_V1=A1, TST_A_V2=(10.10, 15.20 + 0.0091, 1)))
    [issue] = plan.issues("boundary_overlap")
    assert "Kalgoa 1 and Kalgoa 2 (50%)" in issue["message"] and issue["severity"] == "warning"
    [pair] = issue["evidence"]["pairs"]
    assert pair["codes"] == ["TST_A_V1", "TST_A_V2"] and pair["square_km"] == pytest.approx(0.5, rel=0.02)
    plan.shapes(squares(TST_A_V1=A1, TST_A_V2=(10.10, 15.20 + 0.01366, 1)))  # they only touch
    assert "boundary_overlap" not in plan.open_issues()


def test_a_shape_that_crosses_itself_is_repaired(plan: Plan, db: Session) -> None:
    bow_tie = [[[15.2, 10.1], [15.21, 10.11], [15.21, 10.1], [15.2, 10.11], [15.2, 10.1]]]
    flat = [[[15.2, 10.1], [15.3, 10.1], [15.25, 10.1], [15.2, 10.1]]]
    dataset = plan.shapes(geojson(feature("TST_A_V1", bow_tie), feature("TST_A_V2", flat)))
    assert (dataset["record_count"], dataset["skipped"]) == (1, {"broken_shape": 1})
    assert db.scalar(select(func.ST_IsValid(BoundaryShape.shape)))


def test_neighbours_and_what_is_around(plan: Plan, db: Session) -> None:
    dataset = plan.shapes(squares(TST_A_V1=A1, NEXT_V9=(10.10, 15.23, 2), COUNTRY=(10, 15, 400)))
    assert (dataset["record_count"], dataset["skipped"]) == (2, {"around_the_plan": 1})
    [issue] = plan.issues("shape_outside_plan")
    assert issue["severity"] == "info" and issue["evidence"]["boundary_codes"] == ["NEXT_V9"]
    neighbour = db.scalars(select(BoundaryShape).where(BoundaryShape.boundary_code == "NEXT_V9")).one()
    assert (neighbour.path, neighbour.boundary_type, neighbour.boundary_name) == (None, None, "NEXT_V9")


@pytest.mark.parametrize(
    ("data", "form", "status"),
    [
        (squares(ELSEWHERE=A1), {}, 422),
        (b"{}", {}, 422),
        (squares(TST_A_V1=A1), {"name": "a.csv"}, 422),
        (squares(TST_A_V1=A1), {"year": 1999}, 422),
        (squares(TST_A_V1=A1), {"label": " "}, 422),
    ],
)
def test_uploads_that_are_refused(plan: Plan, data: bytes, form: dict[str, Any], status: int) -> None:
    rows = len(plan.log())
    assert plan.post_shapes(data, **form).status_code == status
    assert (len(plan.log()), plan.datasets()) == (rows, {})


def test_a_file_that_is_too_large(plan: Plan, monkeypatch: pytest.MonkeyPatch) -> None:
    data = json.dumps(json.loads(squares(TST_A_V1=A1)), indent=1).encode()
    monkeypatch.setattr(get_settings(), "max_upload_bytes", len(data) - 1)
    assert plan.post_shapes(data).status_code == 413


def test_not_after_the_plan_is_final(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert plan.post_shapes(squares(TST_A_V1=A1)).status_code == 409


def test_outlines_for_the_map(plan: Plan) -> None:
    plan.story()
    assert plan.client.get(f"{plan.url}/boundary-shapes").json() == []
    plan.shapes(squares(TST_A_V1=A1, TST_HA_A=(10.1, 15.2, 10), NEXT_V9=(10.10, 15.23, 2)))
    found = {o["boundary_code"]: o for o in plan.client.get(f"{plan.url}/boundary-shapes").json()}
    kinds = {code: (o["name"], o["in_plan"], o["is_village"]) for code, o in found.items()}
    assert kinds == {
        "TST_A_V1": ("Kalgoa 1", True, True),
        "TST_HA_A": ("HA Alpha", True, False),
        "NEXT_V9": ("NEXT_V9", False, False),
    }
    shape = found["TST_A_V1"]["shape"]
    assert shape["type"] == "MultiPolygon" and len(shape["coordinates"][0][0]) == 5

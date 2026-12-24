import h3
import pytest
from fastapi.testclient import TestClient

from app.geometry import outlines
from app.main import create_app
from app.settings import load_settings
from tests.conftest import TENANT

PAIR = [
    {"hierarchyType": "HEALTH", "code": "HF_ALDER", "label": "facility"},
    {"hierarchyType": "WATER", "code": "SCHEME_A", "label": "scheme"},
]
NETS = {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH"}


def client(**env):
    return TestClient(create_app(load_settings({"RECORDS_ENABLED": "true", **env})))


def post(app, path, **body):
    answer = app.post(path, json={"tenantId": TENANT, **body})
    assert answer.status_code == 200
    return answer.json()


def listed(answer):
    cells = set()
    for zone in answer.get("zones", []):
        cells.update(zone.get("atoms", []))
    return cells


def test_each_listed_cell_gets_its_six_corners_and_nothing_else_does():
    answer = post(client(), "/compare", subjects=PAIR, includeAtoms=True, includeOutlines=True)
    assert set(answer["outlines"]) == listed(answer) and len(answer["outlines"]) == 29
    for cell, corners in answer["outlines"].items():
        assert len(corners) == 6 and all(len(corner) == 2 for corner in corners)
        centre = h3.cell_to_latlng(cell)
        assert all(
            abs(lat - centre[0]) < 0.01 and abs(lon - centre[1]) < 0.01 for lat, lon in corners
        )
        assert h3.latlng_to_cell(centre[0], centre[1], 8) == cell


def test_outlines_are_given_only_when_asked_and_only_with_the_cells_themselves():
    app = client()
    assert "outlines" not in post(app, "/compare", subjects=PAIR, includeAtoms=True)
    assert "outlines" not in post(app, "/compare", subjects=PAIR, includeOutlines=True)
    by_code = post(app, "/footprint", subject=PAIR[0], includeAtoms=True, includeOutlines=True)
    assert by_code["atomKind"] == "leaf code" and by_code["outlines"] == {}  # codes have no shape


def test_the_cap_on_listed_atoms_caps_the_outlines_too():
    answer = post(
        client(MAX_ATOMS_RETURNED="7"),
        "/compare",
        subjects=PAIR,
        includeAtoms=True,
        includeOutlines=True,
    )
    assert answer["atomsTruncated"] is True
    assert len(answer["outlines"]) == 7 and set(answer["outlines"]) == listed(answer)


def test_cells_left_out_for_the_minimum_count_have_no_outline():
    """The campaign has tasks in seven cells; two are below the minimum and are not shown."""
    body = {"subject": NETS, "mode": "records", "recordsKind": "tasks"}
    answer = post(client(), "/footprint", **body, includeAtoms=True, includeOutlines=True)
    shown = set(answer["observed"]["atoms"]) | set(answer["observedNotIntendedByCell"]["atoms"])
    assert set(answer["outlines"]) == shown and len(shown) == 5
    higher = post(
        client(RECORDS_MIN_COUNT="9"), "/footprint", **body, includeAtoms=True, includeOutlines=True
    )
    assert len(higher["outlines"]) == len(higher["observed"]["atoms"]) < 5


def test_outlines_come_with_a_footprint_by_geometry():
    app = client()
    by_shape = post(
        app, "/footprint", subject=PAIR[0], mode="geometry", includeAtoms=True, includeOutlines=True
    )
    assert len(by_shape["outlines"]) == by_shape["units"] == 21


@pytest.mark.parametrize(
    "body", [{"atoms": ["not-a-cell", 7, None]}, {"zones": []}, [], "text", {}]
)
def test_anything_that_is_not_a_cell_is_ignored(body):
    assert outlines(body) == {}

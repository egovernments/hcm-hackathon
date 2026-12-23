"""Rows and matched places -> the tree of the plan, without a database (Ch 7)."""

from __future__ import annotations

from typing import Any

import pytest

from app.adapters.db.models import LocationLevel
from app.domain.profile import load_profile
from app.services.planning.fields import PlanFields
from app.services.planning.tree import FileRow, Match, MatchKey, Place, Tree, build_tree

FIELDS = PlanFields(load_profile("llin_mass_campaign"))
LETTERS = {"health_area": "A", "site": "B", "settlement": "C", "population": "D", "transport_mode": "G"}
DISTRICT = (LocationLevel.DISTRICT, "Test District", "TST")
AREA, SITE, VILLAGE = LocationLevel.HEALTH_AREA, LocationLevel.SITE, LocationLevel.SETTLEMENT


def _row(
    n: int, area: str | None, site: str | None, village: str, *, sheet: str = "s1", **more: Any
) -> FileRow:
    values = {"health_area": area, "site": site, "settlement": village, "population": 10} | more
    return FileRow(f"{sheet}:{n}", sheet, LETTERS, {k: v for k, v in values.items() if v is not None}, {})


def _tree(
    rows: list[FileRow],
    codes: dict[str, str] | None = None,
    *,
    known: list[Place] | None = None,
    root: tuple[LocationLevel, str, str] = DISTRICT,
) -> Tree:
    """``codes``: HCM code by name in the file."""
    codes = codes or {}
    matches: dict[MatchKey, Match] = {}
    for row in rows:
        area, village = row.values.get("health_area"), row.values["settlement"]
        if area:
            matches["health_area", None, area] = Match(f"m:{area}", codes.get(area))
        parent = f"m:{area}" if area else None
        matches["settlement", parent, village] = Match(f"{parent}/{village}", codes.get(village))
    return build_tree(rows, matches, FIELDS, root=root, known=known or [])


def _named(tree: Tree, level: LocationLevel) -> dict[str, Place]:
    return {p.name: p for p in tree.places.values() if p.level is level}


def test_two_links_per_village() -> None:
    tree = _tree(
        [_row(1, "Alpha", "Site 1", "V1"), _row(2, "Alpha", "Site 1", "V2")], {"Alpha": "A", "V1": "1"}
    )
    alpha, site = _named(tree, AREA)["Alpha"], _named(tree, SITE)["Site 1"]
    v1, v2 = _named(tree, VILLAGE).values()
    assert (v1.parent_id, v1.served_by_id, v1.boundary_code) == (alpha.id, site.id, "1")
    assert (v2.boundary_code, v2.sheet_row_id) == (None, "s1:2")
    assert (site.parent_id, site.boundary_code) == (alpha.id, None)
    assert (alpha.parent_id, alpha.boundary_code) == (tree.root.id, "A")
    order = [p.level for p in tree.places.values()]
    assert order == [LocationLevel.DISTRICT, AREA, SITE, VILLAGE, VILLAGE]  # parents first


def test_a_site_is_one_place_per_health_area() -> None:
    rows = [_row(1, "Alpha", "Main", "V1"), _row(2, "Beta", "Main", "V2"), _row(3, "Alpha", "MAIN ", "V3")]
    sites = [p for p in _tree(rows).places.values() if p.level is SITE]
    assert len(sites) == 2  # not one for both areas, and not two because of capitals


def test_villages_without_a_site_get_one_per_health_area() -> None:
    tree = _tree([_row(1, "Alpha", None, "V1"), _row(2, "Alpha", None, "V2"), _row(3, "Beta", None, "V3")])
    assert list(_named(tree, SITE)) == ["Alpha (site)", "Beta (site)"]


def test_two_spellings_of_one_hcm_area_are_one_place() -> None:
    rows = [_row(1, "Alpha", "S", "V1"), _row(2, "HA Alpha", "S", "V2"), _row(3, "Gamma", "S", "V3")]
    tree = _tree(rows, {"Alpha": "A", "HA Alpha": "A"})
    assert list(_named(tree, AREA)) == ["Alpha", "Gamma"]
    assert len(_named(tree, SITE)) == 1 and sum(p.level is SITE for p in tree.places.values()) == 2


def test_a_plan_for_one_health_area() -> None:
    tree = _tree([_row(1, "HA Alpha", "S", "V1")], {"HA Alpha": "A"}, root=(AREA, "Alpha", "A"))
    assert [p.name for p in tree.places.values() if p.level is AREA] == ["Alpha"]
    assert _named(tree, VILLAGE)["V1"].parent_id == tree.root.id


def test_rows_without_a_health_area_hang_on_the_root() -> None:
    tree = _tree([_row(1, None, None, "V1")])
    assert _named(tree, VILLAGE)["V1"].parent_id == tree.root.id
    assert list(_named(tree, SITE)) == ["Test District (site)"]


def test_a_rebuild_finds_the_places_again() -> None:
    rows = [_row(1, "Alpha", "S", "V1"), _row(2, "Alpha", "S", "V2"), _row(3, "Beta", "S", "V1")]
    first = _tree(rows)
    known = list(first.places.values())
    # Another file, another order, other capitals, one village gone and one new.
    again = _tree(
        [
            _row(9, "BETA", "s", "v1", sheet="s2"),
            _row(8, "Alpha", "S", "V3", sheet="s2"),
            _row(7, "Alpha", "S", "V1", sheet="s2"),
        ],
        known=known,
    )
    ids = {(p.level, p.parent_id, p.name.lower()): p.id for p in known}
    kept = [p for p in again.places.values() if (p.level, p.parent_id, p.name.lower()) in ids]
    assert len(kept) == 7  # root, 2 areas, 2 sites, 2 villages
    assert all(ids[p.level, p.parent_id, p.name.lower()] == p.id for p in kept)
    assert _named(again, VILLAGE)["V3"].id not in first.places


def test_a_village_in_another_health_area_is_another_village() -> None:
    first = _tree([_row(1, "Alpha", "S", "V1")])
    again = _tree([_row(1, "Beta", "S", "V1")], known=list(first.places.values()))
    assert _named(again, VILLAGE)["V1"].id not in first.places


def test_twins_never_swap_their_ids() -> None:
    rows = [_row(1, "Alpha", "S", "V1", population=1), _row(2, "Alpha", "S", "V1", population=2)]
    first = _tree(rows)
    [twins] = first.duplicates
    assert [first.cells[i]["population"].value for i in twins] == [1, 2]
    again = _tree(rows[1:], known=list(first.places.values()))  # the first one was removed
    assert _named(again, VILLAGE)["V1"].id == twins[1]


def test_the_same_village_in_two_sheets_is_reported_by_the_mapping() -> None:
    assert _tree([_row(1, "Alpha", "S", "V1"), _row(1, "Alpha", "S", "V1", sheet="s2")]).duplicates == []


def test_a_renamed_area_keeps_its_id_by_its_code() -> None:
    first = _tree([_row(1, "Alpha", "S", "V1")], {"Alpha": "A"})
    again = _tree([_row(1, "HA Alpha", "S", "V1")], {"HA Alpha": "A"}, known=list(first.places.values()))
    assert again.places.keys() == first.places.keys()


def test_the_first_usable_value_of_a_site_counts() -> None:
    rows = [
        _row(1, "Alpha", "S", "V1", transport_mode="Jet"),  # no code
        _row(2, "Alpha", "S", "V2", transport_mode="tricycle"),
        _row(3, "Alpha", "S", "V3", transport_mode="cart"),
        _row(4, "Alpha", "S", "V4"),
    ]
    tree = _tree(rows)
    site = _named(tree, SITE)["S"].id
    cell = tree.cells[site]["transport_mode"]
    assert (cell.value, cell.row_id, cell.column, cell.has_code) == ("tricycle", "s1:2", "G", True)
    assert tree.site_conflicts == {site: {"transport_mode": ["Jet", "tricycle", "cart"]}}
    assert "transport_mode" not in tree.cells[_named(tree, VILLAGE)["V2"].id]


@pytest.mark.parametrize(
    ("latitude", "longitude", "point"),
    [
        (10.1, 15.2, (10.1, 15.2)),
        (-90, 180, (-90.0, 180.0)),
        (0, 15, (0.0, 15.0)),
        (0, 0, None),
        (91, 15, None),
        (10, -181, None),
        (10.1, None, None),
        (None, 15.2, None),
    ],
)
def test_points(latitude: float | None, longitude: float | None, point: tuple[float, float] | None) -> None:
    tree = _tree([_row(1, "Alpha", "S", "V1", lat=latitude, lon=longitude)])
    village = _named(tree, VILLAGE)["V1"]
    assert village.point == point
    assert tree.bad_points == ([] if point else [village.id])


def test_no_coordinates_is_not_a_problem() -> None:
    tree = _tree([_row(1, "Alpha", "S", "V1")])
    assert _named(tree, VILLAGE)["V1"].point is None and tree.bad_points == []

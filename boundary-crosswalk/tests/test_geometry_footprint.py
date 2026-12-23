import pytest

from app.errors import CrosswalkError
from app.footprint import boundary_footprint
from app.geometry_footprint import GeometryStore, geometry_footprint, place
from app.settings import load_settings
from tests.conftest import TENANT
from tests.test_tree import load


@pytest.fixture
def trees(seed):
    return {name: load(seed, name) for name in ("HEALTH", "LOGISTICS", "SCHOOLS", "WATER")}


def by_geometry(seed, tree, code, env=None, radius=None):
    settings = load_settings(env or {})
    intended = boundary_footprint(tree, code)
    wanted = sorted(intended.atoms | {code})
    raws = {b["code"]: b["geometry"] for b in seed.boundaries(TENANT, wanted, {})}
    return geometry_footprint(intended, raws, settings, radius)


def kinds(footprint):
    return {finding.kind: finding.count for finding in footprint.findings}


def cells_of_leaf(seed, code):
    settings = load_settings({})
    raws = {b["code"]: b["geometry"] for b in seed.boundaries(TENANT, [code], {})}
    return place(raws, [code], settings).cells[code]


def test_children_win_and_the_parents_own_polygon_gives_only_gap_and_spill(seed, trees):
    facility = by_geometry(seed, trees["HEALTH"], "HF_ALDER")
    villages = cells_of_leaf(seed, "V01") | cells_of_leaf(seed, "V02") | cells_of_leaf(seed, "V03")
    assert facility.atoms == villages  # never the union with the facility's own polygon
    assert (facility.source, facility.atom_kind) == ("geometry", "H3 cell")
    assert kinds(facility) == {"gap": 13, "spill": 9}
    assert facility.describe()["geometryCoverage"] == 1.0
    own = cells_of_leaf(seed, "HF_ALDER")
    assert len(own - villages) == 13 and len(villages - own) == 9


def test_a_parents_own_polygon_is_used_only_when_no_descendant_has_geometry(seed, trees):
    settings = load_settings({})
    intended = boundary_footprint(trees["HEALTH"], "HF_ALDER")
    own_only = {b["code"]: b["geometry"] for b in seed.boundaries(TENANT, ["HF_ALDER"], {})}
    facility = geometry_footprint(intended, own_only, settings)
    assert facility.atoms == cells_of_leaf(seed, "HF_ALDER")
    assert kinds(facility) == {"own geometry": 1, "no geometry": 3}
    assert facility.describe()["placedByGeometry"] is True


def test_leaves_without_geometry_are_left_out_and_counted(seed, trees):
    birch = by_geometry(seed, trees["HEALTH"], "HF_BIRCH")  # V06's ring is not closed
    assert birch.atoms == cells_of_leaf(seed, "V04") | cells_of_leaf(seed, "V05")
    assert kinds(birch) == {"no geometry": 1, "geometry not read": 1}
    assert [f.message for f in birch.findings if f.kind == "geometry not read"] == [
        "a ring is not closed"
    ]
    details = birch.describe()
    assert (details["geometryCoverage"], details["leavesWithGeometry"]) == (round(2 / 3, 4), 2)


def test_below_the_coverage_setting_a_subject_is_not_placed(seed, trees):
    birch = by_geometry(seed, trees["HEALTH"], "HF_BIRCH", {"GEOMETRY_MIN_COVERAGE": "0.7"})
    assert birch.atoms == frozenset() and birch.describe()["placedByGeometry"] is False
    assert kinds(birch)["not placed by geometry"] == 1
    lone = by_geometry(seed, trees["SCHOOLS"], "V90")  # geometry is null
    assert lone.describe()["geometryCoverage"] == 0.0 and not lone.atoms


def test_points_tiny_polygons_holes_and_multipolygons_are_placed_and_labelled(seed, trees):
    cedar = by_geometry(seed, trees["HEALTH"], "HF_CEDAR")  # V07 hole, V08 two parts, V09 tiny
    assert kinds(cedar) == {"centroid cell": 1}
    assert len(cedar.atoms) == 6 + 6 + 1
    dove = by_geometry(seed, trees["HEALTH"], "HF_DOVE")  # V10 point, V11 and V12 overlap
    assert kinds(dove) == {"point only": 1, "sibling overlap": 5}
    assert len(dove.atoms) == 1 + 7 + 12 - 5  # an overlapping cell is kept once, by both
    wider = by_geometry(seed, trees["HEALTH"], "HF_DOVE", radius=1200)
    assert kinds(wider)["point with radius"] == 1 and len(wider.atoms) > len(dove.atoms)


def test_a_leaf_subject_is_placed_by_its_own_geometry(seed, trees):
    village = by_geometry(seed, trees["HEALTH"], "V01")
    assert len(village.atoms) == 7 and kinds(village) == {}
    assert village.describe()["intendedUnits"] == 1


def test_a_subject_with_too_many_cells_is_refused(seed, trees):
    with pytest.raises(CrosswalkError, match="more than 10 cells") as error:
        by_geometry(seed, trees["HEALTH"], "HF_ALDER", {"GEOMETRY_MAX_CELLS": "10"})
    assert error.value.status == 422
    with pytest.raises(CrosswalkError, match="at most 4 are read"):
        by_geometry(seed, trees["HEALTH"], "V01", {"GEOMETRY_MAX_VERTICES": "4"})


def test_the_cell_cap_is_one_allowance_for_all_the_boundaries_together(seed, monkeypatch):
    """Each village has seven cells. With a cap of twenty the third must be refused when it
    is reached, not after every boundary has been filled."""
    import app.geometry_footprint as module

    filled = []
    real = module.cells_of
    monkeypatch.setattr(
        module, "cells_of", lambda shape, *rest: filled.append(rest[1]) or real(shape, *rest)
    )
    settings = load_settings({"GEOMETRY_MAX_CELLS": "20"})
    codes = ["V01", "V02", "V03", "V04", "V11"]
    raws = {b["code"]: b["geometry"] for b in seed.boundaries(TENANT, codes, {})}
    with pytest.raises(CrosswalkError, match="more than 20 cells") as error:
        place(raws, codes, settings)
    assert error.value.status == 422
    assert filled == [20, 13, 6]  # what each boundary was allowed; the fourth was never filled
    assert len(place(raws, codes[:2], settings).cells) == 2


class Counting:
    def __init__(self, seed):
        self.seed, self.asked = seed, []

    def boundaries(self, tenant, codes, request_info):
        self.asked.append(list(codes))
        return self.seed.boundaries(tenant, codes, request_info)


def test_geometry_is_kept_per_code_for_the_time_limit_and_up_to_a_cap(seed):
    now = [0.0]
    source = Counting(seed)
    settings = load_settings({"TREE_CACHE_SECONDS": "60", "GEOMETRY_CACHE_MAX_CODES": "3"})
    store = GeometryStore(settings, source, lambda: now[0])
    first = store.get(TENANT, ["V01", "V90", "NOPE"], {})
    assert first["V01"]["type"] == "Polygon" and first["V90"] is None and first["NOPE"] is None
    store.get(TENANT, ["V01", "NOPE", "V02"], {})
    assert source.asked == [["V01", "V90", "NOPE"], ["V02"]]  # a missing code is remembered too
    store.get(TENANT, ["V01"], {})  # V01 was dropped at the cap of three
    now[0] = 61
    store.get(TENANT, ["V02"], {})
    assert source.asked[2:] == [["V01"], ["V02"]]

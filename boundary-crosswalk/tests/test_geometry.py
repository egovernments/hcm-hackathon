import json

import h3
import pytest

from app.errors import CrosswalkError
from app.geometry import (
    CENTROID_CELL,
    POINT_ONLY,
    POINT_RADIUS,
    GeometryProblem,
    box_cells,
    cells_of,
    centroid,
    fill_slots,
    read_shape,
)

RES = 8


def box(south, west, north, east):
    """A closed GeoJSON ring: longitude first."""
    return [[west, south], [east, south], [east, north], [west, north], [west, south]]


SQUARE = {"type": "Polygon", "coordinates": [box(2.0, 2.0, 2.02, 2.02)]}
HOLED = {
    "type": "Polygon",
    "coordinates": [box(2.0, 2.0, 2.02, 2.02), box(2.005, 2.005, 2.015, 2.015)],
}


def cells(geometry, **options):
    return cells_of(read_shape(geometry, 1000), RES, options.pop("max_cells", 1000), **options)


def test_a_polygon_becomes_the_cells_whose_centres_are_inside_it():
    placed = cells(SQUARE)
    assert placed.label is None and len(placed.cells) == 8
    for cell in placed.cells:
        latitude, longitude = h3.cell_to_latlng(cell)
        assert 2.0 <= latitude <= 2.02 and 2.0 <= longitude <= 2.02
    assert h3.latlng_to_cell(2.01, 2.01, RES) in placed.cells


def test_geojson_order_is_longitude_then_latitude():
    tall = {"type": "Polygon", "coordinates": [box(10.0, 2.0, 10.02, 2.01)]}
    latitude, _ = h3.cell_to_latlng(next(iter(cells(tall).cells)))
    assert 9.99 < latitude < 10.03


def test_a_hole_is_left_out():
    with_hole, whole = cells(HOLED).cells, cells(SQUARE).cells
    assert with_hole < whole
    assert h3.latlng_to_cell(2.01, 2.01, RES) not in with_hole
    assert all(
        not (2.005 < h3.cell_to_latlng(c)[0] < 2.015 and 2.005 < h3.cell_to_latlng(c)[1] < 2.015)
        for c in with_hole
    )


def test_a_multipolygon_is_the_union_of_its_parts():
    far = box(2.1, 2.1, 2.12, 2.12)
    multi = {"type": "MultiPolygon", "coordinates": [SQUARE["coordinates"], [far]]}
    both = cells(multi).cells
    assert both == cells(SQUARE).cells | cells({"type": "Polygon", "coordinates": [far]}).cells


def test_geometry_given_as_a_json_string_is_read_the_same():
    assert cells(json.dumps(SQUARE)) == cells(SQUARE)


def test_a_polygon_too_small_for_any_cell_centre_takes_its_centroids_cell():
    centre = h3.cell_to_latlng(h3.latlng_to_cell(2.0, 2.0, RES))
    corner = (centre[0] + 0.003, centre[1] + 0.003)  # away from the cell's own centre
    tiny = {
        "type": "Polygon",
        "coordinates": [box(corner[0], corner[1], corner[0] + 0.0004, corner[1] + 0.0004)],
    }
    placed = cells(tiny)
    assert placed.label == CENTROID_CELL
    assert placed.cells == {h3.latlng_to_cell(corner[0] + 0.0002, corner[1] + 0.0002, RES)}
    assert centroid(read_shape(SQUARE, 100).polygons[0][0]) == pytest.approx((2.01, 2.01))


def test_a_point_is_one_cell_unless_a_radius_is_given():
    point = {"type": "Point", "coordinates": [2.0, 3.0]}
    alone = cells(point)
    assert (alone.label, alone.cells) == (POINT_ONLY, {h3.latlng_to_cell(3.0, 2.0, RES)})
    around = cells(point, radius_metres=1500)
    assert around.label == POINT_RADIUS and alone.cells < around.cells
    for cell in around.cells - alone.cells:
        assert h3.great_circle_distance(h3.cell_to_latlng(cell), (3.0, 2.0), unit="m") <= 1500
    assert len(cells(point, radius_metres=3000).cells) > len(around.cells)


@pytest.mark.parametrize(
    "geometry,reason",
    [
        ({"type": "Polygon", "coordinates": [box(2.0, 2.0, 2.02, 2.02)[:-1]]}, "not closed"),
        (
            {"type": "Polygon", "coordinates": [[[2.0, 2.0], [2.1, 2.0], [2.0, 2.0]]]},
            "fewer than four",
        ),
        ({"type": "Polygon", "coordinates": [box(2.0, 2.0, 95.0, 2.02)]}, "out of range"),
        ({"type": "Polygon", "coordinates": []}, "no rings"),
        ({"type": "Point", "coordinates": ["2.0", 3.0]}, "pair of numbers"),
        ({"type": "LineString", "coordinates": [[2.0, 2.0], [2.1, 2.1]]}, "LineString is not read"),
        ("{not json", "not JSON"),
        ([1, 2], "not an object"),
        ({"type": "MultiPolygon", "coordinates": []}, "no polygons"),
    ],
)
def test_geometry_that_cannot_be_read_is_a_problem_with_a_reason(geometry, reason):
    with pytest.raises(GeometryProblem, match=reason) as problem:
        read_shape(geometry, 1000)
    assert "2.0" not in str(problem.value)  # the reason never repeats coordinates


def test_no_geometry_is_not_a_problem():
    assert read_shape(None, 10) is None and read_shape("", 10) is None


def test_a_polygon_with_too_many_positions_is_refused():
    with pytest.raises(CrosswalkError, match="at most 4 are read") as error:
        read_shape(SQUARE, 4)
    assert error.value.status == 422


def test_an_area_that_would_make_too_many_cells_is_refused_before_it_is_filled():
    country = {"type": "Polygon", "coordinates": [box(0.0, 0.0, 8.0, 8.0)]}
    with pytest.raises(CrosswalkError, match="more than 1000 cells") as error:
        cells(country)
    assert error.value.status == 422
    with pytest.raises(CrosswalkError, match="more than 5 cells"):
        cells(SQUARE, max_cells=5)
    with pytest.raises(CrosswalkError, match="radius"):
        cells({"type": "Point", "coordinates": [2.0, 3.0]}, radius_metres=500_000)


@pytest.fixture
def fills(monkeypatch):
    """Counts the polygon fills that are actually carried out."""
    import app.geometry as module

    done = []
    real = module._fill
    monkeypatch.setattr(module, "_fill", lambda *args: done.append(1) or real(*args))
    return done


def test_corners_crowded_at_a_high_latitude_cannot_shrink_the_estimate(fills):
    """A box from the equator to 80 degrees north. Nearly all of its corners sit on the
    northern edge, so their mean latitude is about 79: measured there the box looks a
    fifth as wide as it is at the equator."""
    north_edge = [[2.0 + 0.0001 * step, 80.0] for step in range(200, -1, -1)]
    ring = [[2.0, 0.0], [2.02, 0.0], *north_edge, [2.0, 0.0]]
    shape = read_shape({"type": "Polygon", "coordinates": [ring]}, 1000)
    plain = read_shape({"type": "Polygon", "coordinates": [box(0.0, 2.0, 80.0, 2.02)]}, 1000)
    assert box_cells(shape.polygons[0][0], RES) == pytest.approx(
        box_cells(plain.polygons[0][0], RES)
    )
    by_mean_latitude = box_cells(plain.polygons[0][0], RES) * 0.19
    assert by_mean_latitude < 2 * 5000 < box_cells(shape.polygons[0][0], RES)
    with pytest.raises(CrosswalkError, match="more than 5000 cells") as error:
        cells_of(shape, RES, 5000)
    assert (error.value.status, fills) == (422, [])  # refused before any fill


def test_a_box_is_measured_where_it_is_widest():
    north = read_shape({"type": "Polygon", "coordinates": [box(40.0, 2.0, 60.0, 3.0)]}, 100)
    south = read_shape({"type": "Polygon", "coordinates": [box(-60.0, 2.0, -40.0, 3.0)]}, 100)
    across = read_shape({"type": "Polygon", "coordinates": [box(-10.0, 2.0, 10.0, 3.0)]}, 100)
    at_forty = 20 * 111.32 * 111.32 * 0.7660 / 0.7373  # cos(40 degrees), cell area in km2
    assert box_cells(north.polygons[0][0], RES) == pytest.approx(at_forty, rel=0.01)
    assert box_cells(south.polygons[0][0], RES) == pytest.approx(at_forty, rel=0.01)
    assert box_cells(across.polygons[0][0], RES) == pytest.approx(20 * 111.32**2 / 0.7373, rel=0.01)


def test_parts_that_are_each_within_the_allowance_are_refused_when_together_they_are_not(fills):
    """Each square holds about eight cells; the allowance is ten, so twenty by estimate.
    Two squares pass, the third is refused before it is filled."""
    squares = [[box(2.0 + step, 2.0, 2.02 + step, 2.02)] for step in (0.0, 0.1, 0.2, 0.3)]
    each = box_cells(read_shape(SQUARE, 100).polygons[0][0], RES)
    assert each < 10 and 2 * each < 20 < 3 * each
    with pytest.raises(CrosswalkError, match="more than 10 cells") as error:
        cells({"type": "MultiPolygon", "coordinates": squares}, max_cells=10)
    assert (error.value.status, len(fills)) == (422, 2)
    fills.clear()
    assert len(cells({"type": "MultiPolygon", "coordinates": squares[:1]}, max_cells=10).cells) == 8
    assert len(fills) == 1


@pytest.mark.parametrize(
    "sliver",
    [
        box(1.0, 2.0, 61.0, 2.000001),  # near-vertical: sixty degrees tall, a hand wide
        box(1.0, 2.0, 1.000001, 62.0),  # near-horizontal
        box(1.0, 2.0, 61.0, 2.0),  # no width at all
    ],
)
def test_a_long_thin_polygon_is_refused_for_the_room_its_fill_would_take(sliver, fills):
    """Such a box holds almost no cells by area, but the fill reserves space for the whole
    of its diagonal: hundreds of megabytes for these."""
    shape = read_shape({"type": "Polygon", "coordinates": [sliver]}, 100)
    assert box_cells(shape.polygons[0][0], RES) < 2  # the area estimate alone lets it through
    assert fill_slots(shape.polygons[0][0], RES) > 1_000_000
    with pytest.raises(CrosswalkError, match="more than 20000 cells") as error:
        cells_of(shape, RES, 20000)
    assert (error.value.status, fills) == (422, [])  # no fill is carried out


def test_an_ordinary_thin_boundary_is_still_filled(fills):
    corridor = {"type": "Polygon", "coordinates": [box(2.0, 2.0, 2.4, 2.01)]}  # 44 km by 1 km
    placed = cells(corridor, max_cells=20000)
    assert 30 < len(placed.cells) < 120 and fills == [1]
    assert fill_slots(read_shape(SQUARE, 100).polygons[0][0], RES) == pytest.approx(
        4 * box_cells(read_shape(SQUARE, 100).polygons[0][0], RES), rel=0.02
    )

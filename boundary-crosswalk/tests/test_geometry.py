import json

import h3
import pytest

from app.errors import CrosswalkError
from app.geometry import (
    CENTROID_CELL,
    POINT_ONLY,
    POINT_RADIUS,
    GeometryProblem,
    cells_of,
    centroid,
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

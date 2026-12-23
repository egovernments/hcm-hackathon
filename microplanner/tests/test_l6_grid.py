"""How many people live near a point, read from a WorldPop file (Ch 10.8). No database."""

from __future__ import annotations

from math import cos, hypot, radians
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from app.adapters.geo import Near, RasterGrid, build_population_grid
from app.adapters.geo.population import TILE, Point
from app.core.config import ConfigurationError, Settings

NO_DATA = -99999.0
SQUARE = 0.001  # degrees, about 111 m
WEST, NORTH = 15.0, 11.0


def grid_file(folder: Path, values: Any, crs: str = "EPSG:4326", **profile: Any) -> Path:
    """WorldPop's own format, small."""
    path, values = folder / "people.tif", np.asarray(values, dtype="float32")
    shape = {"height": values.shape[0], "width": values.shape[1], "count": 1, "dtype": "float32"}
    transform = profile.pop("transform", from_origin(WEST, NORTH, SQUARE, SQUARE))
    with rasterio.open(path, "w", crs=crs, transform=transform, nodata=NO_DATA, **shape, **profile) as file:
        file.write(values, 1)
    return path


def middle_of(row: int, col: int) -> Point:
    return NORTH - (row + 0.5) * SQUARE, WEST + (col + 0.5) * SQUARE


def test_only_the_people_within_the_radius(tmp_path: Path) -> None:
    values = np.zeros((41, 41))
    values[20, 20], values[20, 24], values[20, 30] = 5, 7, 100  # 0, 440 and 1,100 m away
    grid = RasterGrid(grid_file(tmp_path, values), 2025)
    assert grid.people_near([middle_of(20, 20)], 0.5) == [Near(12, 2)]
    assert grid.people_near([middle_of(20, 20)], 2) == [Near(112, 3)]


def test_a_square_counts_for_the_nearest_village_only(tmp_path: Path) -> None:
    grid = RasterGrid(grid_file(tmp_path, np.ones((1, 21))), 2025)
    near = grid.people_near([middle_of(0, 0), middle_of(0, 6)], 1)
    assert near == [Near(4, 4), Near(12, 12)]  # squares 0-3, the one in the middle for the first; 4-15


def test_no_data_and_negative_numbers_are_nobody(tmp_path: Path) -> None:
    values = [[NO_DATA, -3, float("nan"), 0, 2.5]]
    assert RasterGrid(grid_file(tmp_path, values), 2025).people_near([middle_of(0, 2)], 1) == [Near(2.5, 1)]


def test_a_village_outside_the_grid(tmp_path: Path) -> None:
    grid = RasterGrid(grid_file(tmp_path, np.ones((5, 5))), 2025)
    assert grid.people_near([(-33.0, 151.0), middle_of(2, 2)], 2) == [Near(0, 0), Near(25, 25)]
    assert grid.people_near([], 2) == []


def test_the_same_as_counting_square_by_square(tmp_path: Path) -> None:
    """Villages around the corner where four of the blocks meet that the file is read in."""
    size = TILE + 60
    random = np.random.default_rng(7)
    values = random.integers(0, 9, (size, size)).astype("float32")
    points = [middle_of(TILE + r, TILE + c) for r, c in random.integers(-25, 25, (12, 2)).tolist()]
    points.append((NORTH - 0.3 * SQUARE, WEST + 0.2 * SQUARE))  # and one in the corner of the file
    people = [0.0] * len(points)
    for row in range(size):
        for col in range(size):
            if (row < TILE - 60 or col < TILE - 60) and (row > 30 or col > 30):
                continue  # too far from all of them
            here = middle_of(row, col)
            away = [hypot(here[0] - p[0], (here[1] - p[1]) * cos(radians(p[0]))) * 111_320 for p in points]
            if min(away) <= 2000:
                people[away.index(min(away))] += float(values[row, col])
    grid = RasterGrid(grid_file(tmp_path, values, tiled=True, blockxsize=256, blockysize=256), 2025)
    assert [n.people for n in grid.people_near(points, 2)] == pytest.approx(people)


def test_the_fingerprint_is_of_the_file(tmp_path: Path) -> None:
    one = RasterGrid(grid_file(tmp_path, [[1]]), 2025).sha256
    assert len(one) == 64
    assert RasterGrid(grid_file(tmp_path, [[2]]), 2025).sha256 != one


# ---------------------------------------------------------------- the settings
def settings(**values: Any) -> Settings:
    return Settings(_env_file=None, **values)


def test_a_server_without_worldpop() -> None:
    assert build_population_grid(settings()) is None


def test_a_server_with_worldpop(tmp_path: Path) -> None:
    grid = build_population_grid(settings(worldpop_file=grid_file(tmp_path, [[1]]), worldpop_year=2024))
    assert grid is not None
    assert grid.year == 2024


def test_a_file_that_cannot_be_used_stops_the_start(tmp_path: Path) -> None:
    good = grid_file(tmp_path, [[1]])
    with pytest.raises(ConfigurationError, match="MP_WORLDPOP_YEAR"):
        build_population_grid(settings(worldpop_file=good))
    (tmp_path / "text.tif").write_text("not a map")
    metres = grid_file(tmp_path, [[1]], crs="EPSG:32633")
    for path in (tmp_path / "nowhere.tif", tmp_path / "text.tif", metres):
        with pytest.raises(ConfigurationError, match="can't be used"):
            build_population_grid(settings(worldpop_file=path, worldpop_year=2025))


# ---------------------------------------------------------------- outlines
def outline(first_col: float, last_col: float, *, row: int = 0) -> dict[str, Any]:
    """A strip through the middle of these squares of one row."""
    west, east = WEST + (first_col + 0.4) * SQUARE, WEST + (last_col + 0.6) * SQUARE
    south, north = NORTH - (row + 0.6) * SQUARE, NORTH - (row + 0.4) * SQUARE
    ring = [[west, south], [east, south], [east, north], [west, north], [west, south]]
    return {"type": "Polygon", "coordinates": [ring]}


def test_an_outline_has_every_square_it_touches(tmp_path: Path) -> None:
    grid = RasterGrid(grid_file(tmp_path, np.ones((1, 21))), 2025)
    point = middle_of(0, 0)
    assert grid.people_near([point], 1, [outline(2, 5)]) == [Near(6, 6), Near(4, 4)]  # 10 squares near it
    assert grid.people_near([], 1, [outline(0, 9), outline(4, 5)]) == [Near(8, 8), Near(2, 2)]  # the last one


def test_an_outline_across_tiles_and_outside_the_grid(tmp_path: Path) -> None:
    grid = RasterGrid(grid_file(tmp_path, np.ones((2, TILE + 10))), 2025)
    across, far = outline(TILE - 3, TILE + 3, row=1), outline(5000, 5003)
    beyond = outline(TILE + 8, TILE + 40)
    assert grid.people_near([], 1, [across, far, beyond]) == [Near(7, 7), Near(0, 0), Near(2, 2)]

"""WorldPop's estimate of the people around our villages (docs/database.md, Ch 10.8).

WorldPop publishes one GeoTIFF per country: a grid of squares of about 100 m with the estimated number of
people in each. The file is far too large for a request, so it lies on the server and only the squares
around the villages are read.
"""

from __future__ import annotations

import hashlib
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from functools import cached_property
from itertools import product
from math import ceil, floor
from pathlib import Path
from typing import Any, Protocol

import numpy as np
import rasterio
from numpy.typing import NDArray
from rasterio.errors import RasterioError
from rasterio.windows import Window

from app.core.config import ConfigurationError, Settings

TILE = 512  # squares per side; memory stays small, however far the villages are apart
METRES_PER_DEGREE = 111_320  # of latitude, and of longitude at the equator
WGS84 = 4326

Point = tuple[float, float]  # latitude, longitude
Floats = NDArray[np.float64]


@dataclass(frozen=True)
class Near:
    """What the grid says about the surroundings of one point."""

    people: float
    squares: int  # with people in them


class PopulationGrid(Protocol):
    year: int

    @property
    def sha256(self) -> str:
        """Fingerprint of the file, to say later which data a plan was compared with."""

    def people_near(self, points: Sequence[Point], radius_km: float) -> list[Near]:
        """One answer per point. A square counts once: for the nearest point within the radius."""


class RasterGrid:
    def __init__(self, path: Path, year: int) -> None:
        self._path, self.year = path, year
        with rasterio.open(path) as grid:
            if grid.crs is None or grid.crs.to_epsg() != WGS84 or grid.transform.b or grid.transform.d:
                raise ValueError("the grid must be in latitude and longitude (EPSG:4326), north up")

    @cached_property
    def sha256(self) -> str:
        with self._path.open("rb") as file:
            return hashlib.file_digest(file, "sha256").hexdigest()

    def people_near(self, points: Sequence[Point], radius_km: float) -> list[Near]:
        people, squares = np.zeros(len(points)), np.zeros(len(points), dtype=np.int64)
        # Opened for each call: a rasterio dataset can't be shared by threads.
        with rasterio.open(self._path) as grid:
            areas = [_Surroundings.of(point, radius_km * 1000, grid) for point in points]
            by_tile: dict[tuple[int, int], list[int]] = defaultdict(list)
            for index, area in enumerate(areas):
                for tile in area.tiles():
                    by_tile[tile].append(index)
            for (tile_row, tile_col), inside in by_tile.items():
                top, left = tile_row * TILE, tile_col * TILE
                window = Window(left, top, min(TILE, grid.width - left), min(TILE, grid.height - top))
                values = _people(grid.read(1, window=window, masked=True))
                nearest = _nearest(values.shape, top, left, [(i, areas[i]) for i in inside])
                counted = (nearest >= 0) & (values > 0)  # some grids mark water with a negative number
                owners = nearest[counted]
                people += np.bincount(owners, weights=values[counted], minlength=len(points))
                squares += np.bincount(owners, minlength=len(points))
        return [Near(float(p), int(n)) for p, n in zip(people, squares, strict=True)]


@dataclass(frozen=True)
class _Surroundings:
    """The part of the grid around one point: its rows and columns, and how far each is away."""

    first_row: int
    first_col: int
    north: Floats  # metres from the point to the middle of each row
    east: Floats  # and of each column
    radius: float

    @classmethod
    def of(cls, point: Point, radius: float, grid: Any) -> _Surroundings:
        latitude, longitude = point
        width, height = grid.transform.a, -grid.transform.e  # degrees per square
        metres_east = METRES_PER_DEGREE * max(float(np.cos(np.radians(latitude))), 0.01)
        row, col = (grid.transform.f - latitude) / height, (longitude - grid.transform.c) / width
        rows = _around(row, radius / METRES_PER_DEGREE / height, grid.height)
        cols = _around(col, radius / metres_east / width, grid.width)
        return cls(
            first_row=rows.start,
            first_col=cols.start,
            north=(np.arange(rows.start, rows.stop) + 0.5 - row) * height * METRES_PER_DEGREE,
            east=(np.arange(cols.start, cols.stop) + 0.5 - col) * width * metres_east,
            radius=radius,
        )

    def tiles(self) -> list[tuple[int, int]]:
        """Nothing if the point is outside the grid."""
        rows = range(self.first_row // TILE, (self.first_row + len(self.north) - 1) // TILE + 1)
        cols = range(self.first_col // TILE, (self.first_col + len(self.east) - 1) // TILE + 1)
        return list(product(rows, cols)) if len(self.north) and len(self.east) else []


def _around(middle: float, reach: float, size: int) -> range:
    """The rows (or columns) at most ``reach`` away that the grid has."""
    first, stop = max(floor(middle - reach), 0), min(ceil(middle + reach) + 1, size)
    return range(first, max(first, stop))


def _people(values: Any) -> Floats:
    """Places without data are 0 people."""
    people: Floats = np.nan_to_num(values.astype(np.float64).filled(0), nan=0, posinf=0, neginf=0)
    return people


def _nearest(
    shape: tuple[int, ...], top: int, left: int, areas: list[tuple[int, _Surroundings]]
) -> NDArray[np.int64]:
    """For each square of the tile the nearest point, or -1 if all are too far."""
    nearest = np.full(shape, -1, dtype=np.int64)
    closest = np.full(shape, np.inf)
    for index, area in areas:
        row, col = max(area.first_row, top), max(area.first_col, left)
        north, east = area.north[row - area.first_row :], area.east[col - area.first_col :]
        rows, cols = slice(row - top, row - top + len(north)), slice(col - left, col - left + len(east))
        here = closest[rows, cols]
        distance = np.hypot(north[: here.shape[0], None], east[None, : here.shape[1]])
        closer = (distance <= area.radius) & (distance < here)
        here[closer] = distance[closer]
        nearest[rows, cols][closer] = index
    return nearest


def build_population_grid(settings: Settings) -> PopulationGrid | None:
    """None if this server has no WorldPop file."""
    if settings.worldpop_file is None:
        return None
    if settings.worldpop_year is None:
        raise ConfigurationError("MP_WORLDPOP_FILE is set: say in MP_WORLDPOP_YEAR which year it is about")
    try:
        return RasterGrid(settings.worldpop_file, settings.worldpop_year)
    except (RasterioError, ValueError) as exc:
        raise ConfigurationError(f"MP_WORLDPOP_FILE can't be used: {exc}") from exc

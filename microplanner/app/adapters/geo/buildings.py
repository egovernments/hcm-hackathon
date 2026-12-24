"""Roofs from Google Open Buildings, or others in the same format (docs/database.md, Ch 10.9).

Google publishes CSV files of a whole region, far too large for a request. The part of the district lies on
the server (see ``scripts/cut_buildings.py``) and is read once per plan.
"""

from __future__ import annotations

import csv
import gzip
import hashlib
from collections.abc import Iterator
from contextlib import closing
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path
from typing import IO, Protocol

from app.core.config import ConfigurationError, Settings

COLUMNS = ("latitude", "longitude", "area_in_meters", "confidence")  # Google's names


@dataclass(frozen=True)
class Box:
    south: float
    west: float
    north: float
    east: float

    def __contains__(self, point: tuple[float, float]) -> bool:
        return self.south <= point[0] <= self.north and self.west <= point[1] <= self.east


@dataclass(frozen=True, slots=True)
class Roof:
    latitude: float
    longitude: float
    area_m2: float
    confidence: float | None  # 0-1; empty: the maker of the data does not say


class RoofSource(Protocol):
    year: int

    @property
    def sha256(self) -> str:
        """Fingerprint of the file, to say later which data a plan was compared with."""

    def inside(self, box: Box) -> Iterator[Roof]:
        """In the order of the file. The caller stops when it has too many."""


class OpenBuildingsFile:
    """A CSV, also compressed (``.csv.gz``), as Google publishes it. More columns are ignored.

    Microsoft's buildings have no confidence: leave that cell empty, and they all count.
    """

    def __init__(self, path: Path, year: int) -> None:
        self._path, self.year = path, year
        with closing(self._open()) as file:
            self._at = _columns(next(csv.reader(file), []))
        next(self.inside(Box(-90, -180, 90, 180)), None)  # a broken first row is found now, not in a build

    @cached_property
    def sha256(self) -> str:
        with self._path.open("rb") as file:
            return hashlib.file_digest(file, "sha256").hexdigest()

    def inside(self, box: Box) -> Iterator[Roof]:
        latitude, longitude, area, confidence = self._at
        with closing(self._open()) as file:
            rows = csv.reader(file)
            next(rows)
            for row in rows:
                point = float(row[latitude]), float(row[longitude])
                if point in box:
                    yield Roof(*point, float(row[area]), float(row[confidence]) if row[confidence] else None)

    def _open(self) -> IO[str]:
        if self._path.suffix == ".gz":
            return gzip.open(self._path, "rt", encoding="utf-8", newline="")
        return self._path.open(encoding="utf-8", newline="")


def cut_out(source: RoofSource, box: Box, path: Path) -> int:
    """Write the roofs in the box to a file of their own. Returns how many."""
    count = 0
    with path.open("x", encoding="utf-8", newline="") as file:  # never over another file
        out = csv.writer(file)
        out.writerow(COLUMNS)
        for count, roof in enumerate(source.inside(box), start=1):  # noqa: B007 - the last one is the result
            out.writerow([roof.latitude, roof.longitude, roof.area_m2, roof.confidence])
    return count


def _columns(header: list[str]) -> tuple[int, int, int, int]:
    names = [name.strip().lower() for name in header]
    missing = [column for column in COLUMNS if column not in names]
    if missing:
        raise ValueError(f"the file has no column {', '.join(missing)}")
    latitude, longitude, area, confidence = (names.index(column) for column in COLUMNS)
    return latitude, longitude, area, confidence


def build_roof_source(settings: Settings) -> RoofSource | None:
    """None if this server has no buildings file."""
    if settings.buildings_file is None:
        return None
    if settings.buildings_year is None:
        raise ConfigurationError("MP_BUILDINGS_FILE is set: say in MP_BUILDINGS_YEAR which year it is about")
    try:
        return OpenBuildingsFile(settings.buildings_file, settings.buildings_year)
    except (OSError, EOFError, ValueError, IndexError, csv.Error) as exc:
        raise ConfigurationError(f"MP_BUILDINGS_FILE can't be used: {exc}") from exc

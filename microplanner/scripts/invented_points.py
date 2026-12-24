"""The invented households and buildings of the test district, drawn by a random generator.

    uv run python scripts/invented_points.py var/invented     # households.csv and buildings.csv

No place, family or house behind them is real. They are made when needed and not kept in Git, so nobody
has to wonder whether a list of positions is real. The same numbers come out every time: tests rely on them.
"""

from __future__ import annotations

import sys
from functools import cache
from math import cos, hypot, radians
from pathlib import Path
from random import Random
from typing import NamedTuple

Position = tuple[float, float]  # latitude, longitude
HOUSEHOLDS, BUILDINGS = "households.csv", "buildings.csv"
KM_PER_DEGREE = 111.32
SPREAD = 0.003  # degrees, about 300 m


class Village(NamedTuple):
    code: str
    at: Position
    households: int
    people: int
    buildings: int
    radius_km: float  # of its outline in tests/fixtures/shapes.geojson


VILLAGES = (
    Village("TST_A_V1", (10.100, 15.200), 208, 1040, 260, 1.25),
    Village("TST_A_V2", (10.120, 15.215), 169, 845, 211, 1.25),
    Village("TST_A_V3", (10.080, 15.240), 118, 590, 147, 1.6),
    Village("TST_B_V1", (10.250, 15.350), 246, 1230, 307, 1.45),
    Village("TST_B_V2", (10.270, 15.330), 88, 440, 110, 1.45),
    Village("TST_B_V3", (10.235, 15.390), 95, 470, 117, 1.8),
)
OUTLINE_DRAWS = (
    20  # shapes.geojson was drawn with the same generator: these numbers of each village are its outline
)

NEIGHBOUR = (10.165, 15.290)  # a village of the next district
NOBODYS = (10.2335, 15.3264)  # houses that belong to no village: the tool has to find them
TOO_FEW = (10.215, 15.36)  # a few houses, not enough for a village
FAR_AWAY = (10.6, 15.9)


@cache
def households() -> bytes:
    """One row for each household of the last campaign: its village, position and number of people."""
    draw = Random(2025)  # noqa: S311
    lines = ["boundary_code,latitude,longitude,people"]
    for village in VILLAGES:
        (latitude, longitude), count = village.at, village.households
        sizes = [village.people // count + (n < village.people % count) for n in range(count)]
        for _ in range(count):  # families of 2 to 9, and together still as many
            smaller, larger = draw.randrange(count), draw.randrange(count)
            if smaller != larger and sizes[smaller] > 2 and sizes[larger] < 9:
                sizes[smaller] -= 1
                sizes[larger] += 1
        lines += [
            f"{village.code},{draw.gauss(latitude, SPREAD):.5f},{draw.gauss(longitude, SPREAD):.5f},{size}"
            for size in sizes
        ]
    return _csv(lines)


@cache
def buildings() -> bytes:
    """The columns of Google Open Buildings that the tool reads."""
    draw = Random(2023)  # noqa: S311
    roofs: list[tuple[Position, float, float]] = []

    def add(
        centre: Position,
        count: int,
        spread: float,
        *,
        within_km: float | None = None,
        area: tuple[float, float],
        confidence: tuple[float, float],
    ) -> None:
        points: list[Position] = []
        while len(points) < count:
            point = round(draw.gauss(centre[0], spread), 6), round(draw.gauss(centre[1], spread), 6)
            if within_km is None or _km(point, centre) < within_km:
                points.append(point)
        roofs.extend((p, draw.uniform(*area), draw.uniform(*confidence)) for p in points)

    house, sure = (14, 90), (0.72, 0.95)
    for v in VILLAGES:
        for _ in range(OUTLINE_DRAWS):
            draw.random()
        add(v.at, v.buildings, SPREAD, within_km=v.radius_km * 0.85, area=house, confidence=sure)
    add(NEIGHBOUR, 60, 0.002, within_km=1, area=house, confidence=sure)
    add(NOBODYS, 42, 0.0012, within_km=0.35, area=(14, 70), confidence=(0.72, 0.93))
    add(TOO_FEW, 6, 0.0008, within_km=0.2, area=(14, 70), confidence=(0.72, 0.93))
    add(VILLAGES[0].at, 25, SPREAD, area=(3, 9), confidence=(0.72, 0.9))  # kiosks and latrines
    add(VILLAGES[3].at, 18, 0.004, area=(14, 60), confidence=(0.5, 0.69))  # perhaps only rocks
    add(FAR_AWAY, 12, 0.004, area=(14, 60), confidence=(0.72, 0.9))
    draw.shuffle(roofs)
    return _csv(
        [
            "latitude,longitude,area_in_meters,confidence",
            *(f"{p[0]:.6f},{p[1]:.6f},{area:.1f},{sure:.3f}" for p, area, sure in roofs),
        ]
    )


def write(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / HOUSEHOLDS).write_bytes(households())
    (folder / BUILDINGS).write_bytes(buildings())


def _km(one: Position, other: Position) -> float:
    east = (one[1] - other[1]) * KM_PER_DEGREE * cos(radians(10.18))  # the middle of the district
    return hypot((one[0] - other[0]) * KM_PER_DEGREE, east)


def _csv(lines: list[str]) -> bytes:
    return ("\n".join(lines) + "\n").encode()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    write(Path(sys.argv[1]))

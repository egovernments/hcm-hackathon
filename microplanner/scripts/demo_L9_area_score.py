"""L9 area score: does the density of buildings give each village its right area type?

    docker compose up -d db
    uv run python scripts/demo_L9_area_score.py [--seed 2026]

An invented district of three health areas with ten villages each. Every village is urban, rural dense or
rural sparse, and its roofs are spread with a density of that type; some roofs are missing, as in the real
file. The towns and half of the other villages have an outline, the rest only a position (then the density
is taken in a circle of MP_VILLAGE_RADIUS_KM). Three villages have neither, and their file says nothing:
those must be flagged, never typed. The file's own column is wrong for a third of the villages.
Fails if fewer than 90% of the villages with data get the right type, or a village without data gets a
type that does not say it is assumed.
It shows that the classification works, not that the example limits of ``area_class`` fit a real country.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import tempfile
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass, field
from math import cos, pi, radians, sqrt
from pathlib import Path
from random import Random

from demo_L4 import USER, Demo, title
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.adapters.db.models import IssueStatus
from app.adapters.db.session import make_session_factory
from app.adapters.geo import Box, Roof
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.services.boundary_matching.commands import BoundaryTools
from app.services.buildings.shapes import load_shapes
from app.services.calculation.numbers import TEMPLATE_DEFAULT
from app.services.issues.commands import list_issues
from app.services.mapping.propose import MappingTools
from app.services.planning.area_types import AREA_TYPE, ASSUMED, DIFFERS
from app.services.planning.queries import list_places
from app.services.planning.store import load_numbers

AREAS, VILLAGES, STEP = 3, 10, 6.0  # health areas, villages in each, km between villages
NO_DATA = 3  # villages without position or outline
MIN_RIGHT = 0.9
SOUTH, WEST = 10.0, 15.0
KM_NORTH, KM_EAST = 110.61, 111.32 * cos(radians(10.1))  # one degree here
# Buildings per km² of each type (the example area_class says from 1,500 urban, from 150 rural dense).
DENSITY = {"urban": (1700, 4000), "rural_dense": (180, 700), "rural_sparse": (8, 120)}
MISSING = (0.0, 0.2)  # share of the roofs that the file does not have
KINDS = list(DENSITY)

Point = tuple[float, float]  # km east, km north


@dataclass
class Village:
    code: str
    name: str
    area: int
    at: Point
    kind: str  # the truth
    in_file: str | None  # what the file says; wrong for a third
    has_data: bool = True
    half_side: float = 0.0  # km; 0: no outline, only the position
    houses: list[Point] = field(default_factory=list)


def degrees(point: Point) -> Point:
    """Latitude, longitude."""
    return SOUTH + point[1] / KM_NORTH, WEST + point[0] / KM_EAST


class District:
    """What is true. The tool only sees the files made from it."""

    def __init__(self, random: Random) -> None:
        self.villages: list[Village] = []
        radius = get_settings().village_radius_km
        for number in range(AREAS * VILLAGES):
            area, n = divmod(number, VILLAGES)
            kind = KINDS[number % len(KINDS)]
            wrong = random.random() < 1 / 3
            in_file = random.choice([k for k in KINDS if k != kind]) if wrong else kind
            at = (n * STEP + random.uniform(-1, 1), area * STEP + random.uniform(-1, 1))
            village = Village(f"V{number:02}", f"Village {number:02}", area, at, kind, in_file)
            if number < NO_DATA:
                village.has_data, village.in_file = False, None
                self.villages.append(village)
                continue
            density = random.uniform(*DENSITY[kind]) * (1 - random.uniform(*MISSING))
            if number % 2 or kind == "urban":  # an outline: a square of 0.3 to 0.8 km. Towns have one
                village.half_side = random.uniform(0.15, 0.4)
                count = round(density * (2 * village.half_side) ** 2)
                village.houses = [self._in_square(at, village.half_side, random) for _ in range(count)]
            else:
                count = round(density * pi * radius**2)
                village.houses = [self._in_circle(at, radius, random) for _ in range(count)]
            self.villages.append(village)

    @staticmethod
    def _in_square(at: Point, half: float, random: Random) -> Point:
        return at[0] + random.uniform(-half, half), at[1] + random.uniform(-half, half)

    @staticmethod
    def _in_circle(at: Point, radius: float, random: Random) -> Point:
        # 0.98: inside the database's circle, which has corners
        far, angle = radius * 0.98 * sqrt(random.random()), random.uniform(0, 2 * pi)
        return at[0] + far * cos(angle), at[1] + far * _sin(angle)

    # ------------------------------------------------------------ the files
    def tree(self) -> dict[str, object]:
        def node(code: str, level: str, children: list[object]) -> dict[str, object]:
            return {"code": code, "boundaryType": level, "children": children}

        areas: list[object] = [
            node(f"A{a}", "HealthArea", [node(v.code, "Village", []) for v in self.villages if v.area == a])
            for a in range(AREAS)
        ]
        names = {"D": "Area Score District"} | {f"A{a}": f"Area {a}" for a in range(AREAS)}
        return {
            "tree": [node("D", "District", areas)],
            "names": names | {v.code: v.name for v in self.villages},
        }

    def write_plan(self, path: Path) -> None:
        with path.open("w", encoding="utf-8", newline="") as file:
            out = csv.writer(file)
            out.writerow(
                ["Health Area", "Site", "Village", "Population", "Latitude", "Longitude", "Area Type"]
            )
            for v in self.villages:
                where = degrees(v.at) if v.has_data and not v.half_side else ("", "")
                out.writerow([f"Area {v.area}", f"Site {v.area}", v.name, 800, *where, v.in_file or ""])

    def outlines(self) -> bytes:
        def feature(v: Village) -> dict[str, object]:
            corners = [(-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1)]
            ring = [degrees((v.at[0] + x * v.half_side, v.at[1] + y * v.half_side))[::-1] for x, y in corners]
            shape = {"type": "Polygon", "coordinates": [ring]}
            return {"type": "Feature", "properties": {"boundary_code": v.code}, "geometry": shape}

        features = [feature(v) for v in self.villages if v.half_side]
        return json.dumps({"type": "FeatureCollection", "features": features}).encode()


def _sin(angle: float) -> float:
    return cos(angle - pi / 2)


class Roofs:
    """Stands for Google's file."""

    year, sha256 = 2023, "0" * 64

    def __init__(self, district: District) -> None:
        self.roofs = [Roof(*degrees(h), 40.0, 0.9) for v in district.villages for h in v.houses]

    def inside(self, box: Box) -> Iterator[Roof]:
        return (r for r in self.roofs if (r.latitude, r.longitude) in box)


# ---------------------------------------------------------------- the tool
def build(district: District) -> Demo:
    settings = get_settings()
    url = make_url(settings.require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    sessions = make_session_factory(create_engine(demo_url))
    with tempfile.TemporaryDirectory() as name:
        folder = Path(name)
        (folder / "tree.json").write_text(json.dumps(district.tree()), encoding="utf-8")
        district.write_plan(folder / "plan.csv")
        demo = Demo(
            MappingTools(sessions, LocalFileStore(folder / "store"), settings, llm=None),
            BoundaryTools(sessions, StaticBoundarySource(folder / "tree.json"), settings),
            file=folder / "plan.csv",
            boundary_code="D",
            not_in_hcm=(),
        )
    demo.roofs = Roofs(district)
    demo.build()  # reads the buildings around the positions
    demo.run(
        lambda db: load_shapes(
            db,
            settings,
            demo.plan_id,
            USER,
            file_name="outlines.geojson",
            data=district.outlines(),
            label="Invented outlines",
            data_year=2026,
            licence=None,
            boundaries=demo.boundaries,
            roofs=demo.roofs,
        )
    )
    return demo


# ---------------------------------------------------------------- the score
def score(demo: Demo, district: District) -> bool:
    numbers = demo.run(lambda db: load_numbers(db, demo.plan_id))
    places = demo.run(lambda db: list_places(db, demo.plan_id, limit=500))
    names = {r.place.id: r.place.name for r in places}
    found = {
        names[place]: values[AREA_TYPE] for place, values in numbers.values.items() if AREA_TYPE in values
    }
    title("Area type found vs the truth (villages with data)")
    table: Counter[tuple[str, str]] = Counter()
    right = with_data = silent = 0
    for v in district.villages:
        value = found[v.name]
        if not v.has_data:
            silent += value.formula is not None or TEMPLATE_DEFAULT not in value.flags
            continue
        with_data += 1
        right += value.final_value == v.kind
        table[v.kind, str(value.final_value)] += 1
    print(f"  {'truth':<14}{'found':<14}{'villages':>8}")
    for (truth, kind), count in sorted(table.items()):
        print(f"  {truth:<14}{kind:<14}{count:>8}")
    share = right / with_data
    print(
        f"  {right} of {with_data} right ({share:.0%}); the file was right for "
        f"{sum(v.in_file == v.kind for v in district.villages if v.has_data)}"
    )

    title("Villages without data")
    issues = demo.run(lambda db: list_issues(db, demo.plan_id))
    assumed = [i for i in issues if i.rule == ASSUMED and i.status == IssueStatus.OPEN]
    flagged = len(assumed[0].evidence["location_ids"]) if assumed else 0
    print(f"  {NO_DATA} without position or outline: {flagged} flagged as assumed, {silent} typed silently")
    differ = [i for i in issues if i.rule == DIFFERS and i.status == IssueStatus.OPEN]
    count = differ[0].evidence["village_count"] if differ else 0
    print(f"  file and density disagree for {count} village(s): one question")
    return share >= MIN_RIGHT and not silent and flagged == NO_DATA


def main() -> None:
    options = argparse.ArgumentParser()
    options.add_argument("--seed", type=int, default=2026)
    random = Random(options.parse_args().seed)  # noqa: S311 - invented data, not a secret
    district = District(random)
    roofs = sum(len(v.houses) for v in district.villages)
    title(f"{len(district.villages)} villages, {roofs:,} roofs, {NO_DATA} villages nobody has placed")
    demo = build(district)
    if not score(demo, district):
        sys.exit("The goal of L9 phase B is not reached.")
    print("\nGoal reached.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()

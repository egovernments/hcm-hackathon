"""L7 score: does every building get the right colour, are planted gaps found, how good are the camps?

    docker compose up -d db
    uv run python scripts/demo_L7_score.py [--seed 2026]

An invented district with four health areas of eight villages, neighbours around it and ten hamlets that no
file has. Half of the villages have an outline, the others only a position. What is right is known, because
it was invented; the camps are compared with trying every combination.
Fails if less than 9 of 10 hamlets are found, a neighbour's building is called a gap, a building has no or
two colours, or a choice of camps reaches less than 95% of the best possible one.
Hamlets at the edge of the district are not part of this: the tool does not see them without its outline.
It shows that the checks work, not how good they are on a real district.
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
from itertools import combinations, product
from math import cos, dist, pi, radians, sin
from pathlib import Path
from random import Random

from demo_L4 import USER, Demo, title
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.adapters.db.models import BuildingStatus, IssueStatus, LocationLevel
from app.adapters.db.session import make_session_factory
from app.adapters.geo import Box, Roof
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.services.boundary_matching.commands import BoundaryTools
from app.services.buildings.queries import STATUSES, MapPoints, camps_view, map_points
from app.services.buildings.shapes import load_shapes
from app.services.buildings.switch import switch_on
from app.services.issues.commands import list_issues
from app.services.mapping.propose import MappingTools
from app.services.microplans.commands import get_microplan
from app.services.planning.places import Placement, Position, set_positions
from app.services.planning.queries import list_places

AREAS, VILLAGES, STEP = 4, 8, 5.0  # health areas side by side, villages in each, km between villages
NEIGHBOURS, HAMLETS = 8, 10
REACH_KM, CAMPS = 3.0, 4
MIN_FOUND, MIN_CAMPS = 0.9, 0.95
SOUTH, WEST = 10.0, 15.0
KM_NORTH, KM_EAST = 110.61, 111.32 * cos(radians(10.1))  # one degree here

Point = tuple[float, float]  # km east, km north


@dataclass
class Place:
    code: str
    name: str
    at: Point
    area: int = -1
    people: int = 0
    outline: list[Point] = field(default_factory=list)  # empty: only its position is known
    houses: list[Point] = field(default_factory=list)


def bend(area: int) -> float:
    """The border is not straight: the neighbours lie in its bays, so between villages of the district."""
    return area % 2 * 4.0


def degrees(point: Point) -> Point:
    """Latitude, longitude."""
    return SOUTH + point[1] / KM_NORTH, WEST + point[0] / KM_EAST


class District:
    """What is true. The tool only sees the files made from it."""

    def __init__(self, random: Random) -> None:
        self.villages = []
        for number in range(AREAS * VILLAGES):
            area, n = divmod(number, VILLAGES)
            # Every second row of villages is shifted: no village has the same distances as another one.
            at = (area * 2 * STEP + n % 2 * STEP, n // 2 * STEP + n % 2 * 1.5 + bend(area))
            at = (at[0] + random.uniform(-0.7, 0.7), at[1] + random.uniform(-0.7, 0.7))
            village = Place(f"V{number:02}", f"Village {number:02}", at, area, random.randint(200, 1500))
            self._settle(village, village.people // 5, random)
            if number % 2:
                village.outline = self._outline(village, random)
            self.villages.append(village)
        self.neighbours = []
        for number in range(NEIGHBOURS):
            place = Place(f"N{number}", "", (number * STEP + random.uniform(-1, 1), bend(number // 2) - 3.4))
            self._settle(place, random.randint(40, 150), random)
            place.outline = self._outline(place, random)
            self.neighbours.append(place)
        self.hamlets: list[Place] = []
        while len(self.hamlets) < HAMLETS:
            # Between the villages. At the edge nobody knows whose land it is without the district's outline.
            east = random.uniform(0, AREAS * 2 * STEP - STEP)
            at = (east, bend(int(east // (2 * STEP))) + random.uniform(0, 3 * STEP))
            away = [dist(at, p.at) for p in (*self.villages, *self.neighbours)]
            if min(away) > 2.3 and all(dist(at, h.at) > 1.2 for h in self.hamlets):
                hamlet = Place(f"H{len(self.hamlets)}", "", at)
                self._settle(hamlet, random.randint(12, 60), random, spread=0.1)
                self.hamlets.append(hamlet)

    @staticmethod
    def _settle(place: Place, houses: int, random: Random, spread: float = 0.35) -> None:
        while len(place.houses) < houses:
            house = (random.gauss(place.at[0], spread), random.gauss(place.at[1], spread))
            if dist(house, place.at) < 3 * spread:
                place.houses.append(house)

    @staticmethod
    def _outline(place: Place, random: Random) -> list[Point]:
        """A crooked shape around all of its houses."""
        corners = []
        for n in range(16):
            far, angle = random.uniform(1.15, 1.6), 2 * pi * n / 16
            corners.append((place.at[0] + far * cos(angle), place.at[1] + far * sin(angle)))
        return [*corners, corners[0]]

    # ------------------------------------------------------------ the files
    def tree(self) -> dict[str, object]:
        def node(code: str, level: str, children: list[object]) -> dict[str, object]:
            return {"code": code, "boundaryType": level, "children": children}

        areas: list[object] = [
            node(f"A{a}", "HealthArea", [node(v.code, "Village", []) for v in self.villages if v.area == a])
            for a in range(AREAS)
        ]
        names = {"D": "Score District"} | {f"A{a}": f"Area {a}" for a in range(AREAS)}
        return {
            "tree": [node("D", "District", areas)],
            "names": names | {v.code: v.name for v in self.villages},
        }

    def write_plan(self, path: Path) -> None:
        with path.open("w", encoding="utf-8", newline="") as file:
            out = csv.writer(file)
            out.writerow(["Health Area", "Site", "Village", "Population", "Latitude", "Longitude"])
            for v in self.villages:
                out.writerow([f"Area {v.area}", f"Site {v.area}", v.name, v.people, *degrees(v.at)])

    def outlines(self) -> bytes:
        def feature(place: Place) -> dict[str, object]:
            ring = [degrees(corner)[::-1] for corner in place.outline]
            shape = {"type": "Polygon", "coordinates": [ring]}
            return {"type": "Feature", "properties": {"boundary_code": place.code}, "geometry": shape}

        places = [p for p in (*self.villages, *self.neighbours) if p.outline]
        return json.dumps({"type": "FeatureCollection", "features": [feature(p) for p in places]}).encode()


class Roofs:
    """Stands for Google's file."""

    year, sha256 = 2023, "0" * 64

    def __init__(self, district: District) -> None:
        places = (*district.villages, *district.neighbours, *district.hamlets)
        self.roofs = [Roof(*degrees(house), 40.0, 0.9) for place in places for house in place.houses]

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
    roofs = Roofs(district)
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
    demo.roofs = roofs
    demo.build()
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
        )
    )
    demo.run(lambda db: switch_on(db, demo.plan_id, USER, roofs))
    return demo


def place_sites(demo: Demo, district: District) -> None:
    """In the first village of each health area."""
    ids = {r.place.name: r.place.id for r in demo.run(lambda db: list_places(db, demo.plan_id, limit=500))}
    for v in district.villages[::VILLAGES]:
        put_in(demo, ids[f"Site {v.area}"], ids[v.name])


def put_in(demo: Demo, site_id: str, village_id: str) -> None:
    placement = Placement(site_id, Position(located_in_id=village_id), "Invented")
    demo.run(lambda db: set_positions(db, demo.plan_id, USER, [placement]))


# ---------------------------------------------------------------- one colour each
def score_colours(demo: Demo, district: District) -> bool:
    def points(around: str | None = None, km: float = 4) -> MapPoints:
        return demo.run(
            lambda db: map_points(db, get_microplan(db, demo.plan_id), around=around, km=km, limit=50_000)
        )

    title("Every building has one colour")
    everything = points()
    colour = {(lat, lon): STATUSES[status] for lat, lon, status in everything.points}
    whole = len(colour) == everything.total == len(everything.points)
    truth = {tuple(degrees(h)): "neighbour" for p in district.neighbours for h in p.houses}
    truth |= {tuple(degrees(h)): "village" for p in district.villages for h in p.houses}
    truth |= {tuple(degrees(h)): "hamlet" for p in district.hamlets for h in p.houses}
    table = Counter((truth[at], status) for at, status in colour.items())
    for (kind, status), number in sorted(table.items()):
        print(f"  {kind:<12}{status:<16}{number:>6,}")

    # What this layer is for: looking at one village must not turn the next one red.
    villages = demo.run(lambda db: list_places(db, demo.plan_id, level=LocationLevel.SETTLEMENT, limit=500))
    other = sum(
        colour[lat, lon] != STATUSES[status]
        for r in villages
        for lat, lon, status in points(r.place.id).points
    )
    print(f"  {everything.total:,} buildings, {len(villages)} views of one village, {other} other colours")
    red = sum(n for (kind, s), n in table.items() if kind != "hamlet" and s == BuildingStatus.GAP.value)
    print(f"  buildings of a village or neighbour that are called a gap: {red}")
    seen = sum(n for (kind, _), n in table.items() if kind == "neighbour")
    return whole and seen > 100 and not other and not red


# ---------------------------------------------------------------- hamlets
def score_gaps(demo: Demo, district: District) -> bool:
    title("Hamlets that no file has")
    # Open only: the first build looks before the outlines are in; the engine closes what they explain.
    issues = demo.run(lambda db: list_issues(db, demo.plan_id))
    found = [i for i in issues if i.rule == "missed_settlement" and i.status == IssueStatus.OPEN]
    raised = [degrees_to_km(i.evidence["latitude"], i.evidence["longitude"]) for i in found]
    hits = [h for h in district.hamlets if any(dist(h.at, at) < 0.3 for at in raised)]
    wrong = sum(all(dist(h.at, at) >= 0.3 for h in district.hamlets) for at in raised)
    print(f"  {len(hits)} of {HAMLETS} found, {wrong} false alarms")
    return len(hits) >= MIN_FOUND * HAMLETS and not wrong


def degrees_to_km(latitude: float, longitude: float) -> Point:
    return (longitude - WEST) * KM_EAST, (latitude - SOUTH) * KM_NORTH


# ---------------------------------------------------------------- camps
def score_camps(demo: Demo, district: District) -> bool:
    """Our own count of the people in reach, from the invented houses, for the tool's choice and for all."""
    title(f"People within {REACH_KM:g} km after 0 to {CAMPS} extra camps")
    view = demo.run(lambda db: camps_view(db, get_microplan(db, demo.plan_id), CAMPS))
    best = best_possible(district)
    print(f"  {'camps':<8}{'the tool':>10}{'best possible':>16}")
    worst = 1.0
    for step in view.steps:
        chosen: list[list[Point]] = [[] for _ in range(AREAS)]
        for camp in step.camps:
            chosen[int(camp.health_area[-1])].append(degrees_to_km(camp.latitude, camp.longitude))
        ours = sum(in_reach(district, area, camps) for area, camps in enumerate(chosen))
        top = best[step.extra_camps]
        worst = min(worst, ours / top)
        print(f"  {step.extra_camps:<8}{ours:>10,.0f}{top:>16,.0f}{ours / top:>9.1%}")
    return worst >= MIN_CAMPS and len(view.steps) == CAMPS + 1


def share(village: Place, place: Point) -> float:
    return village.people * sum(dist(h, place) <= REACH_KM for h in village.houses) / len(village.houses)


def in_reach(district: District, area: int, camps: list[Point]) -> float:
    villages = district.villages[area * VILLAGES : (area + 1) * VILLAGES]
    return sum(max(share(v, place) for place in (villages[0].at, *camps)) for v in villages)


def area_of(district: District, hamlet: Place) -> int:
    """A camp only serves its own health area, and a hamlet belongs to that of the nearest village."""
    return min(district.villages, key=lambda v: dist(v.at, hamlet.at)).area


def best_possible(district: District) -> list[float]:
    """Every combination of villages and hamlets, in every division between the health areas."""
    by_area = []
    for area in range(AREAS):
        villages = district.villages[area * VILLAGES : (area + 1) * VILLAGES]
        places = [v.at for v in villages[1:]]
        places += [h.at for h in district.hamlets if area_of(district, h) == area]
        table = [[share(v, place) for v in villages] for place in places]
        start = [share(v, villages[0].at) for v in villages]
        values = []
        for count in range(CAMPS + 1):
            sets = combinations(table, min(count, len(table)))
            values.append(max(sum(map(max, zip(start, *rows, strict=True))) for rows in sets))
        by_area.append(values)
    ways = [w for w in product(range(CAMPS + 1), repeat=AREAS) if sum(w) <= CAMPS]
    return [
        max(sum(by_area[a][n] for a, n in enumerate(w)) for w in ways if sum(w) <= total)
        for total in range(CAMPS + 1)
    ]


def main() -> None:
    options = argparse.ArgumentParser()
    options.add_argument("--seed", type=int, default=2026)
    random = Random(options.parse_args().seed)  # noqa: S311 - invented data, not a secret
    district = District(random)
    title(f"{len(district.villages)} villages, {NEIGHBOURS} neighbours, {HAMLETS} hamlets nobody listed")
    demo = build(district)
    place_sites(demo, district)
    results = [score(demo, district) for score in (score_colours, score_gaps, score_camps)]
    if not all(results):
        sys.exit("At least one goal of L7 is not reached.")
    print("\nAll goals reached.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()

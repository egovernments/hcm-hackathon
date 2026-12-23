"""L6 score: how many planted errors does the comparison find, and how often is it wrong?

    docker compose up -d db
    uv run python scripts/demo_L6_score.py [--seed 2026]

An invented district of 240 villages. The file and the golden set each count the people with small errors of
their own (NOISE). Then some numbers of the file are made wrong and some villages are left out.
The result depends on NOISE, which is a guess: it shows that the check works, not how good it is on real data.
Fails if less than 9 of 10 planted errors are found or more than 1 of 20 good villages is reported.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from random import Random

from demo_L4 import USER, Demo, title
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.adapters.db.models import ReferenceSource
from app.adapters.db.session import make_session_factory
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.services.boundary_matching.commands import BoundaryTools
from app.services.issues.commands import list_issues
from app.services.mapping.propose import MappingTools
from app.services.outside_data.checks import MISSING, VILLAGE_GAP
from app.services.outside_data.commands import load_golden_set
from app.services.outside_data.queries import list_comparisons

AREAS, VILLAGES = 12, 20  # health areas; villages in each
NOISE = 0.05  # standard deviation of an honest count, as a share of the truth
TOO_LOW, TOO_HIGH, LEFT_OUT = 12, 6, 5  # planted errors
WRONG_BY = (0.20, 0.35)
MIN_FOUND, MAX_FALSE_ALARMS = 0.9, 0.05
SYLLABLES = (
    "ba",
    "da",
    "dou",
    "gou",
    "ka",
    "kem",
    "la",
    "lo",
    "ma",
    "mi",
    "mou",
    "na",
    "ndi",
    "ro",
    "sa",
    "ti",
)


@dataclass
class Village:
    code: str
    name: str
    area: int
    registered: int  # by the last campaign
    in_file: int | None  # None: left out
    planted: str = ""


def invent(random: Random) -> list[Village]:
    names: set[str] = set()
    while len(names) < AREAS * VILLAGES:
        names.add("".join(random.choices(SYLLABLES, k=4)).capitalize())
    villages = []
    for i, name in enumerate(sorted(names, key=lambda _: random.random())):
        truth = random.randint(300, 2500)
        registered, in_file = (round(truth * random.gauss(1, NOISE)) for _ in range(2))
        area = i // VILLAGES
        villages.append(Village(f"V{i:03}", name, area, registered, in_file))
    wrong = random.sample(villages, TOO_LOW + TOO_HIGH + LEFT_OUT)
    for i, village in enumerate(wrong):
        by, number = random.uniform(*WRONG_BY), village.in_file or 0
        if i < TOO_LOW:
            village.planted, village.in_file = "too low", round(number * (1 - by))
        elif i < TOO_LOW + TOO_HIGH:
            village.planted, village.in_file = "too high", round(number * (1 + by))
        else:
            village.planted, village.in_file = "left out", None
    return villages


def write_tree(path: Path, villages: list[Village]) -> None:
    """The district in the format of the HCM tree of the tests."""

    def node(code: str, level: str, children: list[object]) -> dict[str, object]:
        return {"code": code, "boundaryType": level, "children": children}

    areas = [
        node(f"A{a}", "HealthArea", [node(v.code, "Village", []) for v in villages if v.area == a])
        for a in range(AREAS)
    ]
    names = {"D": "Score District"} | {f"A{a}": f"Area {chr(65 + a)}" for a in range(AREAS)}
    names |= {v.code: v.name for v in villages}
    tree = {"tree": [node("D", "District", list(areas))], "names": names}
    path.write_text(json.dumps(tree), encoding="utf-8")


def write_plan(path: Path, villages: list[Village]) -> None:
    with path.open("w", encoding="utf-8", newline="") as file:
        out = csv.writer(file)
        out.writerow(["Health Area", "Site", "Village", "Population"])
        for i, v in enumerate(villages):
            if v.in_file is not None:
                area = f"Area {chr(65 + v.area)}"
                out.writerow([area, f"Site {area[-1]}{i % VILLAGES // 5 + 1}", v.name, v.in_file])


def golden_csv(villages: list[Village], random: Random) -> bytes:
    """Households of up to 5 people around the middle of each village."""
    lines = ["boundary_code,latitude,longitude,people"]
    for i, v in enumerate(villages):
        latitude, longitude = 10 + i // VILLAGES * 0.2, 15 + i % VILLAGES * 0.05
        for left in range(v.registered, 0, -5):
            at = f"{random.gauss(latitude, 0.003):.5f},{random.gauss(longitude, 0.003):.5f}"
            lines.append(f"{v.code},{at},{min(left, 5)}")
    return "\n".join(lines).encode()


def build(villages: list[Village], random: Random) -> Demo:
    settings = get_settings()
    url = make_url(settings.require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    sessions = make_session_factory(create_engine(demo_url))
    with tempfile.TemporaryDirectory() as name:
        folder = Path(name)
        write_tree(folder / "tree.json", villages)
        write_plan(folder / "plan.csv", villages)
        demo = Demo(
            MappingTools(sessions, LocalFileStore(folder / "store"), settings, llm=None),
            BoundaryTools(sessions, StaticBoundarySource(folder / "tree.json"), settings),
            file=folder / "plan.csv",
            boundary_code="D",
            not_in_hcm=(),
        )
    demo.run(
        lambda db: load_golden_set(
            db,
            settings,
            demo.plan_id,
            USER,
            file_name="golden.csv",
            data=golden_csv(villages, random),
            label="Invented registrations",
            data_year=2025,
            boundaries=demo.boundaries,
        )
    )
    demo.build()
    return demo


def score(demo: Demo, villages: list[Village]) -> bool:
    """Compares the issues of the tool with what was planted."""
    rows = demo.run(
        lambda db: list_comparisons(db, demo.plan_id, source=ReferenceSource.GOLDEN_SET, limit=500)
    )
    gaps = {r.boundary_code: r.gap_percent for r in rows}
    code_of = {r.location_id: r.boundary_code for r in rows if r.location_id}
    issues = demo.run(lambda db: list_issues(db, demo.plan_id))
    reported = {code_of[i.location_id or ""] for i in issues if i.rule == VILLAGE_GAP}
    reported |= {i.evidence["boundary_code"] for i in issues if i.rule == MISSING}

    title("Planted errors")
    for kind in ("too low", "too high", "left out"):
        planted = [v for v in villages if v.planted == kind]
        missed = [f"{v.name} ({gaps[v.code]:+.1f}%)" for v in planted if v.code not in reported]
        found = len(planted) - len(missed)
        names = f"; missed: {', '.join(missed)}" if missed else ""
        print(f"  {kind:<10}{found:>3} of {len(planted):<3} found{names}")
    good = {v.code for v in villages if not v.planted}
    wrong = {v.code for v in villages if v.planted}
    found_share, false_share = len(reported & wrong) / len(wrong), len(reported & good) / len(good)
    print(f"  all       {found_share:>7.0%} found")
    print(f"  false alarms: {len(reported & good)} of {len(good)} good villages ({false_share:.1%})")

    title("The same with another limit (MP_SOURCE_GAP_PERCENT)")
    print(f"  {'limit':<8}{'wrong numbers found':>20}{'false alarms':>15}")
    numbers = [v for v in villages if v.planted in ("too low", "too high")]
    for limit in (10, 15, 20, 25, 30):
        over = {code for code, gap in gaps.items() if gap is not None and abs(gap) > limit}
        hits = f"{sum(v.code in over for v in numbers)} of {len(numbers)}"
        print(f"  {f'{limit}%':<8}{hits:>20}{len(over & good):>15}")
    return found_share >= MIN_FOUND and false_share <= MAX_FALSE_ALARMS


def main() -> None:
    options = argparse.ArgumentParser()
    options.add_argument("--seed", type=int, default=2026)
    random = Random(options.parse_args().seed)  # noqa: S311 - invented data, not a secret
    villages = invent(random)
    title(f"{len(villages)} invented villages, {sum(1 for v in villages if v.planted)} planted errors")
    if not score(build(villages, random), villages):
        sys.exit("The comparison finds too little or reports too much.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()

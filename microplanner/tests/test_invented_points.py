"""The households and buildings of the test district: invented, and always the same."""

from __future__ import annotations

import csv
from collections import Counter
from pathlib import Path

import invented_points
from invented_points import VILLAGES, buildings, households


def test_every_village_has_its_households_and_people() -> None:
    count: Counter[str] = Counter()
    people: Counter[str] = Counter()
    for row in csv.DictReader(households().decode().splitlines()):
        count[row["boundary_code"]] += 1
        people[row["boundary_code"]] += int(row["people"])
        assert 2 <= int(row["people"]) <= 9
    assert count == {v.code: v.households for v in VILLAGES}
    assert people == {v.code: v.people for v in VILLAGES}


def test_a_second_run_makes_the_same_files(tmp_path: Path) -> None:
    invented_points.write(tmp_path / "one")
    households.cache_clear()
    buildings.cache_clear()
    invented_points.write(tmp_path / "two")
    for name in (invented_points.HOUSEHOLDS, invented_points.BUILDINGS):
        assert (tmp_path / "one" / name).read_bytes() == (tmp_path / "two" / name).read_bytes()

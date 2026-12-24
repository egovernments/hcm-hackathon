"""The file with roofs on the server (Ch 10.9)."""

from __future__ import annotations

import gzip
from pathlib import Path

import pytest

from app.adapters.geo import Box, OpenBuildingsFile, Roof, build_roof_source
from app.adapters.geo.buildings import cut_out
from app.core.config import ConfigurationError, get_settings

WORLD = Box(-90, -180, 90, 180)
# As Google writes it: more columns than we read, in its own order.
GOOGLE = """latitude,longitude,area_in_meters,confidence,geometry,full_plus_code
10.10,15.20,42.5,0.81,"POLYGON((15.1 10.1, 15.2 10.1, 15.2 10.2, 15.1 10.1))",7F2F4622+22
10.30,15.20,9.1,0.66,"POLYGON((15.1 10.1, 15.2 10.1, 15.2 10.2, 15.1 10.1))",7F2F4622+23
"""


def write(folder: Path, text: str, name: str = "roofs.csv") -> Path:
    path = folder / name
    path.write_bytes(gzip.compress(text.encode()) if name.endswith(".gz") else text.encode())
    return path


@pytest.mark.parametrize("name", ["roofs.csv", "roofs.csv.gz"])
def test_what_google_publishes(tmp_path: Path, name: str) -> None:
    source = OpenBuildingsFile(write(tmp_path, GOOGLE, name), 2023)
    assert list(source.inside(WORLD)) == [Roof(10.10, 15.20, 42.5, 0.81), Roof(10.30, 15.20, 9.1, 0.66)]
    assert len(source.sha256) == 64 and source.year == 2023


def test_only_the_box(tmp_path: Path) -> None:
    source = OpenBuildingsFile(write(tmp_path, GOOGLE), 2023)
    assert [r.latitude for r in source.inside(Box(10.10, 15.20, 10.2, 15.3))] == [10.10]  # the edge counts
    assert list(source.inside(Box(10, 15.3, 11, 16))) == []


def test_cut_out(tmp_path: Path) -> None:
    source = OpenBuildingsFile(write(tmp_path, GOOGLE), 2023)
    out = tmp_path / "district.csv"
    assert cut_out(source, Box(10.2, 15, 11, 16), out) == 1
    assert list(OpenBuildingsFile(out, 2023).inside(WORLD)) == [Roof(10.30, 15.20, 9.1, 0.66)]
    with pytest.raises(FileExistsError):
        cut_out(source, WORLD, out)
    assert cut_out(source, Box(0, 0, 1, 1), tmp_path / "nothing.csv") == 0


def test_settings(tmp_path: Path) -> None:
    settings = get_settings()
    nothing = settings.model_copy(update={"buildings_file": None})
    assert build_roof_source(nothing) is None
    path = write(tmp_path, GOOGLE)
    ready = settings.model_copy(update={"buildings_file": path, "buildings_year": 2023})
    source = build_roof_source(ready)
    assert source is not None and source.year == 2023
    with pytest.raises(ConfigurationError, match="MP_BUILDINGS_YEAR"):
        build_roof_source(ready.model_copy(update={"buildings_year": None}))


@pytest.mark.parametrize(
    ("text", "name", "why"),
    [
        ("", "a.csv", "no column latitude"),
        ("latitude,longitude,confidence\n", "a.csv", "no column area_in_meters"),
        (GOOGLE.replace("10.10,", "ten,", 1), "a.csv", "could not convert"),
        ("latitude,longitude,area_in_meters,confidence\n1,2\n", "a.csv", "out of range"),
        (None, "missing.csv", "No such file"),
        (None, "plain.csv.gz", "gzip"),
    ],
)
def test_files_that_stop_the_server(tmp_path: Path, text: str | None, name: str, why: str) -> None:
    """At the start, not in the middle of a build."""
    path = tmp_path / name
    if text is not None:
        write(tmp_path, text, name)
    elif name.endswith(".gz"):
        path.write_text(GOOGLE)
    settings = get_settings().model_copy(update={"buildings_file": path, "buildings_year": 2023})
    with pytest.raises(ConfigurationError, match=why):
        build_roof_source(settings)


def test_a_maker_who_gives_no_confidence(tmp_path: Path) -> None:
    """Microsoft. Cut out again, the cell stays empty."""
    path = write(tmp_path, "latitude,longitude,area_in_meters,confidence\n10.10,15.20,42.5,\n")
    source = OpenBuildingsFile(path, 2023)
    assert list(source.inside(WORLD)) == [Roof(10.10, 15.20, 42.5, None)]
    cut_out(source, WORLD, tmp_path / "again.csv")
    assert list(OpenBuildingsFile(tmp_path / "again.csv", 2023).inside(WORLD)) == [
        Roof(10.10, 15.20, 42.5, None)
    ]

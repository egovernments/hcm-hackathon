"""Cut the area of a district out of Google's files, for ``MP_BUILDINGS_FILE``.

    uv run python scripts/cut_buildings.py 1a1_buildings.csv.gz --box 9.9 15.0 10.5 15.6 --out district.csv

Download the file (or files) that cover the district from https://sites.research.google/open-buildings/;
the smaller "points" files are enough. The box is south, west, north, east, a little larger than the district.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from app.adapters.geo import Box, OpenBuildingsFile
from app.adapters.geo.buildings import cut_out


def main() -> None:
    options = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    options.add_argument("file", type=Path)
    options.add_argument(
        "--box", type=float, nargs=4, required=True, metavar=("SOUTH", "WEST", "NORTH", "EAST")
    )
    options.add_argument("--out", type=Path, required=True, help="must not exist yet")
    given = options.parse_args()
    south, west, north, east = given.box
    if not (south < north and west < east):
        sys.exit("The box must be south, west, north, east.")
    if given.out.exists():
        sys.exit(f"{given.out} exists already.")
    count = cut_out(OpenBuildingsFile(given.file, year=0), Box(*given.box), given.out)
    print(f"{count:,} buildings written to {given.out}")


if __name__ == "__main__":
    main()

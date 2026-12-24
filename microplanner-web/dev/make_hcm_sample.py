"""Load a SYNTHETIC copy of HCM's tables into the local dev database, made from the test fixtures.

    cd microplanner && uv run python ../microplanner-web/dev/make_hcm_sample.py

Writes the loader's input files to a temporary folder (nothing is kept in the repository) and runs
microplanner/scripts/load_hcm_tables.py with --replace, so it can be run again. The loader only replaces a
schema "hcm" that it made itself, never the tables of a real HCM.

* boundaries: tests/fixtures/boundaries.json (the tree of "Test District")
* outlines:   tests/fixtures/shapes.geojson
* households: those of scripts/invented_points.py, one invented household per row
* facilities: a small invented workbook, sheet "microplan_facility". Two facilities are named like the
  sites of tests/fixtures/messy_microplan.csv and have a position, so a build suggests them (issue
  "last_site_place"); one has only a village.
* staff:      microplanner/scripts/demo_staff.py, invented people for the health areas

Afterwards run_api.py (next to this file) reads these tables.
All data is invented: never put real HCM data here.
"""

from __future__ import annotations

import csv
import subprocess
import sys
import tempfile
from pathlib import Path

from openpyxl import Workbook

from app.core.config import PROJECT_DIR

FIXTURES = PROJECT_DIR / "tests" / "fixtures"

sys.path.insert(0, str(PROJECT_DIR / "scripts"))
import invented_points  # noqa: E402  # needs the path above
LOADER = PROJECT_DIR / "scripts" / "load_hcm_tables.py"
STAFF = PROJECT_DIR / "scripts" / "demo_staff.py"
REGISTERED_ON = "2024-06-01"

FACILITY_COLUMNS = [
    "facility_code",
    "facility_name",
    "facility_type",
    "facility_status",
    "boundary_code",
    "facility_capacity_bales",
    "latitude",
    "longitude",
]
# Invented, near the invented households. The names are those of the sites in messy_microplan.csv.
FACILITIES = [
    ["DEV_FAC_1", "Site Alpha 1", "Health Centre", "Permanent", "TST_A_V1", 40, 10.1012, 15.2011],
    ["DEV_FAC_2", "Site Beta 1", "Health Centre", "Permanent", "TST_B_V1", 25, 10.2497, 15.3488],
    ["DEV_FAC_3", "CS Dembe", "Health Post", "Temporary", "TST_A_V3", None, None, None],
]


def households(target: Path) -> int:
    with target.open("w", encoding="utf-8", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["household_id", "village_code", "lat", "lon", "members"])
        count = 0
        for count, row in enumerate(csv.DictReader(invented_points.households().decode().splitlines()), start=1):
            key = f"DEV_HH_{count:05d}"
            writer.writerow([key, row["boundary_code"], row["latitude"], row["longitude"], row["people"]])
    return count


def facilities(target: Path) -> None:
    book = Workbook()
    book.active.title = "Readme"
    book.active.append(["Synthetic facilities for local development"])
    sheet = book.create_sheet("microplan_facility")
    sheet.append(FACILITY_COLUMNS)
    for row in FACILITIES:
        sheet.append(row)
    book.save(target)


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="hcm_sample_") as folder:
        work = Path(folder)
        made = households(work / "households.csv")
        facilities(work / "facilities.xlsx")
        print(f"Synthetic sample: {made} households, {len(FACILITIES)} facilities (in {work})", flush=True)
        command = [
            sys.executable,
            str(LOADER),
            "--boundaries", str(FIXTURES / "boundaries.json"),
            "--outlines", str(FIXTURES / "shapes.geojson"),
            "--households", str(work / "households.csv"),
            "--registered-on", REGISTERED_ON,
            "--facilities", str(work / "facilities.xlsx"),
            "--replace",
        ]  # fmt: skip
        for step in (command, [sys.executable, str(STAFF)]):
            done = subprocess.run(step, cwd=PROJECT_DIR, check=False)  # noqa: S603 - our own scripts
            if done.returncode:
                sys.exit(done.returncode)
    print("Loaded into the schema hcm. Start the dev API: uv run python ../microplanner-web/dev/run_api.py")


if __name__ == "__main__":
    main()

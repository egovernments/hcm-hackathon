"""Read the households that the last campaign registered (docs/database.md, Ch 10.5).

An export of HCM's household service can have names and phone numbers in it. Only four columns are read,
positions are rounded to about 100 m, and the file itself is not kept (D8).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection
from dataclasses import dataclass
from typing import Any

from app.adapters.file_readers import ReadLimits, UnreadableFileError
from app.adapters.file_readers.csv_reader import CsvReader
from app.core.errors import InvalidInputError
from app.services.planning.tree import usable_point
from app.utils.numbers import to_number
from app.utils.text import words

# Our name of a column -> how HCM's household service and people write it, in small letters without signs.
COLUMNS = {
    "boundary_code": {"boundarycode", "localitycode", "locality", "code"},
    "latitude": {"latitude", "lat"},
    "longitude": {"longitude", "lon", "lng", "long"},
    "people": {"people", "membercount", "members", "householdsize"},
}
LARGEST_HOUSEHOLD = 1000  # the same limit as in HCM
DECIMALS = 3  # of a degree: about 100 m

NOT_IN_AREA = "not_in_the_area_of_the_plan"
UNREADABLE = "without_a_code_or_number_of_people"


@dataclass(frozen=True, slots=True)
class Household:
    boundary_code: str
    people: int
    point: tuple[float, float] | None  # latitude, longitude


@dataclass(frozen=True)
class Households:
    used: list[Household]
    skipped: dict[str, int]


def read_households(name: str, data: bytes, codes: Collection[str], limits: ReadLimits) -> Households:
    """``codes``: the boundaries of the plan. The file may cover the whole country."""
    if not name.lower().endswith(CsvReader.extensions):
        raise InvalidInputError("the households must be a CSV file")
    try:
        [sheet] = CsvReader().read("", name, data, limits)
    except UnreadableFileError as exc:
        raise InvalidInputError(str(exc)) from exc
    rows = iter(sheet.rows)
    at = _columns(next(rows, []))
    used: list[Household] = []
    skipped: Counter[str] = Counter()
    for row in rows:
        if not any(str(cell).strip() for cell in row):
            continue
        cells = {column: row[index] if index < len(row) else None for column, index in at.items()}
        household = _household(cells)
        if household is None:
            skipped[UNREADABLE] += 1
        elif household.boundary_code not in codes:
            skipped[NOT_IN_AREA] += 1
        else:
            used.append(household)
    if not used:
        why = (
            ", ".join(f"{n} {reason.replace('_', ' ')}" for reason, n in skipped.items()) or "it has no rows"
        )
        raise InvalidInputError(f"no household of this file can be used: {why}")
    return Households(used, dict(skipped))


def _columns(header: list[Any]) -> dict[str, int]:
    names = [words(cell).replace(" ", "") for cell in header]
    found = {}
    for column, spellings in COLUMNS.items():
        at = [index for index, name in enumerate(names) if name in spellings]
        if len(at) != 1:
            problem = "is missing" if not at else "is there more than once"
            raise InvalidInputError(
                f"the first row must name the columns {', '.join(COLUMNS)}: {column} {problem}"
            )
        found[column] = at[0]
    return found


def _household(cells: dict[str, Any]) -> Household | None:
    code, people = str(cells["boundary_code"] or "").strip(), to_number(cells["people"])
    return usable_household(code, people, to_number(cells["latitude"]), to_number(cells["longitude"]))


def usable_household(code: str, people: Any, latitude: Any, longitude: Any) -> Household | None:
    if not code or not isinstance(people, int) or not 0 < people <= LARGEST_HOUSEHOLD:
        return None
    point = usable_point(latitude, longitude)
    # Without a position the people still count for their village.
    return Household(code, people, point and (round(point[0], DECIMALS), round(point[1], DECIMALS)))

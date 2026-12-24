"""What the tools share: the plan, the changes worked out so far, and finding a health area by name."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from rapidfuzz import fuzz, process
from sqlalchemy.orm import Session

from app.adapters.db.models import Location, LocationLevel, Microplan
from app.core.errors import InvalidInputError, NotFoundError
from app.services.planning.queries import list_places
from app.services.planning.story import TotalChange
from app.utils.text import norm

ROWS = 30  # of a list; the answer says how many there are
PLACES = 5000  # searched by name
ALIKE = 85  # of 100: "Site Alfa" is "Site Alpha"
_DIGITS = re.compile(r"\d+")


@dataclass(frozen=True)
class ProposedChange:
    """One figure, for the whole plan or for one health area."""

    key: str
    location_id: str | None
    area: str | None  # its name; None: the whole plan
    unit: str | None
    before: float
    value: float
    undo: float | None  # the value that takes it back; None: the health area had no figure of its own
    more_nets_percent: float | None  # a buffer, as it was asked for


@dataclass(frozen=True)
class Proposal:
    """Changes that were worked out together, not stored. The user makes them with ``POST /rates/apply``."""

    changes: list[ProposedChange]
    totals: list[TotalChange]


@dataclass
class Desk:
    session: Session
    plan: Microplan
    proposals: list[Proposal] = field(default_factory=list)  # more than one: alternatives
    limits: list[str] = field(default_factory=list)  # that were not kept, in words with their numbers
    known: set[float] = field(default_factory=set)  # numbers to calculate with


def plain(name: str) -> str:
    """Without accents and capitals. A name in another script stays as it is."""
    return norm(name) or name.casefold().strip()


def alike(name: str, names: list[str]) -> list[int]:
    """Where the names are that are spelled like this one; "Site 1" is not "Site 2"."""
    wanted = plain(name)
    choices = {n: plain(other) for n, other in enumerate(names)}
    exact = [n for n, other in choices.items() if other == wanted]
    if exact:
        return exact
    same_numbers = {n: o for n, o in choices.items() if _DIGITS.findall(o) == _DIGITS.findall(wanted)}
    hits = process.extract(wanted, same_numbers, scorer=fuzz.ratio, score_cutoff=ALIKE, limit=5)
    return [n for _, _, n in hits]


def find_area(desk: Desk, name: str | None) -> Location | None:
    """The health area the user means; None is the whole plan."""
    if name is None or plain(name) in ("", plain(desk.plan.boundary_name)):
        return None
    areas = [
        p.place
        for p in list_places(desk.session, desk.plan.id, level=LocationLevel.HEALTH_AREA, limit=PLACES)
    ]
    found = [areas[n] for n in alike(name, [a.name for a in areas])]
    if not found:
        some = ", ".join(a.name for a in areas[:ROWS])
        raise NotFoundError(f"the plan has no health area {name!r}. It has: {some}")
    if len(found) > 1:
        raise InvalidInputError(f"which one: {', '.join(a.name for a in found)}?")
    return found[0]

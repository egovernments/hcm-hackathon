"""The list for the people on the ground, as an Excel file with empty columns for their answers (Ch 11.10)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import Issue, Location, LocationLevel, Microplan
from app.services.export.workbook import to_bytes, write_only_book, write_sheet
from app.services.issues.guide import find_out
from app.services.issues.team import still_to_check

HEADER = [
    "No.",
    "Status",
    "Health area",
    "Place",
    "Latitude",
    "Longitude",
    "What we found",
    "Please find out",
]
TO_FILL_IN = ["Is it right? (yes / no)", "Number or place found", "Date", "Notes"]
_FOR_THE_SCREEN = re.compile(r"^(accept|reject|if it is a village the plan missed)\b", re.IGNORECASE)


@dataclass(frozen=True)
class _Where:
    name: str
    health_area: str | None
    latitude: float | None
    longitude: float | None


def field_checks_workbook(session: Session, plan: Microplan) -> bytes:
    issues, places = still_to_check(session, plan.id), _places(session, plan.id)
    points = _points(session, [i.id for i in issues])
    empty = [None] * len(TO_FILL_IN)
    rows = [[n, *_row(i, places, points), *empty] for n, i in enumerate(issues, start=1)]
    book = write_only_book()
    write_sheet(book, "To check", [[*HEADER, *TO_FILL_IN], *rows])
    return to_bytes(book)


def _row(issue: Issue, places: dict[str, _Where], points: dict[str, tuple[float, float]]) -> list[Any]:
    place = places.get(issue.location_id or "")
    latitude, longitude = points.get(issue.id) or (
        (place.latitude, place.longitude) if place else (None, None)
    )
    return [
        "New" if issue.asked_team_at is None else "With the team",
        place and place.health_area,
        place and place.name,
        latitude,
        longitude,
        _without_advice(issue.message),
        find_out(issue.rule),
    ]


def _without_advice(message: str) -> str:
    """Without the sentences about the buttons of the screen ("Accept to …")."""
    sentences = re.split(r"(?<=[.!?])\s+", message)
    return " ".join(s for s in sentences if not _FOR_THE_SCREEN.match(s))


def _places(session: Session, microplan_id: str) -> dict[str, _Where]:
    area = aliased(Location)
    stmt = (
        select(Location, area.name, func.ST_Y(Location.point), func.ST_X(Location.point))
        .outerjoin(area, area.id == Location.parent_id)
        .where(Location.microplan_id == microplan_id)
    )
    return {
        place.id: _Where(
            place.name, place.name if place.level is LocationLevel.HEALTH_AREA else area_name, lat, lon
        )
        for place, area_name, lat, lon in session.execute(stmt)
    }


def _points(session: Session, issue_ids: list[str]) -> dict[str, tuple[float, float]]:
    stmt = select(Issue.id, func.ST_Y(Issue.map_point), func.ST_X(Issue.map_point)).where(
        Issue.id.in_(issue_ids), Issue.map_point.is_not(None)
    )
    return {id_: (latitude, longitude) for id_, latitude, longitude in session.execute(stmt)}

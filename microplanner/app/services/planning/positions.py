"""Where the sites and villages are, as far as a user has to say it (docs/database.md, Ch 7.4 and 10.9).

A site has no coordinates in the files. The user says in which village it stands, or puts a pin on the map.
A site that stands in a village follows it: when the village gets another position, so does the site.
"""

from __future__ import annotations

from sqlalchemy import Text, case, literal, or_, select, update
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import Location, LocationLevel, PointSource
from app.core.errors import InvalidInputError
from app.services.planning.tree import usable_point


def put_at(
    place: Location, *, village: Location | None, latitude: float | None, longitude: float | None
) -> None:
    """In a village (sites only) or at a pin. Neither: the position stays as it is."""
    has_pin = latitude is not None or longitude is not None
    if village is not None:
        if has_pin:
            raise InvalidInputError("give a village or a pin on the map, not both")
        if place.level is not LocationLevel.SITE or village.level is not LocationLevel.SETTLEMENT:
            raise InvalidInputError("only a site can stand in a village")
        place.located_in_id = village.id  # its point follows, see :func:`follow_villages`
    elif has_pin:
        point = usable_point(latitude, longitude)
        if point is None:
            raise InvalidInputError("latitude and longitude do not make a point on the map")
        place.located_in_id = None
        place.point, place.point_source = f"SRID=4326;POINT({point[1]} {point[0]})", PointSource.USER


def follow_villages(session: Session, microplan_id: str) -> None:
    """The sites that stand in a village get its point; none if the village has none (any more)."""
    village = aliased(Location)
    source = case((village.point.is_not(None), literal(PointSource.VILLAGE.value, Text())))
    stmt = (
        update(Location)
        .where(
            Location.microplan_id == microplan_id,
            Location.located_in_id == village.id,
            or_(
                Location.point.is_distinct_from(village.point), Location.point_source.is_distinct_from(source)
            ),
        )
        .values(point=village.point, point_source=source)
    )
    session.execute(stmt.execution_options(synchronize_session="fetch"))


def leave_village(session: Session, village_id: str) -> None:
    """The village goes, the sites in it stay where they are: as pins."""
    for site in session.scalars(select(Location).where(Location.located_in_id == village_id)):
        site.located_in_id = None
        if site.point is not None:
            site.point_source = PointSource.USER
    session.flush()

"""What the planner reads about the answers (docs/database.md, Ch 14.7)."""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Collection as Many
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    CollectionAnswer,
    CollectionArea,
    FormDefinition,
    Microplan,
)
from app.adapters.hcm.boundary import BoundarySource
from app.adapters.hcm.tables import HcmData, RegisteredHousehold
from app.core.config import Settings
from app.core.errors import ConflictError
from app.services.collecting.collection import AreaView, active_form, area_of_plan, area_view, get_collection
from app.services.collecting.forms import Layout
from app.services.outside_data.from_hcm import last_campaign

type Outline = dict[str, Any]  # a GeoJSON geometry


@dataclass(frozen=True)
class AskedVillage:
    code: str
    name: str
    last_people: int | None  # registered in the last campaign


@dataclass(frozen=True)
class AreaAnswers:
    view: AreaView
    layout: Layout
    villages: list[AskedVillage]
    rounds: list[CollectionAnswer]  # sent ones only, the first one first
    outline: Outline | None


def area_answers(
    session: Session,
    settings: Settings,
    plan: Microplan,
    area_id: str,
    *,
    boundaries: BoundarySource,
    hcm: HcmData | None,
) -> AreaAnswers:
    view = area_view(session, settings, plan.id, area_id)
    form = finished_form(session, plan.id)
    villages = asked_villages(session, settings, plan, view.area, boundaries=boundaries, hcm=hcm)
    return AreaAnswers(
        view=view,
        layout=Layout.load(form.layout),
        villages=villages,
        rounds=[a for a in view.answers if a.submitted_at],
        outline=outline_of(view.area, hcm),
    )


def finished_form(session: Session, microplan_id: str) -> FormDefinition:
    form = active_form(session, microplan_id)
    if form is None or form.finished_at is None:
        raise ConflictError("the form is not finished yet")
    return form


# ---------------------------------------------------------------- the villages of a health area
def villages_of(
    session: Session, plan: Microplan, area: CollectionArea, boundaries: BoundarySource
) -> dict[str, str]:
    """HCM code -> name, by name."""
    nodes = area_of_plan(session, plan, boundaries).settlements_under(area.boundary_code).nodes.values()
    return {n.code: n.name for n in sorted(nodes, key=lambda n: (n.name, n.code))}


def asked_villages(
    session: Session,
    settings: Settings,
    plan: Microplan,
    area: CollectionArea,
    *,
    boundaries: BoundarySource,
    hcm: HcmData | None,
) -> list[AskedVillage]:
    names = villages_of(session, plan, area, boundaries)
    people = _last_campaign(settings, names, hcm)
    return [AskedVillage(code, name, people.get(code)) for code, name in names.items()]


def _last_campaign(settings: Settings, codes: Many[str], hcm: HcmData | None) -> Mapping[str, int]:
    if hcm is None:
        return {}
    return _people(settings, hcm.households(codes, limit=settings.max_household_rows))


def _people(settings: Settings, registered: list[RegisteredHousehold]) -> Mapping[str, int]:
    """Of the last campaign, for each village with enough households to show a number."""
    last, _ = last_campaign(registered)
    households = Counter(h.boundary_code for h in last.used)
    people: Counter[str] = Counter()
    for h in last.used:
        if households[h.boundary_code] >= settings.min_households:
            people[h.boundary_code] += h.people
    return people


# ---------------------------------------------------------------- for the overview and the map
@dataclass(frozen=True)
class AreaFacts:
    """What HCM knows about a health area. It stays the same while the answers come in."""

    boundary_code: str
    villages: int
    last_people: int | None  # registered in the last campaign; empty: not known


def area_facts(
    session: Session, settings: Settings, plan: Microplan, *, boundaries: BoundarySource, hcm: HcmData | None
) -> list[AreaFacts]:
    places = area_of_plan(session, plan, boundaries)
    villages = {code: set(places.settlements_under(code).nodes) for code in _area_codes(session, plan.id)}
    area_of = {village: code for code, below in villages.items() for village in below}
    registered = hcm.households(area_of, limit=settings.max_household_rows + 1) if hcm else []
    if len(registered) > settings.max_household_rows:
        registered = []  # a part of the households would look like a real number
    # By health area, like the form of its person: the last campaign can be another one in the next area.
    found: dict[str, list[RegisteredHousehold]] = defaultdict(list)
    for household in registered:
        found[area_of[household.boundary_code]].append(household)
    return [
        AreaFacts(code, len(below), sum(_people(settings, found[code]).values()) or None)
        for code, below in villages.items()
    ]


def _area_codes(session: Session, microplan_id: str) -> Sequence[str]:
    collection = get_collection(session, microplan_id)
    stmt = select(CollectionArea.boundary_code).where(CollectionArea.collection_id == collection.id)
    return session.scalars(stmt).all()


def outline_of(area: CollectionArea, hcm: HcmData | None) -> Outline | None:
    """To see whether a position is inside the health area. Empty: HCM has no outline of it."""
    return hcm.outlines([area.boundary_code]).get(area.boundary_code) if hcm else None


def area_outlines(session: Session, microplan_id: str, hcm: HcmData | None) -> dict[str, Any]:
    """A GeoJSON FeatureCollection; ``code`` says which health area a shape is."""
    shapes = hcm.outlines(_area_codes(session, microplan_id)) if hcm else {}
    return {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "properties": {"code": code}, "geometry": shape}
            for code, shape in shapes.items()
        ],
    }

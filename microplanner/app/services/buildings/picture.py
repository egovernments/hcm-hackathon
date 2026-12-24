"""Everything the checks about buildings look at, read once: villages, sites, outlines and roofs."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, replace
from functools import cached_property
from typing import Any

import numpy as np
from numpy.typing import NDArray
from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    BoundaryShape,
    Building,
    BuildingStatus,
    Location,
    LocationLevel,
    LocationValue,
    Microplan,
    ReferenceDataset,
    ReferenceSource,
    ReferenceValue,
)
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT
from app.services.buildings.flat import FlatMap, Metres, Position
from app.services.outside_data.compare import POPULATION
from app.services.planning.store import as_number


@dataclass(frozen=True)
class Village:
    """A village of the plan."""

    id: str
    name: str
    code: str | None
    area_id: str
    area_name: str
    area_code: str | None
    site_id: str
    people: float
    at: Position | None


@dataclass(frozen=True)
class Missing:
    """A village that HCM has and the plan does not, known from an outline or from the golden set."""

    code: str
    name: str
    area_code: str | None
    at: Position | None = None
    people: int | None = None  # registered by the last campaign


@dataclass(frozen=True)
class Site:
    id: str
    name: str
    area_id: str
    at: Position | None
    is_temporary: bool
    located_in_id: str | None


@dataclass(frozen=True)
class Roofs:
    """One entry per building in each of them."""

    ids: NDArray[np.int64]
    at: NDArray[np.float64]  # latitude, longitude
    shape_codes: list[str | None]
    statuses: NDArray[Any]  # as they are in the database
    location_ids: NDArray[Any]


@dataclass(frozen=True)
class Picture:
    dataset: ReferenceDataset
    villages: list[Village]
    missing: list[Missing]
    sites: dict[str, Site]
    outlines: dict[str, str | None]  # code of an outline -> code of its village. None: outside the plan
    area_names: dict[str, str]  # HCM's names of the health areas, also of those that are not in the plan
    roofs: Roofs

    @cached_property
    def flat(self) -> FlatMap:
        return FlatMap(float(np.mean(self.roofs.at[:, 0])) if len(self.roofs.ids) else 0)

    @cached_property
    def roofs_at(self) -> Metres:
        return self.flat.metres(self.roofs.at)

    @cached_property
    def known(self) -> list[Village | Missing]:
        """Those of the plan first."""
        return [*self.villages, *self.missing]

    @cached_property
    def with_outline(self) -> set[str]:
        """Codes of the villages whose outline we have."""
        return {code for code in self.outlines.values() if code}


def load_picture(session: Session, microplan_id: str, dataset: ReferenceDataset) -> Picture:
    plan = session.get_one(Microplan, microplan_id)
    types: dict[str, str] = plan.level_map or {}
    outlines, outlined = _outlines(session, microplan_id, types)
    villages = _villages(session, microplan_id)
    in_plan = {v.code for v in villages}
    missing = {m.code: m for m in outlined if m.code not in in_plan}
    for registered in _registered(session, microplan_id):
        if registered.code not in in_plan:
            missing[registered.code] = registered  # says more: where the people live, and how many
    roofs = _roofs(session, dataset.id)
    return Picture(
        dataset=dataset,
        villages=villages,
        missing=sorted(missing.values(), key=lambda m: (m.name, m.code)),
        sites=_place_in_outlines(_sites(session, microplan_id), villages, outlines, roofs),
        outlines=outlines,
        area_names=_area_names(session, microplan_id, types.get(HEALTH_AREA, "")),
        roofs=roofs,
    )


def _place_in_outlines(
    sites: dict[str, Site], villages: list[Village], outlines: dict[str, str | None], roofs: Roofs
) -> dict[str, Site]:
    """A site in a village of which we have an outline but no point: the middle of the buildings there."""
    code_of = {v.id: v.code for v in villages if v.code}
    home = np.array([outlines.get(code) if code else None for code in roofs.shape_codes], dtype=object)
    placed = dict(sites)
    for site in sites.values():
        code = code_of.get(site.located_in_id or "")
        if site.at is None and code is not None and (inside := home == code).any():
            latitude, longitude = np.median(roofs.at[inside], axis=0).tolist()
            placed[site.id] = replace(site, at=(latitude, longitude))
    return placed


def _position(latitude: float | None, longitude: float | None) -> Position | None:
    return None if latitude is None or longitude is None else (latitude, longitude)


def _villages(session: Session, microplan_id: str) -> list[Village]:
    area = aliased(Location)
    stmt = (
        select(
            Location.id,
            Location.name,
            Location.boundary_code,
            area.id,
            area.name,
            area.boundary_code,
            Location.served_by_id,
            func.coalesce(as_number(LocationValue.final_value), 0),
            func.ST_Y(Location.point),
            func.ST_X(Location.point),
        )
        .join(area, Location.parent_id == area.id)
        .outerjoin(
            LocationValue, (LocationValue.location_id == Location.id) & (LocationValue.field == POPULATION)
        )
        .where(Location.microplan_id == microplan_id, Location.level == LocationLevel.SETTLEMENT)
        .order_by(Location.name, Location.id)
    )
    return [
        Village(
            id=id_,
            name=name,
            code=code,
            area_id=area_id,
            area_name=area_name,
            area_code=area_code,
            site_id=site_id or "",
            people=float(people),
            at=_position(lat, lon),
        )
        for id_, name, code, area_id, area_name, area_code, site_id, people, lat, lon in session.execute(stmt)
    ]


def _sites(session: Session, microplan_id: str) -> dict[str, Site]:
    stmt = (
        select(
            Location.id,
            Location.name,
            Location.parent_id,
            func.ST_Y(Location.point),
            func.ST_X(Location.point),
            Location.is_temporary,
            Location.located_in_id,
        )
        .where(Location.microplan_id == microplan_id, Location.level == LocationLevel.SITE)
        .order_by(Location.name, Location.id)
    )
    return {
        id_: Site(id_, name, area_id or "", _position(lat, lon), is_temporary, located_in)
        for id_, name, area_id, lat, lon, is_temporary, located_in in session.execute(stmt)
    }


def _outlines(
    session: Session, microplan_id: str, types: dict[str, str]
) -> tuple[dict[str, str | None], Iterable[Missing]]:
    """The village of every outline, and all villages that have one."""
    stmt = (
        select(BoundaryShape.boundary_code, BoundaryShape.boundary_name, BoundaryShape.path)
        .join(ReferenceDataset, BoundaryShape.reference_dataset_id == ReferenceDataset.id)
        .where(ReferenceDataset.microplan_id == microplan_id)
    )
    village_type, area_type = types.get(SETTLEMENT, ""), types.get(HEALTH_AREA, "")
    outlines: dict[str, str | None] = {}
    villages: dict[str, Missing] = {}
    for code, name, path in session.execute(stmt):
        village = path.get(village_type) if path is not None else None
        if path is not None and village is None:
            continue  # a health area or the district: nobody's home
        outlines[code] = village
        if path is not None and village is not None and (village == code or village not in villages):
            called = name if village == code else village  # an outline can be of a part of the village
            villages[village] = Missing(village, called, path.get(area_type))
    return outlines, villages.values()


def _area_names(session: Session, microplan_id: str, area_type: str) -> dict[str, str]:
    """From the outlines, or else from the households of the last campaign."""
    outlined = (
        select(BoundaryShape.boundary_code, BoundaryShape.boundary_name)
        .join(ReferenceDataset, BoundaryShape.reference_dataset_id == ReferenceDataset.id)
        .where(ReferenceDataset.microplan_id == microplan_id, BoundaryShape.boundary_type == area_type)
    )
    name = ReferenceValue.detail["health_area"].astext
    registered = (
        select(ReferenceValue.parent_code, name)
        .where(
            ReferenceValue.microplan_id == microplan_id,
            ReferenceValue.parent_code.is_not(None),
            name.is_not(None),
        )
        .distinct()
    )
    return {code: called for stmt in (registered, outlined) for code, called in session.execute(stmt)}


def _registered(session: Session, microplan_id: str) -> list[Missing]:
    value = ReferenceValue
    stmt = (
        select(
            value.boundary_code,
            value.boundary_name,
            value.parent_code,
            func.ST_Y(value.point),
            func.ST_X(value.point),
            value.value,
        )
        .join(ReferenceDataset, value.reference_dataset_id == ReferenceDataset.id)
        .where(
            value.microplan_id == microplan_id,
            value.field == POPULATION,
            ReferenceDataset.source == ReferenceSource.GOLDEN_SET,
        )
    )
    return [
        Missing(code, name, area_code, _position(lat, lon), int(people))
        for code, name, area_code, lat, lon, people in session.execute(stmt)
    ]


def _roofs(session: Session, dataset_id: str) -> Roofs:
    stmt = (
        select(
            Building.id,
            func.ST_Y(Building.point),
            func.ST_X(Building.point),
            Building.shape_code,
            Building.status,
            Building.location_id,
        )
        .where(Building.reference_dataset_id == dataset_id)
        .order_by(Building.id)
    )
    rows = session.execute(stmt).all()
    ids, latitudes, longitudes, codes, statuses, locations = zip(*rows, strict=True) if rows else [()] * 6
    return Roofs(
        ids=np.array(ids, dtype=np.int64),
        at=np.array([latitudes, longitudes], dtype=float).T.reshape(-1, 2),
        shape_codes=list(codes),
        statuses=np.array([BuildingStatus(s).value for s in statuses], dtype=object),
        location_ids=np.array(locations, dtype=object),
    )

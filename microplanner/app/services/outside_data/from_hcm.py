"""Take the last campaign's households and the outlines of the places from HCM (docs/database.md, Ch 10.5).

Nobody exports or uploads anything: every build looks what HCM has now. Data that a user loaded from a file
stays, because they had a reason to do so.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Mapping
from datetime import timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.adapters.db.models import MicroplanStatus, ReferenceDataset, ReferenceSource
from app.adapters.hcm.boundary import BoundaryNode, BoundarySource
from app.adapters.hcm.tables import HcmData, RegisteredHousehold
from app.core.config import Settings
from app.core.errors import InvalidInputError
from app.domain.actor import Actor
from app.services.buildings.geojson import Shapes, usable_shapes
from app.services.buildings.shapes import remove_shapes, save_shapes
from app.services.microplans.commands import get_microplan
from app.services.outside_data.commands import remove_golden_set, save_golden_set
from app.services.outside_data.compare import find_dataset
from app.services.outside_data.households import UNREADABLE, Household, Households, usable_household
from app.utils.ids import sha256_bytes

HOUSEHOLDS_LABEL = "Households registered in HCM"
OUTLINES_LABEL = "Outlines in HCM"
EARLIER = "of_an_earlier_campaign"
CAMPAIGN = timedelta(days=365)  # HCM keeps the households of every campaign; two of them would count double


def refresh_from_hcm(
    session: Session, settings: Settings, microplan_id: str, boundaries: BoundarySource, hcm: HcmData
) -> None:
    """Call it before a build, in the same transaction. The build then compares the plan with the result."""
    plan = get_microplan(session, microplan_id)
    if plan.status is not MicroplanStatus.MAPPING_REVIEW:
        return  # the build will refuse, with the reason
    nodes = boundaries.descendants(plan.boundary_code)
    _refresh_households(session, settings, microplan_id, nodes, hcm)
    _refresh_outlines(session, microplan_id, nodes, hcm)


def _refresh_households(
    session: Session, settings: Settings, microplan_id: str, nodes: list[BoundaryNode], hcm: HcmData
) -> None:
    old = find_dataset(session, microplan_id, ReferenceSource.GOLDEN_SET)
    if _of_a_user(old):
        return
    limit = settings.max_household_rows
    registered = hcm.households([n.code for n in nodes], limit=limit + 1)
    if len(registered) > limit:
        raise InvalidInputError(
            f"HCM has more than {limit:,} households in the area of this plan (MP_MAX_HOUSEHOLD_ROWS)"
        )
    households, year = last_campaign(registered)
    if not households.used:
        if old is not None:
            remove_golden_set(session, microplan_id, Actor.system())
        return
    fingerprint = _fingerprint([(h.boundary_code, h.people, h.point) for h in households.used])
    if old is None or old.sha256 != fingerprint:
        save_golden_set(
            session,
            microplan_id,
            Actor.system(),
            households,
            label=HOUSEHOLDS_LABEL,
            data_year=year,
            sha256=fingerprint,
            nodes=nodes,
        )


def last_campaign(registered: list[RegisteredHousehold]) -> tuple[Households, int]:
    """The newest household and those of the year before it, and the year they are about."""
    if not registered:
        return Households([], {}), 0
    newest = max(h.registered for h in registered)
    used: list[Household] = []
    skipped: Counter[str] = Counter()
    for h in registered:
        household = usable_household(h.boundary_code, h.people, h.latitude, h.longitude)
        if h.registered < newest - CAMPAIGN:
            skipped[EARLIER] += 1
        elif household is None:
            skipped[UNREADABLE] += 1
        else:
            used.append(household)
    return Households(used, dict(skipped)), newest.year


def _refresh_outlines(session: Session, microplan_id: str, nodes: list[BoundaryNode], hcm: HcmData) -> None:
    old = find_dataset(session, microplan_id, ReferenceSource.BOUNDARY_SHAPES)
    if _of_a_user(old):
        return
    found = hcm.outlines([n.code for n in nodes])
    shapes = _shapes(found)
    if not shapes.by_code:
        if old is not None:
            remove_shapes(session, microplan_id, Actor.system())
        return
    fingerprint = _fingerprint(found)
    if old is None or old.sha256 != fingerprint:
        save_shapes(
            session,
            microplan_id,
            Actor.system(),
            shapes,
            label=OUTLINES_LABEL,
            data_year=get_microplan(session, microplan_id).created_at.year,  # HCM's borders of today
            sha256=fingerprint,
            nodes={n.code: n for n in nodes},
        )


def _shapes(found: Mapping[str, Any]) -> Shapes:
    return usable_shapes([{"properties": {"code": code}, "geometry": shape} for code, shape in found.items()])


def _of_a_user(dataset: ReferenceDataset | None) -> bool:
    return dataset is not None and dataset.loaded_by != Actor.system().id


def _fingerprint(content: Any) -> str:
    return sha256_bytes(json.dumps(content, sort_keys=True).encode())

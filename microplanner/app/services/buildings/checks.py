"""Look at the buildings again after a change to the plan (docs/database.md, Ch 10.9)."""

from __future__ import annotations

import numpy as np
from sqlalchemy import BigInteger, Text, update
from sqlalchemy.orm import Session

from app.adapters.db.models import Building, ReferenceDataset, ReferenceSource
from app.core.config import get_settings
from app.services.buildings.load import SITE_REACH
from app.services.buildings.owners import Owners, find_owners
from app.services.buildings.picture import Picture, load_picture
from app.services.outside_data.compare import find_dataset
from app.services.planning.rates import RateBook
from app.services.planning.store import as_table


def check_buildings(session: Session, microplan_id: str, rates: RateBook) -> None:
    dataset = find_dataset(session, microplan_id, ReferenceSource.BUILDINGS)
    if dataset is None:
        return
    picture, owners = _look(session, microplan_id, dataset, rates)
    _save(session, picture, owners)


def _look(
    session: Session, microplan_id: str, dataset: ReferenceDataset, rates: RateBook
) -> tuple[Picture, Owners]:
    picture = load_picture(session, microplan_id, dataset)
    owners = find_owners(
        picture,
        radius_km=get_settings().village_radius_km,
        reach_km={v.area_id: rates.at(v.area_id)[SITE_REACH] for v in picture.villages},
    )
    return picture, owners


def _save(session: Session, picture: Picture, owners: Owners) -> None:
    """Only what changed: after most changes that is one village or nothing."""
    roofs = picture.roofs
    changed = np.flatnonzero(
        (owners.statuses != roofs.statuses) | (owners.location_ids != roofs.location_ids)
    )
    if not len(changed):
        return
    now = as_table(
        id=(BigInteger(), roofs.ids[changed].tolist()),
        status=(Text(), owners.statuses[changed].tolist()),
        location_id=(Text(), owners.location_ids[changed].tolist()),
    )
    session.execute(
        update(Building)
        .where(Building.id == now.c.id)
        .values(status=now.c.status, location_id=now.c.location_id)
        .execution_options(synchronize_session=False)
    )

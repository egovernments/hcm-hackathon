"""Who could answer for a health area, so that the planner need not type it (docs/database.md, Ch 14.4).

First HCM's own staff for exactly this health area; if HCM knows nobody, the person of the last plan that
asked there. One person: they are filled in. Several: the planner chooses. No name goes to the history (D8).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection as Many
from collections.abc import Mapping
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import CollectionArea, Microplan, PersonSource
from app.adapters.hcm.tables import HcmData
from app.core.errors import InvalidInputError
from app.domain.actor import Actor
from app.services.collecting.collection import (
    Person,
    assign_person,
    get_area,
    get_collection,
    lock_collection,
    set_person,
)
from app.services.history.change_log import record
from app.services.mapping.personal_data import mentions_contact


@dataclass(frozen=True)
class Candidate:
    person: Person
    roles: tuple[str, ...] = ()  # HCM's codes; they help to choose


def candidates(session: Session, hcm: HcmData | None, plan: Microplan) -> dict[str, list[Candidate]]:
    """Health area code -> who could answer. Somebody who said "this is not my area" is not offered again."""
    areas = _areas(session, get_collection(session, plan.id).id)
    found = _staff(hcm, areas)
    missing = areas.keys() - found.keys()
    found |= {code: [Candidate(p)] for code, p in _last_people(session, plan, missing).items()}
    left = {code: [c for c in people if not _refused(areas[code], c)] for code, people in found.items()}
    return {code: people for code, people in sorted(left.items()) if people}


def fill_people(session: Session, hcm: HcmData | None, plan: Microplan, actor: Actor) -> None:
    """Only where nobody is chosen and exactly one person is known: the rest is for the planner."""
    collection = lock_collection(session, plan.id)
    areas = _areas(session, collection.id)
    filled: dict[str, str] = {}
    for code, people in candidates(session, hcm, plan).items():
        if areas[code].person_name is None and len(people) == 1:
            set_person(areas[code], people[0].person)
            filled[code] = people[0].person.source.value
    if not filled:
        return
    session.flush()
    record(
        session,
        plan.id,
        actor,
        "fill_people",
        target_table="collection",
        target_id=collection.id,
        after=f"{len(filled)} people",
        payload={"source_by_boundary_code": filled},
    )


def assign_from_hcm(
    session: Session, hcm: HcmData | None, plan: Microplan, area_id: str, actor: Actor, *, hcm_user_id: str
) -> None:
    """The name comes from HCM and not from the browser, so "from HCM" is always true."""
    area = get_area(session, plan.id, area_id)
    for found in _staff(hcm, [area.boundary_code]).get(area.boundary_code, []):
        if found.person.hcm_id == hcm_user_id:
            assign_person(session, plan.id, area_id, actor, person=found.person)
            return
    raise InvalidInputError(f"HCM does not have this person for {area.boundary_name}")


def _areas(session: Session, collection_id: str) -> dict[str, CollectionArea]:
    rows = session.scalars(select(CollectionArea).where(CollectionArea.collection_id == collection_id))
    return {area.boundary_code: area for area in rows}


def _staff(hcm: HcmData | None, codes: Many[str]) -> dict[str, list[Candidate]]:
    found: dict[str, list[Candidate]] = defaultdict(list)
    for member in hcm.staff(codes) if hcm else []:
        if not mentions_contact(member.name):  # some have a phone number for a name
            person = Person(member.name, PersonSource.HCM, member.user_id)
            found[member.boundary_code].append(Candidate(person, member.roles))
    return dict(found)


def _last_people(session: Session, plan: Microplan, codes: Many[str]) -> Mapping[str, Person]:
    """Somebody who came from HCM and is not there any more has left, so they are not offered."""
    rows = session.scalars(
        select(CollectionArea)
        .join(Microplan, Microplan.id == CollectionArea.microplan_id)
        .where(
            Microplan.tenant_id == plan.tenant_id,
            Microplan.id != plan.id,
            CollectionArea.boundary_code.in_(codes),
            CollectionArea.person_name.is_not(None),
            CollectionArea.person_hcm_id.is_(None),
            CollectionArea.not_mine_at.is_(None),
        )
        .order_by(CollectionArea.created_at, CollectionArea.id)
    )  # the newest is last, and stays
    return {a.boundary_code: Person(a.person_name, PersonSource.LAST_PLAN) for a in rows if a.person_name}


def _refused(area: CollectionArea, found: Candidate) -> bool:
    return area.not_mine_at is not None and area.person_name == found.person.name

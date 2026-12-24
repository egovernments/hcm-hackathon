"""The collection of a plan as the planner sees and changes it (docs/database.md, Ch 14.4 to 14.6).

One row per health area: who answers for it, and how far they are. The state is worked out from what
happened, never stored, so it can't be wrong.
"""

from __future__ import annotations

import secrets
from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from enum import StrEnum

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    AnswerDecision,
    Collection,
    CollectionAnswer,
    CollectionArea,
    DataSource,
    FormDefinition,
    Microplan,
    PersonSource,
)
from app.adapters.hcm.boundary import BoundarySource
from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.services.boundary_matching.area import Area, guess_level_map
from app.services.boundary_matching.names import HEALTH_AREA
from app.services.collecting.links import check_links_possible, make_token
from app.services.collecting.progress import people_counted, villages_done
from app.services.history.change_log import record
from app.services.mapping.personal_data import mentions_contact
from app.services.mapping.sheets import plan_profile
from app.services.microplans.commands import lock_microplan
from app.utils.text import words

_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # without the ones that look alike


class AreaState(StrEnum):
    NOBODY = "nobody"
    NO_LINK_YET = "no_link_yet"
    LINK_READY = "link_ready"
    LINK_OFF = "link_off"
    OPENED = "opened"
    STARTED = "started"
    SUBMITTED = "submitted"
    SENT_BACK = "sent_back"
    ACCEPTED = "accepted"


@dataclass(frozen=True)
class Person:
    """Who answers for a health area, and how we know."""

    name: str
    source: PersonSource = PersonSource.PLANNER
    hcm_id: str | None = None


CLOSED = (AreaState.SUBMITTED, AreaState.ACCEPTED)  # the answer is with the planner


@dataclass(frozen=True)
class AreaView:
    area: CollectionArea
    answers: list[CollectionAnswer]  # by round
    state: AreaState
    is_late: bool
    token: str | None  # empty: nobody to give a link to, or the form and the deadline are not ready
    villages_done: int | None  # of the last round; empty: nothing is saved
    people: int | None  # only of an answer that was sent: a draft would mislead

    @property
    def last(self) -> CollectionAnswer | None:
        return self.answers[-1] if self.answers else None

    @property
    def accepted(self) -> CollectionAnswer | None:
        return self.last if self.last and self.last.decision is AnswerDecision.ACCEPTED else None


@dataclass(frozen=True)
class CollectionView:
    collection: Collection
    form: FormDefinition | None
    areas: list[AreaView]
    links_are_ready: bool  # the form is finished and there is a deadline


# ---------------------------------------------------------------- start
def area_of_plan(
    session: Session, plan: Microplan, boundaries: BoundarySource, *, fresh: bool = False
) -> Area:
    """The places of the plan as HCM has them now."""
    levels = plan.level_map or guess_level_map(
        plan_profile(session, plan), boundaries.levels(), plan.boundary_type
    )
    return Area(boundaries.descendants(plan.boundary_code, fresh=fresh), levels)


def start_collection(
    session: Session, settings: Settings, plan: Microplan, boundaries: BoundarySource
) -> Collection:
    """Belongs to creating the plan: every health area of it is there from the start."""
    check_links_possible(settings)
    area = area_of_plan(session, plan, boundaries)
    health_areas = area.pool(HEALTH_AREA).nodes.values()
    if not health_areas:
        raise ConflictError(f"HCM has no health areas in {plan.boundary_name}, so nobody can be asked")
    collection = Collection(microplan_id=plan.id, code=_new_code(session, plan.boundary_name))
    session.add(collection)
    session.flush()
    session.add_all(
        CollectionArea(
            microplan_id=plan.id, collection_id=collection.id, boundary_code=n.code, boundary_name=n.name
        )
        for n in health_areas
    )
    session.flush()
    return collection


def _new_code(session: Session, name: str) -> str:
    start = words(name).replace(" ", "").upper()[:3] or "MP"
    while True:
        code = f"{start}-{''.join(secrets.choice(_LETTERS) for _ in range(5))}"
        if session.scalar(select(Collection.id).where(Collection.code == code)) is None:
            return code


# ---------------------------------------------------------------- read
def get_collection(session: Session, microplan_id: str) -> Collection:
    found = session.scalar(select(Collection).where(Collection.microplan_id == microplan_id))
    if found is None:
        raise ConflictError("this plan is made from files, it does not collect data")
    return found


def active_form(session: Session, microplan_id: str) -> FormDefinition | None:
    stmt = select(FormDefinition).where(FormDefinition.microplan_id == microplan_id, FormDefinition.is_active)
    return session.scalar(stmt)


def collection_view(session: Session, settings: Settings, microplan_id: str) -> CollectionView:
    collection = get_collection(session, microplan_id)
    form = active_form(session, microplan_id)
    ready = form is not None and form.finished_at is not None and collection.deadline is not None
    answers = answers_by_area(session, microplan_id)
    areas = session.scalars(
        select(CollectionArea)
        .where(CollectionArea.collection_id == collection.id)
        .order_by(CollectionArea.boundary_name, CollectionArea.boundary_code)
    )
    return CollectionView(
        collection,
        form,
        [
            _area_view(settings, area, answers.get(area.id, []), collection.deadline, form, ready=ready)
            for area in areas
        ],
        ready,
    )


def area_view(session: Session, settings: Settings, microplan_id: str, area_id: str) -> AreaView:
    for view in collection_view(session, settings, microplan_id).areas:
        if view.area.id == area_id:
            return view
    raise NotFoundError(f"health area {area_id!r} not found in microplan {microplan_id!r}")


def answers_by_area(session: Session, microplan_id: str) -> Mapping[str, list[CollectionAnswer]]:
    found: dict[str, list[CollectionAnswer]] = defaultdict(list)
    for answer in session.scalars(
        select(CollectionAnswer)
        .where(CollectionAnswer.microplan_id == microplan_id)
        .order_by(CollectionAnswer.round)
    ):
        found[answer.collection_area_id].append(answer)
    return found


def _area_view(
    settings: Settings,
    area: CollectionArea,
    answers: list[CollectionAnswer],
    deadline: date | None,
    form: FormDefinition | None,
    *,
    ready: bool,
) -> AreaView:
    last = answers[-1] if answers else None
    state = state_of(area, last)
    if state is AreaState.LINK_READY and not ready:
        state = AreaState.NO_LINK_YET
    has_link = ready and has_person(area) and area.link_is_on
    token = make_token(settings, area) if has_link else None
    return AreaView(
        area,
        answers,
        state,
        is_late(state, deadline),
        token,
        villages_done=villages_done(last.answers, form.answer_schema) if last and form else None,
        people=people_counted(last.answers) if last and last.submitted_at else None,
    )


def is_late(state: AreaState, deadline: date | None) -> bool:
    """An extra mark: a late answer is as welcome as any other."""
    return state not in CLOSED and deadline is not None and datetime.now(UTC).date() > deadline


def has_person(area: CollectionArea) -> bool:
    """Somebody who said "this is not my area" does not count."""
    return area.person_name is not None and area.not_mine_at is None


def state_of(area: CollectionArea, last: CollectionAnswer | None) -> AreaState:
    """An answer that is with the planner counts more than what happened to the link since."""
    if last and last.decision is AnswerDecision.ACCEPTED:
        return AreaState.ACCEPTED
    if last and last.submitted_at and last.decision is None:
        return AreaState.SUBMITTED
    if not has_person(area):
        return AreaState.NOBODY
    if not area.link_is_on:
        return AreaState.LINK_OFF
    if last:
        return AreaState.STARTED if last.decision is None else AreaState.SENT_BACK
    return AreaState.OPENED if area.opened_at else AreaState.LINK_READY


# ---------------------------------------------------------------- change
def lock_collection(session: Session, microplan_id: str) -> Collection:
    plan = lock_microplan(session, microplan_id)
    if plan.data_source is not DataSource.COLLECT:
        raise ConflictError("this plan is made from files, it does not collect data")
    return get_collection(session, microplan_id)


def get_area(session: Session, microplan_id: str, area_id: str) -> CollectionArea:
    area = session.get(CollectionArea, area_id, populate_existing=True)
    if area is None or area.microplan_id != microplan_id:
        raise NotFoundError(f"health area {area_id!r} not found in microplan {microplan_id!r}")
    return area


def set_collection(
    session: Session, microplan_id: str, actor: Actor, *, deadline: date | None, message: str | None
) -> None:
    """The message can come before the day. Once there is a day it can move, but not go away."""
    collection = lock_collection(session, microplan_id)
    before, text = collection.deadline, " ".join((message or "").split()) or None
    if deadline is None and before is not None:
        raise InvalidInputError("choose a day; the people have links already")
    if deadline is not None and deadline != before and deadline < datetime.now(UTC).date():
        raise InvalidInputError("the deadline is in the past")
    if (deadline, text) == (before, collection.message):
        return
    collection.deadline, collection.message = deadline, text
    session.flush()
    record(
        session,
        microplan_id,
        actor,
        "set_collection",
        target_table="collection",
        target_id=collection.id,
        field="deadline",
        before=before.isoformat() if before else None,
        after=deadline.isoformat() if deadline else None,
        payload={"message": text},
    )


def assign_person(
    session: Session, microplan_id: str, area_id: str, actor: Actor, *, person: Person | None
) -> None:
    """Somebody else gets a new link, and the link of the person before them ends. None: nobody."""
    lock_collection(session, microplan_id)
    area = get_area(session, microplan_id, area_id)
    if set_person(area, person):
        session.flush()
        after = "person set" if area.person_name else "nobody"
        _record_area(session, area, actor, "assign_person", after=after)


def set_person(area: CollectionArea, person: Person | None) -> bool:
    """Returns whether anything changed. The caller locks and records; names never go to the history (D8)."""
    name = clean_name(person.name) if person else None
    hcm_id = person.hcm_id if person else None  # two people can have the same name
    if name == area.person_name and hcm_id in (None, area.person_hcm_id) and area.not_mine_at is None:
        return False
    if area.person_name is not None:
        end_link(area)
    area.person_name = name
    area.person_source = person.source if person and name else None
    area.person_hcm_id = hcm_id if name else None
    area.not_mine_at = area.not_mine_note = None
    return True


def clean_name(name: str) -> str | None:
    text = " ".join(name.split())
    if mentions_contact(text):
        raise InvalidInputError("only the name is kept: please leave out phone numbers and e-mail addresses")
    return text or None


def end_link(area: CollectionArea, *, on: bool = True) -> None:
    """The old link stops working. ``on``: there is a new one."""
    area.link_number += 1
    area.link_is_on = on
    area.opened_at = None


def new_link(session: Session, microplan_id: str, area_id: str, actor: Actor, *, on: bool) -> None:
    """End the link of a health area, for example because it was sent to the wrong person."""
    lock_collection(session, microplan_id)
    area = get_area(session, microplan_id, area_id)
    end_link(area, on=on)
    session.flush()
    _record_area(session, area, actor, "new_link", after="new link" if on else "link switched off")


def _record_area(session: Session, area: CollectionArea, actor: Actor, command: str, *, after: str) -> None:
    record(
        session,
        area.microplan_id,
        actor,
        command,
        target_table="collection_area",
        target_id=area.id,
        after=after,
        payload={"boundary_code": area.boundary_code, "link_number": area.link_number},
    )

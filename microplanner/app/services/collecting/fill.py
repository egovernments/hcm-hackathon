"""What the person in the field sees and does with their link (docs/database.md, Ch 14.6).

The link is all they have: no login, and one health area. Every function starts from the token.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    AnswerDecision,
    Collection,
    CollectionAnswer,
    CollectionArea,
    FormDefinition,
    Microplan,
)
from app.adapters.hcm.boundary import BoundarySource
from app.adapters.hcm.tables import HcmData
from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.services.collecting.answers import AskedVillage, Outline, asked_villages, outline_of, villages_of
from app.services.collecting.check import Answers, problems
from app.services.collecting.collection import (
    CLOSED,
    AreaState,
    active_form,
    end_link,
    has_person,
    is_late,
    state_of,
)
from app.services.collecting.forms import Layout
from app.services.collecting.links import read_token
from app.services.history.change_log import record
from app.services.mapping.personal_data import mentions_contact
from app.services.microplans.commands import lock_microplan

PROBLEMS_SHOWN = 5
NO_LINK = "this link does not work (any more); ask the person who gave it to you for a new one"


@dataclass(frozen=True)
class FillView:
    plan: Microplan
    collection: Collection
    area: CollectionArea
    layout: Layout
    villages: list[AskedVillage]
    answer: CollectionAnswer | None  # the last round
    state: AreaState
    can_edit: bool
    is_late: bool
    warning_percent: float
    outline: Outline | None


# ---------------------------------------------------------------- open
def _open(
    session: Session, settings: Settings, token: str, *, lock: bool
) -> tuple[Microplan, CollectionArea]:
    """The health area of a link that works. Says nothing about why another one does not."""
    known = read_token(settings, token)
    area = session.get(CollectionArea, known[0]) if known else None
    if known is None or area is None:
        raise NotFoundError(NO_LINK)
    plan = (
        lock_microplan(session, area.microplan_id) if lock else session.get_one(Microplan, area.microplan_id)
    )
    if lock:
        session.refresh(area)  # the planner may have ended this link while we waited
    if area.link_number != known[1] or not area.link_is_on or not has_person(area):
        raise NotFoundError(NO_LINK)
    if plan.tenant_id != settings.hcm_tenant_id:
        raise NotFoundError(NO_LINK)
    return plan, area


def fill_view(
    session: Session, settings: Settings, token: str, boundaries: BoundarySource, hcm: HcmData | None
) -> FillView:
    """Opening the link is remembered: the planner sees that it arrived."""
    plan, area = _open(session, settings, token, lock=False)
    if area.opened_at is None:
        plan, area = _open(session, settings, token, lock=True)
        area.opened_at = area.opened_at or datetime.now(UTC)
        session.flush()
    form = _form(session, plan.id)
    answer = _last(session, area)
    state = state_of(area, answer)
    collection = session.scalars(select(Collection).where(Collection.id == area.collection_id)).one()
    return FillView(
        plan=plan,
        collection=collection,
        area=area,
        layout=Layout.load(form.layout),
        villages=asked_villages(session, settings, plan, area, boundaries=boundaries, hcm=hcm),
        answer=answer,
        state=state,
        can_edit=state not in CLOSED,
        is_late=is_late(state, collection.deadline),
        warning_percent=settings.fill_warning_percent,
        outline=outline_of(area, hcm),
    )


def _form(session: Session, microplan_id: str) -> FormDefinition:
    form = active_form(session, microplan_id)
    if form is None or form.finished_at is None:
        raise NotFoundError(NO_LINK)  # the planner is changing the form
    return form


def _last(session: Session, area: CollectionArea) -> CollectionAnswer | None:
    stmt = (
        select(CollectionAnswer)
        .where(CollectionAnswer.collection_area_id == area.id)
        .order_by(CollectionAnswer.round.desc())
        .limit(1)
    )
    return session.scalar(stmt)


# ---------------------------------------------------------------- save and send
def save_draft(
    session: Session, settings: Settings, token: str, answers: Answers, *, save_number: int
) -> int:
    """``save_number``: of the copy that was changed, 0 for the first save. Returns the new one.

    Not in the history: a page saves every few seconds. What is sent is.
    """
    plan, area = _open(session, settings, token, lock=True)
    return _save(session, plan, area, answers, save_number).save_number


def _save(
    session: Session, plan: Microplan, area: CollectionArea, answers: Answers, save_number: int
) -> CollectionAnswer:
    last = _last(session, area)
    if state_of(area, last) in CLOSED:
        raise ConflictError("this answer was sent already, so it can't change any more")
    form = _form(session, plan.id)
    if last is None or last.decision is AnswerDecision.SENT_BACK:
        # The next round starts from the answer that was sent back, so its number goes on as well.
        if save_number != (last.save_number if last else 0):
            raise ConflictError(_CHANGED)
        answer = CollectionAnswer(
            microplan_id=plan.id,
            collection_area_id=area.id,
            round=last.round + 1 if last else 1,
            save_number=save_number + 1,
        )
        session.add(answer)
    else:
        answer = last
        if save_number != answer.save_number:
            raise ConflictError(_CHANGED)
        answer.save_number += 1
    answer.form_definition_id = form.id
    answer.answers = answers.tidy()
    answer.saved_at = datetime.now(UTC)
    session.flush()
    return answer


_CHANGED = "this form was changed on another device or in another tab; load the page again to go on"


def submit(
    session: Session,
    settings: Settings,
    token: str,
    answers: Answers,
    *,
    save_number: int,
    boundaries: BoundarySource,
) -> None:
    """Send the answer to the planner. After this it can only be read, unless they send it back."""
    plan, area = _open(session, settings, token, lock=True)
    form, tidy = _form(session, plan.id), answers.tidy()
    wrong = problems(
        tidy, Layout.load(form.layout), form.answer_schema, villages_of(session, plan, area, boundaries)
    )
    if wrong:
        more = f" ... and {len(wrong) - PROBLEMS_SHOWN} more" if len(wrong) > PROBLEMS_SHOWN else ""
        raise InvalidInputError("; ".join(wrong[:PROBLEMS_SHOWN]) + more)
    answer = _save(session, plan, area, answers, save_number)
    answer.submitted_at = datetime.now(UTC)
    session.flush()
    record(
        session,
        plan.id,
        Actor.field(area.id),
        "submit_answer",
        target_table="collection_answer",
        target_id=answer.id,
        after=f"round {answer.round}",
        payload={
            "boundary_code": area.boundary_code,
            "villages": len(tidy["villages"]),
            "new_villages": len(tidy["new_villages"]),
            "empty": len(tidy["empty"]),
        },
    )


def not_my_area(session: Session, settings: Settings, token: str, *, note: str | None) -> None:
    """The planner has to find somebody else. This link has done its job."""
    plan, area = _open(session, settings, token, lock=True)
    if state_of(area, _last(session, area)) in CLOSED:
        raise ConflictError("this answer was sent already")
    text = " ".join((note or "").split()) or None
    if text and mentions_contact(text):
        raise InvalidInputError("please leave out phone numbers and e-mail addresses")
    end_link(area)
    area.not_mine_at, area.not_mine_note = datetime.now(UTC), text
    session.flush()
    record(
        session,
        plan.id,
        Actor.field(area.id),
        "not_my_area",
        target_table="collection_area",
        target_id=area.id,
        payload={"boundary_code": area.boundary_code},
    )

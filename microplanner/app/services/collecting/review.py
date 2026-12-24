"""The planner accepts an answer or sends it back (docs/database.md, Ch 14.7)."""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import AnswerDecision, CollectionAnswer, CollectionArea
from app.core.errors import ConflictError, InvalidInputError
from app.domain.actor import Actor
from app.services.collecting.collection import CLOSED, AreaState, get_area, lock_collection, state_of
from app.services.history.change_log import record


def accept_answer(session: Session, microplan_id: str, area_id: str, actor: Actor) -> None:
    """From now on a build uses it."""
    area, answer = _with_the_planner(session, microplan_id, area_id)
    if answer.decision is AnswerDecision.ACCEPTED:
        raise ConflictError("this answer is accepted already")
    _decide(session, area, answer, AnswerDecision.ACCEPTED, actor)


def send_back_answer(
    session: Session, microplan_id: str, area_id: str, actor: Actor, *, comment: str
) -> None:
    """The person corrects it with the same link. Also possible after it was accepted: the next build then
    leaves the health area out until the corrected answer is accepted."""
    text = " ".join(comment.split())
    if not text:
        raise InvalidInputError("say what has to be corrected")
    area, answer = _with_the_planner(session, microplan_id, area_id)
    _decide(session, area, answer, AnswerDecision.SENT_BACK, actor, comment=text)


def _with_the_planner(
    session: Session, microplan_id: str, area_id: str
) -> tuple[CollectionArea, CollectionAnswer]:
    lock_collection(session, microplan_id)
    area = get_area(session, microplan_id, area_id)
    answer = session.scalar(
        select(CollectionAnswer)
        .where(CollectionAnswer.collection_area_id == area.id)
        .order_by(CollectionAnswer.round.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )
    state = state_of(area, answer)
    if answer is None or state not in CLOSED:
        raise ConflictError(
            "it was sent back already"
            if state is AreaState.SENT_BACK
            else "there is no answer to look at yet"
        )
    return area, answer


def _decide(
    session: Session,
    area: CollectionArea,
    answer: CollectionAnswer,
    decision: AnswerDecision,
    actor: Actor,
    *,
    comment: str | None = None,
) -> None:
    before = answer.decision
    answer.decision, answer.comment = decision, comment
    answer.decided_by, answer.decided_at = actor.id, datetime.now(UTC)
    session.flush()
    record(
        session,
        area.microplan_id,
        actor,
        "accept_answer" if decision is AnswerDecision.ACCEPTED else "send_back_answer",
        target_table="collection_answer",
        target_id=answer.id,
        field="decision",
        before=before.value if before else None,
        after=decision.value,
        reason=comment,
        payload={"boundary_code": area.boundary_code, "round": answer.round},
    )

"""Choose, finish and change the form of a plan (docs/database.md, Ch 14.3)."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import CollectionAnswer, FormDefinition
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.services.collecting.collection import active_form, lock_collection
from app.services.collecting.forms import OwnQuestion, answer_schema, form_template, make_layout
from app.services.history.change_log import record
from app.services.mapping.sheets import plan_profile
from app.services.microplans.commands import get_microplan


def set_form(
    session: Session,
    microplan_id: str,
    actor: Actor,
    *,
    based_on: str,
    fields: Sequence[str],
    required: Sequence[str],
    own: Sequence[OwnQuestion],
) -> FormDefinition:
    """Until the form is finished it is one version that changes with every save.

    The page saves after every change, so only the first save is in the history, and then the finished form.
    """
    lock_collection(session, microplan_id)
    profile = plan_profile(session, get_microplan(session, microplan_id))
    template = form_template(profile, based_on)
    layout = make_layout(profile, fields, required, own)
    form = active_form(session, microplan_id)
    if form is not None and form.finished_at is not None:
        raise ConflictError("the form is finished; choose to change it first")
    is_new = form is None
    if form is None:
        form = FormDefinition(microplan_id=microplan_id, version=1, created_by=actor.id)
        session.add(form)
    form.based_on = template.code
    form.layout = layout.model_dump(mode="json")
    form.answer_schema = answer_schema(layout)
    session.flush()
    if is_new:
        _record(session, form, actor, "set_form", f"{len(layout.sites) + len(layout.villages)} questions")
    return form


def finish_form(session: Session, microplan_id: str, actor: Actor) -> None:
    """From here on people get exactly this form."""
    lock_collection(session, microplan_id)
    form = active_form(session, microplan_id)
    if form is None:
        raise ConflictError("choose a form first")
    if form.finished_at is not None:
        raise ConflictError("the form is finished already")
    form.finished_by, form.finished_at = actor.id, datetime.now(UTC)
    session.flush()
    _record(session, form, actor, "finish_form", f"version {form.version}")


def change_form(session: Session, microplan_id: str, actor: Actor) -> FormDefinition:
    """A new version to work on. Not once somebody has started: their answers belong to the old one."""
    lock_collection(session, microplan_id)
    old = active_form(session, microplan_id)
    if old is None or old.finished_at is None:
        raise ConflictError("the form is not finished yet, so it can be changed as it is")
    count = select(func.count()).where(CollectionAnswer.microplan_id == microplan_id)
    if started := session.scalar(count):
        raise ConflictError(f"{started} answer(s) were started with this form, so it can't change any more")
    old.is_active = False
    session.flush()  # one active form at a time
    form = FormDefinition(
        microplan_id=microplan_id,
        version=old.version + 1,
        based_on=old.based_on,
        layout=old.layout,
        answer_schema=old.answer_schema,
        created_by=actor.id,
    )
    session.add(form)
    session.flush()
    _record(session, form, actor, "change_form", f"version {form.version}")
    return form


def _record(session: Session, form: FormDefinition, actor: Actor, command: str, after: str) -> None:
    record(
        session,
        form.microplan_id,
        actor,
        command,
        target_table="form_definition",
        target_id=form.id,
        after=after,
        payload={"version": form.version, "based_on": form.based_on},
    )

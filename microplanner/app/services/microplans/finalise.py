"""The last step: check the plan, and make it final or say what is wrong (docs/database.md, Ch 13.1)."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import IntegrityCheck, MicroplanStatus
from app.adapters.storage import FileStore
from app.core.errors import ConflictError, InvalidInputError
from app.domain.actor import Actor
from app.services.export.outputs import save_outputs
from app.services.history.change_log import record
from app.services.integrity.checks import CHECK_ORDER, CheckRun, run_checks
from app.services.microplans.commands import change_status, lock_microplan


def finalise_plan(session: Session, store: FileStore, microplan_id: str, actor: Actor) -> CheckRun:
    """Final plans always have their files: both come with the same commit.

    Not an error if a check fails: the run is kept, and the plan stays in review.
    """
    plan = lock_microplan(session, microplan_id)
    if plan.status is not MicroplanStatus.ISSUE_REVIEW:
        raise ConflictError(f"only a plan in issue_review can be made final; it is {plan.status.value}")
    run = run_checks(session, plan)
    record(
        session,
        plan.id,
        actor,
        "finalise",
        target_table="integrity_check",
        after=f"run {run.number}: {'blocked' if run.failed else 'passed'}",
        payload={"run": run.number, "failed": run.failed},
    )
    if not run.failed:
        save_outputs(session, store, plan, run, actor)
        change_status(session, plan.id, MicroplanStatus.FINAL, actor)
    return run


def reopen_review(session: Session, microplan_id: str, actor: Actor, *, reason: str) -> None:
    """Change a plan that was handed out already. Its files stay; the next ones are a new version."""
    reason = " ".join(reason.split())
    if not reason:
        raise InvalidInputError("say in a few words why")
    plan = lock_microplan(session, microplan_id)
    if plan.status is not MicroplanStatus.FINAL:
        raise ConflictError(f"only a final plan can be reopened for review; it is {plan.status.value}")
    change_status(session, plan.id, MicroplanStatus.ISSUE_REVIEW, actor, reason=reason)


def last_checks(session: Session, microplan_id: str) -> list[IntegrityCheck]:
    """The newest run, in the order of Ch 13.2. Empty: never tried."""
    newest = (
        select(IntegrityCheck.run)
        .where(IntegrityCheck.microplan_id == microplan_id)
        .order_by(IntegrityCheck.run.desc())
        .limit(1)
        .scalar_subquery()
    )
    rows = session.scalars(
        select(IntegrityCheck).where(
            IntegrityCheck.microplan_id == microplan_id, IntegrityCheck.run == newest
        )
    )
    return sorted(rows, key=lambda r: CHECK_ORDER.index(r.check_name))

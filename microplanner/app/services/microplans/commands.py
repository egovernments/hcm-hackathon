"""Create a microplan and move it through its lifecycle (docs/database.md, Ch 1).

```
draft -> mapping_review -> engine_running -> issue_review -> final
                ^                                  |
                +------- new upload, reopen -------+      final -> issue_review: reopen the review
```

``final`` needs no open blocking issue (Ch 11.8). Commands call :func:`change_status` (upload ->
``mapping_review``, finalise -> ``final``); there is no "set any status" API.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import DataSource, Microplan, MicroplanStatus
from app.adapters.hcm.boundary import BoundarySource
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.services.history.change_log import record
from app.services.issues.commands import open_blocking_count
from app.services.master_data import choose_master_data, figures_of
from app.services.planning.rates import add_missing_rates, missing_figures
from app.services.templates.sync import get_template, template_profile

ALLOWED_MOVES: dict[MicroplanStatus, set[MicroplanStatus]] = {
    MicroplanStatus.DRAFT: {MicroplanStatus.MAPPING_REVIEW},
    MicroplanStatus.MAPPING_REVIEW: {MicroplanStatus.ENGINE_RUNNING},
    MicroplanStatus.ENGINE_RUNNING: {MicroplanStatus.ISSUE_REVIEW},
    # Back to mapping when a new file arrives during review, or when the user reopens it.
    MicroplanStatus.ISSUE_REVIEW: {MicroplanStatus.FINAL, MicroplanStatus.MAPPING_REVIEW},
    # Something changed after the plan was handed out: the next final version is version 2.
    MicroplanStatus.FINAL: {MicroplanStatus.ISSUE_REVIEW},
}


def create_microplan(
    session: Session,
    *,
    name: str,
    campaign_template_id: str,
    boundary_code: str,
    tenant_id: str,
    actor: Actor,
    boundaries: BoundarySource,
    master_data_id: str | None = None,
    data_source: DataSource = DataSource.FILES,
) -> Microplan:
    clean_name = " ".join(name.split())
    if not clean_name:
        raise InvalidInputError("the plan needs a name")
    template = get_template(session, campaign_template_id)
    if not template.is_active:
        raise InvalidInputError(
            f"template {template.code} v{template.version} is no longer offered for new plans"
        )
    profile = template_profile(template)
    master = choose_master_data(session, master_data_id)
    figures = figures_of(master) if master else None
    if missing := missing_figures(profile, figures):
        source = "no master data offers" if master is None else f"{master.code} v{master.version} lacks"
        raise InvalidInputError(
            f"template {template.code} v{template.version} needs figures that {source}: {', '.join(missing)}"
        )
    node = boundaries.node(boundary_code)
    if node is None:
        raise InvalidInputError(f"boundary {boundary_code!r} not found in HCM for tenant {tenant_id!r}")

    plan = Microplan(
        campaign_template_id=template.id,
        master_data_id=master.id if master else None,
        tenant_id=tenant_id,
        name=clean_name,
        boundary_code=node.code,
        boundary_type=node.level,
        boundary_name=node.name,
        status=MicroplanStatus.DRAFT,
        data_source=data_source,
        created_by=actor.id,
    )
    session.add(plan)
    session.flush()
    add_missing_rates(session, plan.id, profile, figures)
    record(
        session,
        plan.id,
        actor,
        "create_microplan",
        target_table="microplan",
        target_id=plan.id,
        field="status",
        after=MicroplanStatus.DRAFT.value,
        payload={
            "name": clean_name,
            "campaign_template_id": template.id,
            "master_data_id": plan.master_data_id,
            "boundary_code": node.code,
            "data_source": data_source.value,
        },
    )
    return plan


def get_microplan(session: Session, microplan_id: str) -> Microplan:
    plan = session.get(Microplan, microplan_id)
    if plan is None:
        raise NotFoundError(f"microplan {microplan_id!r} not found")
    return plan


def lock_microplan(session: Session, microplan_id: str) -> Microplan:
    """Locked until the transaction ends, so commands on one plan are handled one after another."""
    stmt = select(Microplan).where(Microplan.id == microplan_id).with_for_update()
    plan = session.scalar(stmt, execution_options={"populate_existing": True})
    if plan is None:
        raise NotFoundError(f"microplan {microplan_id!r} not found")
    return plan


def list_microplans(session: Session, *, tenant_id: str, created_by: str) -> list[Microplan]:
    """My plans, newest first (Ch 1.4)."""
    stmt = (
        select(Microplan)
        .where(Microplan.tenant_id == tenant_id, Microplan.created_by == created_by)
        .order_by(Microplan.created_at.desc(), Microplan.id)
    )
    return list(session.scalars(stmt))


def change_status(
    session: Session, microplan_id: str, to: MicroplanStatus, actor: Actor, *, reason: str | None = None
) -> Microplan:
    plan = get_microplan(session, microplan_id)
    before = plan.status
    if to not in ALLOWED_MOVES[before]:
        raise ConflictError(f"a plan cannot move from {before.value} to {to.value}")
    if to is MicroplanStatus.FINAL and (blocking := open_blocking_count(session, microplan_id)):
        raise ConflictError(f"{blocking} blocking issue(s) are still open; decide them first")
    plan.status = to
    session.flush()
    record(
        session,
        microplan_id,
        actor,
        "change_status",
        target_table="microplan",
        target_id=microplan_id,
        field="status",
        before=before.value,
        after=to.value,
        reason=reason,
    )
    return plan

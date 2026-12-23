"""Load the master data files into ``master_data`` at startup, and pick a plan's (docs/database.md, Ch 9.10).

The same rules as the templates (``services/templates/sync.py``): a file is written in ``app/master_data/``
and reviewed in a pull request; a changed file needs a new version; per code only the newest version is
offered, and older ones stay for the plans that use them.
"""

from __future__ import annotations

import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import MasterData, Microplan
from app.core.config import Settings
from app.core.errors import InvalidInputError, NotFoundError
from app.domain.master_data import MasterDataDef
from app.services.templates.sync import SyncResult, TemplateChangedError, fingerprint, sync_templates


def sync_definitions(session: Session, settings: Settings) -> list[SyncResult]:
    """The templates and the master data: what a new plan can be made from."""
    return [
        *sync_templates(session, settings.profiles_dir),
        *sync_master_data(session, settings.master_data_dir),
    ]


def sync_master_data(session: Session, directory: Path) -> list[SyncResult]:
    results: list[SyncResult] = []
    for path in sorted(directory.glob("*.json")):
        definition = json.loads(path.read_text(encoding="utf-8"))
        figures = MasterDataDef.model_validate(
            definition
        )  # a broken file stops startup here, with the reason
        sha = fingerprint(definition)
        existing = session.scalar(
            select(MasterData).where(MasterData.code == figures.code, MasterData.version == figures.version)
        )
        if existing is None:
            session.add(
                MasterData(
                    code=figures.code,
                    version=figures.version,
                    label=figures.label,
                    currency=figures.currency,
                    definition=definition,
                    definition_sha256=sha,
                )
            )
            results.append(SyncResult(path.name, figures.code, figures.version, "added"))
        elif existing.definition_sha256 != sha:
            raise TemplateChangedError(
                f"{path.name}: {figures.code} version {figures.version} is already loaded with different "
                "content. Give the changed master data a new version number."
            )
        else:
            results.append(SyncResult(path.name, figures.code, figures.version, "unchanged"))
    session.flush()
    _set_active(session, {r.code for r in results})
    return results


def _set_active(session: Session, codes_in_files: set[str]) -> None:
    rows = list(session.scalars(select(MasterData)))
    newest: dict[str, int] = {}
    for row in rows:
        newest[row.code] = max(newest.get(row.code, row.version), row.version)
    for row in rows:
        row.is_active = row.code in codes_in_files and row.version == newest[row.code]
    session.flush()


def active_master_data(session: Session) -> list[MasterData]:
    stmt = select(MasterData).where(MasterData.is_active).order_by(MasterData.label, MasterData.code)
    return list(session.scalars(stmt))


def get_master_data(session: Session, master_data_id: str) -> MasterData:
    row = session.get(MasterData, master_data_id)
    if row is None:
        raise NotFoundError(f"master data {master_data_id!r} not found")
    return row


def figures_of(row: MasterData) -> MasterDataDef:
    return MasterDataDef.model_validate(row.definition)


def choose_master_data(session: Session, master_data_id: str | None) -> MasterData | None:
    """The one asked for, else the only one offered. None when nothing is offered."""
    if master_data_id is not None:
        row = get_master_data(session, master_data_id)
        if not row.is_active:
            raise InvalidInputError(
                f"master data {row.code} v{row.version} is no longer offered for new plans"
            )
        return row
    offered = active_master_data(session)
    if len(offered) > 1:
        raise InvalidInputError("more than one set of master data is offered: choose one")
    return offered[0] if offered else None


def plan_master_data(session: Session, plan: Microplan) -> MasterDataDef | None:
    """The version the plan was created with, not the newest one."""
    if plan.master_data_id is None:
        return None
    return figures_of(get_master_data(session, plan.master_data_id))

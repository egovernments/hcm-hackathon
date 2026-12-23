"""Load the template files into ``campaign_template`` at startup (docs/database.md, Ch 1).

The JSON file in ``app/profiles/`` is where a template is *written* (reviewed in pull requests); the
table is where it is *used*. Rules:

1. A file whose ``profile_id`` + ``version`` is not in the table yet is added as a new row.
2. A file whose ``profile_id`` + ``version`` is already there must have the same content. If it
   changed without a new version number, startup stops with :class:`TemplateChangedError`: plans that
   use that version must keep the exact strategy they were built with.
3. Per code, only the highest version is active (offered in the dropdown), and only while its file
   is still in the folder. Old versions stay, inactive, for the plans that use them.

The fingerprint is taken over the parsed JSON (sorted keys), not the raw bytes, so line endings or
indentation do not count as a change.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import CampaignTemplate
from app.core.errors import NotFoundError
from app.domain.profile import Profile


class TemplateChangedError(RuntimeError):
    """A template file changed but its version number did not."""


@dataclass(frozen=True)
class SyncResult:
    file: str
    code: str
    version: int
    outcome: Literal["added", "unchanged"]


def fingerprint(definition: dict[str, Any]) -> str:
    canonical = json.dumps(definition, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def sync_templates(session: Session, directory: Path) -> list[SyncResult]:
    results: list[SyncResult] = []
    for path in sorted(directory.glob("*.json")):
        definition = json.loads(path.read_text(encoding="utf-8"))
        profile = Profile.model_validate(definition)  # a broken file stops startup here, with the reason
        sha = fingerprint(definition)
        existing = session.scalar(
            select(CampaignTemplate).where(
                CampaignTemplate.code == profile.profile_id, CampaignTemplate.version == profile.version
            )
        )
        if existing is None:
            session.add(
                CampaignTemplate(
                    code=profile.profile_id,
                    version=profile.version,
                    label=profile.label,
                    definition=definition,
                    definition_sha256=sha,
                )
            )
            outcome: Literal["added", "unchanged"] = "added"
        elif existing.definition_sha256 != sha:
            raise TemplateChangedError(
                f"{path.name}: {profile.profile_id} version {profile.version} is already loaded with "
                f"different content. Give the changed template a new version number."
            )
        else:
            outcome = "unchanged"
        results.append(SyncResult(path.name, profile.profile_id, profile.version, outcome))
    session.flush()
    _set_active(session, {r.code for r in results})
    return results


def _set_active(session: Session, codes_in_files: set[str]) -> None:
    rows = list(session.scalars(select(CampaignTemplate)))
    newest: dict[str, int] = {}
    for row in rows:
        newest[row.code] = max(newest.get(row.code, row.version), row.version)
    for row in rows:
        row.is_active = row.code in codes_in_files and row.version == newest[row.code]
    session.flush()


def active_templates(session: Session) -> list[CampaignTemplate]:
    """What the campaign-type dropdown shows."""
    stmt = select(CampaignTemplate).where(CampaignTemplate.is_active).order_by(CampaignTemplate.label)
    return list(session.scalars(stmt))


def get_template(session: Session, template_id: str) -> CampaignTemplate:
    row = session.get(CampaignTemplate, template_id)
    if row is None:
        raise NotFoundError(f"campaign template {template_id!r} not found")
    return row


def template_profile(row: CampaignTemplate) -> Profile:
    """The engine's view of a stored template (same class as the JSON file gives)."""
    return Profile.model_validate(row.definition)

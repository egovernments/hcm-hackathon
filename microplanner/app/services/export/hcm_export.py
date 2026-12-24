"""The export to HCM: the user's campaign file goes in, the same file with the targets comes out (Ch 13.3).

Nothing of the file is kept, neither what came in nor what goes out: next to the villages it has the names,
phone numbers and passwords of the campaign's users. The change log gets both fingerprints and the counts.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import Microplan, MicroplanOutput, MicroplanStatus, OutputFormat
from app.adapters.file_readers import ReadLimits, UnreadableFileError, file_type_of, read_bytes
from app.adapters.file_writers import CellsNotWritableError, write_numbers
from app.adapters.hcm.target_sheet import NotATargetFileError, TargetSheet, find_target_sheet
from app.adapters.storage import FileStore
from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError
from app.domain.actor import Actor
from app.domain.package import MicroplanPackage
from app.services.export.hcm_targets import (
    TargetFill,
    choose_columns,
    fill_targets,
    plan_villages,
    village_measures,
)
from app.services.export.outputs import read_output
from app.services.history.change_log import record
from app.services.mapping.sheets import plan_profile
from app.services.upload.limits import check_size
from app.utils.ids import sha256_bytes


@dataclass(frozen=True)
class CampaignFile:
    """HCM's file as the user sent it, and what the user said about its columns."""

    name: str
    data: bytes
    columns: Mapping[str, str | None]  # column key -> measure; only where it differs from our suggestion


@dataclass(frozen=True)
class HcmExport:
    version: int  # of the final plan
    output_id: str  # the package that the numbers come from
    measures: dict[str, str]  # what a column can get: code -> label
    fill: TargetFill


@dataclass(frozen=True)
class FilledFile:
    name: str
    data: bytes


def preview_hcm_file(
    session: Session, store: FileStore, settings: Settings, plan: Microplan, file: CampaignFile
) -> HcmExport:
    """What would be written, and what would be left out. Changes nothing."""
    if plan.status is not MicroplanStatus.FINAL:
        raise ConflictError(f"only a final plan can go to HCM; this one is {plan.status.value}")
    sheet = _read_file(settings, file)
    output, package = _newest_package(session, store, plan.id)
    measures = village_measures(package)
    columns = choose_columns(
        sheet, plan_profile(session, plan).hcm_target_columns, dict(file.columns), measures
    )
    fill = fill_targets(sheet, plan_villages(package), columns, measures)
    return HcmExport(output.version, output.id, measures, fill)


def fill_hcm_file(
    session: Session,
    store: FileStore,
    settings: Settings,
    plan: Microplan,
    file: CampaignFile,
    *,
    actor: Actor,
) -> FilledFile:
    """The user's file with the numbers of the plan in it."""
    export = preview_hcm_file(session, store, settings, plan, file)
    fill = export.fill
    try:
        data = write_numbers(file.data, fill.sheet, fill.cells)
    except CellsNotWritableError as exc:
        raise InvalidInputError(f"The file can't be filled: {exc}. Download it again from HCM.") from exc
    record(
        session,
        plan.id,
        actor,
        "fill_hcm_file",
        target_table="microplan_output",
        target_id=export.output_id,
        after=f"version {export.version}: {fill.villages_filled} villages",
        payload={
            "file_sha256": sha256_bytes(file.data),
            "filled_sha256": sha256_bytes(data),
            "columns": {
                c.column.key: {"measure": c.measure, "written": c.written_total, "in_plan": c.plan_total}
                for c in fill.columns
                if c.measure is not None
            },
            "without_code": len(fill.without_code),
            "not_in_file": len(fill.not_in_file),
            "not_in_plan": len(fill.not_in_plan),
            "refused": len(fill.refused),
        },
    )
    return FilledFile(f"hcm-targets-{plan.id}-v{export.version}.xlsx", data)


def _read_file(settings: Settings, file: CampaignFile) -> TargetSheet:
    check_size(file.data, settings)
    if file_type_of(file.name) != "xlsx":
        raise InvalidInputError("the campaign file of HCM is an .xlsx file")
    try:
        return find_target_sheet(read_bytes("", file.name, file.data, ReadLimits.from_settings(settings)))
    except (UnreadableFileError, NotATargetFileError) as exc:
        raise InvalidInputError(str(exc)) from exc


def _newest_package(
    session: Session, store: FileStore, microplan_id: str
) -> tuple[MicroplanOutput, MicroplanPackage]:
    """The numbers come from the file that was handed out, so HCM gets exactly the same ones."""
    newest = (
        select(MicroplanOutput)
        .where(
            MicroplanOutput.microplan_id == microplan_id,
            MicroplanOutput.format == OutputFormat.PACKAGE_JSON,
        )
        .order_by(MicroplanOutput.version.desc())
        .limit(1)
    )
    output = session.scalars(newest).one()  # a final plan always has its files
    file = read_output(session, store, microplan_id, output.id)
    try:
        return output, MicroplanPackage.model_validate_json(file.data)
    except ValidationError:
        raise ConflictError(
            "this plan was made final by an older version of the tool; open the review and finalise it again"
        ) from None

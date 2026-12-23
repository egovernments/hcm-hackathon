"""Store the files of a final plan, and hand them out unchanged (docs/database.md, Ch 13.3)."""

from __future__ import annotations

from dataclasses import dataclass
from functools import partial

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import Microplan, MicroplanOutput, OutputFormat
from app.adapters.db.session import undo_on_failure
from app.adapters.storage import FileStore
from app.core.errors import ConflictError, NotFoundError
from app.domain.actor import Actor
from app.services.export.package import build_package
from app.services.export.workbook import build_workbook
from app.services.history.change_log import record
from app.services.integrity.checks import CheckRun
from app.utils.ids import row_id, sha256_bytes

EXTENSIONS = {OutputFormat.PACKAGE_JSON: "json", OutputFormat.XLSX: "xlsx"}


@dataclass(frozen=True)
class OutputFile:
    name: str
    format: OutputFormat
    data: bytes


def save_outputs(session: Session, store: FileStore, plan: Microplan, run: CheckRun, actor: Actor) -> None:
    """The next version: the package, and the same as an Excel file. In the transaction of its caller."""
    last = select(func.coalesce(func.max(MicroplanOutput.version), 0)).where(
        MicroplanOutput.microplan_id == plan.id
    )
    version = (session.scalar(last) or 0) + 1
    package = build_package(session, plan, run, version=version, actor=actor)
    files = {
        OutputFormat.PACKAGE_JSON: package.to_json(),
        OutputFormat.XLSX: build_workbook(package),
    }
    rows = []
    for format_, data in files.items():
        id_ = row_id("out")
        # The id is in the path: a file left behind by a crash can never be in the way.
        path = f"outputs/{plan.id}/v{version}/{id_}.{EXTENSIONS[format_]}"
        undo_on_failure(session, partial(store.delete, path))
        store.save(path, data)
        rows.append(
            MicroplanOutput(
                id=id_,
                microplan_id=plan.id,
                version=version,
                format=format_,
                integrity_run=run.number,
                change_log_seq=run.change_log_seq,
                quality_score=package.quality.score,
                file_path=path,
                sha256=sha256_bytes(data),
                created_by=actor.id,
            )
        )
    session.add_all(rows)
    record(
        session,
        plan.id,
        actor,
        "export",
        target_table="microplan_output",
        after=f"version {version}",
        payload={"files": [{"id": r.id, "format": r.format.value, "sha256": r.sha256} for r in rows]},
    )


def list_outputs(session: Session, microplan_id: str) -> list[MicroplanOutput]:
    """The newest version first."""
    stmt = select(MicroplanOutput).where(MicroplanOutput.microplan_id == microplan_id)
    return list(session.scalars(stmt.order_by(MicroplanOutput.version.desc(), MicroplanOutput.format)))


def read_output(session: Session, store: FileStore, microplan_id: str, output_id: str) -> OutputFile:
    """Exactly the bytes that were made then, or an error."""
    output = session.get(MicroplanOutput, output_id)
    if output is None or output.microplan_id != microplan_id:
        raise NotFoundError(f"output {output_id!r} not found in this plan")
    try:
        data = store.read(output.file_path)
    except FileNotFoundError:
        raise NotFoundError("this file is no longer in the storage") from None
    if sha256_bytes(data) != output.sha256:
        raise ConflictError("this file was changed after it was made, so it is not handed out")
    name = f"microplan-{microplan_id}-v{output.version}.{EXTENSIONS[output.format]}"
    return OutputFile(name, output.format, data)

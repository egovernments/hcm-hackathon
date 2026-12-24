"""L1 upload: uploaded_file, file_sheet (Ch 2), sheet_row (Ch 3).

sheet_row already has its moment B columns (status, skip_reason, clean_values, filled_down); L2 fills them.

Revision ID: 0002
Revises: 0001
"""

from collections.abc import Sequence
from datetime import datetime

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JSONB = postgresql.JSONB(none_as_null=True, astext_type=sa.Text())


def _created_at(default: str = "now()") -> sa.Column[datetime]:
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.text(default), nullable=False
    )


def _check_in(table: str, column: str, values: list[str]) -> sa.CheckConstraint:
    listed = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{column} IN ({listed})", name=op.f(f"ck_{table}_{column}"))


def _parent(table: str, column: str, parent: str) -> sa.ForeignKeyConstraint:
    """A link to the parent row; deleting the parent (in the end, the plan) deletes this row too."""
    return sa.ForeignKeyConstraint(
        [column], [f"{parent}.id"], name=op.f(f"fk_{table}_{column}_{parent}"), ondelete="CASCADE"
    )


def upgrade() -> None:
    op.create_table(
        "uploaded_file",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("original_name", sa.Text(), nullable=False),
        sa.Column("file_type", sa.String(32), nullable=True),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.Text(), nullable=False),
        sa.Column("storage_path", sa.Text(), nullable=True),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("replaces_file_id", sa.Text(), nullable=True),
        sa.Column("uploaded_by", sa.Text(), nullable=False),
        _created_at("clock_timestamp()"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_uploaded_file")),
        _parent("uploaded_file", "microplan_id", "microplan"),
        _parent("uploaded_file", "replaces_file_id", "uploaded_file"),
        _check_in("uploaded_file", "file_type", ["csv", "xlsx"]),
        _check_in("uploaded_file", "status", ["received", "opened", "failed"]),
        sa.CheckConstraint(
            "(status = 'failed') = (error_message IS NOT NULL)",
            name=op.f("ck_uploaded_file_failed_has_reason"),
        ),
        sa.CheckConstraint(
            "status = 'failed' OR (storage_path IS NOT NULL AND file_type IS NOT NULL)",
            name=op.f("ck_uploaded_file_usable_is_stored"),
        ),
    )
    op.create_index(op.f("ix_uploaded_file_microplan_id_sha256"), "uploaded_file", ["microplan_id", "sha256"])
    op.create_index(
        "uq_uploaded_file_replaces_file_id",
        "uploaded_file",
        ["replaces_file_id"],
        unique=True,
        postgresql_where=sa.text("status = 'opened'"),
    )

    op.create_table(
        "file_sheet",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("uploaded_file_id", sa.Text(), nullable=False),
        sa.Column("sheet_name", sa.Text(), nullable=False),
        sa.Column("sheet_index", sa.Integer(), nullable=False),
        sa.Column("total_rows", sa.Integer(), nullable=False),
        sa.Column("total_columns", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("ignore_reason", sa.Text(), nullable=True),
        sa.Column("header_row_number", sa.Integer(), nullable=True),
        sa.Column("rows_kept", sa.Integer(), nullable=True),
        sa.Column("rows_skipped", sa.Integer(), nullable=True),
        _created_at(),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_file_sheet")),
        _parent("file_sheet", "microplan_id", "microplan"),
        _parent("file_sheet", "uploaded_file_id", "uploaded_file"),
        sa.UniqueConstraint(
            "uploaded_file_id", "sheet_index", name=op.f("uq_file_sheet_uploaded_file_id_sheet_index")
        ),
        _check_in("file_sheet", "status", ["pending", "used", "ignored"]),
    )
    op.create_index(op.f("ix_file_sheet_microplan_id"), "file_sheet", ["microplan_id"])

    op.create_table(
        "sheet_row",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("file_sheet_id", sa.Text(), nullable=False),
        sa.Column("row_number", sa.Integer(), nullable=False),
        sa.Column("raw_cells", JSONB, nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("skip_reason", sa.String(32), nullable=True),
        sa.Column("clean_values", JSONB, nullable=True),
        sa.Column("filled_down", JSONB, nullable=True),
        _created_at(),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sheet_row")),
        _parent("sheet_row", "microplan_id", "microplan"),
        _parent("sheet_row", "file_sheet_id", "file_sheet"),
        sa.UniqueConstraint(
            "file_sheet_id", "row_number", name=op.f("uq_sheet_row_file_sheet_id_row_number")
        ),
        _check_in("sheet_row", "status", ["pending", "kept", "skipped"]),
        _check_in(
            "sheet_row",
            "skip_reason",
            ["above_header", "header", "empty", "subtotal", "no_settlement_or_population"],
        ),
    )
    op.create_index(op.f("ix_sheet_row_microplan_id"), "sheet_row", ["microplan_id"])


def downgrade() -> None:
    op.drop_table("sheet_row")
    op.drop_table("file_sheet")
    op.drop_table("uploaded_file")

"""L5 review and output: integrity_check and microplan_output (Ch 13); who added or moved a location (Ch 7).

Revision ID: 0006
Revises: 0005
"""

from collections.abc import Sequence
from datetime import datetime

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

LOCATION_CHECKS = {
    "added_or_from_file": "added_by IS NULL OR sheet_row_id IS NULL",
    "only_villages_move": "moved_by IS NULL OR level = 'settlement'",
}


def _now(name: str) -> sa.Column[datetime]:
    return sa.Column(name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False)


def _plan_link(table: str) -> sa.ForeignKeyConstraint:
    name = op.f(f"fk_{table}_microplan_id_microplan")
    return sa.ForeignKeyConstraint(["microplan_id"], ["microplan.id"], name=name, ondelete="CASCADE")


def upgrade() -> None:
    op.add_column("location", sa.Column("added_by", sa.Text(), nullable=True))
    op.add_column("location", sa.Column("moved_by", sa.Text(), nullable=True))
    for name, rule in LOCATION_CHECKS.items():
        op.create_check_constraint(op.f(f"ck_location_{name}"), "location", rule)

    op.create_table(
        "integrity_check",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("run", sa.Integer(), nullable=False),
        sa.Column("check_name", sa.Text(), nullable=False),
        sa.Column("is_hard", sa.Boolean(), nullable=False),
        sa.Column("passed", sa.Boolean(), nullable=False),
        sa.Column("expected", postgresql.JSONB(), nullable=True),
        sa.Column("actual", postgresql.JSONB(), nullable=True),
        sa.Column("failures", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column("change_log_seq", sa.Integer(), nullable=False),
        _now("ran_at"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_integrity_check")),
        _plan_link("integrity_check"),
        sa.UniqueConstraint(
            "microplan_id", "run", "check_name", name=op.f("uq_integrity_check_microplan_id_run_check_name")
        ),
    )
    op.create_table(
        "microplan_output",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("format", sa.String(32), nullable=False),
        sa.Column("integrity_run", sa.Integer(), nullable=False),
        sa.Column("change_log_seq", sa.Integer(), nullable=False),
        sa.Column("quality_score", sa.Numeric(), nullable=False),
        sa.Column("file_path", sa.Text(), nullable=False),
        sa.Column("sha256", sa.Text(), nullable=False),
        sa.Column("created_by", sa.Text(), nullable=False),
        _now("created_at"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_microplan_output")),
        _plan_link("microplan_output"),
        sa.UniqueConstraint(
            "microplan_id", "version", "format", name=op.f("uq_microplan_output_microplan_id_version_format")
        ),
        sa.CheckConstraint(
            "format IN ('package_json', 'xlsx', 'hcm_export')", name=op.f("ck_microplan_output_format")
        ),
    )


def downgrade() -> None:
    op.drop_table("microplan_output")
    op.drop_table("integrity_check")
    for name in LOCATION_CHECKS:
        op.drop_constraint(op.f(f"ck_location_{name}"), "location", type_="check")
    op.drop_column("location", "moved_by")
    op.drop_column("location", "added_by")

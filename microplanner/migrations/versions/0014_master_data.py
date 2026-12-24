"""Master data: the standard figures a plan starts from, and which version a plan uses (Ch 9.10).

Revision ID: 0014
Revises: 0013
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SOURCES = "ck_plan_assumption_source"
BEFORE = "'template', 'user', 'golden_set_calibration', 'hcm_mdms'"


def upgrade() -> None:
    op.create_table(
        "master_data",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("code", sa.Text(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("currency", sa.Text(), nullable=False),
        sa.Column("definition", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("definition_sha256", sa.Text(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_master_data")),
        sa.UniqueConstraint("code", "version", name=op.f("uq_master_data_code_version")),
    )
    op.add_column("microplan", sa.Column("master_data_id", sa.Text(), nullable=True))
    op.create_foreign_key(
        op.f("fk_microplan_master_data_id_master_data"),
        "microplan",
        "master_data",
        ["master_data_id"],
        ["id"],
    )
    op.drop_constraint(op.f(SOURCES), "plan_assumption", type_="check")
    op.create_check_constraint(op.f(SOURCES), "plan_assumption", f"source IN ({BEFORE}, 'master_data')")


def downgrade() -> None:
    op.execute("UPDATE plan_assumption SET source = 'template' WHERE source = 'master_data'")
    op.drop_constraint(op.f(SOURCES), "plan_assumption", type_="check")
    op.create_check_constraint(op.f(SOURCES), "plan_assumption", f"source IN ({BEFORE})")
    op.drop_constraint(op.f("fk_microplan_master_data_id_master_data"), "microplan", type_="foreignkey")
    op.drop_column("microplan", "master_data_id")
    op.drop_table("master_data")

"""Scenarios: named sets of figures to try, kept so the planner can compare and pick later (Ch 9.12).

Revision ID: 0015
Revises: 0014
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "scenario",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("changes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("created_by", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("applied_by", sa.Text(), nullable=True),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "(applied_by IS NULL) = (applied_at IS NULL)", name=op.f("ck_scenario_applied_who_and_when")
        ),
        sa.ForeignKeyConstraint(
            ["microplan_id"],
            ["microplan.id"],
            name=op.f("fk_scenario_microplan_id_microplan"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_scenario")),
        sa.UniqueConstraint("microplan_id", "name", name=op.f("uq_scenario_microplan_id_name")),
    )
    op.create_index(op.f("ix_scenario_microplan_id"), "scenario", ["microplan_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_scenario_microplan_id"), table_name="scenario")
    op.drop_table("scenario")

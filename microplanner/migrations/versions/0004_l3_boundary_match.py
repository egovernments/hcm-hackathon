"""L3 boundaries: boundary_match (Ch 6).

Revision ID: 0004
Revises: 0003
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CHECKS = {
    "status": "status IN ('matched', 'suggested', 'unmatched', 'user_matched', 'new_settlement')",
    "code_when_matched": "(status IN ('matched', 'user_matched')) = (boundary_code IS NOT NULL)",
    "code_and_name": "(boundary_code IS NULL) = (boundary_name IS NULL)",
    "user_is_known": "status <> 'user_matched' OR decided_by IS NOT NULL",
    "decision_has_status": "decided_by IS NULL OR status IN ('user_matched', 'new_settlement')",
    "decided_by_and_at": "(decided_by IS NULL) = (decided_at IS NULL)",
}


def upgrade() -> None:
    op.create_table(
        "boundary_match",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("level", sa.Text(), nullable=False),
        sa.Column("name_in_file", sa.Text(), nullable=False),
        sa.Column("parent_match_id", sa.Text(), nullable=True),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("boundary_code", sa.Text(), nullable=True),
        sa.Column("boundary_name", sa.Text(), nullable=True),
        sa.Column("score", sa.Numeric(4, 1), nullable=True),
        sa.Column("candidates", postgresql.JSONB(), nullable=False),
        sa.Column("decided_by", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("row_count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_boundary_match")),
        sa.ForeignKeyConstraint(
            ["microplan_id"],
            ["microplan.id"],
            name=op.f("fk_boundary_match_microplan_id_microplan"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["parent_match_id"],
            ["boundary_match.id"],
            name=op.f("fk_boundary_match_parent_match_id_boundary_match"),
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "microplan_id",
            "level",
            "parent_match_id",
            "name_in_file",
            name="uq_boundary_match_one_row_per_place",
            postgresql_nulls_not_distinct=True,
        ),
        *(sa.CheckConstraint(rule, name=op.f(f"ck_boundary_match_{name}")) for name, rule in CHECKS.items()),
    )
    op.create_index(op.f("ix_boundary_match_parent_match_id"), "boundary_match", ["parent_match_id"])


def downgrade() -> None:
    op.drop_table("boundary_match")

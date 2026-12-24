"""L2 mapping: column_mapping (Ch 4), value_mapping (Ch 5).

Revision ID: 0003
Revises: 0002
"""

from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _parent(table: str, column: str, parent: str) -> sa.ForeignKeyConstraint:
    """A link to the parent row; deleting the parent (in the end, the plan) deletes this row too."""
    return sa.ForeignKeyConstraint(
        [column], [f"{parent}.id"], name=op.f(f"fk_{table}_{column}_{parent}"), ondelete="CASCADE"
    )


def _decision_columns() -> list[sa.Column[Any]]:
    """Who decided, and whether it is ticked: the same for columns and values."""
    return [
        sa.Column("method", sa.String(32), nullable=False),
        sa.Column("is_confirmed", sa.Boolean(), nullable=False),
        sa.Column("confirmed_by", sa.Text(), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    ]


def _decision_checks(table: str) -> list[sa.CheckConstraint]:
    rules = {
        "method": "method IN ('rule', 'ai', 'ai_and_rule', 'user')",
        "user_is_known": "method <> 'user' OR confirmed_by IS NOT NULL",
        "confirmed_by_needs_tick": "is_confirmed OR confirmed_by IS NULL",
        "confirmed_by_and_at": "(confirmed_by IS NULL) = (confirmed_at IS NULL)",
    }
    return [sa.CheckConstraint(rule, name=op.f(f"ck_{table}_{name}")) for name, rule in rules.items()]


def upgrade() -> None:
    op.create_table(
        "column_mapping",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("file_sheet_id", sa.Text(), nullable=False),
        sa.Column("column_letter", sa.Text(), nullable=False),
        sa.Column("header_text", sa.Text(), nullable=True),
        sa.Column("field", sa.Text(), nullable=False),
        sa.Column("ai_field", sa.Text(), nullable=True),
        sa.Column("ai_confidence", sa.Numeric(4, 3), nullable=True),
        sa.Column("ai_reason", sa.Text(), nullable=True),
        sa.Column("rule_field", sa.Text(), nullable=True),
        sa.Column("rule_score", sa.Numeric(4, 1), nullable=True),
        *_decision_columns(),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_column_mapping")),
        _parent("column_mapping", "microplan_id", "microplan"),
        _parent("column_mapping", "file_sheet_id", "file_sheet"),
        sa.UniqueConstraint(
            "file_sheet_id", "column_letter", name=op.f("uq_column_mapping_file_sheet_id_column_letter")
        ),
        *_decision_checks("column_mapping"),
    )
    op.create_index(op.f("ix_column_mapping_microplan_id"), "column_mapping", ["microplan_id"])
    op.create_index(
        "uq_column_mapping_one_column_per_field",
        "column_mapping",
        ["file_sheet_id", "field"],
        unique=True,
        postgresql_where=sa.text("field NOT IN ('not_needed', 'unmapped', 'personal_data')"),
    )

    op.create_table(
        "value_mapping",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("field", sa.Text(), nullable=False),
        sa.Column("raw_value", sa.Text(), nullable=False),
        sa.Column("code", sa.Text(), nullable=True),
        sa.Column("ai_code", sa.Text(), nullable=True),
        sa.Column("ai_confidence", sa.Numeric(4, 3), nullable=True),
        sa.Column("rule_code", sa.Text(), nullable=True),
        sa.Column("rule_score", sa.Numeric(4, 1), nullable=True),
        sa.Column("row_count", sa.Integer(), nullable=False),
        *_decision_columns(),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_value_mapping")),
        _parent("value_mapping", "microplan_id", "microplan"),
        sa.UniqueConstraint(
            "microplan_id", "field", "raw_value", name=op.f("uq_value_mapping_microplan_id_field_raw_value")
        ),
        *_decision_checks("value_mapping"),
    )


def downgrade() -> None:
    op.drop_table("value_mapping")
    op.drop_table("column_mapping")

"""Columns the plan does not use, kept with a name of the user (Ch 4.3).

Revision ID: 0012
Revises: 0011
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

INDEX = "uq_column_mapping_one_column_per_field"


def _one_column_per_field(*many: str) -> None:
    """``many``: what several columns of a sheet may be."""
    names = ", ".join(f"'{name}'" for name in many)
    op.drop_index(INDEX, table_name="column_mapping")
    op.create_index(
        INDEX,
        "column_mapping",
        ["file_sheet_id", "field"],
        unique=True,
        postgresql_where=sa.text(f"field NOT IN ({names})"),
    )


def upgrade() -> None:
    op.add_column("column_mapping", sa.Column("extra_label", sa.Text(), nullable=True))
    op.create_check_constraint(
        op.f("ck_column_mapping_extra_info_has_label"),
        "column_mapping",
        "(field = 'extra_info') = (extra_label IS NOT NULL)",
    )
    _one_column_per_field("not_needed", "unmapped", "personal_data", "extra_info")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_column_mapping_extra_info_has_label"), "column_mapping", type_="check")
    op.execute("UPDATE column_mapping SET field = 'not_needed' WHERE field = 'extra_info'")
    _one_column_per_field("not_needed", "unmapped", "personal_data")
    op.drop_column("column_mapping", "extra_label")

"""How we know who answers for a health area (Ch 14.4).

Revision ID: 0016
Revises: 0015
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "collection_area"


def upgrade() -> None:
    op.add_column(TABLE, sa.Column("person_source", sa.String(length=32), nullable=True))
    op.add_column(TABLE, sa.Column("person_hcm_id", sa.Text(), nullable=True))
    op.execute("UPDATE collection_area SET person_source = 'planner' WHERE person_name IS NOT NULL")
    op.create_check_constraint(
        op.f("ck_collection_area_person_source"), TABLE, "person_source IN ('hcm', 'last_plan', 'planner')"
    )
    op.create_check_constraint(
        op.f("ck_collection_area_person_has_source"),
        TABLE,
        "(person_name IS NULL) = (person_source IS NULL)",
    )
    op.create_check_constraint(
        op.f("ck_collection_area_hcm_id_needs_hcm"), TABLE, "person_hcm_id IS NULL OR person_source = 'hcm'"
    )


def downgrade() -> None:
    for name in ("hcm_id_needs_hcm", "person_has_source", "person_source"):
        op.drop_constraint(op.f(f"ck_collection_area_{name}"), TABLE, type_="check")
    op.drop_column(TABLE, "person_hcm_id")
    op.drop_column(TABLE, "person_source")

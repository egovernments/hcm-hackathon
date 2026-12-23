"""L7 positions of sites: location.is_temporary (Ch 7.4). The other columns exist since L4.

Revision ID: 0008
Revises: 0007
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

RULE = "ck_location_only_sites_are_temporary"


def upgrade() -> None:
    op.add_column(
        "location", sa.Column("is_temporary", sa.Boolean(), server_default=sa.text("false"), nullable=False)
    )
    op.create_check_constraint(op.f(RULE), "location", "NOT is_temporary OR level = 'site'")


def downgrade() -> None:
    op.drop_constraint(op.f(RULE), "location", type_="check")
    op.drop_column("location", "is_temporary")

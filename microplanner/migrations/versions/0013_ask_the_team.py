"""Who asked the field team about an issue, and when (Ch 11.10).

Revision ID: 0013
Revises: 0012
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("issue", sa.Column("asked_team_by", sa.Text(), nullable=True))
    op.add_column("issue", sa.Column("asked_team_at", sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint(
        op.f("ck_issue_asked_team_who_and_when"),
        "issue",
        "(asked_team_by IS NULL) = (asked_team_at IS NULL)",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_issue_asked_team_who_and_when"), "issue", type_="check")
    op.drop_column("issue", "asked_team_at")
    op.drop_column("issue", "asked_team_by")

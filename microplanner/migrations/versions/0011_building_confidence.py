"""Buildings without a confidence, such as those of Microsoft (Ch 10.9).

Revision ID: 0011
Revises: 0010
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column("building", "confidence", existing_type=sa.Numeric(4, 3), nullable=True)


def downgrade() -> None:
    # Buildings are read again from their file with every build.
    op.execute("DELETE FROM building WHERE confidence IS NULL")
    op.alter_column("building", "confidence", existing_type=sa.Numeric(4, 3), nullable=False)

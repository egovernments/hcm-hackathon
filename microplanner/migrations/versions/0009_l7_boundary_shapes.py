"""L7 outlines of HCM boundaries: boundary_shape, a new source in reference_dataset (Ch 10.9).

Revision ID: 0009
Revises: 0008
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry
from sqlalchemy.dialects import postgresql

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SOURCES = "ck_reference_dataset_source"


def upgrade() -> None:
    op.drop_constraint(op.f(SOURCES), "reference_dataset", type_="check")
    op.create_check_constraint(
        op.f(SOURCES), "reference_dataset", "source IN ('hcm_golden_set', 'worldpop', 'boundary_shapes')"
    )
    op.create_table(
        "boundary_shape",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("reference_dataset_id", sa.Text(), nullable=False),
        sa.Column("boundary_code", sa.Text(), nullable=False),
        sa.Column("boundary_name", sa.Text(), nullable=False),
        sa.Column("boundary_type", sa.Text(), nullable=True),
        sa.Column("path", postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column("shape", Geometry("MULTIPOLYGON", srid=4326, spatial_index=False), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_boundary_shape")),
        sa.ForeignKeyConstraint(
            ["reference_dataset_id"],
            ["reference_dataset.id"],
            name=op.f("fk_boundary_shape_reference_dataset_id_reference_dataset"),
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "reference_dataset_id",
            "boundary_code",
            name=op.f("uq_boundary_shape_reference_dataset_id_boundary_code"),
        ),
        sa.CheckConstraint(
            "(path IS NULL) = (boundary_type IS NULL)", name=op.f("ck_boundary_shape_type_when_in_plan")
        ),
    )
    op.create_index("idx_boundary_shape_shape", "boundary_shape", ["shape"], postgresql_using="gist")


def downgrade() -> None:
    op.drop_table("boundary_shape")
    op.execute("DELETE FROM reference_dataset WHERE source = 'boundary_shapes'")
    op.drop_constraint(op.f(SOURCES), "reference_dataset", type_="check")
    op.create_check_constraint(op.f(SOURCES), "reference_dataset", "source IN ('hcm_golden_set', 'worldpop')")

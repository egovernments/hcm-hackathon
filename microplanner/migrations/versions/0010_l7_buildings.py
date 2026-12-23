"""L7 roofs in the area of a plan: building, a new source in reference_dataset (Ch 10.9).

Revision ID: 0010
Revises: 0009
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SOURCES = "ck_reference_dataset_source"
STATUSES = ("covered", "too_far", "site_unknown", "not_in_plan", "outside_plan", "gap", "owner_unknown")


def upgrade() -> None:
    op.drop_constraint(op.f(SOURCES), "reference_dataset", type_="check")
    op.create_check_constraint(
        op.f(SOURCES),
        "reference_dataset",
        "source IN ('hcm_golden_set', 'worldpop', 'boundary_shapes', 'google_open_buildings')",
    )
    op.create_table(
        "building",
        sa.Column("id", sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column("reference_dataset_id", sa.Text(), nullable=False),
        sa.Column("point", Geometry("POINT", srid=4326, spatial_index=False), nullable=False),
        sa.Column("area_m2", sa.Numeric(), nullable=False),
        sa.Column("confidence", sa.Numeric(4, 3), nullable=False),
        sa.Column("shape_code", sa.Text(), nullable=True),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("location_id", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_building")),
        sa.ForeignKeyConstraint(
            ["reference_dataset_id"],
            ["reference_dataset.id"],
            name=op.f("fk_building_reference_dataset_id_reference_dataset"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["location_id"],
            ["location.id"],
            name=op.f("fk_building_location_id_location"),
            ondelete="SET NULL",
        ),
        sa.CheckConstraint(
            f"status IN ({', '.join(repr(s) for s in STATUSES)})", name=op.f("ck_building_status")
        ),
    )
    op.create_index(op.f("ix_building_reference_dataset_id"), "building", ["reference_dataset_id"])
    op.create_index(op.f("ix_building_location_id"), "building", ["location_id"])
    op.create_index("idx_building_point", "building", ["point"], postgresql_using="gist")


def downgrade() -> None:
    op.drop_table("building")
    op.execute("DELETE FROM reference_dataset WHERE source = 'google_open_buildings'")
    op.drop_constraint(op.f(SOURCES), "reference_dataset", type_="check")
    op.create_check_constraint(
        op.f(SOURCES), "reference_dataset", "source IN ('hcm_golden_set', 'worldpop', 'boundary_shapes')"
    )

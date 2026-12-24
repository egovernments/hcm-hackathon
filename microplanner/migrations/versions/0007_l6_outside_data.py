"""L6 outside data: reference_dataset, reference_point and reference_value (Ch 10).

Revision ID: 0007
Revises: 0006
"""

from collections.abc import Sequence
from datetime import datetime
from typing import Any

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry
from sqlalchemy.dialects import postgresql

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _now(name: str) -> sa.Column[datetime]:
    return sa.Column(name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False)


def _json(name: str) -> sa.Column[Any]:
    return sa.Column(name, postgresql.JSONB(), server_default=sa.text("'{}'::jsonb"), nullable=False)


def _point() -> sa.Column[Any]:
    return sa.Column("point", Geometry("POINT", srid=4326, spatial_index=False), nullable=True)


def _link(table: str, column: str, target: str, on_delete: str = "CASCADE") -> sa.ForeignKeyConstraint:
    name = op.f(f"fk_{table}_{column}_{target}")
    return sa.ForeignKeyConstraint([column], [f"{target}.id"], name=name, ondelete=on_delete)


def upgrade() -> None:
    op.create_table(
        "reference_dataset",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("data_year", sa.Integer(), nullable=False),
        sa.Column("record_count", sa.Integer(), nullable=False),
        _json("skipped"),
        sa.Column("sha256", sa.Text(), nullable=False),
        sa.Column("licence", sa.Text(), nullable=True),
        sa.Column("loaded_by", sa.Text(), nullable=False),
        _now("loaded_at"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reference_dataset")),
        _link("reference_dataset", "microplan_id", "microplan"),
        sa.UniqueConstraint("microplan_id", "source", name=op.f("uq_reference_dataset_microplan_id_source")),
        sa.CheckConstraint(
            "source IN ('hcm_golden_set', 'worldpop')", name=op.f("ck_reference_dataset_source")
        ),
    )
    op.create_table(
        "reference_point",
        sa.Column("id", sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column("reference_dataset_id", sa.Text(), nullable=False),
        sa.Column("boundary_code", sa.Text(), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        _point(),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reference_point")),
        _link("reference_point", "reference_dataset_id", "reference_dataset"),
        sa.CheckConstraint("people > 0", name=op.f("ck_reference_point_has_people")),
    )
    op.create_index(
        op.f("ix_reference_point_reference_dataset_id"), "reference_point", ["reference_dataset_id"]
    )
    op.create_table(
        "reference_value",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("reference_dataset_id", sa.Text(), nullable=False),
        sa.Column("boundary_code", sa.Text(), nullable=False),
        sa.Column("boundary_name", sa.Text(), nullable=False),
        sa.Column("parent_code", sa.Text(), nullable=True),
        sa.Column("location_id", sa.Text(), nullable=True),
        sa.Column("field", sa.Text(), nullable=False),
        sa.Column("value", sa.Numeric(), nullable=False),
        sa.Column("method", sa.Text(), nullable=False),
        _json("detail"),
        sa.Column("gap_percent", sa.Numeric(), nullable=True),
        _point(),
        _now("created_at"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reference_value")),
        _link("reference_value", "microplan_id", "microplan"),
        _link("reference_value", "reference_dataset_id", "reference_dataset"),
        _link("reference_value", "location_id", "location", on_delete="SET NULL"),
        sa.UniqueConstraint(
            "reference_dataset_id",
            "boundary_code",
            "field",
            name=op.f("uq_reference_value_reference_dataset_id_boundary_code_field"),
        ),
    )
    op.create_index(op.f("ix_reference_value_microplan_id"), "reference_value", ["microplan_id"])
    op.create_index(op.f("ix_reference_value_location_id"), "reference_value", ["location_id"])


def downgrade() -> None:
    op.drop_table("reference_value")
    op.drop_table("reference_point")
    op.drop_table("reference_dataset")

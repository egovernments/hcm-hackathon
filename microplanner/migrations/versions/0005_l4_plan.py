"""L4 plan: location (Ch 7), location_value (Ch 8), plan_assumption (Ch 9); issue points to location.

Revision ID: 0005
Revises: 0004
"""

from collections.abc import Sequence
from datetime import datetime

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry
from sqlalchemy.dialects import postgresql

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FINAL_VALUE = (
    "CASE chosen WHEN 'file' THEN file_value WHEN 'computed' THEN computed_value ELSE user_value END"
)

CHECKS = {
    "location": {
        "level": "level IN ('district', 'health_area', 'site', 'settlement')",
        "point_source": "point_source IN ('file', 'hcm', 'golden_set', 'village', 'facility', 'user')",
        "settlement_has_site": "(level = 'settlement') = (served_by_id IS NOT NULL)",
        "only_sites_are_in_villages": "located_in_id IS NULL OR level = 'site'",
        "not_its_own_parent": "parent_id <> id",
        "point_has_source": "(point IS NULL) = (point_source IS NULL)",
    },
    "location_value": {
        "chosen": "chosen IN ('file', 'computed', 'user')",
        "file_value_has_row": "(file_value IS NULL) = (source_row_id IS NULL)",
        "row_and_column": "(source_row_id IS NULL) = (source_column IS NULL)",
        "user_is_known": "chosen <> 'user' OR updated_by IS NOT NULL",
    },
    "plan_assumption": {
        "source": "source IN ('template', 'user', 'golden_set_calibration', 'hcm_mdms')",
        "positive": "value > 0 AND default_value > 0",
        "changed_by_and_at": "(changed_by IS NULL) = (changed_at IS NULL)",
    },
}
INDEXED = {
    "location": ["parent_id", "served_by_id", "located_in_id", "boundary_match_id", "sheet_row_id"],
    "location_value": ["microplan_id", "source_row_id"],
    "plan_assumption": ["location_id"],
}


def _checks(table: str) -> list[sa.CheckConstraint]:
    return [sa.CheckConstraint(rule, name=op.f(f"ck_{table}_{name}")) for name, rule in CHECKS[table].items()]


def _link(table: str, column: str, target: str, ondelete: str | None = None) -> sa.ForeignKeyConstraint:
    name = op.f(f"fk_{table}_{column}_{target}")
    return sa.ForeignKeyConstraint([column], [f"{target}.id"], name=name, ondelete=ondelete)


def _created_at() -> sa.Column[datetime]:
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "location",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("level", sa.String(32), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("parent_id", sa.Text(), nullable=True),
        sa.Column("served_by_id", sa.Text(), nullable=True),
        sa.Column("located_in_id", sa.Text(), nullable=True),
        sa.Column("boundary_code", sa.Text(), nullable=True),
        sa.Column("boundary_match_id", sa.Text(), nullable=True),
        sa.Column("sheet_row_id", sa.Text(), nullable=True),
        sa.Column("point", Geometry("POINT", srid=4326, spatial_index=False), nullable=True),
        sa.Column("point_source", sa.String(32), nullable=True),
        _created_at(),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_location")),
        _link("location", "microplan_id", "microplan", "CASCADE"),
        _link("location", "parent_id", "location"),
        _link("location", "served_by_id", "location"),
        _link("location", "located_in_id", "location"),
        _link("location", "boundary_match_id", "boundary_match"),
        _link("location", "sheet_row_id", "sheet_row"),
        *_checks("location"),
    )
    op.create_index(op.f("ix_location_microplan_id_level"), "location", ["microplan_id", "level"])
    op.create_index("idx_location_point", "location", ["point"], postgresql_using="gist")

    op.create_table(
        "location_value",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("location_id", sa.Text(), nullable=False),
        sa.Column("field", sa.Text(), nullable=False),
        sa.Column("unit", sa.Text(), nullable=True),
        sa.Column("file_value", postgresql.JSONB(), nullable=True),
        sa.Column("computed_value", postgresql.JSONB(), nullable=True),
        sa.Column("user_value", postgresql.JSONB(), nullable=True),
        sa.Column("chosen", sa.String(32), nullable=False),
        # Worked out by the database, so the winner and the final number can't disagree.
        sa.Column(
            "final_value", postgresql.JSONB(), sa.Computed(FINAL_VALUE, persisted=True), nullable=False
        ),
        sa.Column("source_row_id", sa.Text(), nullable=True),
        sa.Column("source_column", sa.Text(), nullable=True),
        sa.Column("filled_down_from", sa.Text(), nullable=True),
        sa.Column("formula", sa.Text(), nullable=True),
        sa.Column("flags", postgresql.ARRAY(sa.Text()), server_default=sa.text("'{}'"), nullable=False),
        sa.Column("user_reason", sa.Text(), nullable=True),
        sa.Column("updated_by", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        _created_at(),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_location_value")),
        _link("location_value", "microplan_id", "microplan", "CASCADE"),
        _link("location_value", "location_id", "location", "CASCADE"),
        _link("location_value", "source_row_id", "sheet_row"),
        sa.UniqueConstraint("location_id", "field", name=op.f("uq_location_value_location_id_field")),
        *_checks("location_value"),
    )

    op.create_table(
        "plan_assumption",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("key", sa.Text(), nullable=False),
        sa.Column("category", sa.Text(), nullable=False),
        sa.Column("value", sa.Numeric(), nullable=False),
        sa.Column("unit", sa.Text(), nullable=True),
        sa.Column("default_value", sa.Numeric(), nullable=False),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("location_id", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("is_confirmed", sa.Boolean(), nullable=False),
        sa.Column("changed_by", sa.Text(), nullable=True),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=True),
        _created_at(),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_assumption")),
        _link("plan_assumption", "microplan_id", "microplan", "CASCADE"),
        _link("plan_assumption", "location_id", "location", "CASCADE"),
        sa.UniqueConstraint(
            "microplan_id",
            "key",
            "location_id",
            name="uq_plan_assumption_one_per_place",
            postgresql_nulls_not_distinct=True,
        ),
        *_checks("plan_assumption"),
    )
    for table, columns in INDEXED.items():
        for column in columns:
            op.create_index(op.f(f"ix_{table}_{column}"), table, [column])

    # Until now issue.location_id was a plain text column that nothing filled.
    op.create_index(op.f("ix_issue_location_id"), "issue", ["location_id"])
    op.create_foreign_key(
        op.f("fk_issue_location_id_location"),
        "issue",
        "location",
        ["location_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("fk_issue_location_id_location"), "issue", type_="foreignkey")
    op.drop_index(op.f("ix_issue_location_id"), table_name="issue")
    op.drop_table("plan_assumption")
    op.drop_table("location_value")
    op.drop_table("location")

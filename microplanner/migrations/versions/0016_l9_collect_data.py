"""Collect the data of a plan with forms (Ch 14).

Revision ID: 0016
Revises: 0015
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0016"
down_revision: str | None = "0015"  # 0014 is another feature's number
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JSON = postgresql.JSONB(none_as_null=True, astext_type=sa.Text())
NOW = sa.text("now()")


def _allow(table: str, column: str, *values: str) -> None:
    """The words a text column may have."""
    name = op.f(f"ck_{table}_{column}")
    op.drop_constraint(name, table, type_="check")
    op.create_check_constraint(name, table, f"{column} IN ({', '.join(repr(v) for v in values)})")


def _plan_id() -> sa.Column[str]:
    return sa.Column("microplan_id", sa.Text(), nullable=False)


def _belongs_to(table: str, column: str, target: str, ondelete: str = "CASCADE") -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        [column], [f"{target}.id"], name=op.f(f"fk_{table}_{column}_{target}"), ondelete=ondelete
    )


def upgrade() -> None:
    op.add_column(
        "microplan",
        sa.Column("data_source", sa.String(length=32), server_default=sa.text("'files'"), nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_microplan_data_source"), "microplan", "data_source IN ('files', 'collect')"
    )
    _allow("uploaded_file", "file_type", "csv", "xlsx", "form")
    _allow("change_log", "actor_type", "user", "agent", "system", "field")
    op.create_table(
        "form_definition",
        sa.Column("id", sa.Text(), nullable=False),
        _plan_id(),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("based_on", sa.Text(), nullable=False),
        sa.Column("layout", JSON, nullable=False),
        sa.Column("answer_schema", JSON, nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_by", sa.Text(), nullable=False),
        sa.Column("finished_by", sa.Text(), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.CheckConstraint(
            "(finished_by IS NULL) = (finished_at IS NULL)",
            name=op.f("ck_form_definition_finished_by_and_at"),
        ),
        _belongs_to("form_definition", "microplan_id", "microplan"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_form_definition")),
        sa.UniqueConstraint("microplan_id", "version", name=op.f("uq_form_definition_microplan_id_version")),
    )
    op.create_index(
        "uq_form_definition_one_active",
        "form_definition",
        ["microplan_id"],
        unique=True,
        postgresql_where=sa.text("is_active"),
    )
    op.create_table(
        "collection",
        sa.Column("id", sa.Text(), nullable=False),
        _plan_id(),
        sa.Column("code", sa.Text(), nullable=False),
        sa.Column("deadline", sa.Date(), nullable=True),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        _belongs_to("collection", "microplan_id", "microplan"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_collection")),
        sa.UniqueConstraint("code", name=op.f("uq_collection_code")),
        sa.UniqueConstraint("microplan_id", name=op.f("uq_collection_microplan_id")),
    )
    op.create_table(
        "collection_area",
        sa.Column("id", sa.Text(), nullable=False),
        _plan_id(),
        sa.Column("collection_id", sa.Text(), nullable=False),
        sa.Column("boundary_code", sa.Text(), nullable=False),
        sa.Column("boundary_name", sa.Text(), nullable=False),
        sa.Column("person_name", sa.Text(), nullable=True),
        sa.Column("link_number", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("link_is_on", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("opened_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("not_mine_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("not_mine_note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.CheckConstraint(
            "not_mine_note IS NULL OR not_mine_at IS NOT NULL",
            name=op.f("ck_collection_area_note_needs_not_mine"),
        ),
        _belongs_to("collection_area", "microplan_id", "microplan"),
        _belongs_to("collection_area", "collection_id", "collection"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_collection_area")),
        sa.UniqueConstraint(
            "collection_id", "boundary_code", name=op.f("uq_collection_area_collection_id_boundary_code")
        ),
    )
    op.create_index(op.f("ix_collection_area_microplan_id"), "collection_area", ["microplan_id"])
    op.create_table(
        "collection_answer",
        sa.Column("id", sa.Text(), nullable=False),
        _plan_id(),
        sa.Column("collection_area_id", sa.Text(), nullable=False),
        sa.Column("form_definition_id", sa.Text(), nullable=False),
        sa.Column("round", sa.Integer(), nullable=False),
        sa.Column("answers", JSON, nullable=False),
        sa.Column("save_number", sa.Integer(), nullable=False),
        sa.Column("saved_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision", sa.String(length=32), nullable=True),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("decided_by", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("uploaded_file_id", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.CheckConstraint(
            "decision IN ('accepted', 'sent_back')", name=op.f("ck_collection_answer_decision")
        ),
        sa.CheckConstraint(
            "decision IS NULL OR submitted_at IS NOT NULL",
            name=op.f("ck_collection_answer_decided_after_submit"),
        ),
        sa.CheckConstraint(
            "(decision IS NULL) = (decided_by IS NULL) AND (decided_by IS NULL) = (decided_at IS NULL)",
            name=op.f("ck_collection_answer_decision_by_and_at"),
        ),
        sa.CheckConstraint(
            "decision <> 'sent_back' OR comment IS NOT NULL",
            name=op.f("ck_collection_answer_sent_back_says_why"),
        ),
        _belongs_to("collection_answer", "microplan_id", "microplan"),
        _belongs_to("collection_answer", "collection_area_id", "collection_area"),
        _belongs_to("collection_answer", "form_definition_id", "form_definition"),
        _belongs_to("collection_answer", "uploaded_file_id", "uploaded_file", ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_collection_answer")),
        sa.UniqueConstraint(
            "collection_area_id", "round", name=op.f("uq_collection_answer_collection_area_id_round")
        ),
    )
    for column in ("microplan_id", "form_definition_id", "uploaded_file_id"):
        op.create_index(op.f(f"ix_collection_answer_{column}"), "collection_answer", [column])


def downgrade() -> None:
    """Fails while a plan has answers of a form: remove those plans first, so nothing is lost silently."""
    for table in ("collection_answer", "collection_area", "collection", "form_definition"):
        op.drop_table(table)
    _allow("change_log", "actor_type", "user", "agent", "system")
    _allow("uploaded_file", "file_type", "csv", "xlsx")
    op.drop_constraint(op.f("ck_microplan_data_source"), "microplan", type_="check")
    op.drop_column("microplan", "data_source")

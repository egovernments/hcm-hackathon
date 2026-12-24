"""L0 foundation: campaign_template, microplan (Ch 1), issue (Ch 11), change_log (Ch 12).

Also switches on PostGIS and makes change_log append-only with a trigger.

Revision ID: 0001
Revises:
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry
from sqlalchemy.dialects import postgresql

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JSONB = postgresql.JSONB(none_as_null=True, astext_type=sa.Text())
NOW = sa.text("now()")


def _tz() -> sa.DateTime:
    return sa.DateTime(timezone=True)


def _check_in(table: str, column: str, values: list[str]) -> sa.CheckConstraint:
    listed = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{column} IN ({listed})", name=op.f(f"ck_{table}_{column}"))


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")

    op.create_table(
        "campaign_template",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("code", sa.Text(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("definition", JSONB, nullable=False),
        sa.Column("definition_sha256", sa.Text(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", _tz(), server_default=NOW, nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_campaign_template")),
        sa.UniqueConstraint("code", "version", name=op.f("uq_campaign_template_code_version")),
    )

    op.create_table(
        "microplan",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("campaign_template_id", sa.Text(), nullable=False),
        sa.Column("tenant_id", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("boundary_code", sa.Text(), nullable=False),
        sa.Column("boundary_type", sa.Text(), nullable=False),
        sa.Column("boundary_name", sa.Text(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("level_map", JSONB, nullable=True),
        sa.Column(
            "reference_sources",
            postgresql.ARRAY(sa.Text()),
            server_default=sa.text("'{hcm_golden_set,worldpop}'"),
            nullable=False,
        ),
        sa.Column("created_by", sa.Text(), nullable=False),
        sa.Column("created_at", _tz(), server_default=NOW, nullable=False),
        sa.Column("updated_at", _tz(), server_default=NOW, nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_microplan")),
        sa.ForeignKeyConstraint(
            ["campaign_template_id"],
            ["campaign_template.id"],
            name=op.f("fk_microplan_campaign_template_id_campaign_template"),
        ),
        _check_in(
            "microplan", "status", ["draft", "mapping_review", "engine_running", "issue_review", "final"]
        ),
    )
    op.create_index(op.f("ix_microplan_tenant_id_created_by"), "microplan", ["tenant_id", "created_by"])

    op.create_table(
        "issue",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("type", sa.String(32), nullable=False),
        sa.Column("severity", sa.String(32), nullable=False),
        sa.Column("rule", sa.Text(), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("location_id", sa.Text(), nullable=True),  # FK to location added in L4
        sa.Column("field", sa.Text(), nullable=True),
        sa.Column("evidence", JSONB, server_default=sa.text("'{}'::jsonb"), nullable=False),
        sa.Column("suggested_fix", JSONB, nullable=True),
        sa.Column("map_point", Geometry("POINT", srid=4326, spatial_index=False), nullable=True),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.Column("decided_by", sa.Text(), nullable=True),
        sa.Column("decided_at", _tz(), nullable=True),
        sa.Column("dedupe_key", sa.Text(), nullable=False),
        sa.Column("created_at", _tz(), server_default=NOW, nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_issue")),
        sa.ForeignKeyConstraint(
            ["microplan_id"],
            ["microplan.id"],
            name=op.f("fk_issue_microplan_id_microplan"),
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("microplan_id", "dedupe_key", name=op.f("uq_issue_microplan_id_dedupe_key")),
        _check_in("issue", "type", ["problem", "source_gap", "suggestion", "info"]),
        _check_in("issue", "severity", ["blocking", "warning", "info"]),
        _check_in("issue", "status", ["open", "accepted", "edited", "rejected"]),
    )
    op.create_index("idx_issue_map_point", "issue", ["map_point"], postgresql_using="gist")

    op.create_table(
        "change_log",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("microplan_id", sa.Text(), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("at", _tz(), server_default=NOW, nullable=False),
        sa.Column("actor_type", sa.String(32), nullable=False),
        sa.Column("actor_id", sa.Text(), nullable=False),
        sa.Column("command", sa.Text(), nullable=False),
        sa.Column("target_table", sa.Text(), nullable=False),
        sa.Column("target_id", sa.Text(), nullable=True),
        sa.Column("field", sa.Text(), nullable=True),
        sa.Column("before", JSONB, nullable=True),
        sa.Column("after", JSONB, nullable=True),
        sa.Column("issue_id", sa.Text(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("payload", JSONB, server_default=sa.text("'{}'::jsonb"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_change_log")),
        sa.ForeignKeyConstraint(
            ["microplan_id"],
            ["microplan.id"],
            name=op.f("fk_change_log_microplan_id_microplan"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["issue_id"], ["issue.id"], name=op.f("fk_change_log_issue_id_issue")),
        sa.UniqueConstraint("microplan_id", "seq", name=op.f("uq_change_log_microplan_id_seq")),
        _check_in("change_log", "actor_type", ["user", "agent", "system"]),
    )

    # Append-only (Ch 12): history is never rewritten. Undo adds a row instead.
    # DELETE stays allowed so that deleting a whole plan (ON DELETE CASCADE) still works.
    op.execute(
        """
        CREATE FUNCTION change_log_refuse_update() RETURNS trigger AS $$
        BEGIN
            RAISE EXCEPTION 'change_log is append-only: add a new row instead of editing row %', OLD.id;
        END;
        $$ LANGUAGE plpgsql
        """
    )
    op.execute(
        "CREATE TRIGGER change_log_append_only BEFORE UPDATE ON change_log "
        "FOR EACH ROW EXECUTE FUNCTION change_log_refuse_update()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS change_log_append_only ON change_log")
    op.execute("DROP FUNCTION IF EXISTS change_log_refuse_update()")
    op.drop_table("change_log")
    op.drop_index("idx_issue_map_point", table_name="issue")
    op.drop_table("issue")
    op.drop_index(op.f("ix_microplan_tenant_id_created_by"), table_name="microplan")
    op.drop_table("microplan")
    op.drop_table("campaign_template")
    # The postgis extension stays: other objects in this database may use it, and dropping it needs care.

"""Alembic environment. Database URL, first found wins:

1. ``config.attributes["url"]`` (tests set it in code)
2. ``uv run alembic -x url=postgresql+psycopg://... upgrade head``
3. MP_DATABASE_URL (app/core/config.py)
"""

from __future__ import annotations

from typing import Any

from alembic import context
from geoalchemy2 import alembic_helpers
from sqlalchemy import create_engine, pool

from app.adapters.db import models  # noqa: F401 - registers every table on Base.metadata
from app.adapters.db.base import Base
from app.core.config import get_settings

target_metadata = Base.metadata


def _url() -> str:
    url: str | None = context.config.attributes.get("url")
    return (
        url or context.get_x_argument(as_dictionary=True).get("url") or get_settings().require_database_url()
    )


def include_object(obj: Any, name: str | None, type_: str, reflected: bool, compare_to: Any) -> bool:
    # PostGIS owns tables such as spatial_ref_sys: never let autogenerate drop them.
    if type_ == "table" and reflected and compare_to is None:
        return False
    keep = alembic_helpers.include_object(obj, name, type_, reflected, compare_to)  # type: ignore[no-untyped-call]
    return bool(keep)


def run_offline() -> None:
    context.configure(url=_url(), target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()


def run_online() -> None:
    engine = create_engine(_url(), poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_object=include_object,
            process_revision_directives=alembic_helpers.writer,
            render_item=alembic_helpers.render_item,
            compare_type=True,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_offline()
else:
    run_online()

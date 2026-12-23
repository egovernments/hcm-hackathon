"""Engine and sessions. One engine per process; one session per request or per command batch.

Transactions: the caller owns them. Services only ``add`` and ``flush``; the API dependency
(:func:`app.api.deps.get_db`) or the script commits once at the end, so a failing command leaves no
half-written rows.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    return create_engine(get_settings().require_database_url(), pool_pre_ping=True)


def make_session_factory(engine: Engine | None = None) -> sessionmaker[Session]:
    return sessionmaker(bind=engine or get_engine(), expire_on_commit=False)


@contextmanager
def transaction(factory: sessionmaker[Session]) -> Iterator[Session]:
    """``with transaction(factory) as s: ...`` commits on success, rolls back on any error."""
    with factory() as session, session.begin():
        yield session

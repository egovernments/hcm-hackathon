"""Engine and sessions. One engine per process; one session per request or per command batch.

Transactions: the caller owns them. Services only ``add`` and ``flush``; the API dependency
(:func:`app.api.deps.get_db`) or the script commits once at the end, so a failing command leaves no
half-written rows. Work outside the database (a stored file) is registered with :func:`undo_on_failure`.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

_UNDO = "undo_on_failure"


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    return create_engine(get_settings().require_database_url(), pool_pre_ping=True)


def make_session_factory(engine: Engine | None = None) -> sessionmaker[Session]:
    return sessionmaker(bind=engine or get_engine(), expire_on_commit=False)


@contextmanager
def transaction(factory: sessionmaker[Session]) -> Iterator[Session]:
    """``with transaction(factory) as s: ...`` commits on success, rolls back on any error."""
    with factory() as session:
        try:
            with session.begin():
                yield session
        except BaseException:
            for undo in session.info.pop(_UNDO, []):
                undo()
            raise


def undo_on_failure(session: Session, undo: Callable[[], None]) -> None:
    """Run ``undo`` if the current :func:`transaction` fails, even when the commit itself fails."""
    session.info.setdefault(_UNDO, []).append(undo)

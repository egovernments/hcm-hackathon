"""Extraction -> loader: the actual fixed-snapshot import flow (no real source or database is contacted by anything in this file
unless the caller hands it a real session and loader).

Order of events, and why:
  1. pseudonymisation key (fail closed if absent or invalid)        -> nothing else is opened without it
  2. loader.preflight(scope): key fingerprint + snapshot scope vs earlier batches -> refused before the source is contacted
  3. session.start(): TLS + REPEATABLE READ + READ ONLY + timeout verified -> still nothing extracted
  4. loader.load(session.tables(), scope, ...): ONE destination transaction consumes the source stream table by table, pseudonymises,
     validates and upserts. Any failure (source, truncation, quarantine rules, destination) rolls the whole batch back.
  5. session.close() in `finally`: success, failure or cancellation.
A batch is therefore all-or-nothing and only a COMPLETE batch is ever active (see snapshot.py).
"""
from __future__ import annotations

import logging
import os
from typing import Mapping

from .build_queries import Scope
from .loader import Loader, LoaderError
from .pseudonym import PseudonymError, load_key
from .source import SourceConfig, SourceError, SourceSession, TransportFactory

log = logging.getLogger("niramaya.pipeline")


class PipelineError(Exception):
    """Fixed code only. `source_*` codes come from the extractor, everything else from the loader or configuration."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code

    def __str__(self) -> str:
        return self.code


def build_loader(env: Mapping[str, str] | None = None, **kw) -> Loader:
    """Loader for the LOCAL database. The key comes from PSEUDONYM_KEY / PSEUDONYM_KEY_FILE and is never generated here."""
    env = os.environ if env is None else env
    try:
        key = load_key(env)
    except PseudonymError:
        raise PipelineError("pseudonym_key_invalid") from None      # the reason text could hint at the key's shape: not echoed
    url = env.get("DEST_PGURL", "")
    if not url:
        raise PipelineError("destination_not_configured")
    try:
        return Loader(url, key, **kw)
    except LoaderError as e:
        raise PipelineError(e.code) from None


def build_session(scope: Scope, env: Mapping[str, str] | None = None, *, include_stock: bool = False,
                  stock_scope_verified: bool = False, transport_factory: TransportFactory | None = None) -> SourceSession:
    return SourceSession(scope, SourceConfig.from_env(env), transport_factory=transport_factory, include_stock=include_stock,
                         stock_scope_verified=stock_scope_verified)


def run_snapshot(scope: Scope, loader: Loader, session: SourceSession, note: str | None = None) -> dict:
    """Run one extraction into the loader and return the loader's aggregate manifest. Closes the session in every case."""
    try:
        loader.preflight(scope)
        session.start()
        manifest = loader.load(session.tables(), scope, note=note, source_server_version=session.server_version,
                               extraction=session.extraction_meta())
        log.info("snapshot batch complete")
        return manifest
    except LoaderError as e:
        # the loader reports any exception from the row source as a generic code; the session knows the precise, safe one
        raise PipelineError(session.failure_code or e.code) from None
    except SourceError as e:
        raise PipelineError(e.code) from None
    finally:
        session.close()

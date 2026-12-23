"""Identifiers and timestamps.

* :func:`stable_id` is deterministic (same input -> same id); use it for anything that must survive a re-run.
* :func:`new_id` is random; use it only for events, lineage and issues.
"""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime

from app.utils.text import slug


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


def row_id(prefix: str) -> str:
    """Database row id, e.g. ``row_id("mp")`` -> ``"mp_3f9a1c2b7d4e"`` (prefix tells the table)."""
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def stable_id(*parts: str) -> str:
    """("TST_DIST", "CS Alpha", "Kalgoa 1") -> "tst-dist/cs-alpha/kalgoa-1"."""
    return "/".join(slug(p) for p in parts)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")

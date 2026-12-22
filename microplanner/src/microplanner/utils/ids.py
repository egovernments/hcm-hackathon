"""Identifiers and timestamps.

* :func:`stable_id` is deterministic (same input -> same id); use it for anything that must survive a re-run.
* :func:`new_id` is random; use it only for events, lineage and issues.
"""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime

from microplanner.utils.text import slug


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


def stable_id(*parts: str) -> str:
    """("TST_DIST", "CS Alpha", "Kalgoa 1") -> "tst-dist/cs-alpha/kalgoa-1"."""
    return "/".join(slug(p) for p in parts)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")

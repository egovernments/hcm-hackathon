"""Identifiers and fingerprints."""

from __future__ import annotations

import hashlib
import uuid


def row_id(prefix: str) -> str:
    """Database row id, e.g. ``row_id("mp")`` -> ``"mp_3f9a1c2b7d4e"`` (prefix tells the table)."""
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

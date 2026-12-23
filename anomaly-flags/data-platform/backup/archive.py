"""Parse and validate the header printed by `pg_restore -l` (no data is read)."""
from __future__ import annotations

import re

from .safety import Refused

_KV = re.compile(r"^;\s+([A-Za-z0-9_ ]+):\s*(.*)$")


def parse_header(text: str) -> dict:
    h: dict = {}
    for line in text.splitlines():
        if not line.startswith(";"):
            break
        m = _KV.match(line)
        if m:
            h[m.group(1).strip().lower()] = m.group(2).strip()
    return h


def _major(v: str) -> int | None:
    m = re.match(r"(\d+)(?:\.\d+)*", v or "")
    return int(m.group(1)) if m else None


def validate(h: dict, server_major: int, manifest_major: int | None = None) -> int:
    """Return the TOC entry count, or raise Refused(code)."""
    if h.get("format", "").upper() != "CUSTOM":
        raise Refused("archive_not_custom_format")
    try:
        entries = int(h.get("toc entries", ""))
    except ValueError:
        raise Refused("archive_header_incomplete") from None
    src, tool = _major(h.get("dumped from database version", "")), _major(h.get("dumped by pg_dump version", ""))
    if src is None or tool is None:
        raise Refused("archive_header_incomplete")
    if src != server_major:
        raise Refused("archive_postgres_major_mismatch")
    if manifest_major is not None and src != manifest_major:
        raise Refused("manifest_archive_version_mismatch")
    if tool > server_major:
        raise Refused("archive_made_by_newer_pg_dump")
    return entries

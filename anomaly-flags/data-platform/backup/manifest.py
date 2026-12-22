"""Backup manifest: safe metadata only. No passwords, connection strings, secrets, raw ids or row values."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path

from .safety import Refused

MANIFEST_VERSION = 1
TOOL_VERSION = "niramaya-backup/1"
FORMAT = "custom (pg_dump -Fc)"
REQUIRED = {
    "manifest_version": int, "status": str, "backup_filename": str, "backup_timestamp_utc": str, "postgres_version": str,
    "postgres_version_num": int, "database_name": str, "backup_format": str, "size_bytes": int, "sha256": str,
    "included_schemas": list, "backup_tool_version": str, "includes": dict, "inventory": dict, "toc_entries": int,
}
_SHA_RE = re.compile(r"^[0-9a-f]{64}$")
_FORBIDDEN_TEXT = re.compile(r"(postgres(ql)?://|password\s*[=:]|PGPASSWORD|p1_[0-9a-f]{16,}|BEGIN (RSA |)PRIVATE KEY)", re.I)
CHUNK = 1 << 20

INCLUDES = {
    "schemas": "all user schemas of the database: src, app, meta (and an empty public) with data, ownership and ACLs",
    "database_level_acl": "NOT inside the archive; recorded in the inventory and re-applied by the restore tool",
    "roles": "NOT inside the archive (cluster objects); names and attributes recorded in the inventory, no passwords",
    "secrets": "never included",
}


def sha256_file(path: Path) -> tuple[str, int]:
    h, n = hashlib.sha256(), 0
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(CHUNK), b""):
            h.update(chunk)
            n += len(chunk)
    return h.hexdigest(), n


def utc_stamp(now: datetime) -> str:
    return now.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def manifest_path_for(dump: Path) -> Path:
    return dump.with_name(dump.name + ".manifest.json")


def build(filename: str, now: datetime, server_version: str, version_num: int, db: str, size: int, sha: str,
          schemas: list[str], tool_versions: str, inventory: dict, toc_entries: int) -> dict:
    return {
        "manifest_version": MANIFEST_VERSION, "status": "SUCCESS", "backup_filename": filename,
        "backup_timestamp_utc": now.astimezone(timezone.utc).isoformat(timespec="seconds"),
        "postgres_version": server_version, "postgres_version_num": version_num, "database_name": db,
        "backup_format": FORMAT, "size_bytes": size, "sha256": sha, "included_schemas": sorted(schemas),
        "backup_tool_version": f"{TOOL_VERSION}; {tool_versions}", "includes": INCLUDES, "inventory": inventory,
        "toc_entries": toc_entries,
    }


def dumps(m: dict) -> str:
    return json.dumps(m, indent=2, sort_keys=True) + "\n"


def validate(m, dump: Path | None = None) -> dict:
    """Structural + integrity validation. Raises Refused(code); codes only."""
    if not isinstance(m, dict):
        raise Refused("manifest_not_an_object")
    for k, t in REQUIRED.items():
        if k not in m:
            raise Refused("manifest_missing_field")
        if not isinstance(m[k], t) or (t is int and isinstance(m[k], bool)):
            raise Refused("manifest_bad_field_type")
    if m["manifest_version"] != MANIFEST_VERSION:
        raise Refused("manifest_version_unsupported")
    if m["status"] != "SUCCESS":
        raise Refused("manifest_not_successful")
    if not _SHA_RE.match(m["sha256"]):
        raise Refused("manifest_bad_checksum_format")
    if not re.fullmatch(r"[A-Za-z0-9_.\-]{1,200}\.dump", m["backup_filename"]):
        raise Refused("manifest_bad_filename")
    if m["size_bytes"] < 1 or m["postgres_version_num"] < 100000:
        raise Refused("manifest_bad_values")
    try:
        datetime.fromisoformat(m["backup_timestamp_utc"])
    except ValueError:
        raise Refused("manifest_bad_timestamp") from None
    scrub = dict(m)
    scrub["sha256"] = "0"
    if _FORBIDDEN_TEXT.search(json.dumps(scrub)):
        raise Refused("manifest_contains_secret_like_text")
    if dump is not None:
        verify_file(m, dump)
    return m


def verify_file(m: dict, dump: Path) -> None:
    if dump.name != m["backup_filename"]:
        raise Refused("manifest_filename_mismatch")
    try:
        sha, size = sha256_file(dump)
    except OSError:
        raise Refused("backup_unreadable") from None
    if size != m["size_bytes"]:
        raise Refused("size_mismatch")
    if sha != m["sha256"]:
        raise Refused("checksum_mismatch")


def load(dump: Path) -> dict:
    mp = manifest_path_for(dump)
    if not dump.is_file():
        raise Refused("backup_missing")
    if not mp.is_file():
        raise Refused("manifest_missing")
    try:
        data = json.loads(mp.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Refused("manifest_unreadable") from None
    return validate(data, dump)

"""Create a verified, atomic, never-overwriting backup (pg_dump -Fc) plus a safe manifest."""
from __future__ import annotations

import logging
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path

from . import archive, inventory, manifest
from .runner import RunnerError
from .safety import DB_NAME_RE, Refused, check_destination

log = logging.getLogger("niramaya.backup")


class BackupFailed(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _link_new(src: Path, dst: Path) -> None:
    """Atomically publish src as dst; fail (never overwrite) if dst exists."""
    try:
        os.link(src, dst)
    except FileExistsError:
        raise Refused("backup_already_exists") from None
    except OSError:
        if dst.exists():
            raise Refused("backup_already_exists") from None
        os.rename(src, dst)          # filesystems without hard links: rename fails on Windows if dst exists
        return
    src.unlink()


def _failed_marker(dest: Path, base: str, now: datetime, db: str, code: str) -> None:
    p = dest / f"{base}.failed.json"
    try:
        with open(p, "x", encoding="utf-8") as fh:
            fh.write(manifest.dumps({"status": "FAILED", "error_code": code, "database_name": db,
                                     "backup_timestamp_utc": now.astimezone(timezone.utc).isoformat(timespec="seconds")}))
    except OSError:
        pass


def create_backup(runner, db: str, dest, *, now: datetime | None = None, repo_root: Path | None = None,
                  allow_system_drive: bool = False) -> dict:
    if not DB_NAME_RE.match(db or ""):
        raise Refused("database_name_invalid")
    dest_dir = check_destination(dest, repo_root, allow_system_drive)
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    base = f"{db}_{manifest.utc_stamp(now)}.dump"
    final, mfinal = dest_dir / base, manifest.manifest_path_for(dest_dir / base)
    if final.exists() or mfinal.exists():
        raise Refused("backup_already_exists")
    tag = uuid.uuid4().hex[:12]
    part, mpart = dest_dir / f".{base}.{tag}.partial", dest_dir / f".{base}.{tag}.manifest.partial"
    published: list[Path] = []
    try:
        info = runner.sql(db, "SELECT current_setting('server_version') || '|' || current_setting('server_version_num')").strip()
        version, num = info.split("|")
        version, num = version.split()[0], int(num)
        before = inventory.capture(runner, db)
        missing = [s for s in inventory.EXPECTED_SCHEMAS if s not in before["schemas"]]
        if missing:
            raise BackupFailed("expected_schemas_missing")
        with open(part, "xb") as fh:
            rc = runner.dump_to(db, fh)
        if rc != 0:
            raise BackupFailed("pg_dump_failed")
        rc, toc = runner.toc(part)
        if rc != 0:
            raise BackupFailed("archive_unreadable")
        entries = archive.validate(archive.parse_header(toc), num // 10000)
        after = inventory.capture(runner, db)
        if after != before:
            raise BackupFailed("database_changed_during_backup")
        sha, size = manifest.sha256_file(part)
        m = manifest.build(base, now, version, num, db, size, sha, before["schemas"], runner.tool_versions(), before, entries)
        manifest.validate(m)
        with open(mpart, "x", encoding="utf-8") as fh:
            fh.write(manifest.dumps(m))
        _link_new(part, final)
        published.append(final)
        _link_new(mpart, mfinal)
        log.info("backup complete size=%d toc_entries=%d", size, entries)
        return {"backup": str(final), "manifest": str(mfinal), "sha256": sha, "size_bytes": size, "toc_entries": entries}
    except BaseException as exc:
        code = getattr(exc, "code", None) or ("runner_error" if isinstance(exc, RunnerError) else "unexpected_error")
        for p in (part, mpart, *published):
            try:
                p.unlink()
            except FileNotFoundError:
                pass
            except OSError:
                pass
        if code != "backup_already_exists":
            _failed_marker(dest_dir, base, now, db, code)
        log.error("backup failed code=%s", code)
        if isinstance(exc, (Refused, BackupFailed)):
            raise
        if isinstance(exc, Exception):
            raise BackupFailed(code) from None
        raise

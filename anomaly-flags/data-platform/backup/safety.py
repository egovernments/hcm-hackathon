"""Safety guards for backup and restore. Pure functions; no Docker or database access.

Restore may only ever target a disposable container and a freshly named scratch database. The persistent Niramaya database
(container, database name, port, volume, network, compose project) is protected by name and refused before any command runs.
"""
from __future__ import annotations

import os
import re
import uuid
from pathlib import Path

PROTECTED_DB_NAMES = frozenset({"anomaly"})
PROTECTED_PORTS = frozenset({55433})
PROTECTED_CONTAINERS = frozenset({"niramaya-anomaly-db"})
PROTECTED_VOLUMES = frozenset({"niramaya_anomaly_pgdata"})
PROTECTED_NETWORKS = frozenset({"niramaya_anomaly_net"})
PROTECTED_PROJECTS = frozenset({"niramaya-anomaly"})

DB_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
# a restore target database must carry an unmistakable disposable prefix
TARGET_DB_RE = re.compile(r"^(restore|scratch|niramaya_test)_[a-z0-9_]{1,40}$")
# a restore target container must be an explicitly disposable Niramaya container
TARGET_CONTAINER_RE = re.compile(r"^niramaya-(backup-test|restore-[a-z0-9-]+|scratch-[a-z0-9-]+)-db$")
ROLE_RE = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")
CONTAINER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$")
ENVVAR_RE = re.compile(r"^[A-Z][A-Z0-9_]{0,63}$")


class Refused(Exception):
    """A safety check refused the request. `code` is a fixed short code; the message never contains secrets or data."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def check_names(container: str, db: str | None, user: str, password_env: str | None) -> None:
    if not CONTAINER_RE.match(container or ""):
        raise Refused("container_name_invalid")
    if db is not None and not DB_NAME_RE.match(db):
        raise Refused("database_name_invalid")
    if not ROLE_RE.match(user or ""):
        raise Refused("user_name_invalid")
    if password_env is not None and not ENVVAR_RE.match(password_env):
        raise Refused("password_env_name_invalid")


def check_restore_target(container: str, target_db: str, user: str, password_env: str | None,
                         forbidden_env_files: tuple[str, ...] = ()) -> None:
    """Refuse anything that is not an explicitly disposable target. Runs BEFORE any docker/database command."""
    check_names(container, target_db, user, password_env)
    if container in PROTECTED_CONTAINERS:
        raise Refused("target_is_protected_container")
    if target_db in PROTECTED_DB_NAMES:
        raise Refused("target_is_protected_database")
    if not TARGET_CONTAINER_RE.match(container):
        raise Refused("target_container_not_disposable")
    if not TARGET_DB_RE.match(target_db):
        raise Refused("target_database_not_disposable")


def check_container_facts(facts: dict) -> None:
    """`facts` comes from `docker inspect --format` of the TARGET container only (ports, mounts, networks, project)."""
    if set(facts.get("ports", ())) & PROTECTED_PORTS:
        raise Refused("target_publishes_protected_port")
    if set(facts.get("volumes", ())) & PROTECTED_VOLUMES:
        raise Refused("target_mounts_protected_volume")
    if set(facts.get("networks", ())) & PROTECTED_NETWORKS:
        raise Refused("target_on_protected_network")
    if facts.get("project") in PROTECTED_PROJECTS:
        raise Refused("target_in_protected_project")
    if facts.get("name") in PROTECTED_CONTAINERS:
        raise Refused("target_is_protected_container")
    if not facts.get("running"):
        raise Refused("target_container_not_running")


def find_repo_root(start: Path | None = None) -> Path | None:
    p = (start or Path(__file__)).resolve()
    for d in [p, *p.parents]:
        if (d / ".git").exists():
            return d
    return None


def _inside(child: Path, parent: Path) -> bool:
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


def check_destination(dest: str | os.PathLike, repo_root: Path | None = None, allow_system_drive: bool = False) -> Path:
    """Backups must go to an EXISTING, writable directory outside any Git working tree. Never created implicitly."""
    if not dest or not str(dest).strip():
        raise Refused("destination_missing")
    p = Path(dest)
    if not p.is_absolute():
        raise Refused("destination_not_absolute")
    try:
        real = p.resolve(strict=True)
    except (OSError, RuntimeError):
        raise Refused("destination_does_not_exist") from None
    if not real.is_dir():
        raise Refused("destination_not_a_directory")
    root = (repo_root or find_repo_root())
    if root is not None and _inside(real, root.resolve()):
        raise Refused("destination_inside_repository")
    for d in [real, *real.parents]:
        if (d / ".git").exists():
            raise Refused("destination_inside_git_working_tree")
    if os.name == "nt" and not allow_system_drive:
        sysdrive = os.environ.get("SystemDrive", "C:").rstrip("\\/").upper()
        if real.drive.upper() == sysdrive:
            raise Refused("destination_on_system_drive")
    probe = real / f".write_probe_{uuid.uuid4().hex}"
    try:
        with open(probe, "xb"):
            pass
        probe.unlink()
    except OSError:
        raise Refused("destination_not_writable") from None
    return real

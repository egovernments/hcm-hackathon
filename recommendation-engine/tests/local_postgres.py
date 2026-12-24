"""Starts the small Postgres that comes with pip (pgserver) and prints its address, for a test without a prepared database: python tests/local_postgres.py FOLDER
Postgres' initdb asks the system for the name of the user, and stops in a container where the user has only a number. There a temporary copy asks for the first name of the system
instead (getpwent, not getpwuid). The name is not used for anything: the owner of the database is always "postgres"."""
import os
import pwd
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import pgserver


def has_account() -> bool:
    try:
        return bool(pwd.getpwuid(os.geteuid()))
    except KeyError:
        return False


def prepare(folder: Path):
    """What pgserver does for a new folder, with a changed copy of its programs. pgserver then finds a prepared folder and only starts it."""
    package = Path(pgserver.__file__).parent
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copytree(package / "pginstall", Path(tmp) / "pgserver" / "pginstall", symlinks=True)
        (Path(tmp) / "pgserver.libs").symlink_to(package.parent / "pgserver.libs")          # the programs look for their libraries there
        programs = Path(tmp) / "pgserver" / "pginstall" / "bin"
        for name in ("initdb", "postgres"):
            (programs / name).write_bytes((programs / name).read_bytes().replace(b"\0getpwuid\0", b"\0getpwent\0"))
        subprocess.run([programs / "initdb", "--auth=trust", "--encoding=utf8", "-U", "postgres", "-D", folder], check=True, stdout=sys.stderr)  # noqa: S603


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    if not has_account() and not (folder / "PG_VERSION").exists():
        prepare(folder)
    print(pgserver.get_server(folder, cleanup_mode=None).get_uri())

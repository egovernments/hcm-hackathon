"""Command line: python -m backup.cli backup|verify|restore ...  Exit codes: 0 ok, 2 refused by a safety check, 3 failed.
Prints codes and check names only. Secrets are read from the environment variable NAMED by --password-env."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import manifest
from .backup import BackupFailed, create_backup
from .restore import RestoreFailed, restore_backup
from .runner import DockerRunner, RunnerError
from .safety import Refused


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="backup")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("backup")
    b.add_argument("--container", required=True)
    b.add_argument("--db", required=True)
    b.add_argument("--user", required=True)
    b.add_argument("--dest", required=True)
    b.add_argument("--password-env")
    b.add_argument("--allow-system-drive", action="store_true")
    v = sub.add_parser("verify")
    v.add_argument("--backup", required=True)
    r = sub.add_parser("restore")
    r.add_argument("--backup", required=True)
    r.add_argument("--container", required=True)
    r.add_argument("--admin-user", required=True)
    r.add_argument("--target-db", required=True)
    r.add_argument("--password-env")
    a = ap.parse_args(argv)
    try:
        if a.cmd == "verify":
            m = manifest.load(Path(a.backup))
            print(json.dumps({"status": "VERIFIED", "backup": m["backup_filename"], "sha256": m["sha256"],
                              "size_bytes": m["size_bytes"], "schemas": m["included_schemas"]}))
        elif a.cmd == "backup":
            res = create_backup(DockerRunner(a.container, a.user, a.password_env), a.db, a.dest,
                                allow_system_drive=a.allow_system_drive)
            print(json.dumps({"status": "SUCCESS", **res}))
        else:
            res = restore_backup(DockerRunner(a.container, a.admin_user, a.password_env), a.backup, a.target_db)
            print(json.dumps(res))
        return 0
    except Refused as e:
        print(json.dumps({"status": "REFUSED", "code": e.code}), file=sys.stderr)
        return 2
    except (BackupFailed, RestoreFailed, RunnerError) as e:
        print(json.dumps({"status": "FAILED", "code": e.code, "checks": getattr(e, "checks", {})}), file=sys.stderr)
        return 3
    except Exception:  # noqa: BLE001 - never print a traceback (it could carry argument values)
        print(json.dumps({"status": "FAILED", "code": "unexpected_error"}), file=sys.stderr)
        return 3


if __name__ == "__main__":
    raise SystemExit(main())

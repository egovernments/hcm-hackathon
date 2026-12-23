"""Safety guards must be real checks, not `assert` statements (which `python -O` removes). Kept separate from the loader tests
because it exercises the backup package as well."""
import re
import subprocess
import sys
from pathlib import Path

def test_the_drop_guard_and_quoting_guard_are_real_checks_not_asserts():
    root = Path(__file__).resolve().parent.parent
    code = ("from backup.restore import _drop_own\nfrom backup.safety import Refused\n"
            "class R:\n    def sql(self, *a):\n        raise SystemExit('a DROP was attempted')\n"
            "for bad in ('anomaly', 'postgres', 'restore_ok; drop', 'Restore_X'):\n"
            "    try:\n        _drop_own(R(), bad)\n    except Refused:\n        continue\n"
            "    raise SystemExit('not refused: ' + bad)\nprint('ok')")
    out = subprocess.run([sys.executable, "-O", "-c", code], cwd=root, capture_output=True, text=True)
    assert out.stdout.strip() == "ok", (out.stdout, out.stderr)
    for f in (root / "extract").glob("*.py"):
        assert not re.search(r"^\s*assert\b", f.read_text(encoding="utf-8"), re.M), f.name
    for f in (root / "backup").glob("*.py"):
        assert not re.search(r"^\s*assert\b", f.read_text(encoding="utf-8"), re.M), f.name

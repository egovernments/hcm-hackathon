# Superset reads this file (SUPERSET_CONFIG_PATH). It adds to the team's own superset_config.py, which doesn't have to change. The order matters:
import os as _os
import sys as _sys

# 1. The team's settings, whatever is in them.
from superset_config import *  # noqa: F401,F403
_had_button = "report_bridge_superset" in _sys.modules  # someone already added the bridge's lines there
_before = globals().get("FLASK_APP_MUTATOR")

# 2. Keycloak sign-in, when it is on.
if _os.environ.get("IDENTITY_CLIENT"):
    from superset_signin import *  # noqa: F401,F403
    from superset_signin import FLASK_APP_MUTATOR as _signin
    if _before:
        def FLASK_APP_MUTATOR(app):
            _before(app)
            _signin(app)

# 3. The bridge's "Make a report" button, last: its install() keeps the FLASK_APP_MUTATOR it finds and adds its own.
if not _had_button and _os.path.exists("/identity/bridge_lines.py"):
    exec(compile(open("/identity/bridge_lines.py", encoding="utf-8").read(), "/identity/bridge_lines.py", "exec"))

# 4. Superset keeps its own settings in SQLite, which lets one person write at a time. Under load, others got "database is locked".
from sqlalchemy import event as _event  # noqa: E402
from sqlalchemy.engine import Engine as _Engine  # noqa: E402


@_event.listens_for(_Engine, "connect")
def _sqlite_patience(connection, _record):
    if type(connection).__module__.split(".")[0] not in ("sqlite3", "_sqlite3"): return  # campaign data is DuckDB or ClickHouse
    for p in ("busy_timeout=30000", "journal_mode=WAL", "synchronous=NORMAL"): connection.execute(f"PRAGMA {p}").close()


# Most of the locked writes were its usage log, one row for each click. That goes to the container's log instead, so "Recents" on the home page stays empty.
# Only these five facts are written: never the request, which could hold a token or what somebody typed.
from superset.utils.log import AbstractEventLogger as _Base  # noqa: E402


class _Usage(_Base):
    def log(self, user_id, action, dashboard_id, duration_ms, slice_id, *_a, **_k):
        print(f"usage action={str(action)[:80]!r} user={user_id} dashboard={dashboard_id} chart={slice_id} ms={duration_ms}", flush=True)


EVENT_LOGGER = _Usage()

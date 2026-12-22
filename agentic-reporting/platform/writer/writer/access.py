"""Who opened which report, and who was refused. One line each: time, person id, tenant, signed in or made-up role, report, what. No names and
no figures. One file a day in state/access, only its owner can read it, and after 30 days it is deleted."""
import json, os, re, sys, threading, time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

DIR = Path(os.environ.get("WRITER_ACCESS", Path(__file__).resolve().parent.parent / "state/access"))
DAYS, AGAIN = 30, 60           # the same person doing the same thing with the same report within a minute is one line; every download has its own
_lock, _last = threading.Lock(), {}


def what(method, path, status):
    """(what, report) for a request, or None when it is not about a saved report."""
    m = re.fullmatch(r"/api/runs(?:/([^/]+)(/.*)?)?", path)
    run = m and m[1] if m and re.fullmatch(r"[0-9a-f]{12}", m[1] or "") else None
    if status in (401, 403, 404):
        return ("refused", run) if path.startswith("/api/") else None
    if not m or status >= 400:
        return None
    rest = m[2] or ""
    if method == "POST":
        return ("start" if not m[1] else "approve" if rest == "/approve" else "change"), run
    return ("list" if not m[1] else "download" if rest in ("/pdf", "/word") else "open"), run


def note(who, tenant, did, run=None):
    """`who` is a Person, or None when nobody could be told from the request: a claimed name is never written down."""
    now, person = time.time(), (who.id or who.username) if who else None
    key = (person, did, run)
    with _lock:
        if did != "download" and now - _last.get(key, 0) < AGAIN:
            return
        if len(_last) > 5000:
            _last.clear()
        _last[key] = now
        t = datetime.fromtimestamp(now, timezone.utc)
        line = {"time": t.isoformat(timespec="seconds"), "person": person, "tenant": (who.tenant or tenant) if who else None, "by": ("sign-in" if who.id else "made-up role") if who else None, "report": run, "what": did}
        try:
            DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
            with os.fdopen(os.open(DIR / f"{t.date()}.jsonl", os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600), "a") as f:
                f.write(json.dumps(line) + "\n")
        except OSError as e:
            print(f"access log: could not write ({type(e).__name__})", file=sys.stderr, flush=True)


def tidy(today=None):
    """Deletes what is older than 30 days."""
    first = (today or datetime.now(timezone.utc).date()) - timedelta(days=DAYS)
    for p in DIR.glob("*.jsonl"):
        try:
            if date.fromisoformat(p.stem) < first:
                p.unlink()
        except (ValueError, OSError):
            continue

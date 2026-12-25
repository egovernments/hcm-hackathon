"""Can the second checker of every sentence work here? Tried once when the service starts, so that a missing file is said then and not at the next report."""
import sys

from .checkers.claims import not_ready

SECOND = {"why": None}      # None while it is being tried, then what is wrong, or ""


def try_second():
    SECOND["why"] = not_ready()
    if SECOND["why"]:
        print(f"Reports will stop at the check: the second checker can't work, {SECOND['why']}.", file=sys.stderr, flush=True)


def said() -> dict:
    why = SECOND["why"]
    return {"ok": not why, "secondChecker": "being tried" if why is None else f"can't work: {why}" if why else "ready"}

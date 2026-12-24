"""Which stored event values can be relied on. Field records can be incomplete or malformed; nothing here fills a gap in them.
Diagnostics are (event id, reason) pairs: never a worker, beneficiary, household or position."""
import math


def is_number(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


# A valid event time is epoch SECONDS: after the epoch and not so large that it must be milliseconds (1e11 s is the year 5138; any
# millisecond epoch after 1973 is above it). Zero is refused too: it is the usual "unset" value, never a campaign time.
MAX_EPOCH_SECONDS = 1e11


def valid_timestamp(x):
    return is_number(x) and 0 < x <= MAX_EPOCH_SECONDS


def has_position(lat, lon):
    return is_number(lat) and is_number(lon) and -90 <= lat <= 90 and -180 <= lon <= 180


def usable_events(rows, workers, issues=None):
    """Rows of a known worker with a usable timestamp. A position that is missing or impossible is blanked (both values), so the
    record still counts where no position is needed and is never placed on a map."""
    issues = set() if issues is None else issues
    out = []
    for e in rows:
        if e["worker_id"] not in workers:
            issues.add((e["id"], "unknown worker; record ignored"))
        elif not valid_timestamp(e["ts"]):
            issues.add((e["id"], "missing or invalid timestamp; record ignored"))
        else:
            if not has_position(e["lat"], e["lon"]):
                if e["kind"] in ("DELIVERY", "GPS"):
                    issues.add((e["id"], "missing or invalid position; position not used"))
                e = {**e, "lat": None, "lon": None}
            out.append(e)
    return out


def unreadable_stock(e):
    """True if this record makes the worker's stock balance impossible to work out."""
    if e["kind"] == "DELIVERY":
        if not e["status"]:
            return True
        if e["status"] != "ADMINISTRATION_SUCCESS":
            return False
    return not (is_number(e["qty"]) and e["qty"] >= 0)


def windows(events, seconds):
    """For each event, the events from it up to (not including) `seconds` later. `events` must be sorted by ts."""
    j = 0
    for i, e in enumerate(events):
        j = max(j, i)
        while j < len(events) and events[j]["ts"] - e["ts"] < seconds:
            j += 1
        yield events[i:j]

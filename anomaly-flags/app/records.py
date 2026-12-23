"""Which stored event values can be relied on. Field records can be incomplete or malformed; nothing here fills a gap in them.
Diagnostics are (event id, reason) pairs: never a worker, beneficiary, household or position."""
import math


def is_number(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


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
        elif not is_number(e["ts"]):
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

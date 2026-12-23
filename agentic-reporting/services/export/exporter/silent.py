"""No records is not 0% (docs/data/DEFINITIONS.md). A place with a target that sent nothing is answered as 0, or as empty, by the data service.
So the number of records is asked with every share of a target, and a share without a single record reads "No records" in every file.
It has no status, and is never counted as Low. Its target still counts in the totals. The app does the same (ui/app/server/missing.mjs)."""
import re

from . import policy

SILENT = "No records"  # in place of the share
NONE_SENT = "NO RECORDS"  # in place of the status
COUNTS = ("records", "facility_records")  # by name: "Target in places with no records" is not a count of records
CYCLE = re.compile(r"^achievement_cycle_(\d+)$")
# Where a cycle's records can't be counted: its treatments add up to 0 when there were records, and to nothing when there were none.
CHANGE, CHANGE_CYCLES = "achievement_change", ("treated_cycle_1", "treated_cycle_3")  # from the first cycle to the last

# Children treated in one cycle and not in a later one. Without a single visit record in one of those cycles nobody can say.
SEEN = "children_seen_cycle_"
LOST = {"dropoff_1_to_2": (1, 2), "dropoff_2_to_3": (2, 3), "dropoff_1_to_3": (1, 3), "full_course_rate": (1, 2, 3),
        "children_lost_after_1": (1, 2), "children_lost_after_2": (2, 3), "children_lost_1_to_3": (1, 3)}
# Lists that rank places over cycles leave out those with a handful of records in a cycle. {filter: the count that names them}
COMPARED, FEW = {"cycles_compared": "records", "children_cycles_compared": "children_enrolled"}, "Low activity in a cycle"


# The two halves of Treated. The data service adds them up to 0 where a place sent nothing, while Treated itself is empty there.
HALVES = re.compile(r"_(in_coverage|without_target)(_cycle_\d+)?$")


def is_count(k):
    return k in COUNTS or k.startswith((SEEN, "records_cycle_"))


def few_out(f):
    """The filter that leaves places with low activity in a cycle out of a list."""
    return isinstance(f, dict) and f.get("dimension") in COMPARED and f.get("op") in ("neq", "ne") and f.get("value") == FEW


def needs(measures):
    """{share: the counts that must not be empty for it to mean anything}, for the measures this person may ask."""
    has = {m["key"]: m for m in measures}
    out = {}
    for k, m in has.items():
        if m.get("format") != "percent" and k not in LOST:
            continue
        c = CYCLE.match(k)
        if k in LOST:
            by = tuple(f"{SEEN}{n}" for n in LOST[k])
        elif k == CHANGE:
            by = next((x for x in (tuple(t.replace("treated", "records") for t in CHANGE_CYCLES), CHANGE_CYCLES) if all(b in has for b in x)), ())
        elif c:
            by = next(((x,) for x in (f"records_cycle_{c[1]}", f"treated_cycle_{c[1]}") if x in has), ())  # partners have no count of records
        elif policy.matches(policy.bands()["coverage_measure"], k):
            by = tuple(x for x in COUNTS if (has.get(x) or {}).get("entity") == m.get("entity"))[:1]
        else:
            continue
        if by and all(b in has for b in by):
            out[k] = by
    return out


MOST = 500  # the most groups the data service gives


def ranked(q, need):
    """A list in the order of a share. It is asked whole and cut here, after the places without records went to its end: so they take no
    place's row, and the list is the same as the app's, before and after the data service leaves such a share empty."""
    return q.get("kind") == "breakdown" and q.get("measure") in need and not any(q.get(k) for k in ("by", "compute", "share", "other")) and q.get("sortBy", "value") != "group"


def of(q):
    return [m for m in [q.get("measure"), *(q.get("measures") or [])] if isinstance(m, str)]


def asking(q, need):
    """(the question to send, what was added to it). Steps of a calculation change every number asked, the count too, so those are left alone."""
    if q.get("kind") not in ("value", "breakdown", "series") or q.get("compute"):
        return q, []
    own = of(q)
    added = [b for b in dict.fromkeys(b for k in own for b in need.get(k, ())) if b not in own]
    more = {"measures": [*(q.get("measures") or []), *added]} if added else {}
    if ranked(q, need):
        more["limit"] = MOST
    return ({**q, **more} if more else q), added


def mark(q, added, need, data, held=False):
    """The answer to the question as it was asked, with "No records" for each share that has none. True before and after the data service leaves
    such a share empty itself. `held`: in this person's data an empty count was left out on purpose, so only a count of 0 means no records."""
    if q.get("kind") not in ("value", "breakdown", "series") or q.get("compute"):
        return data
    shares, main = [k for k in of(q) if k in need], q.get("measure")
    for r in data.get("rows") or []:
        vs = r.get("values") or {}
        at = lambda k: r.get("value") if k == main else vs.get(k)
        new = {}
        for k in shares:
            got = [at(b) for b in need[k]]
            if k != CHANGE and at(k) not in (0, None):
                continue
            if r.get("count") == 0 and at(k) is None:
                continue  # nothing at all here, not even a target
            if any((x == 0 and is_count(b)) or (x is None and not held) for b, x in zip(need[k], got)):
                new[k] = SILENT
            elif any(x is None for x in got) and at(k) == 0:
                new[k] = None  # nobody can say whether it is a real 0%
        if any(v == SILENT for k, v in new.items() if k not in LOST and k != CHANGE and not CYCLE.match(k)):
            new.update({k: None for k in of(q) if HALVES.search(k) and k not in new and at(k) == 0})  # nothing arrived, so not "0 treated"
        for k, v in new.items():
            if k == main:
                r["value"] = v
            else:
                vs[k] = v
        c = r.get("compare") or (data.get("compare") if q["kind"] == "value" else None)
        if c and main in need:
            if main in new:
                c["delta"] = None
            if c.get("previous") == 0:
                c["previous"] = c["delta"] = None  # the period before is answered without its records, so a 0 there can't be told apart
        if any(b in COUNTS for b in added):
            r["sent"] = next(vs.get(b) for b in added if b in COUNTS)  # not shown, but the status needs it: under 10 records is "Low activity"
        for k in added:
            vs.pop(k, None)
    rows = data.get("rows") or []
    if ranked(q, need):
        data["rows"] = ([r for r in rows if r.get("value") != SILENT] + [r for r in rows if r.get("value") == SILENT])[:int(q.get("limit", 12))]
    return data

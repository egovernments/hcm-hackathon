"""Maps as Studio draws them (ui/studio/server/server.mjs byPlace, ui/studio/src/MapFigure.tsx): one pin per place at the average of its
positions, coloured by its status or value. No single position leaves this module unless it is a flagged spot in an internal copy, rounded."""
import math

from . import policy
from .fmt import clean
from .silent import NONE_SENT, SILENT

MIXED = "Different in each cycle"


def place_of(q, cfg):
    k = q.get("label") or q.get("color")
    return k if k and policy.matches(cfg["map_place"], k) else None


def homes_in(q, cfg):
    e = q.get("entity")
    return not policy.matches(cfg["public_points"], e) and not policy.matches(cfg["flagged_points"], e)


def squares(rows, cols, cfg):
    """Homes with no place to group them by: counts in map squares, and no square with fewer than five (as Atlas draws them)."""
    ks = [c["key"] for c in cols]
    la, lo = ks.index("lat"), ks.index("lon")
    at = [(r[la], r[lo]) for r in rows if isinstance(r[la], (int, float)) and isinstance(r[lo], (int, float))]
    least, sizes = cfg["squares"]["least"], cfg["squares"]["degrees"]
    for size in sizes:
        n = {}
        for a, o in at:
            k = (round((math.floor(a / size) + .5) * size, 4), round((math.floor(o / size) + .5) * size, 4))
            n[k] = n.get(k, 0) + 1
        keep = {k: v for k, v in n.items() if v >= least}
        left = len(at) - sum(keep.values())
        if (left <= len(at) * .1 and len(keep) <= 400) or size == sizes[-1]:
            break
    km = size * 111
    say = f"Each mark is a square about {km:.0f} km wide, never one home." + (f" {left:,} positions in squares with fewer than {least} are left out." if left else "")
    return [cols[la], cols[lo], {"key": "_positions", "label": "Positions recorded", "kind": "measure", "format": "number"}], sorted(([*k, v] for k, v in keep.items()), key=lambda r: (-r[2], r[0], r[1])), say


def value_question(sec_measure, q, w):
    """The figure behind each pin, asked as Studio asks it: by the pin's place, under the same filters."""
    m = w.measures.get(sec_measure) or {}
    more = []
    if covers(sec_measure, w):
        rec = next((k for k, x in w.measures.items() if x.get("entity") == m.get("entity") and k in ("records", "facility_records")), None)
        if rec and rec != sec_measure:
            more.append(rec)
    b = {"kind": "breakdown", "dimension": place_of(q, w.cfg), "measure": sec_measure, "limit": 500}
    if more:
        b["measures"] = more
    for k in ("filters", "time"):
        if q.get(k):
            b[k] = q[k]
    return b


def covers(k, w):
    return policy.matches(policy.bands()["coverage_measure"], k) and (w.measures.get(k) or {}).get("format") == "percent"


def by_place(q, cols, rows, w, homes, partner):
    """[place, tag?, latitude, longitude, positions?], most positions first."""
    ks = [c["key"] for c in cols]
    place = place_of(q, w.cfg)
    p, la, lo = ks.index(place), ks.index("lat"), ks.index("lon")
    t = ks.index(q["color"]) if q.get("label") and q.get("color") in ks and q["color"] != place else None
    at = {}
    for r in rows:
        if r[p] in (None, "") or not isinstance(r[la], (int, float)) or not isinstance(r[lo], (int, float)):
            continue
        a = at.setdefault(r[p], [0, 0, 0, set()])
        a[0] += r[la]; a[1] += r[lo]; a[2] += 1
        if t is not None:
            a[3].add(r[t])
    # The average of one home is that home, so averages of homes are kept to about 1 km.
    near = 2 if homes else 3
    out = [cols[p]] + ([cols[t]] if t is not None else []) + [cols[la], cols[lo]] + ([] if partner else [{"key": "_positions", "label": "Positions recorded", "kind": "measure", "format": "number"}])
    if homes:
        at = {k: a for k, a in at.items() if a[2] >= w.cfg["squares"]["least"]}
    got = [[k, *([next(iter(a[3])) if len(a[3]) == 1 else MIXED] if t is not None else []), round(a[0] / a[2], near), round(a[1] / a[2], near), *([] if partner else [a[2]])] for k, a in at.items()]
    order = {k: -a[2] for k, a in at.items()}
    return out, sorted(got, key=lambda r: (order[r[0]], str(r[0])))


def join(sec, answer, w):
    """Puts the asked value, and its status, beside each pin."""
    q = answer["query"]
    ks = [c["key"] for c in answer["columns"]]
    vi = ks.index(q["measure"])
    status = next((i for i, c in enumerate(answer["columns"]) if c.get("status")), None)
    by = {r[0]: r for r in answer["rows"]}
    add = [answer["columns"][vi]] + ([answer["columns"][status]] if status is not None else [])
    sec["columns"] = [sec["columns"][0], *add, *sec["columns"][1:]]
    sec["rows"] = [[r[0], *((by[r[0]][vi] if r[0] in by else SILENT if status is not None else None,) + ((by[r[0]][status] if r[0] in by else NONE_SENT,) if status is not None else ())), *r[1:]] for r in sec["rows"]]
    sec["pin"] = {"value": 1, "tone": 2 if status is not None else None}
    if status is not None:
        words = [x for x in answer["band"]["words"]]
        sec["band"] = {**answer["band"], "col": 2, "words": words}

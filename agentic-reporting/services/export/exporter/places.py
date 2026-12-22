"""Sections about places, kept useful for the area a report covers. One district compared with nothing is a bar on its own:
such a section goes down a level, to wards and then facilities, or is left out when there is nothing below."""
import re

from .lens import Refused


def words_for(p, w, cfg):
    return cfg["place_words"].get(p) or [w.label(p)]


def many(s):
    return s[:-1] + "ies" if s.endswith("y") and s[-2] not in "aeiou" else s if s.endswith("s") else s + "s"


def retitle(title, old, new, w, cfg):
    """Coverage by district -> Coverage by ward. A title that never named the place gets it added."""
    to = words_for(new, w, cfg)[0]
    names = sorted({x for a in words_for(old, w, cfg) + [w.label(old)] for x in (a, many(a))}, key=len, reverse=True)
    def swap(m):
        t = many(to) if m[0].lower() in {many(x).lower() for x in names if many(x) != x} else to
        return t[0].upper() + t[1:] if m.start() == 0 else t
    out, n = re.subn(r"(?i)\b(?:" + "|".join(re.escape(x) for x in names) + r")\b", swap, title)
    return out if n else f"{title}, by {to}"


def untitle(title, old, w, cfg):
    names = sorted({x for a in words_for(old, w, cfg) + [w.label(old)] for x in (a, many(a))}, key=len, reverse=True)
    return re.sub(r"(?i),?\s*(?:split |shown )?\b(?:by|for each|per)\s+(?:" + "|".join(re.escape(x) for x in names) + r")\b", "", title).strip() or title


def found(q, key, answer):
    """The different places in an answer."""
    if q["kind"] == "points":
        return {r.get(q[key]) for r in answer.get("records") or []} - {None, "", "(none)"}
    return {r.get("series" if key == "by" else "group") for r in answer.get("rows") or []} - {None, "", "(none)"}


def deepen(q, title, ask, w, cfg, partner, others):
    """(question, title, leave out?). `ask` gives an answer's data or raises; a level that can't be asked is not used."""
    order = [p for p in cfg["place_order"] if p in w.dims]
    if q.get("kind") == "points":
        key = "label" if q.get("label") else "color"
    elif q.get("kind") in ("breakdown", "series"):
        key = "dimension" if q["kind"] == "breakdown" else "by"
    else:
        return q, title, False
    if q.get(key) in order and int(q.get("limit", 12)) > 1 and len(found(q, key, ask(q))) == 1:
        start, seen = q[key], None
        for p in order[order.index(start) + 1:]:
            if partner and w.internal(p):
                break
            n = {**q, key: p}
            if n.get("by") == p and key != "by":
                n.pop("by")
            try:
                seen = found(n, key, ask(n))
            except Refused:
                break
            if len(seen) > 1:
                break
        if seen and len(seen) > 1 and not (key == "by" and len(seen) > 12):
            same = lambda a: a.get("kind") == n["kind"] and a.get(key) == p and all(a.get(k) == n.get(k) for k in ("measure", "by", "time", "compute") if k != key)
            if q["kind"] != "points" and any(same(a) for a in others):
                return q, title, True  # the report already has this one a level down
            q, title = n, retitle(title, start, p, w, cfg)
        elif key == "by":
            q, title = {k: v for k, v in q.items() if k != "by"}, untitle(title, start, w, cfg)
        else:
            return q, title, True
    if q["kind"] == "breakdown" and q.get("by") in order and q["by"] != q.get("dimension") and len(found(q, "by", ask(q))) == 1:
        # A split into one part says nothing.
        q, title = {k: v for k, v in q.items() if k != "by"}, untitle(title, q["by"], w, cfg)
    return q, title, False

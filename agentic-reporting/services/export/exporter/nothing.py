"""A list of places with a problem may rightly be empty. That is good news, not a fault, so it says "None." and why. The words are in empty-lists.json."""
import json

from . import policy
from .lens import Refused


def rules():
    return json.loads((policy.ROOT / "empty-lists.json").read_text())


def sentence(q, shared, place):
    """What this list says when it is rightly empty, or None when it isn't such a list. A status the whole report is limited to says nothing about one list."""
    r = rules()
    own = [f for f in q.get("filters") or [] if f["dimension"] in r["dimensions"] and f.get("op", "eq") in ("eq", "in")]
    if q.get("kind") != "breakdown" or len(own) != 1 or any(f["dimension"] in r["dimensions"] for f in shared):
        return None
    v = own[0]["value"]
    values = v if isinstance(v, list) else [v]
    say = next((x["say"] for x in r["words"] if sorted(x["values"]) == sorted(values)), r["other"])
    return say.format(place=place, values=" or ".join(str(x).lower() for x in values))


def mark(sec, shared, place, ask):
    """Only when the same places do have figures without the status filter; an area that sent nothing stays "No data"."""
    q = sec["query"]
    say = sentence(q, shared, place)
    if not say:
        return
    try:
        rows = ask({**{k: x for k, x in q.items() if k not in ("compute", "share", "other", "sortBy")}, "sort": "desc", "limit": 2, "filters": [f for f in q["filters"] if f["dimension"] not in rules()["dimensions"]]})["rows"]
    except Refused:
        return
    if any(isinstance(r.get("value"), (int, float)) and r["value"] > 0 for r in rows):
        sec.update(none=True, message=say)


def answer(doc, asked, where):
    """The headline of a report whose only finding is that no place has the problem; a part this person may not see doesn't change that."""
    good = [s for s in asked if s.get("none")]
    if not good or any(s["status"] in ("ok", "empty") and s not in good for s in asked):
        return None
    said = good[0]["message"].removeprefix("None. ").rstrip(".")
    return {"line": f"{', '.join(x for x in (doc['campaign_name'], where) if x)}: {said[0].lower() + said[1:]}", "status": None, "title": "", "next": "", "places": [], "detail": ""}


def head(sec):
    """How a section without figures starts, and the rest of its sentence."""
    if sec.get("none"):
        return "None", sec["message"].removeprefix("None. ")
    return {"empty": "No data", "refused": "Not available", "error": "Could not be read"}[sec["status"]], sec["message"]

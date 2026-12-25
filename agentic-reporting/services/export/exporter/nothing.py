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


def once(doc, asked, where):
    """A report whose parts all rest on the same thing, say calls from staff, and none of it is there: its own sentence, said once at the top, and one line with
    the parts that wait for it. Only when every part is empty and they all bring that sentence. A single empty part keeps "No data": its own words can be good
    news ("No facility was under 70%"), and we can't tell here whether the area sent anything at all."""
    empty = [s for s in asked if s["status"] == "empty"]
    said = {s["unasked"] for s in empty}
    if not empty or len(said) != 1 or not (text := said.pop()) or any(s["status"] not in ("empty", "refused") for s in asked):
        return None
    names = [s["title"] for s in empty]
    line = {**empty[0], "id": "none", "title": "Parts with nothing to show", "note": "", "show": "text", "status": "text", "message": "", "query": {}, "columns": [], "rows": [], "total": 0,
            "text": "\n".join(f"- {x}" for x in dict.fromkeys(names))}
    doc["sections"] = [line if s is empty[0] else s for s in doc["sections"] if s is empty[0] or not any(s is x for x in empty)]
    doc["parts_first"], doc["once"] = False, text
    return {"line": f"{', '.join(x for x in (doc['campaign_name'], where) if x)}: nothing to show", "status": None, "title": "", "next": "", "places": [], "detail": text}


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

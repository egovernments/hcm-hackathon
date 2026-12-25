"""The main result of a report in pieces, for a message that goes out with the file: the same sentence, days, result and places as in the file,
so nobody works them out a second time. Read from the finished document, so a reader gets nothing here that their file doesn't show."""
from . import policy
from .ranges import NONE
from .sentences import plain, these

LEAD = "Data for "


def covers(doc, short):
    """What the file's header says about its days; when the main sentence is about one part of the campaign only, that part."""
    said = doc["upto"].removeprefix(LEAD)
    if said == doc["upto"] or doc.get("whole") and short != NONE:
        return f"the {NONE}" if short == NONE else short
    return said


def result(doc, of):
    """The number in the main sentence. Unrounded only inside: a partner's file shows no more than the text."""
    if not of or "text" not in of:
        return None
    exact = doc["audience"] != "partner" and isinstance(of["value"], (int, float)) and of["text"][:1] in "-0123456789"
    return {**{k: of[k] for k in ("measure", "label", "unit", "text", "status")}, **({"value": of["value"]} if exact else {})}


def why_none(doc, of):
    if doc.get("mixed"):
        return "mixed"
    if of:  # the target is there, but nothing has arrived
        return "no_records"
    have = {s["status"] for s in doc["sections"] if s["query"]}
    return "unread" if "error" in have else "no_figure" if "ok" in have else "no_records" if "empty" in have else "closed" if "refused" in have else "no_figure"


def look(doc, a):
    """The first of the places the file names below its main sentence, as messages have always said it."""
    if doc["audience"] == "partner":
        return (doc.get("more") or {}).get("look", "")
    if not a.get("status") or not a["places"]:
        return ""
    x, span = a["places"][0], these(doc["about"])
    if x["status"] == "HIGH" or x["text"] in ("passed its target", "reached its target"):
        return f"No place stands out{f' in these {span}' if span else ''}."
    if x["status"] == "NO RECORDS":
        return f"Look first at {x['name']}: no records yet{f' for these {span}' if span else ''}."
    gap = x["text"].removesuffix(" short of its target")
    return f"Look first at {x['name']}: {x['value']} of its target{f' in these {span}, {gap} still to reach' if span and gap != x['text'] else ''}."


def first(doc, a):
    """The place that look() names, by its key, with the area, days and cycles it was picked from: for a message that adds what was found there. A
    health facility has no smaller places, so it is its own. None when look() names no place, and for every partner."""
    of = a.get("of") or {}
    if doc["audience"] == "partner" or not a.get("status"):
        return None
    order = ["state", *policy.config()["place_order"]]
    area = sorted(({"level": f["dimension"], "place": f["value"]} for f in of["filters"] if f["dimension"] in order), key=lambda x: order.index(x["level"]))
    if look(doc, a).startswith("Look first") and of.get("first"):
        (level, key), x = of["first"], a["places"][0]
        got = {"level": level, "place": key, "name": x["name"], "text": None if x["status"] == "NO RECORDS" else x["value"], "status": x["status"]}
    elif area and area[-1]["level"] == "facility" and isinstance(area[-1]["place"], str):
        got = {**area[-1], "name": area[-1]["place"], "text": of["text"], "status": a["status"]}
    else:
        return None
    return {**got, "area": area, "about": doc["about"]}


def main(doc, spec):
    a = doc.get("answer") or {}
    of, short = a.get("of"), doc["short"]
    got = result(doc, of)
    return {"line": a.get("line") or "", "own": "said" in doc.get("reworded", []), "short": short, "covers": covers(doc, short), "about": doc["about"],
            "result": got, "none": None if got else why_none(doc, of), "look": look(doc, a), "first": first(doc, a),
            "plain": plain(doc, spec), **{k: (doc.get("more") or {}).get(k) for k in ("trend", "started")}}

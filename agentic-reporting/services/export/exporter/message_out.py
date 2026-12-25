"""Short text for a messaging app: the finding first, then the places, a few numbers, and what it covers."""
from .fmt import verdict
from .layout import kpi


def flat(s):
    # WhatsApp reads *, _, ~ and ` as styling; user text must not switch it on by accident.
    return s.replace("*", "∗").replace("~", "∼").replace("`", "ˋ").replace("\n", " ")


def parts(doc):
    """A report someone built or changed: its own parts, in order, then the usual summary."""
    out = []
    for s in doc["sections"]:
        if s["status"] == "ok" and s["query"].get("kind") == "value":
            v, _, ch, _ = kpi(s); out.append(f"• {flat(s['title'])}: *{v}*" + (f" ({ch})" if ch else ""))
        elif s["status"] == "ok" and s.get("takeaway"):
            out.append(f"• {flat(s['title'])}: {flat(s['takeaway'])}.")
        elif s["status"] == "empty":
            out.append(f"• {flat(s['title'])}: {s['message'] if s.get('none') else 'no records.'}")
    a = doc.get("answer")
    L = [f"*{flat(doc['title'])}*", *([f"{doc['made_up']}, not real results"] if doc["synthetic"] else []), *(flat(x) + "." for x in doc["under"]), "", *out[:8]]
    if len(out) > 8:
        L.append(f"and {len(out) - 8} more parts in the full report")
    if a:
        L += ["", "Summary: " + flat(a["line"]) + "."] + ([flat(a["detail"])] if a["detail"] else [])
        L += [f"{i}. {flat(p['name'])}: *{p['value']}*, {', '.join(verdict(p)[1:])}" for i, p in enumerate(a["places"], 1) if p["status"]]
    return L + ["", f"{flat(doc['campaign'])}. {'Partner' if doc['audience']=='partner' else 'Internal'} version, made for the {doc['reader']} role, {doc['generated']}"]


def render(doc):
    a = doc.get("answer")
    if doc.get("parts_first"):
        return "\n".join(parts(doc)).encode(), "txt"
    L = [f"*{flat(a['line'])}.*" if a else f"*{flat(doc['title'])}*"]
    if doc["synthetic"]:
        L.append(f"{doc['made_up']}, not real results")
    if a and a["detail"]:
        L.append(flat(a["detail"]))
    if a and a["places"]:
        L += ["", flat(a["title"]) + ("" if a["title"].endswith(":") else ":")]
        L += [f"{i}. {flat(p['name'])}" + (f": *{p['value']}*, {', '.join(verdict(p)[1:])}" if p["status"] else ".") for i, p in enumerate(a["places"], 1)]
    if a and a["next"]:
        L += ["", "Next: " + flat(a["next"])]
    said = " ".join(L)
    ones = [(s, kpi(s)) for s in doc["sections"] if s["status"] == "ok" and s["query"].get("kind") == "value"]
    ones = [(s, k) for s, k in ones if k[0] not in said][:4]
    finds = [s["takeaway"] for s in doc["sections"] if s["status"] == "ok" and s.get("finding") and not s.get("maybe_more") and not s.get("cut") and s["query"].get("kind") != "value" and flat(s["takeaway"]) not in said]
    if ones or finds:
        L += ["", "Also:"]
    L += [f"• {flat(s['title'])}: *{v}*" + (f" ({ch})" if ch else "") for s, (v, _, ch, _) in ones]
    L += [f"• {flat(t)}." for t in finds[:4]]
    L += ["", flat(doc["title"]) if a else "", f"{flat(doc['campaign'])}. {flat('. '.join(doc['under']))}."]
    if doc["filters"] and not doc["limits"]:
        L.append("Only: " + flat("; ".join(doc["filters"])))
    L.append(f"{'Partner' if doc['audience']=='partner' else 'Internal'} version, made for the {doc['reader']} role, {doc['generated']}")
    return "\n".join(x for i, x in enumerate(L) if x or (i and L[i - 1])).encode(), "txt"

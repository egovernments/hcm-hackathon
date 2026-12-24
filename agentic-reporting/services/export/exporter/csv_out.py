"""CSV for other tools. Raw values (partner versions: as printed), one header row; facts about the file follow as "# " lines, as the data service does."""
import csv, io, re, zipfile

from .fmt import plain
from .model import below, meta

FORMULA = re.compile(r"^\s*(?:[=@\t\r]|[+-](?![\d\s().,-]*$))")


def safe(v):
    """Text a spreadsheet would run as a formula stays text."""
    if v is None:
        return ""
    if isinstance(v, str):
        return "'" + v if FORMULA.match(v) else v
    return repr(v) if isinstance(v, float) else str(v)


def text(rows, tail=()):
    b = io.StringIO()
    w = csv.writer(b, lineterminator="\r\n")
    for r in rows:
        w.writerow([safe(v) for v in r])
    for l in tail:
        w.writerow(["# " + l])
    return ("\ufeff" + b.getvalue()).encode()


def about(doc):
    return [("Report", doc["title"])] + meta(doc) + ([("Note", doc["synthetic"])] if doc["synthetic"] else []) + ([("Nothing to show", doc["once"])] if doc.get("once") else [])


def slug(s):
    return re.sub(r"[^A-Za-z0-9]+", "-", s).strip("-").lower()[:50] or "section"


def section(s):
    return [[c["label"] for c in s["columns"]]] + s["rows"]


def render(doc):
    secs = [s for s in doc["sections"] if s["query"]]
    facts = about(doc)
    if len(secs) == 1 and len(doc["sections"]) == 1:
        s = secs[0]
        why = [] if s["status"] == "ok" else [s["message"] if s.get("none") else f"No figures: {s['message']}"]
        return text(section(s) if s["status"] == "ok" else [], why + ([s["message"]] if s["message"] and not why else []) + ([below(s)] if s["status"] == "ok" and below(s) else []) + [f"Section: {s['title']}"] + [f"{k}: {v}" for k, v in facts]), "csv"
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        idx = [("File", "Section", "Rows", "Status", "Note")]
        for i, s in enumerate(doc["sections"], 1):
            # The table stays clean, so the dates are in the file's name.
            name = f"{i:02d}-{slug(s['title'].removesuffix(', ' + s['days']))[:40]}-{slug(s['days'])}.csv" if s["status"] == "ok" and s.get("days") else f"{i:02d}-{slug(s['title'])}.csv" if s["status"] == "ok" else ""
            if name:
                z.writestr(name, text(section(s)))
            idx.append((name, s["title"], len(s["rows"]), {"ok": "ok", "text": "text"}.get(s["status"], s["status"]), plain(s["text"]) or ". ".join(x for x in (s["message"].rstrip("."), below(s) if s["status"] == "ok" else "") if x)))
        z.writestr("00-about.csv", text([("What", "Detail")] + facts + doc["notes"]))
        z.writestr("00-sections.csv", text(idx))
        z.writestr("00-definitions.csv", text([("Measure", "Meaning", "Formula", "Name in the data")] + [(d["label"], d["plain"], d["formula"], d["key"]) for d in doc["definitions"]]))
    return b.getvalue(), "zip"

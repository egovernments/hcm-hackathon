"""Words that make sense on a dashboard but not in a report, put right in parts that came from one. Parts without `origin` are never touched, and no figure is."""
import re

HEADINGS = ("The parts below are from this tab of the dashboard.", "The parts below are under this heading on the dashboard.")
POINTER = re.compile(r"They are not ranked: see “[^”]+”\.")
DRAFTED = "Drafted by fixed rules from the figures above. Check it and make it yours."
MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
STOCK_DAYS = "stock_out_days"


def _text(s):
    return str(s.get("text") or "").strip() if s.get("origin") and s.get("show") == "text" else ""


def is_heading(s):
    """A tab or heading of the dashboard: only its name is shown."""
    return _text(s) in HEADINGS


def _day(t):
    y, m, d = t.split("-")
    return f"{int(d)} {MONTHS[int(m) - 1]} {y}" if 1 <= int(m) <= 12 else t


def _line(t):
    """The two sentences of the drafted conclusion with days or cycles in them. Any other line stays as it is."""
    m = re.fullmatch(r"([•*-] .+ (?:rose|fell) from \S+ on )(\d{4}-\d\d-\d\d)( to \S+ on )(\d{4}-\d\d-\d\d)\.", t)
    if m:
        return f"{m[1]}{_day(m[2])}{m[3]}{_day(m[4])}."
    m = re.fullmatch(r"([•*-] .+ by cycle): from (\S+) in Cycle (\d+) to (\S+) in Cycle (\d+)\.", t)
    return f"{m[1]}: highest {m[4]} in cycle {m[5]}, lowest {m[2]} in cycle {m[3]}." if m else t


def plain(s):
    if not s.get("origin"):
        return s
    s = dict(s)
    if isinstance(s.get("title"), str):
        t = re.sub(r"\bLGA\b", "district", re.sub(r"\bLGAs\b", "districts", s["title"]))
        s["title"] = re.sub(r"^district", "District", t)
    if s.get("show") == "text" and isinstance(s.get("text"), str):
        s["text"] = re.sub(r"\b(Low|Moderate|High) \((?:red|orange|amber|brown|yellow|green|blue)\)", r"\1", s["text"])
        if s["origin"] == "drafted_conclusion":
            s["text"] = "\n".join(_line(x) for x in s["text"].split("\n"))
    if s["origin"] == "drafted_conclusion" and s.get("note") == DRAFTED:
        s["note"] = ""
    q = s.get("query")
    if isinstance(q, dict) and q.get("kind") == "breakdown" and q.get("dimension") == "cycle" and not q.get("by") and q.get("sortBy") != "group":
        s["query"] = {**q, "sortBy": "group", "sort": "asc"}
    return s


def sections(parts):
    """The parts of a report as a reader should get them. A pointer for people looking at the dashboard goes, title too."""
    return [plain(s) if isinstance(s, dict) else s for s in parts if not (isinstance(s, dict) and POINTER.fullmatch(_text(s)))]


def never_out(columns, rows):
    """Days out of stock: (the rows without the places that had none, the line that says how many those were)."""
    ms = [i for i, c in enumerate(columns) if c.get("kind") == "measure"]
    if len(ms) != 1 or columns[ms[0]].get("key") != STOCK_DAYS:
        return rows, ""
    zero = lambda r: isinstance(r[ms[0]], (int, float)) and not isinstance(r[ms[0]], bool) and r[ms[0]] == 0
    left = [r for r in rows if not zero(r)]
    n = len(rows) - len(left)
    if not n:
        return rows, ""
    if not left:
        return left, f"None of the {n} shown on the dashboard ever ran out."
    return left, f"The other {'one' if n == 1 else n} shown on the dashboard had no such day: {'it' if n == 1 else 'they'} never ran out."


def headings(parts):
    """A heading with nothing under it says nothing."""
    return [s for i, s in enumerate(parts) if not s.get("heading") or i + 1 < len(parts) and not parts[i + 1].get("heading")]

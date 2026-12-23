"""Sections that bring their own figures (section.data), because the data service can't answer them.
Everything here was written by someone in another tool, so all of it is treated as user text."""
import re
from datetime import datetime

from . import dashboard, small
from .fmt import LONG, clean, one_line, when as moment

FORMATS = ("number", "percent", "currency", "compact", "duration")
POSITION = re.compile(r"(?i)^(lat|lon|lng|long|latitude|longitude|geo.*|gps.*|coordinates?|.*_(lat|lon|lng|latitude|longitude))$")
SYSTEMS = {"superset": "Superset"}
MOST_COLUMNS, MOST_ROWS = 40, 5000


def wants(s):
    d = s.get("data")
    return not (s.get("query") or {}).get("kind") and isinstance(d, dict) and bool(d.get("rows"))


def check(s):
    """A reason why the figures can't be read, or None."""
    d = s["data"]
    cols, rows = d.get("columns"), d.get("rows")
    if not isinstance(cols, list) or not 1 <= len(cols) <= MOST_COLUMNS or not all(isinstance(c, dict) and isinstance(c.get("key"), str) and c.get("kind") in ("dimension", "time", "measure") for c in cols):
        return f"section.data.columns must list 1 to {MOST_COLUMNS} columns, each with a key and a kind"
    if not isinstance(rows, list) or not all(isinstance(r, list) and len(r) == len(cols) and all(v is None or isinstance(v, (str, int, float, bool)) for v in r) for r in rows):
        return "section.data.rows must be lists of plain values, one for each column"
    return None


def when(v):
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return one_line(v, 60)
    return f"{d.day} {LONG[d.month-1]} {d.year}" if len(str(v)) <= 10 else moment(d)


def fill(sec, s, partner, analyst):
    """Puts the figures in the section, in the shape an answer from the data service has. Returns definitions for the back of the report."""
    d, src = s["data"], s.get("source") if isinstance(s.get("source"), dict) else {}
    name = SYSTEMS.get(str(src.get("system")).lower()) or one_line(src.get("system") or "another tool", 40)
    said = f"From {name}" + (f", read {when(d['asOf'])}" if d.get("asOf") else ", with no reading time given") + ". Not from the reporting data service."
    about = d.get("measures") if isinstance(d.get("measures"), dict) else {}
    cols, keep, msg = [], [], []
    for i, c in enumerate(d["columns"]):
        if POSITION.match(c["key"].strip()) or POSITION.match(one_line(c.get("label") or "", 120)):
            msg.append("Map positions from another tool are left out, because they could show a home.")
            continue
        m = about.get(c["key"]) if isinstance(about.get(c["key"]), dict) else {}
        label = one_line(m.get("label") or c.get("label") or c["key"], 120) or f"Column {i+1}"
        f = m.get("format") or c.get("format")
        unit = one_line(m.get("unit") or "", 20)
        col = {"key": f"{name.lower()}:{one_line(c['key'], 80)}", "label": label + (f" ({unit})" if unit and unit.lower() not in label.lower() else "")}
        if c["kind"] == "measure":
            col.update(kind="measure", format=f if f in FORMATS else "number", computed=True)
        else:
            g = c.get("grain")
            col.update(kind="time", grain=g if g in ("hour", "day", "week", "month", "quarter", "year") else "day") if c["kind"] == "time" else col.update(kind="dim")
        cols.append(col); keep.append(i)
    rows = []
    kept, never = dashboard.never_out(d["columns"], d["rows"])
    if never and not kept:
        sec.update(show="text", status="text", text=never, note=" ".join(x for x in (sec["note"], said) if x))
        return []
    if never:
        sec["never_out"] = never
    for r in kept[:MOST_ROWS]:
        out = []
        for i, col in zip(keep, cols):
            v = r[i]
            if col["kind"] == "measure" and isinstance(v, bool):
                v = "Yes" if v else "No"
            elif col["kind"] == "measure" and isinstance(v, float) and v != v:
                v = None
            elif isinstance(v, bool):
                v = "Yes" if v else "No"
            elif isinstance(v, str) or (col["kind"] != "measure" and v is not None):
                v = clean(v, 1000)
            out.append(v)
        rows.append(out)
    if d.get("cut") or len(d["rows"]) > MOST_ROWS:
        sec["cut"] = True
        msg.append("Only part of the list was copied.")
    if not cols or not rows:
        sec.update(status="empty", message=" ".join(dict.fromkeys(msg)) or "No figures came with this section.")
        return []
    ms = [c for c in cols if c["kind"] == "measure"]
    ds = [c for c in cols if c["kind"] != "measure"]
    q = {"kind": "rows"}
    numbers = ms and all(isinstance(r[cols.index(ms[0])], (int, float, type(None))) for r in rows)
    if sec["show"] == "map":
        sec["show"] = "bar"
    if numbers:
        first = [r[0] for r in rows]
        if not ds and len(rows) == 1:
            q = {"kind": "value", "measure": ms[0]["key"], "measures": [m["key"] for m in ms[1:]]}
            sec["show"] = "kpi"
        elif sec["show"] in ("bar", "line") and ds and cols[0] is ds[0]:
            q = {"kind": "series", "grain": ds[0]["grain"]} if ds[0]["kind"] == "time" else {"kind": "breakdown", "dimension": ds[0]["key"]}
            q["measure"] = ms[0]["key"]
            if len(ds) == 1 and len(set(first)) == len(first):
                q["measures"] = [m["key"] for m in ms[1:]]
            elif len(ds) == 2 and len(ms) == 1 and cols[1] is ds[1] and len({(r[0], r[1]) for r in rows}) == len(rows):
                q["by"] = ds[1]["key"]
            else:
                q = {"kind": "rows"}
            if q["kind"] == "series":
                rows.sort(key=lambda r: str(r[0]))
    if q["kind"] == "rows":
        q["columns"] = [c["key"] for c in cols]
        sec["show"] = "table"
    if {k for k in q if k == "measures"} and not q["measures"]:
        q.pop("measures")
    sec.update(query=q, columns=cols, rows=rows, total=len(rows), supplied=name)
    if partner and hide(sec):
        sec["small"] = True
        msg.append("Small numbers, and rates we could not check, are not shown.")
    sec["note"] = " ".join(x for x in (sec["note"], said) if x)
    sec["message"] = " ".join(dict.fromkeys(msg))
    sec["words"] = f"Figures copied from {name}. This service did not work them out, and the report's filters were not applied to them here."
    defs = []
    for i, c in zip(keep, cols):
        m = about.get(d["columns"][i]["key"])
        if c["kind"] != "measure" or not isinstance(m, dict):
            continue
        f = m.get("formula") if isinstance(m.get("formula"), dict) else {"words": m.get("formula")}
        words = one_line(f.get("words") or "", 400)
        if analyst and f.get("sql"):
            words = f"{words} SQL: {one_line(f['sql'], 1200)}".strip()
        defs.append({"key": c["key"], "label": f"{c['label']} ({name})", "plain": one_line(m.get("plain") or "", 400), "formula": words, "used": [sec["title"]]})
    return defs


def hide(sec, wide=4):
    """The partner rule for figures whose meaning we can't look up: every plain number counts as people, and a rate needs a count of 10 or more beside it."""
    cols, rows = sec["columns"], sec["rows"]
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    counts = [i for i, c in enumerate(cols) if c["kind"] == "measure" and c["format"] != "percent"]
    dims = [i for i, c in enumerate(cols) if c["kind"] != "measure"]
    small_ = {(a, i) for a, r in enumerate(rows) for i in counts if num(r[i]) and 0 < abs(r[i]) < 10}
    held = set()
    # Any of these lists could have a total printed somewhere else, so each must stand up to someone who knows it.
    lists = [[(a, i) for a in range(len(rows))] for i in counts]
    for d in dims if len(dims) > 1 else []:
        for v in {r[d] for r in rows}:
            lists += [[(a, i) for a, r in enumerate(rows) if r[d] == v] for i in counts]
    if len(counts) > 1:
        lists += [[(a, i) for i in counts] for a in range(len(rows))]
    again = True
    while again:
        again = False
        for cells in lists:
            tiny = [c for c in cells if c in small_]
            big = [c for c in cells if c in held]
            if not tiny:
                continue
            total = sum(abs(rows[a][i]) for a, i in tiny + big)
            low = max(1, total - 9 * (len(tiny) - 1)) if not big else 1
            high = min(9, total - (len(tiny) - 1) - 10 * len(big))
            if high - low < wide:
                more = sorted((c for c in cells if c not in small_ and c not in held and num(rows[c[0]][c[1]]) and rows[c[0]][c[1]]), key=lambda c: abs(rows[c[0]][c[1]]))
                if more:
                    held.add(more[0]); again = True
    few = False
    for a, r in enumerate(rows):
        gone = [i for i in counts if (a, i) in small_ or (a, i) in held]
        known = [r[i] for i in counts if num(r[i])]
        for i, c in enumerate(cols):
            if c["kind"] == "measure" and c["format"] == "percent" and num(r[i]) and (gone or not known or min(known) < 10):
                r[i] = small.FEW if gone or known else small.HELD
                few = True
        for i in gone:
            r[i] = small.UNDER if (a, i) in small_ else small.HELD
            few = True
    return few

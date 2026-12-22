"""Are the facts themselves right? Every worked-out number is worked out again; with a source, every number is asked for again."""
from ..data import PARTNER, RATIOS
from ..types import Brief, Failure, FactBook


CONSTANTS = {"line_low": 0.70, "line_high": 0.95, "line_ward": 0.80}     # docs/data/DEFINITIONS.md, "Status of an area"


def compute(op, v):
    """The only sums the writer may use. `v` are the values of the facts named in `args`."""
    try:
        return {"ratio": lambda: v[0] / v[1], "minus": lambda: v[0] - v[1], "gap": lambda: max(0.0, v[0] - v[1]), "change": lambda: v[1] - v[0],
                "sum": lambda: sum(v), "ratio_without": lambda: (v[0] - v[2]) / (v[1] - v[3]), "copy": lambda: v[0], "short_of_full": lambda: 1 - v[0]}[op]()
    except ZeroDivisionError:
        return None


def close(a, b):
    if a is None or b is None:
        return a is b
    return abs(a - b) <= 1e-6 * max(1, abs(a), abs(b))


def recheck(book: FactBook, source=None):
    out, n = [], 0
    for f in book.facts.values():
        s = f.source
        if s.get("op") == "const":
            if CONSTANTS.get(f.id) != f.value:
                out.append(Failure(check="recomputed", where=f.id, why=f"{f.value} is not one of the agreed limits."))
        elif "op" in s and s["op"] != "count_rows":
            args = [book.facts[a].value if a in book.facts else None for a in s["args"]]
            v = None if None in args else compute(s["op"], args)
            n += 1
            if not close(v, f.value):
                out.append(Failure(check="recomputed", where=f.id, why=f"{f.label} was given as {f.value}, but working it out again gives {v}."))
        elif s.get("op") == "count_rows":
            t = book.tables.get(s["table"])
            v = len(count_rows(book, t, s["where"])) if t else None
            n += 1
            if v != f.value:
                out.append(Failure(check="recomputed", where=f.id, why=f"{f.label} was given as {f.value}, but the table has {v}."))
    if source is None:
        return out, n
    again = source.ask(book.queries) if book.queries else {}
    for f in book.facts.values():
        s = f.source
        if "query" not in s:
            continue
        r = again.get(s["query"])
        if not r or not r.get("ok"):
            out.append(Failure(check="traceable", where=f.id, why=f"The question behind {f.label} could not be asked again."))
            continue
        q, col, names = book.queries[s["query"]], s["column"], s["row"]
        rows = r["data"]["rows"]
        if names is not None:
            want = {str(x) for x in names}
            rows = [x for x in rows if str(x["group"])[: 10 if q["kind"] == "series" else None] in want or ("(none)" in want and x["group"] is None)]
            if "series" in s:
                rows = [x for x in rows if x.get("series") in s["series"]]
        asked = {q.get("measure"), *q.get("measures", [])}
        def get(x, m):
            m = m if m in asked else PARTNER.get(m, m)
            return x["value"] if m == q["measure"] else (x.get("values") or {}).get(m)
        if len(rows) > 1 and col in RATIOS:
            a, b = (sum(get(x, m) or 0 for x in rows) for m in RATIOS[col])
            v = a / b if b else None
        elif len(rows) > 1:
            v = sum(get(x, col) or 0 for x in rows)
        else:
            v = get(rows[0], col) if rows else None
        n += 1
        if f.value is not None and not close(v, f.value):
            out.append(Failure(check="traceable", where=f.id, why=f"{f.label}: the document has {f.value:g}, the data service now says {v}. Make the report again."))
    return out, n


def count_rows(book, t, where):
    """Rows of a table that meet a plain test, such as target_achievement under 0.7. Areas without a fair percentage are left out.
    A share of a target is fair however few records there are: 4 records against a target of 270 is a very low result, not an unsure one."""
    out = []
    for r in t.rows:
        if r.name == "unplaced":
            continue
        if not where:
            out.append(r)
            continue
        f = book.facts.get(r.cells.get(where["column"]) or "")
        if f is None or f.value is None or (f.unit == "percent" and (f.records or 0) < 10 and not f.target_kind):
            continue
        if "group" in where and r.group != where["group"]:
            continue
        if (f.value < where["under"]) if "under" in where else (f.value >= where["from"]) if "from" in where else (f.value > where["over"]) if "over" in where else True:
            out.append(r)
    return out

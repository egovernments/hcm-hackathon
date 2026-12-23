"""How wide the columns of a table must be. A number never breaks across two lines: not in a row, not in the total."""
import re

from . import charts
from .fmt import cell
from .model import table_of, totals

WORD = 130  # a word without a digit may ask for this much; a number may ask for all it needs


def total(sec):
    """The total row. A table cut into parts carries its own, worked out from the whole table."""
    return sec["total_row"] if "total_row" in sec else totals(sec)


def longest(texts, font, size, whole=False):
    """The width of the longest piece that has to stay on one line: a number whole, otherwise the longest word."""
    best = 0
    for t in {re.sub(r"\d", "0", t) for t in texts}:  # every digit is equally wide, so equal shapes are measured once
        for x in [t] if whole and "0" in t else t.split():
            w = charts.width(x, font, size)
            best = max(best, w if "0" in x else min(w, WORD))
    return best


def floors(sec, size):
    """The least width of each column, without its padding. Every row counts, and the total in bold."""
    cols, rows = table_of(sec)
    tot, band = total(sec), None if sec.get("grid") else (sec.get("band") or {}).get("col")
    out = []
    for i, c in enumerate(cols):
        num = c["kind"] == "measure"
        w = longest((cell(r[i], c) for r in rows), "NSB" if i == band else "NS", size, num)
        if tot:
            w = max(w, longest(["Total" if i == 0 else "" if tot[i] is None else cell(tot[i], c)], "NSB", size, num))
        out.append(w)
    return out


def size_for(sec, room, sizes, needs):
    """The first of these type sizes at which the table fits the room, else None. needs(sec, size) gives (least, wished) for each column."""
    return next((z for z in sizes if sum(a for a, _ in needs(sec, z)) <= room), None)


def parts(sec, room, size, needs):
    """The table as it is, or, when it can't fit even in the smallest type, as several tables that each begin with the names of the rows. No figure is left out."""
    cols, rows = table_of(sec)
    lo = [a for a, _ in needs(sec, size)]
    if sum(lo) <= room or len(cols) < 3:
        return [sec]
    band = None if sec.get("grid") else (sec.get("band") or {}).get("col")
    names = [0]  # the columns that say what a row is
    while names[-1] + 1 < len(cols) - 1 and cols[names[-1] + 1]["kind"] != "measure" and names[-1] + 1 != band:
        names.append(names[-1] + 1)
    lead, runs, now = sum(lo[i] for i in names), [], []
    for i in range(len(names), len(cols)):
        if now and lead + sum(lo[j] for j in now) + lo[i] > room:
            runs.append(now); now = []
        now.append(i)
    tot, out = total(sec), []
    for run in [*runs, now]:
        keep = [*names, *run]
        t = [tot[i] for i in keep] if tot else None
        p = {**sec, "columns": [cols[i] for i in keep], "rows": [[r[i] for i in keep] for r in rows], "grid": None, "cut": True,
             "total_row": t if t and any(v is not None for v in t) else None, "band": {**sec["band"], "col": keep.index(band)} if band in keep else None}
        out.append(p)
    return out

"""Is a figure for more time than the report is about told as such? A figure for the whole campaign, standing in a report on one cycle or some days,
reads as that cycle's. What a figure covers is taken from the question that was asked for it, not from its label."""
import re

from ..types import Draft, Failure, FactBook
from ..words import refs

CAMPAIGN = {"en": re.compile(r"\b(whole|entire) campaign\b|\bin (every|any) cycle\b", re.I), "fr": re.compile(r"\b(toute la|l'ensemble de la|la totalité de la) campagne\b|\bà chaque cycle\b|\baucun cycle\b", re.I)}
CYCLE = {"en": re.compile(r"\bwhole cycle\b", re.I), "fr": re.compile(r"\btout un cycle\b", re.I)}


def covers(fid, book: FactBook, seen=()):
    """The widest time behind a figure: "campaign", "cycle", "days", or None where time plays no part."""
    f = book.facts.get(fid)
    if f is None or fid in seen or f.source.get("op") == "const" or f.source.get("table") == "everywhere":
        return None                 # a fixed limit, or how many districts there are: the same at any time
    if "op" in f.source and f.source["op"] != "count_rows":
        got = {covers(a, book, (*seen, fid)) for a in f.source.get("args", [])}
        return next((w for w in ("campaign", "cycle", "days") if w in got), None)
    q = book.queries.get(f.source.get("query") or f.source.get("table"))
    if q is None:
        return None
    about = {x["dimension"] for x in q.get("filters", [])} | ({"campaign_day"} if q.get("time") or q.get("kind") == "series" else set()) | {q.get("dimension"), q.get("by")}
    return "days" if about & {"campaign_day", "time"} else "cycle" if "cycle" in about else "campaign"


def wrong(text, fids, book, lang):
    """Why this text doesn't fit the time of its figures, or None."""
    wide = {covers(i, book) for i in fids}
    if "campaign" in wide and not CAMPAIGN[lang].search(text):
        return "This figure is for the whole campaign, and the report is about " + ("one cycle" if book.chosen == "cycle" else "some days") + ". The sentence has to say so."
    named = any(book.names[n].level == "cycle" for n in refs(text, "name") if n in book.names)
    if book.chosen == "days" and "cycle" in wide and not (named or CYCLE[lang].search(text) or CAMPAIGN[lang].search(text)):
        return "This figure is for a whole cycle, and the report is about some days. The sentence has to say so."
    return None


def check_when(d: Draft, sents, book: FactBook):
    if not book.chosen:
        return []
    out = []
    for s in sents:
        for part in re.split(r"(?<=[.!?;])\s+", s.text):
            if why := wrong(part, refs(part), book, d.language):
                out.append(Failure(check="16 time", where=s.id, text=s.text, why=why))
                break
    cycles = {n.text.lower() for n in book.names.values() if n.level == "cycle"}
    for b in d.blocks:
        if b.table:
            for i, c in enumerate(b.table["columns"]):
                over = f"{c.get('label', '')}. {b.note or ''}"
                ids = [r["cells"][i].get("fact") for r in b.table["rows"] if i < len(r["cells"]) and r["cells"][i].get("fact")]
                if any(n in over.lower() for n in cycles) and "campaign" not in {covers(x, book) for x in ids}:
                    continue
                if why := wrong(over, ids, book, d.language):
                    out.append(Failure(check="16 time", where=b.id, text=c.get("label", ""), why=why.replace("The sentence", "The heading")))
        if b.chart:
            ids = [r["fact"] for r in b.chart.get("rows", []) if isinstance(r, dict) and r.get("fact")]
            if why := wrong(f"{b.title.text if b.title else ''}. {b.note or ''}", [x for x in ids if covers(x, book) == "campaign"], book, d.language):
                out.append(Failure(check="16 time", where=b.id, why=why.replace("The sentence", "The heading")))
    return out

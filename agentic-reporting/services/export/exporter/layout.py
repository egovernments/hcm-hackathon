"""The one template of a report: which blocks it has, in which order, and what each one shows. The PDF and the web page both draw this list, so
neither decides for itself whether a table follows a chart, how a part is numbered or what a missing figure is called.
It starts from the finished document: figures this reader may not have were taken out before (small.py, model.py). Nothing here asks for data."""
from . import nothing, policy
from .charts import status_tone
from .columns import total
from .fmt import cell, rich, status_word, tenths
from .model import asked, below, chart_data, chartable, meta, table_of, tone

NO_MAP = "This answer has no recorded locations to map, so it is shown as bars."
HOW = "How the numbers were worked out"
EXTRA = {"refused": "The data service would not answer this question, so no figure is shown.", "error": "Try the export again in a few minutes.", "empty": ""}


def is_tile(s):
    """One number alone. Neighbours stand side by side."""
    return s["show"] == "kpi" and s["query"].get("kind") == "value" and len([c for c in s["columns"] if c["key"] not in ("_n", "previous", "change")]) <= 1


def kpi(sec):
    """(value, unit words, change words, tone) of a one-number section."""
    if sec["status"] != "ok":
        return "–", sec["message"], "", None
    r, cols = sec["rows"][0], sec["columns"]
    i = next(i for i, c in enumerate(cols) if c["kind"] == "measure")
    ch = next((j for j, c in enumerate(cols) if c["key"] == "change"), None)
    words, t = "", None
    if ch is not None and isinstance(r[ch], (int, float)):
        v, before = r[ch], sec.get("before", "the period before")
        words = f"{'▲' if v > 0 else '▼'} {tenths(abs(v), False)}% {'higher' if v > 0 else 'lower'} than {before}" if v else f"= same as {before}"
        if v and sec["good"] in ("up", "down"):
            t = "good" if (v > 0) == (sec["good"] == "up") else "bad"
    return cell(r[i], cols[i]), cols[i]["label"], words, t


def groups(doc):
    """Sections in order, with neighbouring one-number sections taken together."""
    out = []
    for s in doc["sections"]:
        if is_tile(s) and out and out[-1][0] == "tiles":
            out[-1][1].append(s)
        else:
            out.append(("tiles", [s]) if is_tile(s) else ("section", s))
    return out


def blocks(doc):
    """The report after its title, in order. A block names its sections by their place in the document (`at`), so a drawing can read more from there."""
    out, after, n = [], bool(doc.get("parts_first")), 0
    if doc.get("answer") and not after:
        out.append({"type": "answer"})
    for i, s in enumerate(doc["sections"]):
        if is_tile(s):
            if out and out[-1]["type"] == "tiles":
                out[-1]["at"].append(i)
            else:
                out.append({"type": "tiles", "at": [i]})
        elif s.get("heading"):
            out.append({"type": "tab", "at": i, "title": s["title"]})
        else:
            n += 1
            out.append({"type": "part", "at": i, "n": n, "title": s["title"], **part(s)})
    if doc.get("answer") and after:
        out.append({"type": "answer", "title": "Summary"})
    return [*out, {"type": "how", "title": HOW}]


def part(s):
    """What one part shows, from its first line to its last."""
    ok, ck = s["status"] == "ok", chartable(s)
    p = {"finding": s["takeaway"] + "." if ok and s.get("takeaway") else "", "note": s["note"], "before": "", "notice": None, "chart": ck, "remarks": [], "table": False, "lead": "", "below": ""}
    if s["status"] in ("empty", "refused", "error"):
        head, why = nothing.head(s)
        return {**p, "notice": {"tone": {"empty": "none", "refused": "warn", "error": "bad"}[s["status"]], "head": head, "why": " ".join(x for x in (EXTRA[s["status"]], ("Reason given: " if s["status"] == "refused" else "") + why) if x)}}
    if not ok:
        return p
    if s["show"] == "map" and ck != "map":
        p["before"] = NO_MAP
    d = chart_data(s) if ck and ck != "map" else {"left_out_groups": 0, "left_out_series": 0}
    if ck:
        if d["left_out_groups"]:
            p["remarks"].append(f"The chart shows {len(d['cats'])} of {len(d['cats']) + d['left_out_groups']}; the table below has them all.")
        if d["left_out_series"]:
            p["remarks"].append(f"{d['left_out_series']} smaller groups are only in the table.")
        if s["message"]:
            p["remarks"].append(s["message"])
    cols, rows = table_of(s)
    # A chart with every value printed on it needs no second copy, unless there is more to say.
    p["table"] = bool(not ck or (ck != "map" and (len([c for c in cols if c["key"] != "_n"]) > 2 or d["left_out_groups"] or (ck == "line" and len(rows) <= 40))))
    p["lead"] = s["message"] if s["message"] and not ck else ""
    p["below"] = below(s)
    return p


# ---- the same list with everything in words, for a page that has no access to the document itself

def tile_words(s):
    value, label, change, t = kpi(s)
    return {"id": s["id"], "title": s["title"], "value": value, "label": label if s["status"] != "ok" else "", "change": change, "tone": t, "note": s["note"]}


def table_words(s):
    cols, rows = table_of(s)
    band, tot = None if s.get("grid") else (s.get("band") or {}).get("col"), total(s)
    return {"columns": [{"label": c["label"], "number": c["kind"] == "measure"} for c in cols], "rows": [[cell(v, c) for v, c in zip(r, cols)] for r in rows],
            "status": None if band is None else {"column": band, "tones": [status_tone(r[band]) for r in rows]}, "total": ["Total", *("" if v is None else cell(v, c) for v, c in zip(tot[1:], cols[1:]))] if tot else None}


def printed(kind, series, words, table):
    """A line over many days has figures only at its end and its highest day, as on paper, unless the table below has them all. None: drawn, but not in words."""
    if kind != "line" or table:
        return words
    if len(series) > 1:
        return [[None if v is not None else w for v, w in zip(vs, ws)] for (_, vs), ws in zip(series, words)]
    known = [i for i, v in enumerate(series[0][1]) if v is not None]
    keep = {known[-1], max(known, key=lambda i: series[0][1][i])} if known else set()
    return [[w if i in keep or series[0][1][i] is None else None for i, w in enumerate(words[0])]]


def chart_words(s, kind, table):
    """What a chart draws. Shares are cut to what is printed: no exact figure behind the words. A map is drawn by the page from its own question."""
    if kind == "map":
        return {"kind": "map"}
    d = chart_data(s)
    col = {"format": d["format"], "kind": "measure", "key": ""}
    said = [[x or ("" if v is None else cell(v, col)) for v, x in zip(vs, ws)] for (_, vs), ws in zip(d["series"], d["words"])]
    said = printed(kind, d["series"], said, table)
    top = max((abs(v) for _, vs in d["series"] for v in vs if isinstance(v, (int, float))), default=0) or 1
    if d["format"] == "percent":
        top = max(top, 1)
    return {"kind": kind, "label": d["label"], "names": d["cats"], "target": d["coverage"], "series": [{"name": name, "words": ws, "sizes": [None if v is None else round(v / top, 3) for v in vs]} for (name, vs), ws in zip(d["series"], said)],
            "tones": ["few" if few else t for few, t in zip(d["few"], d["tones"])] if d["coverage"] else None}


def answer_words(doc):
    a = doc["answer"]
    return {"line": a["line"] + ".", "detail": a["detail"], "heading": a["title"], "next": a["next"], "places": [{**p, "status": status_word(p["status"]) if p["status"] else "", "tone": tone(p["status"]) if p["status"] else None} for p in a["places"]]}


def page(doc):
    """The whole report in words. The questions stay behind; what each section asked is said as the PDF says it."""
    out = []
    for b in blocks(doc):
        if b["type"] == "answer":
            out.append({**b, **answer_words(doc)})
        elif b["type"] == "tiles":
            out.append({"type": "tiles", "tiles": [tile_words(doc["sections"][i]) for i in b["at"]]})
        elif b["type"] == "how":
            out.append({**b, "source": f"Every figure was read from {doc['source_words']}. Nothing was typed in by hand or written by AI.", "measures": [{k: d.get(k) or "" for k in ("label", "plain", "formula")} for d in doc["definitions"]],
                        "notes": [list(x) for x in doc["notes"]], "asked": [[k, v] for k, v, _ in asked(doc)]})
        else:
            s = doc["sections"][b["at"]]
            x = {**{k: v for k, v in b.items() if k != "at"}, "id": s["id"]}
            if b["type"] == "part":
                x["text"] = [{"item": item, "bits": [list(t) for t in bits]} for item, bits in rich(s["text"])]
                x["chart"] = chart_words(s, b["chart"], b["table"]) if b["chart"] and not b["notice"] else None
                x["table"] = table_words(s) if b["table"] else None
            out.append(x)
    return {"title": doc["title"], "subtitle": doc["subtitle"], "campaign": doc["campaign"], "under": doc.get("under") or [], "facts": [list(x) for x in meta(doc)[1:]], "label": doc["synthetic"], "partner": doc["audience"] == "partner",
            "bands": {k: policy.bands()[k] for k in ("low_below", "high_from")}, "about": doc.get("about") or {}, "blocks": out}

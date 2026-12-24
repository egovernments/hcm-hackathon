"""A finished document, sent by the report writer: checked for shape and size here, then drawn as given by finished_out.
Nothing is asked of the data service, and nothing is added. Every string is plain text."""
import math, re

from . import policy
from .fmt import clean, printed
from .lens import Denied
from .model import BadSpec

STATUS = ("low", "moderate", "high", "no_target", "low_activity")


def as_shown(v, shown, unit):
    """The value of a figure as it is written: 0.8353607 written "83.5%" or "83,5 %" is 0.835. Written another way, it is rounded as we would write it."""
    if v is None:
        return None
    t = re.sub(r"[\s\u00a0\u202f%+]", "", shown).replace("\u2212", "-")
    t = re.sub(r"[.,](?=\d{3}(?:\D|$))", "", t) if unit == "count" else t
    try:
        n = float(t.replace(",", ".")) / (100 if unit == "percent" else 1)
        if abs(n - v) <= (.01 if unit == "percent" else max(1, abs(v) * .01)):
            return round(n, 5)
    except ValueError:
        pass
    return printed(v, "percent" if unit == "percent" else "number")


def check(doc, lim, role=None):
    """The same document with only the known fields, or BadSpec saying what is wrong and where."""
    left = {"text": lim["text_total"]}

    def bad(where, words):
        raise BadSpec(f"{where}: {words}")

    def words(v, where, limit=None, need=False):
        if v is None:
            v = ""
        if not isinstance(v, str):
            bad(where, "must be text")
        if len(v) > (limit or lim["text"]):
            bad(where, f"must be at most {limit or lim['text']} characters")
        left["text"] -= len(v)
        if left["text"] < 0:
            bad("document", f"must hold at most {lim['text_total']} characters of text")
        s = clean(v).strip()
        if need and not s:
            bad(where, "must not be empty")
        return s

    def many(v, where, most, least=0):
        if v is None:
            v = []
        if not isinstance(v, list) or not least <= len(v) <= most:
            bad(where, f"must be a list of {least} to {most}")
        return v

    def number(v, where):
        if v is None:
            return None
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or abs(v) > 1e15:
            bad(where, "must be a number")
        return float(v)

    def one_of(v, where, allowed):
        if not isinstance(v, str) or v not in allowed:
            bad(where, f"must be one of {', '.join(allowed)}")
        return v

    def obj(v, where):
        if not isinstance(v, dict):
            bad(where, "must be an object")
        return v

    def texts(v, where, most):
        return [words(x, f"{where} {i}") for i, x in enumerate(many(v, where, most), 1)]

    def status(v, where):
        return None if v in (None, "", "none") else one_of(v, where, STATUS)

    def block(b, where):
        b = obj(b, where)
        t = one_of(b.get("type"), f"{where} type", ("heading", "text", "list", "table", "actions", "chart", "blank_lines"))
        where = f"{where} ({t})"
        out = {"type": t}
        if t == "heading":
            return {**out, "text": words(b.get("text"), f"{where} text", 300, need=True)}
        if t == "list":
            return {**out, "items": texts(b.get("items"), f"{where} item", 100)}
        out["title"] = words(b.get("title"), f"{where} title", 400)
        if t == "text":
            return {**out, "paragraphs": texts(b.get("paragraphs"), f"{where} paragraph", 100)}
        if t == "blank_lines":
            n = b.get("lines")
            if isinstance(n, bool) or not isinstance(n, int) or not 0 <= n <= 40:
                bad(f"{where} lines", "must be a whole number from 0 to 40")
            return {**out, "lines": n, "fields": [words(x, f"{where} field", 80) for x in many(b.get("fields"), f"{where} fields", 6)]}
        if t == "actions":
            cols = [words(x, f"{where} column", 80) for x in many(b.get("columns"), f"{where} columns", 3, 3)]
            rows = [[words(x, f"{where} row {i}") for x in many(r, f"{where} row {i}", 3, 3)] for i, r in enumerate(many(b.get("rows"), f"{where} rows", 60), 1)]
            return {**out, "columns": [{"label": c, "align": "left"} for c in cols], "rows": [[{"text": x, "status": None} for x in r] for r in rows], "note": ""}
        out["note"] = words(b.get("note"), f"{where} note")
        if t == "table":
            cols = [obj(c, f"{where} column {i}") for i, c in enumerate(many(b.get("columns"), f"{where} columns", lim["table_columns"], 1), 1)]
            out["columns"] = [{"label": words(c.get("label"), f"{where} column {i}", 120), "align": one_of(c.get("align") or "left", f"{where} column {i} align", ("left", "right"))} for i, c in enumerate(cols, 1)]
            out["rows"] = []
            for i, r in enumerate(many(b.get("rows"), f"{where} rows", lim["table_rows"]), 1):
                cells = [obj(x, f"{where} row {i}") for x in many(r, f"{where} row {i}", len(cols), len(cols))]
                out["rows"].append([{"text": words(x.get("text"), f"{where} row {i}", 600), "status": status(x.get("status"), f"{where} row {i} status")} for x in cells])
            return out
        out["about"] = words(b.get("about"), f"{where} about", 400)
        out["chart"] = one_of(b.get("chart"), f"{where} chart", ("bar", "column", "line"))
        out["unit"] = one_of(b.get("unit"), f"{where} unit", ("percent", "count"))
        out["target"], out["target_label"] = number(b.get("target"), f"{where} target"), words(b.get("target_label"), f"{where} target_label", 80)
        out["rows"] = []
        for i, r in enumerate(many(b.get("rows"), f"{where} rows", lim["chart_rows"], 1), 1):
            at = f"{where} row {i}"; r = obj(r, at)
            x = {"name": words(r.get("name"), f"{at} name", 120), "value": number(r.get("value"), f"{at} value"), "shown": words(r.get("shown"), f"{at} shown", 40), "status": status(r.get("status"), f"{at} status"), "status_word": words(r.get("status_word"), f"{at} status_word", 40)}
            if x["value"] is not None and not x["shown"]:
                bad(at, "needs `shown`, the figure as it should be printed")
            if x["status"] and not x["status_word"]:
                bad(at, "has a status without its word")
            out["rows"].append(x)
        if all(r["value"] is None for r in out["rows"]):
            bad(where, "has no values")
        return out

    d = obj(doc, "document")
    if d.get("version") != 1 or isinstance(d.get("version"), bool):
        bad("version", "must be 1")
    out = {"lang": one_of(d.get("lang"), "lang", ("en", "fr")), "title": words(d.get("title"), "title", 300, need=True), **{k: words(d.get(k), k, 600) for k in ("subtitle", "kind", "origin")},
           "header": [x for x in (words(h, "header", 200) for h in many(d.get("header"), "header", 10, 1)) if x], "legend": words(d.get("legend"), "legend", 1000)}
    if not out["header"]:
        bad("header", "must say what the file is: at least one line")
    # For partners only from made-up data, and the header has to say so: real data is labelled as anonymised there, and in doubt it is refused.
    partner = role == "partner" or bool(re.search(r"(?i)partner|partenaire", " ".join([out["title"] or "", out["subtitle"] or "", out["kind"] or "", *out["header"]])))
    if partner:
        policy.must_be_open()
    if partner and not any(re.search(policy.config()["made_up_line"], h) for h in out["header"]):
        raise Denied(403, policy.NO_PARTNER_VERSION)
    sw = obj({} if d.get("status_words") is None else d["status_words"], "status_words")
    out["status_words"] = {k: words(sw.get(k), f"status_words {k}", 40) for k in STATUS}
    out["blocks"] = [block(b, f"block {i}") for i, b in enumerate(many(d.get("blocks"), "blocks", lim["blocks"], 1), 1)]
    if sum(b["type"] == "chart" for b in out["blocks"]) > lim["charts"]:
        bad("blocks", f"must hold at most {lim['charts']} charts")
    if sum(len(b["rows"]) for b in out["blocks"] if b["type"] == "table") > lim["table_rows_total"]:
        bad("blocks", f"must hold at most {lim['table_rows_total']} table rows in all")
    if partner:  # what a partner file stores is what it prints: the chart holds the figure as written, not the full one
        for b in out["blocks"]:
            for r in b["rows"] if b["type"] == "chart" else ():
                r["value"] = as_shown(r["value"], r["shown"], b["unit"])
    m = obj({} if d.get("method") is None else d["method"], "method")
    ms = [obj(x, f"method measure {i}") for i, x in enumerate(many(m.get("measures"), "method measures", 200), 1)]
    heads = [words(x, "method measures_columns", 80) for x in many(m.get("measures_columns"), "method measures_columns", 2, 2 if ms else 0)]
    out["method"] = {"title": words(m.get("title"), "method title", 300), "paragraphs": texts(m.get("paragraphs"), "method paragraph", 60), "warning": words(m.get("warning"), "method warning"), "heads": heads,
                     "measures": [[words(x.get("label"), "method measure", 300), words(x.get("formula"), "method formula", 1000)] for x in ms]}
    return out

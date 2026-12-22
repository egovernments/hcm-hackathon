"""The same document for Word. This module only says what stands in it: the export service (8514) draws the file, so there is one
maker of Word files in this project. Sentences, figures and check marks are the ones in the PDF, from the same draft."""
import json, urllib.error, urllib.request, os
from pathlib import Path

from .layout import finished
from .phrases import book_of, label
from .words import refs

KEY = Path(os.environ.get("WRITER_EXPORT_KEY_FILE", Path(__file__).resolve().parent.parent / "state/keys/export.key"))   # shows 8514 that a finished document comes from here
EXPORT = os.environ.get("WRITER_EXPORT", os.environ.get("EXPORT_URL", "http://127.0.0.1:8514"))


class NotYet(Exception):
    """The export service could not make this file. The message is for the person who asked."""


def formulas(d, book, lang):
    """Every measure the document shows, once, with how it is counted."""
    ids = []
    for b in d.blocks:
        for s in [b.title, *b.sentences, *[v for it in b.items for v in it.values()]]:
            t = s and (s.get("text") if isinstance(s, dict) else getattr(s, "text", None))
            ids += refs(t) if t else []
        ids += [r.get("fact") for r in (b.chart or {}).get("rows", [])] + [c.get("fact") for r in (b.table or {}).get("rows", []) for c in r["cells"]]
    seen = {}
    for i in ids:
        f = book.facts.get(i or "")
        if f and f.formula:
            seen.setdefault(label(f.label, lang), f.formula)
    return [] if lang == "fr" else [{"label": k, "formula": v} for k, v in seen.items()]       # the approved formulas exist in English only


def gaps(rows):
    """Between two cycles a line stops: an empty row, so that no slope joins the last day of one to the first day of the next."""
    for i, r in enumerate(rows):
        if i and r.get("run") != rows[i - 1].get("run"):
            yield {"name": "", "value": None, "shown": ""}
        yield r


def document(brief, book, d, *, checked=None, approved=None, version=1):
    """{title, header, blocks, method}: plain strings in reading order. Nothing in it is markup."""
    doc = finished(brief, book, d, approved=approved, version=version, checked=checked)
    U, lang, blocks, method = doc["ui"], doc["lang"], [], []
    said = lambda b: [s["text"] for s in b["sentences"]]
    for b in doc["blocks"]:
        name = (b["title"] or {}).get("text") or b["note"]
        if b["kind"] == "method":
            method += said(b)
        elif b["kind"] == "heading":
            blocks.append({"type": "heading", "id": b["id"], "text": b["note"]})
        elif b["kind"] == "chart":
            c = b["chart"]
            blocks.append({"type": "chart", "id": b["id"], "title": name, "about": b["note"], "chart": {"rank": "bar", "bars": "bar", "cols": "column", "line": "line"}[c["type"]], "unit": "count" if c["type"] == "bars" else "percent",
                           "target": c.get("target"), "target_label": c.get("target_label"), "note": b.get("source_note") or "",
                           "rows": [{"name": r["name"], "value": r["value"], "shown": r["shown"], **({"status": r["status"], "status_word": U[r["status"]]} if r.get("status") in U else {})} for r in gaps(c["rows"])]})
        elif b["kind"] == "table":
            t = b["table"]
            blocks.append({"type": "table", "id": b["id"], "title": name, "note": " ".join([*said(b), b.get("source_note") or ""]).strip(), "columns": [{"label": c["label"], "align": "right" if c.get("num") else "left"} for c in t["columns"]],
                           "rows": [[{"text": x["text"], **({"status": x["status"]} if x.get("status") not in (None, "none") else {})} for x in r["cells"]] for r in t["rows"]]})
        elif b["kind"] == "actions" and b["items"]:
            blocks.append({"type": "actions", "id": b["id"], "title": b["note"], "columns": [U["what"], U["because"], U["whose"]], "rows": [[it["what"]["text"], it["because"]["text"], it["who"]] for it in b["items"]]})
        elif b["kind"] == "notes":
            blocks.append({"type": "blank_lines", "id": b["id"], "title": b["note"], "lines": 6, "fields": [U["signed"], U["date"]]})
        elif b["kind"] == "list":
            blocks.append({"type": "list", "id": b["id"], "items": said(b) + [i["text"] for i in b["items"] if "text" in i]})
        elif said(b):
            blocks.append({"type": "text", "id": b["id"], "title": b["note"], "paragraphs": said(b)})
    # a heading over a part that already carries it, or over nothing, is left out
    out = []
    for i, b in enumerate(blocks):
        after = blocks[i + 1] if i + 1 < len(blocks) else None
        if b["type"] == "heading" and (after is None or after["type"] == "heading" or after.get("title") == b["text"]):
            continue
        out.append(b)
    head = [doc["approved"] or U["draft"], U["synthetic"], doc["version_word"], doc["data_to"], U["native"]]
    return {"version": 1, "lang": lang, "title": doc["title"], "subtitle": doc["subtitle_line"], "kind": U[doc["kind_word"]], "origin": doc["origin"] or getattr(d, "origin", "") or "", "header": [x for x in head if x], "draft": not doc["approved"],
            "legend": U["legend"], "status_words": {k: U[k] for k in ("low", "moderate", "high", "no_target", "low_activity")}, "blocks": out,
            "method": {"title": U["method"], "paragraphs": method, "measures": formulas(d, book, lang), "measures_columns": [U["measure"], U["formula"]], "warning": U["unchecked_after"]}}


def docx(payload, headers, base=None):
    """The file, from the export service. It gets a finished document, so it asks for no figures of its own."""
    key = KEY.read_text().strip() if KEY.exists() else ""
    rq = urllib.request.Request((base or EXPORT) + "/render", json.dumps({"document": payload, "format": "docx"}).encode(), {**headers, **({"X-Writer-Key": key} if key else {}), "Content-Type": "application/json", "User-Agent": "hack-writer"})
    try:
        with urllib.request.urlopen(rq, timeout=60) as r:
            got = r.read(30_000_000)
    except urllib.error.HTTPError as e:
        if e.code in (400, 401, 403, 404, 422):
            raise NotYet("The Word maker can't take a finished document yet. The PDF has the same content.") from None
        raise NotYet("The Word maker is busy or could not make this file. Try again in a minute." if e.code in (429, 503, 504) else "The Word file could not be made. The PDF has the same content.") from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise NotYet("The Word maker did not answer. Try again in a minute.") from None
    if got[:2] != b"PK":
        raise NotYet("The Word maker did not send a Word file.")
    return got

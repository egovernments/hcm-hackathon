"""Step 7: lay out. The design files draw; everything they draw is a finished string or a value from the facts."""
import json
import re
from functools import lru_cache
from pathlib import Path

import typst

from .phrases import book_of
from .types import Brief, Draft, FactBook
from .words import clean, day_words, fill, show

ROOT = Path(__file__).resolve().parent.parent
TUNE = {"scale": 1.0, "chart": 1.0, "lines": 3, "contents": False, "breaks": []}


@lru_cache(1)
def fonts():
    return typst.Fonts(include_system_fonts=False, font_paths=[str(ROOT / "fonts"), str(ROOT.parent.parent / "services/export/fonts")])


KEEP = re.compile(r"(?<=\d) (?=to \d\b)|(?<=\d to) (?=\d)|\b(Cycle|Day|Jour|cycle|day) (?=\d)|(?<=\d) (?=(?:January|February|March|April|May|June|July|August|September|October|November|December|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|points)\b)")


def tie(t):
    """"Cycle 3" and "27 August" stay on one line."""
    return KEEP.sub(lambda m: (m[1] or "") + "\u00a0", t)


def finished(brief: Brief, book: FactBook, d: Draft, *, tune=None, approved=None, origin="", version=1, checked=None):
    """The draft with every reference replaced by its figure: what the design files get."""
    lang, U = d.language, dict(book_of(d.language)["ui"])
    if any(r.get("status") == "low_activity" for b in d.blocks if b.chart for r in b.chart["rows"]):
        U["legend"] += " " + U["legend_low"]
    own = lambda t, on: f"{t} ({U['not_checked']})" if on else t           # a person's own words that no check could confirm
    sent = lambda s: {"id": s.id, "kind": s.kind, "text": own(tie(fill(s.text, book, lang)), s.not_checked), "finding": s.finding}
    blocks = []
    for b in d.blocks:
        x = b.model_dump(exclude={"plan"})
        x["title"] = sent(b.title) if b.title else None
        x["sentences"] = [sent(s) for s in b.sentences]
        if b.table:
            x["table"] = {**b.table, "columns": [{**c, "label": tie(c["label"])} for c in b.table["columns"]]}
        x["items"] = [{k: ({"id": v["id"], "text": own(tie(fill(v["text"], book, lang)), v.get("not_checked"))} if isinstance(v, dict) else v) for k, v in it.items()} for it in b.items]
        blocks.append(x)
    if checked and checked.get("all_again"):
        n = lambda x: f"{x:,}".replace(",", "\u202f" if lang == "fr" else ",")
        # nothing about sentences: how many a checker confirmed is for the person who approves, on the page
        line = {"id": "note-checked", "kind": "note", "text": U["checked"].format(m=n(checked["asked_again"])), "finding": None}
        next((b for b in blocks if b["kind"] == "method"), {"sentences": []})["sentences"].append(line)
    who = approved and U["approved"].format(who=approved["by"], when=day_words(approved["at"], lang))
    from .words import period_words
    return {"title": own(tie(fill(d.title.text, book, lang)), d.title.not_checked), "subtitle_line": ", ".join(x for x in (d.subtitle, clean(brief.area) if brief.area else "") if x) + (f" ({period_words(book.period, lang)})" if len(book.period) == 2 else ""),
            "lang": lang, "full": "100\u202f%" if lang == "fr" else "100%", "colon": "\u00a0:" if lang == "fr" else ":", "design": d.design, "kind_word": {"campaign-review": "campaign_review", "dashboard": "dashboard"}.get(d.design, d.design.replace("-", "_")), "ui": U, "blocks": blocks,
            "tune": {**TUNE, **(tune or {})}, "approved": who or "", "version_word": U["partner" if brief.audience == "partner" else "internal"], "data_to": U["data_to"].format(day=day_words(book.data_up_to, lang)) if book.data_up_to else "", "origin": origin or d.origin}


def compile_pdf(doc: dict) -> tuple[bytes, list[dict]]:
    """PDF bytes, and the marks that say which part stands where."""
    f = ROOT / "designs" / f"{doc['design']}.typ"
    c = typst.Compiler(str(f), root=str(ROOT), font_paths=fonts(), sys_inputs={"doc": json.dumps(doc)})
    pdf = c.compile(format="pdf")
    marks = [m["value"] for m in json.loads(c.query("<mark>"))]
    return pdf, marks

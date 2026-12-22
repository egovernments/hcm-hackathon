"""The ten checks of docs/product/GOOD-REPORT.md, by rules. Checks 2 to 6 are arithmetic, so no model is ever asked. What a rule
can't see (is this the point that matters most? does it read well?) is listed, not guessed."""
import re

from .checkers import lexicon as L
from .checkers.run import sentences_of
from .types import Draft
from .words import REF, fill, refs

WORDS = {"minister-brief": 330, "district-action": 420, "campaign-review": 1100, "dashboard": 900}
PAGES = {"minister-brief": (1, 1), "district-action": (1, 2), "campaign-review": (2, 4), "dashboard": (1, 5)}
VERB = re.compile(r"\b(reached|fell|rose|is the lowest|range|had|has|was|were|stayed|lost|recorded|refused|synced|a atteint|a reculé|a progressé|plus faible|vont de|est|soit|compte)\b|\{\{fact:", re.I)
NOT_JUDGED = ["whether the most important thing comes first", "whether it reads well", "whether the action is wise"]


def score(brief, book, findings, d: Draft, report, layout):
    """{total, stop, checks: [{n, name, points, why}], not_judged}"""
    fails = [f for f in (report or {}).get("failures", []) if f["severity"] == "fail"]
    has = lambda *k: [f for f in fails if any(f["check"].startswith(x) for x in k)]
    sents = [s for s in sentences_of(d)]
    claims = [s for s in sents if s.kind == "claim"]
    out, lang = [], d.language
    add = lambda n, name, p, why="": out.append({"n": n, "name": name, "points": p, "why": why})
    stopped = any(p.blocks for p in book.problems)
    empty = stopped or not claims
    first = next((s for b in d.blocks if b.kind == "text" for s in b.sentences if s.kind == "claim"), None)
    f1 = [book.facts[i] for i in refs(first.text) if i in book.facts] if first else []
    no_target = any(p.kind == "no_target" for p in book.problems) or any(f.kind == "none_given" for f in findings)
    parts = [any(f.unit == "count" for f in f1), bool(refs(first.text, "name")) if first else False, any(f.unit == "percent" for f in f1) or no_target]
    add(1, "Answer first", 2 if all(parts) else 1 if any(parts) else 0, "" if all(parts) else "The first sentence lacks a result, a name or a target." if not empty else "There is no result to give.")
    vague = [s for s in claims if any(book.facts[i].unit == "percent" and "target" in book.facts[i].measure for i in refs(s.text) if i in book.facts) and not re.search(r"target|plan|cible|prévu", REF.sub(" ", s.text), re.I)]
    add(2, "Target named", 0 if has("2 which target") else 1 if vague else 2, "; ".join(fill(s.text, book, lang) for s in vague[:2]))
    x = has("1 target", "4 traceable", "6 ", "7 ", "8 ", "10 ", "14 ", "needs a fact", "no opinions", "second reader")
    add(3, "Words match numbers", 0 if x else 2, x[0]["why"] if x else "")
    legend = not any(b.chart and b.chart["type"] == "rank" for b in d.blocks) or not any(p["check"] == "legend" for p in layout["problems"])
    b = has("11 bands")
    add(4, "Status right", 0 if b else 2 if legend else 1, b[0]["why"] if b else "")
    o = has("5 one value", "data")
    add(5, "One number, one value", 2 if not o or stopped else 0, "Two values were found in the data, so the report stopped and says so." if stopped and o else o[0]["why"] if o else "")
    t = has("recomputed", "traceable") + [p for p in layout["problems"] if p["check"] == "stray number"]
    add(6, "Traceable", 0 if t else 2, t[0]["why"] if t else "")
    charts = [b for b in d.blocks if b.kind == "chart"]
    msg = [b for b in charts if b.title and VERB.search(b.title.text)]
    add(7, "One message per chart", 2 if len(msg) == len(charts) else 1 if msg else 0, "" if len(msg) == len(charts) else f"{len(charts) - len(msg)} of {len(charts)} chart headings are topics: no rule found anything in them.")
    acts = [it for b in d.blocks if b.kind == "actions" for it in b.items]
    need = [f for f in findings if f.action and not f.dropped and f.action != "sync_first"]
    whole = [it for it in acts if it.get("who") and it.get("because") and (refs(it["what"]["text"], "name") or refs(it["because"]["text"], "name"))]
    add(8, "What to do next", 2 if (acts and len(whole) == len(acts)) or not need else 1 if acts else 0, "" if len(whole) == len(acts) else f"{len(acts) - len(whole)} of {len(acts)} actions name no place or period.")
    partner = brief.audience == "partner"
    known = {f.id for f in findings if f.id in ("sync", "quality")} if not partner else set()
    said = {s.finding for s in sents} & {"sync", "quality"}
    add(9, "Gaps are shown", 2 if not known or said else 1 if stopped else 0, "" if said or not known else "Phones that had not synced are not mentioned.")
    words = sum(len(fill(s.text, book, lang).split()) for s in sents)
    lo, hi = PAGES[d.design]
    n, w = layout["pages"], WORDS[d.design]
    add(10, "Right length", 2 if lo <= n <= hi and words <= w else 2 if stopped or n < lo and words < w else 1 if n <= hi * 1.5 and words <= w * 1.5 else 0, f"{n} pages, {words} words of text.")
    # Reading faults: the ten checks can all pass while a page reads wrongly. Each costs 2, and one is enough to keep a document from being "ready to send".
    faults = [f for f in (report or {}).get("failures", []) if f["check"].startswith("15 ")] + [p for p in layout["problems"] if p["check"] in ("empty page", "crowded", "lone heading", "table split", "overlap", "cut off")]
    if d.design in ("minister-brief", "district-action") and layout.get("fill") and sum(layout["fill"]) / len(layout["fill"]) < 0.45:
        faults.append({"check": "15 sense: page", "why": f"Only {sum(layout['fill']) / len(layout['fill']):.0%} of the paper is used."})
    total = sum(c["points"] for c in out)
    if faults:
        total = max(0, min(15, total - 2 * len(faults)))
    stop = [c["name"] for c in out if c["n"] in (3, 5, 6) and c["points"] == 0] + (["Partner limits"] if has("partner") else []) + (["A cause nobody recorded"] if has("13 ") else [])
    return {"total": total, "of": 20, "stop": stop, "faults": [f["why"] for f in faults], "checks": out, "not_judged": NOT_JUDGED, "words": words}

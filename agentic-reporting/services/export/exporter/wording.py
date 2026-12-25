"""Texts a person rewrote on the page, with live figures inside them.

A figure in a text is stored as a reference to a part's own figure, {{part|key}}, never as a number. It is filled in here, for every format at
once, from the rows this reader gets and after the rules for areas and small numbers. "*" stands for the whole report (its summary line).
`said` on the report replaces the summary line, `said` on a part the finding under its heading. Whatever can't be filled in for a reader gives
way to the sentence this service writes itself: never a gap, a zero or somebody else's figure. Partner versions use neither references nor `said`.
A report without any of this passes through untouched."""
import re

from .fmt import at, cell, one_line
from .main import main

REF = re.compile(r"\{\{([^{}|]{1,60})\|([a-z][a-z_.]{0,40})\}\}")
FIELDS = ("note", "text")
SAID = 400  # characters of a rewritten sentence
KEYS = {
    "value": "The figure", "high.name": "Name of the highest", "high.value": "Highest figure", "low.name": "Name of the lowest", "low.value": "Lowest figure",
    "total": "Total", "count": "How many are shown", "behind": "How many are Low", "few": "How many have low activity", "peak.value": "Highest figure over time", "peak.time": "When it was highest",
    "last.value": "Latest figure", "last.time": "Latest date", "part.name": "Largest group", "part.share": "Its share",
}
WHOLE = {"scope": "Campaign, place and dates", "share": "Share of the target", "status": "Status", "done": "Done so far", "target": "Target", "short": "Still missing", "first": "The report's first figure"}


def refs_in(text):
    return REF.findall(text) if isinstance(text, str) else []


def before(spec, partner, bad):
    """Checks every reference, and takes out what a partner version may not hold. The same object comes back when there is nothing to do."""
    parts = [s for s in spec["sections"] if isinstance(s, dict)]
    mine = lambda o: "said" in o or any(refs_in(o.get(f)) for f in FIELDS)
    for o, name in [(spec, "The report"), *((s, f"“{one_line(s.get('title'), 80)}”") for s in parts)]:
        if any(refs_in(o.get(f)) for f in ("title", "subtitle")):
            raise bad(f"{name}: a title can't hold a live figure")
    if not mine(spec) and not any(mine(s) for s in parts):
        return spec
    known = {str(s.get("id")) for s in parts}
    for o, name in [(spec, "The summary"), *((s, f"“{one_line(s.get('title'), 80)}”") for s in parts)]:
        if not isinstance(o.get("said", ""), str) or len(o.get("said", "")) > SAID:
            raise bad(f"{name}: a sentence must be text of at most {SAID} characters")
        for f in ("said", *FIELDS):
            for part, key in refs_in(o.get(f)):
                if key not in (WHOLE if part == "*" else KEYS) or part != "*" and part not in known:
                    raise bad(f"{name}: this text uses a figure that isn't in the report")
    if not partner:
        return spec
    def bare(o):
        return {k: "" if k in FIELDS and refs_in(v) else v for k, v in o.items() if k != "said"}
    return {**bare(spec), "sections": [bare(s) if isinstance(s, dict) else s for s in spec["sections"]]}


def wanted(spec):
    return bool(spec.get("texts")) or "said" in spec or any("said" in s or any(refs_in(s.get(f)) for f in FIELDS) for s in spec["sections"] if isinstance(s, dict))


# ---- the figures of one part

def found(sec, w, takeaway, reworded):
    sec["takeaway"] = takeaway
    if reworded:
        sec["figures"] = figures(sec, w)


def figures(sec, w):
    """{key: words} of one part for this reader, in the words its table has. Read before the table is tidied, from the same rows as the finding."""
    from . import model
    q, rows, cols, out = sec["query"], sec["rows"], sec["columns"], {}
    k = q.get("kind")
    if not rows:
        return out
    if sec.get("band"):
        some = model.low_count(sec, w)
        if some:
            n, total = some
            out["behind"] = f"{n:,} of {total:,} {model.plural(cols[0]['label']) if total != 1 else model.low(cols[0]['label'])} {'is' if n == 1 else 'are'}"
        out["few"] = model.few_words(sec).removeprefix(", and ")
    real = lambda x: isinstance(x, (int, float)) and not isinstance(x, bool)
    if k == "points":
        if sec.get("pin"):
            ends(out, [r for r in rows if real(r[1])], cols, 1, not all(real(r[1]) for r in rows), True, True, model)
        else:
            out["count"] = f"{len(rows):,}"
        return used(out)
    vi = next((i for i, c in enumerate(cols) if c["key"] == q.get("measure")), None)
    if vi is None or k == "rows":
        return used(out)
    c = cols[vi]
    if k == "value":
        out["value"] = cell(rows[0][vi], c)
        return used(out)
    grid = sec.get("grid")
    if grid:
        if any(isinstance(x, str) for r in grid["rows"] for x in r[1:]) or w.measures.get(q["measure"], {}).get("nature") != "adds" or c.get("computed"):
            return used(out)
        per = [(r, sum(x or 0 for x in r[1:])) for r in grid["rows"]]
        every = sum(v for _, v in per)
        g, v = max(per, key=lambda x: x[1])
        if every:
            sums = [sum(r[i] or 0 for r in grid["rows"]) for i in range(1, len(grid["columns"]))]
            i = max(range(len(sums)), key=sums.__getitem__)
            out.update({"high.name": cell(g[0], cols[0]), "high.value": model.number(v, c["format"])})
            if sec.get("whole"):
                out.update({"total": model.number(every), "part.name": grid["columns"][i + 1]["label"], "part.share": model.number(sums[i] / every, "percent")})
        return used(out)
    pts = [r for r in rows if real(r[vi])]
    held = any(isinstance(r[vi], str) for r in rows)  # with withheld figures, "highest" may not be true
    if not pts:
        return used(out)
    if k == "series":
        g = cols[0].get("grain", "day")
        when = lambda r: at(r[0], g)
        out.update({"last.value": cell(pts[-1][vi], c), "last.time": when(pts[-1])})
        if (m := re.search(r" by ((?:the end of the week of )?\d.*)$", sec.get("takeaway") or "")) and c.get("computed"):
            out["last.time"] = m[1]  # a running total is said "by" a day
        if not held:
            top = max(pts, key=lambda r: r[vi])
            out.update({"peak.value": cell(top[vi], c), "peak.time": when(top)})
        return used(out)
    asc = q.get("sort") == "asc" and q.get("sortBy") != "group"
    ends(out, pts, cols, vi, held, sec.get("whole") or asc, sec.get("whole") or not asc and q.get("sortBy") != "group", model)
    if sec.get("whole") and not held and w.measures.get(q["measure"], {}).get("nature") == "adds" and not c.get("computed"):
        out["total"] = cell(sum(r[vi] for r in pts), c)
    return used(out)


def ends(out, pts, cols, vi, held, low, high, model):
    """The lowest and the highest, unless something withheld could be lower or higher, or the list stops before it."""
    if not pts or held:
        return
    for name, ok, best in (("low", low, min), ("high", high, max)):
        if ok:
            v = best(r[vi] for r in pts)
            tied = [cell(r[0], cols[0]) for r in pts if r[vi] == v]
            out[f"{name}.name"] = " and ".join(tied) if len(tied) < 3 else f"{len(tied)} {model.plural(cols[0]['label'])}"
            out[f"{name}.value"] = cell(v, cols[vi])


def used(out):
    return {k: one_line(v, 160) for k, v in out.items() if v}


def of_report(doc):
    """The same for the summary line, read from the line itself, so the two can't differ."""
    a = doc.get("answer") or {}
    m = re.fullmatch(r"(.+?): (.+?) ([\d.,]+%) \(([^)]+)\)", a.get("line") or "")
    if not m or not a.get("status"):
        whole = re.fullmatch(r"(.+?): (.+?)(?: (-?[\d,.]+%?))?", a.get("line") or "")
        return used({"scope": whole[1], "first": whole[3]}) if whole and whole[1].startswith(doc["campaign_name"]) else {}
    out = {"scope": m[1], "share": m[3], "status": m[4]}
    d = re.match(r"[^:]+: ([\d,.]+), against .+? of ([\d,.]+)\. (?:([\d,.]+) short\.)?", a.get("detail") or "")
    if d:
        out.update(done=d[1], target=d[2], **({"short": d[3]} if d[3] else {}))
    return out


# ---- filling in

def fill(text, have, strict):
    """Once only: what is filled in is never read again. strict: None unless every figure is a real one for this reader."""
    missing = []

    def one(m):
        v = have.get(m[1], {}).get(m[2])
        if v is None or strict and re.match(r"(?i)no records|under \d|too few|not shown|–$", v):
            missing.append(m[0])
        return v or ""
    out = REF.sub(one, text)
    return None if missing else out


def whole_sentences(text, have):
    """A note or a text without the sentences whose figure this reader doesn't get."""
    lines = []
    for line in text.split("\n"):
        kept = [x for x in (fill(s, have, False) for s in re.findall(r".+?(?:[.!?](?=\s|$)|$)\s*", line)) if x is not None]
        if kept or not line.strip():
            lines.append("".join(kept).rstrip())
    return "\n".join(lines).strip()


def sentence(text):
    return one_line(text, 2000).rstrip(".!? ")


def after(doc, spec, reworded=True):
    """Puts the rewritten texts into the finished document, and lists what can be changed when that was asked for."""
    if not reworded:
        return doc
    have = {s["id"]: s.pop("figures", None) or {} for s in doc["sections"]}
    have["*"] = of_report(doc)
    given = {str(s.get("id")): s for s in spec["sections"]}
    a, own = doc.get("answer"), {}
    computed = {"said": a["line"]} if a and a["line"] and not a["line"].endswith(": no records") and not doc.get("mixed") else {}
    computed.update({f"{s['id']}.said": s["takeaway"] for s in doc["sections"] if s.get("takeaway") and s["status"] == "ok" and not s.get("supplied")})
    for s in doc["sections"]:
        for f in FIELDS:
            if refs_in(s.get(f)):
                s[f] = whole_sentences(s[f], have)
        new = sentence(fill(given.get(s["id"], {}).get("said") or "", have, True) or "")
        if new and f"{s['id']}.said" in computed:
            s["takeaway"], own[f"{s['id']}.said"] = new, True
    doc["sections"] = [s for s in doc["sections"] if s["status"] != "text" or s.get("heading") or s["text"]] or doc["sections"][:1]
    new = sentence(fill(spec.get("said") or "", have, True) or "")
    if new and "said" in computed:
        # The computed line stays right below, so a wrong sentence is seen next to the right figure.
        doc["answer"] = {**a, "line": new, "detail": " ".join(x for x in (a["line"] + ".", a["detail"]) if x)}
        own["said"] = True
    doc["reworded"] = sorted(own)
    if spec.get("texts"):
        doc["texts"] = {"computed": {k: as_refs(v, k, have) for k, v in computed.items()}, "rewritten": doc["reworded"],
                        "figures": [{"part": p, "title": "The whole report" if p == "*" else next(s["title"] for s in doc["sections"] if s["id"] == p),
                                     "items": [{"key": k, "label": (WHOLE if p == "*" else KEYS)[k], "shown": v} for k, v in f.items()]} for p, f in have.items() if f and (p == "*" or any(s["id"] == p for s in doc["sections"]))]}
    return doc


def words(doc, spec):
    """The texts of this report as this reader gets them, for a page that draws the rest itself. Only those that hold a figure or were rewritten;
    null: the page writes its own sentence."""
    out = {"said": doc["answer"]["line"] if "said" in doc.get("reworded", []) else None, "parts": {}, "main": main(doc, spec)}
    shown = {s["id"]: s for s in doc["sections"]}
    for o in spec["sections"]:
        i = str(o.get("id"))
        s, x = shown.get(i, {}), {}
        if "said" in o:
            x["said"] = s.get("takeaway") if f"{i}.said" in doc.get("reworded", []) else None
        x.update({f: s.get(f, "") for f in FIELDS if refs_in(o.get(f))})
        if x:
            out["parts"][i] = x
    return out


def as_refs(line, where, have):
    """The computed sentence with its figures as references: what someone starts from when they rewrite it."""
    parts = ["*", *(p for p in have if p != "*")] if where == "said" else [where.removesuffix(".said")]
    if where == "said" and "share" not in have["*"]:  # the summary is a part's own sentence or first figure
        parts = ["*"] + [p for p in parts if p != "*" and any(re.search(rf"(?<![\w.,]){re.escape(v)}(?![\w%])", line) for k, v in have[p].items() if k.endswith("value"))][:1]
    found = sorted(((v, p, k) for p in parts for k, v in have[p].items()), key=lambda x: -len(x[0]))
    slots = []
    for v, p, k in found:
        m = re.search(rf"(?<![\w.,]){re.escape(v)}(?![\w%]|[.,]\d)", line)
        if m:
            slots.append("{{" + p + "|" + k + "}}")
            line = line[:m.start()] + chr(0xE000 + len(slots) - 1) + line[m.end():]
    return "".join(slots[ord(c) - 0xE000] if 0 <= ord(c) - 0xE000 < len(slots) else c for c in line)


# ---- where each text stands on the page

def printed(doc):
    """[(field, the words as the PDF prints them)], in the order of the page."""
    from .fmt import rich
    out = [("title", doc["title"]), ("subtitle", doc["subtitle"])]
    if (doc.get("answer") or {}).get("line"):
        out.append(("said", doc["answer"]["line"] + "."))
    for s in doc["sections"]:
        i = s["id"]
        out += [(f"{i}.title", s["title"]), *([(f"{i}.said", s["takeaway"] + ".")] if s.get("takeaway") else []), (f"{i}.note", s["note"])]
        out += [(f"{i}.text", "".join(t for t, _ in bits)) for _, bits in rich(s["text"])]
    return [(k, squeeze(t)) for k, t in out if squeeze(t)]


def squeeze(t):
    return re.sub(r"\s+", "", str(t or ""))


def recorded(render, doc):
    """Draws the PDF as always and notes where each text landed: ((bytes, ext), [{at, page, x, y, w, h}] as shares of the page). Runs in the process of
    this one file, so the noting ends with it. The drawing code and the file are the same as without it."""
    from reportlab.platypus import Paragraph
    from . import pdf
    want, seen = printed(doc), {}
    draw, tile = Paragraph.drawOn, pdf.tile

    def note(canv, field, x, y, w, h):
        x, y = canv.absolutePosition(x, y)
        pw, ph = canv._pagesize
        seen.setdefault(id(canv), (canv, []))[1].append({"at": field, "page": canv.getPageNumber(), "x": round(x / pw, 4), "y": round(1 - (y + h) / ph, 4), "w": round(w / pw, 4), "h": round(h / ph, 4)})

    def on(self, canv, x, y, _sW=0):
        text = squeeze("".join(f.text for f in self.frags if getattr(f, "text", None)))
        have = seen.get(id(canv), (0, []))[1]
        for field, words in want if len(text) > 1 else []:
            sec, _, f = field.rpartition(".")
            title = next((squeeze(s["title"]) for s in doc["sections"] if s["id"] == sec), "") if f in ("title", "note") else ""
            same = text == words or f == "title" and re.fullmatch(r"\d+\." + re.escape(words), text) or f == "note" and text == title + ":" + words
            if same and not any(o["at"] == field for o in have) or f in ("text", "note") and len(text) > 12 and text != words and text in words:
                note(canv, field, x, y, self.width, self.height)
                break
        return draw(self, canv, x, y, _sW)

    def on_tile(c, x, y, w, h, s, scale=1.0):
        note(c, f"{s['id']}.title", x + 6, y + h - 26, w - 12, 22)
        return tile(c, x, y, w, h, s, scale)
    Paragraph.drawOn, pdf.tile = on, on_tile
    try:
        body, ext = render(doc)
    finally:
        Paragraph.drawOn, pdf.tile = draw, tile
    for canv, places in seen.values():  # a report is drawn several times until its page numbers fit: only the drawing that became the file counts
        out = getattr(canv, "_filename", None)
        if hasattr(out, "getvalue") and out.getvalue() == body:
            return (body, ext), places
    return (body, ext), []

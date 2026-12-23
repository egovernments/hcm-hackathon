"""Print-quality A4 PDF."""
import io
from xml.sax.saxutils import escape

from reportlab.lib.colors import HexColor, white
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (BaseDocTemplate, CondPageBreak, Flowable, Frame, KeepTogether, NextPageTemplate, PageBreak, PageTemplate, Paragraph, Spacer, Table, TableStyle)
from reportlab.platypus.tableofcontents import TableOfContents

from . import charts, columns
from .charts import BLUE, INK, MUTED, NAVY, PALE, TONE, runs, status_tone
from .fmt import cell, number, rich, status_cell
from .model import asked, below, chart_data, chartable, footline, meta, table_of, tone, totals

M = 16 * mm


def P(name, **k):
    base = dict(fontName="NS", fontSize=9, leading=12.5, textColor=HexColor(INK))
    base.update(k)
    return ParagraphStyle(name, **base)


def styles():
    return {"body": P("body", fontSize=9.5, leading=14), "small": P("small", fontSize=8, leading=11, textColor=HexColor(MUTED)),
            "li": P("li", fontSize=9.5, leading=14, leftIndent=11, bulletIndent=1), "h1": P("h1", fontName="NSB", fontSize=13.5, leading=17, textColor=HexColor(NAVY), spaceBefore=4, spaceAfter=3),
            "tab": P("tab", fontName="NSB", fontSize=17, leading=22, textColor=HexColor(NAVY), spaceBefore=6),
            "take": P("take", fontName="NSB", fontSize=9.5, leading=13, textColor=HexColor(INK)),
            "c": P("c", fontSize=8, leading=10), "cr": P("cr", fontSize=8, leading=10, alignment=TA_RIGHT),
            "ch": P("ch", fontName="NSB", fontSize=8, leading=10, textColor=white), "chr": P("chr", fontName="NSB", fontSize=8, leading=10, textColor=white, alignment=TA_RIGHT),
            "b": P("b", fontName="NSB", fontSize=8, leading=10), "br": P("br", fontName="NSB", fontSize=8, leading=10, alignment=TA_RIGHT),
            "sql": P("sql", fontName="DV", fontSize=6.3, leading=8.4, textColor=HexColor(MUTED), wordWrap="CJK")}


def esc(s, font="NS"):
    """User text as paragraph markup: escaped, with a second font where the first has no letter."""
    out = []
    for f, t in runs(str(s), font):
        t = escape(t).replace("\n", "<br/>")
        out.append(t if f == font else f'<font name="{f}">{t}</font>')
    return "".join(out)


class Heading(Paragraph):
    def __init__(self, text, style, plain, key):
        super().__init__(text, style)
        self.plain, self.key = plain, key


class Drawing(Flowable):
    def __init__(self, sec, w):
        super().__init__()
        self.sec, self.width, self.height = sec, w, charts.height(sec, w)

    def wrap(self, *_):
        return self.width, self.height

    def draw(self):
        charts.draw(self.canv, 0, 0, self.width, self.height, self.sec)


class Cover(Flowable):
    """Navy title block, then who, when and what the file covers."""

    def __init__(self, doc, w):
        super().__init__()
        self.doc, self.width = doc, w
        d = doc
        white_p = lambda s, size, f="NS": Paragraph(esc(s, f), P("t", fontName=f, fontSize=size, leading=size * 1.25, textColor=white))
        self.top = [white_p(d["campaign"], 9.5, "NSB"), white_p(d["title"], 22 if len(d["title"]) < 60 else 16, "NSB")]
        if d["subtitle"]:
            self.top.append(white_p(d["subtitle"], 10.5))
        self.top += [white_p(x, 10) for x in d.get("under") or []]
        self.facts = meta(d)[1:]

    def wrap(self, *_):
        w = self.width - 28
        self.hs = [p.wrap(w, 500)[1] for p in self.top]
        self.box = sum(self.hs) + 6 * (len(self.top) - 1) + 30
        cw = self.width / 3
        self.cells = [(Paragraph(f'<font size="7" color="{MUTED}">{esc(k)}</font><br/>{esc(v)}', P("f", fontSize=9, leading=12))) for k, v in self.facts]
        hs = [p.wrap(cw - 14, 300)[1] for p in self.cells]
        self.rh = [max(hs[i:i + 3]) + 12 for i in range(0, len(hs), 3)]
        self.syn = 20 if self.doc["synthetic"] else 0
        self.height = self.box + sum(self.rh) + self.syn + 4
        return self.width, self.height

    def draw(self):
        c, y = self.canv, self.height
        c.setFillColor(HexColor(NAVY)); c.rect(0, y - self.box, self.width, self.box, stroke=0, fill=1)
        c.setFillColor(HexColor("#C84C0E")); c.rect(0, y - self.box, 5, self.box, stroke=0, fill=1)
        yy = y - 15
        for p, h in zip(self.top, self.hs):
            p.drawOn(c, 18, yy - h); yy -= h + 6
        y -= self.box
        if self.syn:
            c.setFillColor(HexColor("#FFF9F0")); c.rect(0, y - self.syn, self.width, self.syn, stroke=0, fill=1)
            charts.text(c, 18, y - self.syn + 6.5, self.doc["synthetic"], 8.5, "NSB", "#9E5F00"); y -= self.syn
        i = 0
        for h in self.rh:
            c.setFillColor(HexColor(PALE)); c.rect(0, y - h, self.width, h, stroke=0, fill=1)
            for k in range(3):
                if i < len(self.cells):
                    p = self.cells[i]; p.drawOn(c, k * self.width / 3 + (18 if k == 0 else 7), y - 6 - p.height); i += 1
            y -= h


class Tiles(Flowable):
    """KPI figures side by side: a number, what it is, and the change where there is one."""

    def __init__(self, secs, w):
        super().__init__()
        self.secs, self.width = secs, w
        self.per = min(4, len(secs)) if len(secs) != 5 else 3
        self.cw = (w - 8 * (self.per - 1)) / self.per
        self.per = max(self.per, 3)
        self.cw = (w - 8 * (self.per - 1)) / self.per
        self.th = 74
        self.height = -(-len(secs) // self.per) * (self.th + 8)

    def wrap(self, *_):
        return self.width, self.height

    def draw(self):
        c = self.canv
        for i, s in enumerate(self.secs):
            x = (i % self.per) * (self.cw + 8)
            y = self.height - (i // self.per + 1) * (self.th + 8) + 8
            tile(c, x, y, self.cw, self.th, s)


def kpi(sec):
    """(value, unit words, change words, tone) of a one-number section."""
    if sec["status"] != "ok":
        return "–", sec["message"], "", None
    r, cols = sec["rows"][0], sec["columns"]
    i = next(i for i, c in enumerate(cols) if c["kind"] == "measure")
    ch = next((j for j, c in enumerate(cols) if c["key"] == "change"), None)
    words, t = "", None
    if ch is not None and isinstance(r[ch], (int, float)):
        v = r[ch]
        words = f"{'▲' if v > 0 else '▼'} {number(abs(v), 'percent')} {'higher' if v > 0 else 'lower'} than {sec.get('before', 'the period before')}" if v else f"= same as {sec.get('before', 'the period before')}"
        if v and sec["good"] in ("up", "down"):
            t = "good" if (v > 0) == (sec["good"] == "up") else "bad"
    return cell(r[i], cols[i]), cols[i]["label"], words, t


def tile(c, x, y, w, h, s, scale=1.0):
    v, label, ch, t = kpi(s)
    c.setFillColor(HexColor("#FAFAFA")); c.setStrokeColor(HexColor("#D6D5D4")); c.setLineWidth(0.6)
    c.roundRect(x, y, w, h, 4, stroke=1, fill=1)
    z = lambda n: n * scale
    lines, line = [], ""
    for word in s["title"].split():
        if charts.width((line + " " + word).strip(), "NS", z(8)) > w - z(18) and line:
            lines.append(line); line = word
        else:
            line = (line + " " + word).strip()
    lines.append(line)
    if len(lines) > 2:
        lines = [lines[0], " ".join(lines[1:])]
    ty = y + h - z(14)
    for l in lines:
        charts.text(c, x + z(9), ty, charts.fit(l, "NS", z(8), w - z(18)), z(8), color=MUTED); ty -= z(10)
    size = z(20) if len(lines) < 2 or h > z(58) else z(17)
    while charts.width(v, "NSB", size) > w - z(18) and size > z(9):
        size -= 1
    charts.text(c, x + z(9), y + z(20 if ch or s["status"] != "ok" else 12), v, size, "NSB", NAVY)
    if ch:
        cs = z(7)
        while charts.width(ch, "NS", cs) > w - z(14) and cs > z(5):
            cs -= .2
        charts.text(c, x + z(9), y + z(8), charts.fit(ch, "NS", cs, w - z(14)), cs, "NS", TONE[t][0] if t else MUTED)
    elif s["status"] != "ok":
        charts.text(c, x + z(9), y + z(8), charts.fit(label, "NSI", z(7), w - z(14)), z(7), "NSI", MUTED)


SIZES = (8, 7, 6.5, 6)


def sizes(sec, w):
    return SIZES if len(table_of(sec)[0]) <= 8 or w > 600 else SIZES[1:]


def needs(sec, z):
    """(least, wished) width of each column in type of this size."""
    cols, rows = table_of(sec)
    pad, ws = 12 if z >= 7 else 8, []
    for i, (c, floor) in enumerate(zip(cols, columns.floors(sec, z))):
        head = max((charts.width(x, "NSB", z) for x in c["label"].split()), default=20)
        full = charts.width(c["label"], "NSB", z)
        body = max((charts.width(cell(r[i], c), "NS", z) for r in rows[:300]), default=10)
        ws.append((max(head, floor, min(body, 60 if c["kind"] == "measure" else 90)) + pad, max(floor, min(full, 130), min(body, 260)) + pad + 2))
    return ws


def tables(sec, w, st):
    """The table, or its parts under each other when it has too many columns for the page."""
    ps = columns.parts(sec, w, SIZES[-1], needs)
    if len(ps) == 1:
        return [side_by_side(sec, table(sec, w, st), w, st)]
    out = []
    for i, p in enumerate(ps, 1):
        out += [Spacer(1, 10)] * (i > 1) + [Paragraph(f"Columns, part {i} of {len(ps)}", st["small"]), Spacer(1, 3), table(p, w, st)]
    return out


def table(sec, w, st):
    cols, rows = table_of(sec)
    z = columns.size_for(sec, w, sizes(sec, w), needs) or SIZES[-1]
    if z < 8:
        st = {k: ParagraphStyle(f"{k}{z}", parent=v, fontSize=z, leading=z + 2) if k in ("c", "cr", "ch", "chr", "b", "br") else v for k, v in st.items()}
    band = None if sec.get("grid") else (sec.get("band") or {}).get("col")
    right = [c["kind"] == "measure" for c in cols]
    data = [[Paragraph(esc(c["label"], "NSB"), st["chr" if r else "ch"]) for c, r in zip(cols, right)]]
    style = [("BACKGROUND", (0, 0), (-1, 0), HexColor(BLUE)), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("VALIGN", (0, 0), (-1, 0), "BOTTOM"),
             ("LINEBELOW", (0, 0), (-1, -1), 0.4, HexColor("#D6D5D4")), ("TOPPADDING", (0, 0), (-1, -1), 3.2), ("BOTTOMPADDING", (0, 0), (-1, -1), 3.6),
             ("LEFTPADDING", (0, 0), (-1, -1), z - 3), ("RIGHTPADDING", (0, 0), (-1, -1), z - 3)]
    ws = needs(sec, z)
    lo, hi = sum(a for a, _ in ws), sum(b for _, b in ws)
    if hi <= w:
        cw = [b for _, b in ws]
        # A narrow table keeps its natural width unless it is close to full.
        if hi > w * 0.7:
            cw = [b * w / hi for b in cw]
    elif lo <= w:
        k = (w - lo) / max(1, hi - lo)
        cw = [a + (b - a) * k for a, b in ws]
    else:
        cw = [a * w / lo for a, _ in ws]
    # Plain strings draw far faster than paragraphs; paragraphs only where text must wrap or change font.
    main = charts.pdfmetrics.getFont("NS").face.charToGlyph
    for ri, r in enumerate(rows, 1):
        line = []
        for i, (v, c) in enumerate(zip(r, cols)):
            t = cell(v, c)
            if i == band:
                line.append(t)
                fg, bg = TONE[status_tone(v)]
                style += [("TEXTCOLOR", (i, ri), (i, ri), HexColor(fg)), ("BACKGROUND", (i, ri), (i, ri), HexColor(bg)), ("FONTNAME", (i, ri), (i, ri), "NSB")]
            elif "\n" in t or charts.width(t, "NS", z) > cw[i] - 10 or any(ord(ch) not in main for ch in t):
                line.append(Paragraph(esc(t), st["cr" if right[i] else "c"]))
            else:
                line.append(t)
        data.append(line)
        if ri % 2 == 0:
            style.append(("BACKGROUND", (0, ri), ((band - 1) if band else -1, ri), HexColor(PALE)))
            if band is not None and band < len(cols) - 1:
                style.append(("BACKGROUND", (band + 1, ri), (-1, ri), HexColor(PALE)))
    tot = columns.total(sec)
    if tot:
        data.append([Paragraph("Total", st["b"])] + [Paragraph(cell(v, c) if v is not None else "", st["br"]) for v, c in zip(tot[1:], cols[1:])])
        style += [("LINEABOVE", (0, -1), (-1, -1), 1, HexColor(NAVY)), ("BACKGROUND", (0, -1), (-1, -1), white)]
    style += [("FONT", (0, 1), (-1, -1), "NS", z, z + 2)] if band is None else [("FONTSIZE", (0, 1), (-1, -1), z), ("LEADING", (0, 1), (-1, -1), z + 2)] + [("FONTNAME", (i, 1), (i, -1), "NS") for i in range(len(cols)) if i != band]
    style += [("ALIGN", (i, 1), (i, -1), "RIGHT") for i, r in enumerate(right) if r] + [("TEXTCOLOR", (i, 1), (i, -1), HexColor(INK)) for i in range(len(cols)) if i != band]
    t = Table(data, colWidths=cw, repeatRows=1, hAlign="LEFT", splitByRow=1)
    t.setStyle(TableStyle(style))
    return t


def side_by_side(sec, t, w, st):
    """A long thin table set in two or three blocks across, to save paper."""
    cols, rows = table_of(sec)
    n = min(3, int((w + 14) // (sum(t._argW) + 14)))
    if n < 2 or not 14 <= len(rows) <= 90 or (sec.get("band")):
        return t
    per = -(-len(rows) // n)
    parts = []
    for i in range(0, len(rows), per):
        part = {**sec, "rows": rows[i:i + per], "columns": cols, "cut": True}
        part.pop("grid", None)
        x = table(part, w, st)
        x._argW = list(t._argW)
        parts.append(x)
    gap = 14
    outer = Table([parts + [""] * (n - len(parts))], colWidths=[sum(t._argW) + gap] * n, hAlign="LEFT")
    outer.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), gap), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    tot = totals(sec)
    if not tot:
        return outer
    words = ", ".join(f"{c['label']} {cell(v, c)}" for c, v in zip(cols, tot) if v is not None)
    return KeepTogether([outer, Spacer(1, 4), Paragraph(f'<b>Total:</b> {esc(words)}', st["body"])])


def wide(sec, w):
    """A page on its side: for many columns, and for numbers that need more room than an upright page has."""
    cols, rows = table_of(sec)
    return len(cols) > 11 or (len(cols) > 9 and len(rows) > 30) or (len(cols) > 3 and not columns.size_for(sec, w, (7,), needs))


def notice(sec, st, w):
    kind = {"empty": ("none", "No data"), "refused": ("warn", "Not available"), "error": ("bad", "Could not be read")}[sec["status"]]
    fg, bg = TONE[kind[0]]
    extra = {"refused": "The data service would not answer this question, so no figure is shown.", "error": "Try the export again in a few minutes.", "empty": ""}[sec["status"]]
    why = esc(("Reason given: " if sec["status"] == "refused" else "") + sec["message"])
    p = Paragraph(f'<font name="NSB" color="{fg}">{kind[1]}.</font> {extra} {why}', st["body"])
    t = Table([[p]], colWidths=[w]); t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), HexColor(bg)), ("LEFTPADDING", (0, 0), (-1, -1), 10), ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 8)]))
    return t


def groups(doc):
    """Sections in order, with neighbouring one-number sections taken together."""
    out = []
    for s in doc["sections"]:
        one = s["show"] == "kpi" and s["query"].get("kind") == "value" and len([c for c in s["columns"] if c["key"] not in ("_n", "previous", "change")]) <= 1
        if one and out and out[-1][0] == "tiles":
            out[-1][1].append(s)
        else:
            out.append(("tiles", [s]) if one else ("section", s))
    return out


class Doc(BaseDocTemplate):
    def __init__(self, buf, doc):
        self.d, self.total = doc, 0
        super().__init__(buf, pagesize=A4, title=doc["title"], author="Campaign reporting (export service)", subject=footline(doc), creator="hack-export")
        W, H = A4
        self.addPageTemplates([PageTemplate("tall", [Frame(M, 17 * mm, W - 2 * M, H - 34 * mm, 0, 0, 0, 0)], onPageEnd=self.furniture, pagesize=A4),
                               PageTemplate("wide", [Frame(M, 17 * mm, H - 2 * M, W - 34 * mm, 0, 0, 0, 0)], onPageEnd=self.furniture, pagesize=landscape(A4))])

    def furniture(self, c, _):
        w, h = c._pagesize
        c.saveState()
        if self.page > 1:
            charts.text(c, M, h - 11 * mm, charts.fit(self.d["title"], "NSB", 8, w * 0.55), 8, "NSB", NAVY)
            if self.d["synthetic"]:
                charts.text(c, w - M, h - 11 * mm, "Synthetic data", 7.5, "NSB", "#9E5F00", "right")
            c.setStrokeColor(HexColor("#D6D5D4")); c.setLineWidth(0.6); c.line(M, h - 13 * mm, w - M, h - 13 * mm)
        num = f"Page {self.page} of {getattr(self, 'pages_before', 0) or self.page}"
        charts.text(c, M, 9 * mm, charts.fit(footline(self.d) + f" · Generated {self.d['generated']}", "NS", 7, w - 2 * M - 70), 7, color=MUTED)
        charts.text(c, w - M, 9 * mm, num, 7, "NSB", MUTED, "right")
        c.restoreState()

    def afterFlowable(self, f):
        if isinstance(f, Heading):
            self.canv.bookmarkPage(f.key)
            self.canv.addOutlineEntry(f.plain, f.key, 0, 0)
            self.notify("TOCEntry", (0, esc(f.plain), self.page, f.key))

    def beforeDocument(self):
        self.pages_before = self.total

    def afterPage(self):
        self.last = self.page
        self.empty = (self.frame._y - self.frame._y1p) / self.frame._height  # how much of this page is left free, 0 to 1

    def _allSatisfied(self):
        ok = super()._allSatisfied() and self.total == self.last
        self.total = self.last
        return ok


def top(doc, st, W):
    """Page one: the answer, then the places to look at first."""
    a = doc.get("answer")
    if not a:
        return []
    out = [Paragraph(esc(a["line"], "NSB") + ".", P("ans", fontName="NSB", fontSize=15, leading=19.5, textColor=HexColor(NAVY)))]
    if a["detail"]:
        out += [Spacer(1, 3), Paragraph(esc(a["detail"]), P("ansd", fontSize=10.5, leading=14.5))]
    if a["places"]:
        out += [Spacer(1, 9), Paragraph(esc(a["title"], "NSB"), P("anst", fontName="NSB", fontSize=11, leading=14)), Spacer(1, 4)]
        rows, style = [], [("LINEBELOW", (0, 0), (-1, -1), 0.5, HexColor("#D6D5D4")), ("LINEABOVE", (0, 0), (-1, 0), 0.5, HexColor("#D6D5D4")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]
        big, plain = P("pl", fontName="NSB", fontSize=10.5, leading=13), P("pt", fontSize=10, leading=13)
        if a["status"]:
            for i, p in enumerate(a["places"]):
                fg, bg = TONE[tone(p["status"])]
                rows.append([Paragraph(esc(f"{i+1}.  {p['name']}", "NSB"), big), Paragraph(esc(p["value"], "NSB"), P("pv", fontName="NSB", fontSize=10.5, leading=13, alignment=TA_RIGHT)),
                             Paragraph(f'<font name="NSB" color="{fg}">{esc(status_cell(p["status"]), "NSB")}</font>', P("ps", fontSize=9.5, leading=13, alignment=TA_CENTER)), Paragraph(esc(p["text"]), plain)])
                style.append(("BACKGROUND", (2, i), (2, i), HexColor(bg)))
            t = Table(rows, colWidths=[W * .38, W * .13, W * .15, W * .34])
        else:
            t = Table([[Paragraph(esc(f"{i+1}.  {p['name']}."), plain)] for i, p in enumerate(a["places"])], colWidths=[W])
        t.setStyle(TableStyle(style)); out.append(t)
    if a["next"]:
        out += [Spacer(1, 6), Paragraph(f'<b>Next:</b> {esc(a["next"])}', P("ansn", fontSize=10, leading=14))]
    return [KeepTogether(out), Spacer(1, 14)]


def story(doc, W, HW, contents=False, tight=0):
    st = styles()
    after = doc.get("parts_first")
    body, n, side = [Cover(doc, W), Spacer(1, 12), *([] if after else top(doc, st, W))], 0, "tall"
    gs = groups(doc)
    first_tiles = gs and gs[0][0] == "tiles"
    toc = None
    if contents:
        t = TableOfContents(dotsMinLevel=0, levelStyles=[P("toc", fontSize=9, leading=15, textColor=HexColor(NAVY))])
        toc = [Paragraph("Contents", st["h1"]), t, Spacer(1, 10)]
        if not first_tiles:
            body += toc; toc = None

    def turn(to):
        nonlocal side
        if side != to:
            side = to
            return [NextPageTemplate(to), PageBreak()]
        return []

    tab = []  # a heading from a dashboard waits for the part under it, so it never stands alone on a page
    for kind, g in gs:
        if kind == "tiles":
            body += turn("tall")
            body += [KeepTogether([*tab, Tiles(g, W)]), Spacer(1, 6)]
            tab = []
            for s in g:
                if s["note"]:
                    body.append(Paragraph(f'<b>{esc(s["title"], "NSB")}:</b> {esc(s["note"])}', st["small"]))
            if toc:
                body += toc; toc = None
            continue
        s = g
        if s.get("heading"):
            tab = [Heading(esc(s["title"], "NSB"), st["tab"], s["title"], f"t{len(body)}"), Spacer(1, 4)]
            continue
        n += 1
        title = f"{n}.  {s['title']}"
        is_wide = s["status"] == "ok" and wide(s, W) and s["show"] != "map"
        body += turn("wide" if is_wide else "tall")
        w = HW if is_wide else W
        head = [*tab, Heading(esc(title, "NSB"), st["h1"], title, f"s{n}")]; tab = []
        if s.get("takeaway") and s["status"] == "ok":
            head.append(Paragraph(esc(s["takeaway"], "NSB") + ".", st["take"]))
        if s["note"]:
            head.append(Paragraph(esc(s["note"]), st["small"]))
        head.append(Spacer(1, 6))
        ck = chartable(s)
        if s["text"]:
            paras = [Paragraph("".join(f'<font name="NSB">{esc(t, "NSB")}</font>' if b else esc(t) for t, b in bits), st["li"] if item else st["body"], bulletText="•" if item else None) for item, bits in rich(s["text"])]
            body += [KeepTogether(head + paras[:1])]
            for t in paras[1:]:
                body += [Spacer(1, 5), t]
            body.append(Spacer(1, 8))
            head = []
        if s["status"] in ("empty", "refused", "error"):
            body += [KeepTogether(head + [notice(s, st, w)]), Spacer(1, 14)]
            continue
        if s["status"] == "text":
            body.append(Spacer(1, 6))
            continue
        if s["show"] == "map" and ck != "map":
            head.insert(-1, Paragraph("This answer has no recorded locations to map, so it is shown as bars.", st["small"]))
        if ck:
            block = head + [Drawing(s, w)]
            d = chart_data(s) if ck != "map" else {"left_out_groups": 0, "left_out_series": 0}
            left = []
            if d["left_out_groups"]:
                left.append(f"The chart shows {len(d['cats'])} of {len(d['cats'])+d['left_out_groups']}; the table below has them all.")
            if d["left_out_series"]:
                left.append(f"{d['left_out_series']} smaller groups are only in the table.")
            if s["message"]:
                left.append(s["message"])
            if left:
                block.append(Paragraph(esc(" ".join(left)), st["small"]))
            body += [KeepTogether(block), Spacer(1, 8)]
            head = []
        cols, rows = table_of(s)
        # A chart with every value printed on it needs no second copy, unless there is more to say.
        plain = [c for c in cols if c["key"] != "_n"]
        need = not ck or (ck != "map" and (len(plain) > 2 or d["left_out_groups"] or (ck == "line" and len(rows) <= 40)))
        if need:
            pre = head + ([Paragraph(esc(s["message"]), st["small"]), Spacer(1, 3)] if s["message"] and not ck else [])
            body.append(CondPageBreak(110))
            body += pre + tables(s, w, st)
        if below(s):
            body += [Spacer(1, 3), Paragraph(esc(below(s)), st["small"])]
        body.append(Spacer(1, 16))
    body += turn("tall")
    if after and doc.get("answer"):
        body += [CondPageBreak(200), Heading("Summary", st["h1"], "Summary", "summary"), Spacer(1, 6), *top(doc, st, W)]
    body += appendix(doc, st, W, tight)
    return body


MOSTLY_EMPTY = 0.6  # of the last page


def appendix(doc, st, W, tight=0):
    """The notes. tight=1 and 2 set them closer, for when their last lines would stand alone on a page."""
    size, lead, gap, pad = ((8.5, 12, 4, 5), (8.5, 11, 2, 3), (8, 10, 1, 2))[tight]
    out = [CondPageBreak((260, 110, 70)[tight]), Heading("How the numbers were worked out", st["h1"], "How the numbers were worked out", "how"),
           Paragraph(f"Every figure was read from {esc(doc['source_words'])}. Nothing was typed in by hand or written by AI.", st["body"]), Spacer(1, 2 * gap)]
    if doc["definitions"]:
        rows = [[Paragraph(x, st["ch"]) for x in ("Measure", "What it means", "How it is worked out")]]
        for d in doc["definitions"]:
            rows.append([Paragraph(esc(d["label"], "NSB"), st["b"]), Paragraph(esc(d["plain"] or "No description yet"), st["c"]), Paragraph(esc(d["formula"] or "Not written down yet"), st["c"])])
        t = Table(rows, colWidths=[W * .26, W * .4, W * .34], repeatRows=1)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), HexColor(BLUE)), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [white, HexColor(PALE)]), ("LINEBELOW", (0, 0), (-1, -1), 0.4, HexColor("#D6D5D4")), ("TOPPADDING", (0, 0), (-1, -1), pad - 1), ("BOTTOMPADDING", (0, 0), (-1, -1), pad)]))
        out += [t, Spacer(1, 2 * pad)]
    for k, v in doc["notes"]:
        out += [Paragraph(f'<b>{esc(k, "NSB")}.</b> {esc(v)}', P("n", fontSize=size, leading=lead, spaceAfter=gap))]
    if asked(doc):
        out += [Spacer(1, gap + 2), Paragraph("What each section asked", P("h2", fontName="NSB", fontSize=10.5, leading=15, textColor=HexColor(NAVY)))]
        for k, v, sql in asked(doc):
            out.append(Paragraph(f'<b>{esc(k, "NSB")}:</b> {esc(v)}', P("q", fontSize=size, leading=lead, spaceAfter=max(1, gap - 1))))
            if sql:
                out.append(Paragraph(esc(sql, "DV"), st["sql"])); out.append(Spacer(1, 5))
    return out


def render(doc):
    charts.fonts()
    W, H = A4
    def draw(contents, tight=0):
        b = io.BytesIO()
        d = Doc(b, doc)
        d.multiBuild(story(doc, W - 2 * M, H - 2 * M, contents, tight), maxPasses=6)
        return d, b
    contents = False
    d, b = draw(contents)
    if d.total >= 6:  # a contents list only helps when there are pages to find
        contents = True
        d, b = draw(contents)
    if d.total > 1 and d.empty > MOSTLY_EMPTY:  # a few last notes alone on a page: set closer, if that saves the page
        for tight in (1, 2):
            d2, b2 = draw(contents, tight)
            if d2.total < d.total:
                b = b2
                break
    return b.getvalue(), "pdf"

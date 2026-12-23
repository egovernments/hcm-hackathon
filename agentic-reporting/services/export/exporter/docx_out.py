"""An editable Word report in the order and look of today's: title lines, overview table, numbered headings, blue table heads."""
import io, re
from datetime import datetime, timezone

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH as AL
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Emu, Pt, RGBColor

from . import charts, columns, native
from .charts import BLUE, MUTED, NAVY, ON_WHITE, PALE, TONE, status_tone
from .fmt import cell, number, rich, status_word
from .model import asked, below, chart_data, chartable, footline, meta, table_of, tone
from .pdf import kpi

RGB = lambda h: RGBColor.from_string(h.lstrip("#"))


def el(tag, **a):
    e = OxmlElement(tag)
    for k, v in a.items():
        e.set(qn("w:" + k), str(v))
    return e


def shade(c, hexv):
    c._tc.get_or_add_tcPr().append(el("w:shd", val="clear", color="auto", fill=hexv.lstrip("#")))


def field(p, code, shown="1", **font):
    for kind, txt in (("begin", None), (None, code), ("separate", None), ("t", shown), ("end", None)):
        r = p.add_run()
        r.font.size = Pt(8); r.font.color.rgb = RGB(MUTED)
        if kind == "t":
            r.text = txt
        elif kind:
            r._r.append(el("w:fldChar", fldCharType=kind))
        else:
            i = OxmlElement("w:instrText"); i.set(qn("xml:space"), "preserve"); i.text = txt; r._r.append(i)


STYLES = {  # name: size, colour, bold, centred, space after, keep with the next paragraph
    "Report Campaign": (13, NAVY, True, True, 0, True), "Report Period": (9, MUTED, False, True, 2, False), "Report Warning": (9.5, "#9E5F00", True, True, 6, False),
    "Report Tab": (17, NAVY, True, False, 4, True), "Report Answer": (15, NAVY, True, False, 3, True), "Report Finding": (10.5, None, True, False, 3, True), "Report Note": (9, MUTED, False, False, 3, True),
    "Report Notice": (10, "#9E5F00", False, False, 6, False), "Report Detail": (9, None, False, False, 3, False),
}


def styles(d, numbered=True, lang="en-GB"):
    """Named styles, so someone editing the report changes a look once for the whole file."""
    from docx.enum.style import WD_STYLE_TYPE
    n = d.styles["Normal"]
    n.font.name, n.font.size, n.paragraph_format.space_after = "Calibri", Pt(10.5), Pt(6)
    n.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
    n.element.rPr.append(el("w:lang", val=lang))
    for name, size, color in (("Title", 22, NAVY), ("Subtitle", 11.5, MUTED), ("Heading 1", 14, NAVY), ("Heading 2", 11.5, NAVY)):
        h = d.styles[name]
        h.font.name, h.font.size, h.font.bold, h.font.italic, h.font.color.rgb = "Calibri", Pt(size), name != "Subtitle", False, RGB(color)
        for a in ("asciiTheme", "hAnsiTheme", "eastAsiaTheme", "cstheme"):
            h.element.rPr.rFonts.attrib.pop(qn("w:" + a), None)
        pf = h.paragraph_format
        if name.startswith("Heading"):
            pf.space_before, pf.space_after, pf.keep_with_next = Pt(14 if name[-1] == "1" else 10), Pt(4), True
        else:
            pf.alignment, pf.space_after = AL.CENTER, Pt(2)
            for b in h.element.pPr.findall(qn("w:pBdr")):
                h.element.pPr.remove(b)
    for name, (size, color, bold, mid, after, keep) in STYLES.items():
        h = d.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
        h.base_style, h.font.size, h.font.bold, h.quick_style = n, Pt(size), bold, True
        if color:
            h.font.color.rgb = RGB(color)
        h.paragraph_format.space_after, h.paragraph_format.keep_with_next = Pt(after), keep
        if mid:
            h.paragraph_format.alignment = AL.CENTER
        if name in ("Report Warning", "Report Notice"):
            pr = h.element.get_or_add_pPr()
            (pr.find(qn("w:spacing"))).addprevious(el("w:shd", val="clear", color="auto", fill="FFF9F0" if name == "Report Warning" else "FFF1E0"))
    if numbered:
        number_headings(d)
    # Without this Word opens the file in compatibility mode.
    st = d.settings.element
    c = st.find(qn("w:compat"))
    if c is None:
        c = el("w:compat")
        (st.find(qn("w:rsids")) if st.find(qn("w:rsids")) is not None else st[-1]).addprevious(c)
    c.append(el("w:compatSetting", name="compatibilityMode", uri="http://schemas.microsoft.com/office/word", val=15))


def number_headings(d):
    """Section numbers are Word's own, so they stay right when a section is moved or deleted."""
    num = d.part.numbering_part.element
    ids = [int(a.get(qn("w:abstractNumId"))) for a in num.findall(qn("w:abstractNum"))]
    a = el("w:abstractNum", abstractNumId=max(ids, default=0) + 1)
    a.append(el("w:multiLevelType", val="multilevel"))
    lvl = el("w:lvl", ilvl=0)
    for e in (el("w:start", val=1), el("w:numFmt", val="decimal"), el("w:pStyle", val="Heading1"), el("w:lvlText", val="%1."), el("w:lvlJc", val="left")):
        lvl.append(e)
    pp = el("w:pPr"); pp.append(el("w:ind", left=425, hanging=425)); lvl.append(pp); a.append(lvl)
    last = num.findall(qn("w:abstractNum"))
    last[-1].addnext(a) if last else num.insert(0, a)
    nid = num.add_num(max(ids, default=0) + 1).numId
    pr = d.styles["Heading 1"].element.get_or_add_pPr().get_or_add_numPr()
    pr.get_or_add_numId().val = nid


def para(d, s, style=None, bold=False):
    p = d.add_paragraph(style=style)
    r = p.add_run(s)
    if bold:
        r.bold = True
    return p


def written(d, text):
    """A text part with its own bold and lists."""
    for item, bits in rich(text):
        p = d.add_paragraph(style="List Bullet" if item else None)
        for t, b in bits:
            p.add_run(t).bold = b or None


def about(t, title, words=""):
    """The table's name for people who hear the file read out."""
    pr = t._tbl.tblPr
    pr.append(el("w:tblCaption", val=title[:250]))
    if words:
        pr.append(el("w:tblDescription", val=words[:500]))


def hold(t, short=12):
    """A short table stays on one page with its heading; a long one keeps its first rows with it."""
    rows = t.rows
    for row in list(rows)[:len(rows) - 1 if len(rows) <= short + 1 else 4]:
        for p in row._tr.iter(qn("w:p")):
            p.get_or_add_pPr().get_or_add_keepNext()


def seen(sec):
    """What a chart or map shows, in words, for people who can't see it."""
    rows = table_of(sec)[1]
    kind = {"map": "Map", "bar": "Bar chart", "line": "Line chart", "columns": "Column chart"}.get(chartable(sec), "Chart")
    s = f"{kind}: {sec['title']}. " + (sec["takeaway"] + ". " if sec.get("takeaway") else "")
    if chartable(sec) == "map":
        b = sec.get("band")
        if b:
            n = [(status_word(x), sum(r[b["col"]] == x for r in sec["rows"])) for x in b["words"]]
            s += "Pins: " + ", ".join(f"{k} {v}" for k, v in n if v) + ". "
        return s + "The section's table or the Excel file has the figures."
    c = chart_data(sec)
    few = [f"{a} {x or number(v, c['format'])}" for a, v, x in zip(c["cats"], c["series"][0][1], c["words"][0])] if len(c["series"]) == 1 and len(c["cats"]) <= 12 else []
    return s + ("; ".join(few) + "." if few else f"{len(rows)} rows.")


def borders(t, color="B9C7D3"):
    pr = t._tbl.tblPr
    b = el("w:tblBorders")
    for s in ("top", "left", "bottom", "right", "insideH", "insideV"):
        b.append(el(f"w:{s}", val="single", sz=4, space=0, color=color))
    first = next((x for x in pr if x.tag in (qn("w:shd"), qn("w:tblLayout"), qn("w:tblCellMar"), qn("w:tblLook"))), None)
    first.addprevious(b) if first is not None else pr.append(b)
    m = el("w:tblCellMar")
    for s, v in (("top", 40), ("left", 80), ("bottom", 40), ("right", 80)):
        m.append(el(f"w:{s}", w=v, type="dxa"))
    look = pr.find(qn("w:tblLook"))
    look.addprevious(m) if look is not None else pr.append(m)


def put(c, s, size=9, bold=False, color=None, align=None):
    p = c.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    r = p.add_run(s); r.font.size = Pt(size); r.bold = bold
    if color:
        r.font.color.rgb = RGB(color)
    if align is not None:
        p.alignment = align


def repeat_header(row):
    row._tr.get_or_add_trPr().append(el("w:tblHeader", val="true"))


def no_split(row):
    row._tr.get_or_add_trPr().append(el("w:cantSplit", val="true"))


def pairs(d, rows, w, title):
    """A two-column table: blue names on the left."""
    t = d.add_table(rows=0, cols=2)
    t.alignment = WD_TABLE_ALIGNMENT.LEFT
    borders(t); t.autofit = False
    for i, (k, v, col) in enumerate(rows):
        cs = t.add_row().cells
        cs[0].width, cs[1].width = Emu(int(w * .34)), Emu(int(w * .5))
        put(cs[0], k, bold=True, color="#FFFFFF"); shade(cs[0], BLUE)
        put(cs[1], v, bold=bool(col), color=col); shade(cs[1], PALE if i % 2 else "#FFFFFF")
        no_split(t.rows[-1])
    about(t, title); hold(t, 20)
    return t


SIZES = (9, 8, 7, 6)


def needs(sec, z):
    """(least, wished) width of each column in type of this size, in points."""
    cols, rows = table_of(sec)
    out = []
    for i, (c, floor) in enumerate(zip(cols, columns.floors(sec, z))):
        word = max((charts.width(x, "NSB", z) for x in c["label"].split()), default=20)
        body = max((charts.width(cell(r[i], c), "NS", z) for r in rows[:300]), default=10)
        out.append((max(word, floor, min(body, 70)) + 13, max(floor, min(charts.width(c["label"], "NSB", z), 110), min(body, 240)) + 14))
    return out


def grids(d, sec, w):
    """The table, or its parts under each other when it has too many columns for the page."""
    short = folded(sec)
    sec = short if columns.size_for(short, w / 12700, SIZES[:2], needs) else sec
    ps = columns.parts(sec, w / 12700, SIZES[-1], needs)
    for i, p in enumerate(ps, 1):
        if len(ps) > 1:
            para(d, f"Columns, part {i} of {len(ps)}", "Report Note").paragraph_format.keep_with_next = True
        grid(d, p, w)


def grid(d, sec, w):
    cols, rows = table_of(sec)
    t = d.add_table(rows=1, cols=len(cols))
    borders(t); t.autofit = False
    charts_w = w / 12700
    z = columns.size_for(sec, charts_w, SIZES, needs) or SIZES[-1]
    need = needs(sec, z)
    lo, hi = sum(a for a, _ in need), sum(b for _, b in need)
    k = 1 if hi <= charts_w else max(0, (charts_w - lo) / max(1, hi - lo))
    ws = [a + (b - a) * k for a, b in need]
    s = charts_w / sum(ws) if sum(ws) > charts_w or sum(ws) > charts_w * .7 else 1
    ws = [Pt(x * s) for x in ws]
    band = None if sec.get("grid") else (sec.get("band") or {}).get("col")
    g = t._tbl.tblGrid
    for gc, x in zip(g.findall(qn("w:gridCol")), ws):
        gc.set(qn("w:w"), str(int(x / 635)))
    right = [c["kind"] == "measure" for c in cols]
    for i, (c, cc) in enumerate(zip(t.rows[0].cells, cols)):
        c.width = ws[i]; put(c, cc["label"], z, bold=True, color="#FFFFFF", align=AL.RIGHT if right[i] else None); shade(c, BLUE)
    repeat_header(t.rows[0]); no_split(t.rows[0])
    tot = columns.total(sec)
    body = [(r, False) for r in rows] + ([(tot, True)] if tot else [])
    for ri, (r, is_tot) in enumerate(body):
        row = t.add_row(); no_split(row)
        for i, c in enumerate(row.cells):
            c.width = ws[i]
            s = ("Total" if i == 0 else "" if r[i] is None else cell(r[i], cols[i])) if is_tot else "" if r[i] is None and cols[i].get("blank") else cell(r[i], cols[i])
            if i == band and not is_tot:
                fg, bg = TONE[status_tone(r[i])]
                put(c, s, z, bold=True, color=fg); shade(c, bg)
            else:
                put(c, s, z, bold=is_tot, align=AL.RIGHT if right[i] else None)
                if ri % 2 and not is_tot:
                    shade(c, PALE)
    about(t, sec["title"], sec.get("takeaway") or ""); hold(t)
    return t


def folded(sec):
    """A long two-column table read in three pairs of columns, so it takes a third of the page."""
    cols, rows = table_of(sec)
    if len(cols) != 2 or not 15 <= len(rows) <= 90 or sec.get("band"):
        return sec
    per = -(-len(rows) // 3)
    out = [sum((rows[i + k * per] if i + k * per < len(rows) else [None, None] for k in range(3)), []) for i in range(per)]
    return {**sec, "columns": [{**c, "blank": True} for c in cols] * 3, "rows": out, "cut": True, "grid": None}


def render(doc):
    charts.fonts()
    d = Document()
    cp = d.core_properties
    cp.title, cp.subject, cp.author, cp.comments = doc["title"], footline(doc)[:250], "Campaign reporting (export service)", (doc["synthetic"] or "") + f" Generated {doc['generated']}."
    cp.created = cp.modified = datetime.now(timezone.utc).replace(tzinfo=None)
    cp.language, cp.category, cp.keywords, cp.last_modified_by = "en-GB", "Report", "", "Campaign reporting (export service)"
    styles(d)
    s0 = d.sections[0]
    s0.page_width, s0.page_height = Cm(21), Cm(29.7)
    s0.left_margin = s0.right_margin = Cm(1.8); s0.top_margin, s0.bottom_margin = Cm(1.7), Cm(1.7)
    W = TALL = s0.page_width - s0.left_margin - s0.right_margin
    fp = s0.footer.paragraphs[0]; fp.alignment = AL.CENTER
    r = fp.add_run(footline(doc) + f" · Generated {doc['generated']}\n" + (doc["synthetic"] + ". " if doc["synthetic"] else "") + "Page "); r.font.size = Pt(8); r.font.color.rgb = RGB(MUTED)
    field(fp, "PAGE"); r = fp.add_run(" of "); r.font.size = Pt(8); r.font.color.rgb = RGB(MUTED); field(fp, "NUMPAGES")

    para(d, doc["campaign"], "Report Campaign")
    para(d, doc["title"], "Title")
    if doc["subtitle"]:
        para(d, doc["subtitle"], "Subtitle")
    para(d, "  |  ".join([*doc["under"], f"{'Partner' if doc['audience']=='partner' else 'Internal'} version"]), "Report Period")
    if doc["synthetic"]:
        para(d, doc["synthetic"], "Report Warning")

    a, built = doc.get("answer"), doc.get("parts_first")
    said = f"{a['line']} {a['detail']}" if a and not built else ""

    def summary():
        if a:
            para(d, a["line"] + ".", "Report Answer")
            if a["detail"]:
                para(d, a["detail"])
            if a["places"]:
                para(d, a["title"], "Report Finding")
                for i, p in enumerate(a["places"], 1):
                    q = d.add_paragraph(style="List Number")
                    q.paragraph_format.space_after, q.paragraph_format.keep_with_next = Pt(2), i < len(a["places"])
                    q.add_run(p["name"] + ("" if p["status"] else ".")).bold = bool(p["status"]) or None
                    if p["status"]:
                        q.add_run(f"   {p['value']}" + ("" if p["status"] == "NO RECORDS" else ", "))
                        if p["status"] != "NO RECORDS":
                            r = q.add_run(status_word(p["status"])); r.font.bold, r.font.color.rgb = True, RGB(ON_WHITE[tone(p["status"])])
                        q.add_run(f", {p['text']}")
            if a["next"]:
                para(d, "Next: " + a["next"]).paragraph_format.space_before = Pt(4)

    if a and not built:
        summary()

    ones = [s for s in doc["sections"] if s["query"].get("kind") == "value"]
    rest = [s for s in doc["sections"] if s not in ones]

    def figures(ones):
      rows = []
      for s in ones:
          if s["status"] != "ok":
              rows.append((s["title"], f"{'Not available' if s['status']=='refused' else 'No data'}: {s['message']}", None))
              continue
          main = [i for i, c in enumerate(s["columns"]) if c["kind"] == "measure" and c["key"] not in ("_n", "previous", "change")]
          _, _, ch, tn = kpi(s)
          for i in main:
              v = cell(s["rows"][0][i], s["columns"][i])
              if not ch and len(v) > 2 and re.search(rf"(?<![\d.,]){re.escape(v)}(?![\d%]|[.,]\d)", said):
                  continue  # the lines above have just said it
              rows.append((s["title"] if len(main) == 1 else f"{s['title']}: {s['columns'][i]['label']}", v + (f"   ({ch})" if ch and i == main[0] else ""), TONE[tn][0] if tn and i == main[0] else None))
      return rows

    if built:
        rest = doc["sections"]  # in the author's order, each single figure where it was put
    rows = [] if built else figures(ones)
    if rows:
        d.add_heading("Other key figures" if len(rows) < len(ones) else "Key figures", 1)
        pairs(d, rows, W, "Key figures")
    first = 2 if rows else 1
    if len(rest) >= 6 and sum(len(s["rows"]) for s in rest) > 90:
        para(d, "Contents", "Report Finding")
        p = d.add_paragraph()
        lines = [f"{i}.  {s['title']}" for i, s in enumerate(rest, first)] + [f"{len(rest)+first}.  How the numbers were worked out"]
        # A real contents field: Word fills in page numbers when someone updates it.
        for kind, txt in (("begin", None), (None, ' TOC \\o "1-1" \\h \\z \\u '), ("separate", None)):
            r = p.add_run()
            if kind:
                r._r.append(el("w:fldChar", fldCharType=kind))
            else:
                i = OxmlElement("w:instrText"); i.set(qn("xml:space"), "preserve"); i.text = txt; r._r.append(i)
        for i, l in enumerate(lines):
            r = p.add_run(l); r.font.size = Pt(9.5)
            if i < len(lines) - 1:
                r.add_break()
        p.add_run()._r.append(el("w:fldChar", fldCharType="end"))

    side = "tall"
    def turn(to):
        nonlocal side, W
        if side == to:
            return
        side = to
        s = d.add_section()
        s.orientation = WD_ORIENT.LANDSCAPE if to == "wide" else WD_ORIENT.PORTRAIT
        s.page_width, s.page_height = (Cm(29.7), Cm(21)) if to == "wide" else (Cm(21), Cm(29.7))
        W = s.page_width - s.left_margin - s.right_margin

    nch, run, tab = 0, [], ""
    def heading(title):
        nonlocal tab
        if tab:
            para(d, tab, "Report Tab"); tab = ""
        d.add_heading(title, 1)
    for s in rest:
        if s.get("heading"):
            tab = s["title"]  # written with the part under it, so it never stands alone on a page
            continue
        ck = chartable(s)
        if built and s in ones:
            if s in run:
                continue
            at = rest.index(s); run = []
            while at < len(rest) and rest[at] in ones:
                run.append(rest[at]); at += 1
            turn("tall")
            heading("Key figures" if len(run) > 1 else run[0]["title"])
            pairs(d, figures(run), W, "Key figures")
            d.add_paragraph().paragraph_format.space_after = Pt(4)
            continue
        turn("wide" if s["status"] == "ok" and ck != "map" and (len(table_of(s)[0]) > 9 or len(table_of(s)[0]) > 3 and not columns.size_for(s, TALL / 12700, (8,), needs)) else "tall")
        heading(s["title"])
        if s.get("takeaway") and s["status"] == "ok":
            para(d, s["takeaway"] + ".", "Report Finding")
        if s["note"]:
            para(d, s["note"], "Report Note")
        written(d, s["text"])
        if s["status"] in ("empty", "refused", "error"):
            head = {"empty": "No data. ", "refused": "Not available. The data service would not answer this question. Reason given: ", "error": "Could not be read. "}[s["status"]]
            para(d, head + s["message"], "Report Notice")
            continue
        if s["status"] == "text":
            continue
        left = 0
        if ck == "map":
            d.add_picture(io.BytesIO(charts.png(s, 500, 170)), width=W)
            pic = d.inline_shapes[-1]._inline.docPr
            pic.set("name", "Map"); pic.set("descr", seen(s)); pic.set("title", s["title"])
        elif ck:
            nch += 1
            c = chart_data(s)
            n = len(c["cats"])
            left = c["left_out_groups"]
            native.into_word(d, s, int(min(W, Cm(17.4))), int(Cm(min(17, 2.2 + n * 0.62)) if ck == "bar" else Cm(7)), 20, nch, seen(s))
        if s["message"]:
            para(d, s["message"], "Report Note").paragraph_format.keep_with_next = ck != "map"
        cols, rs = table_of(s)
        if ck == "map":
            continue
        if not ck or len([c for c in cols if c["key"] != "_n"]) > 2 or left or len(rs) <= 40 and ck == "line":
            grids(d, s, W)
        if below(s):
            para(d, below(s), "Report Note")
        d.add_paragraph().paragraph_format.space_after = Pt(4)
    turn("tall")
    if built and a:
        d.add_heading("Summary", 1)
        summary()
    d.add_heading("How the numbers were worked out", 1)
    para(d, f"Every figure was read from {doc['source_words']}. Text can be edited here, so check a changed copy against the original.").paragraph_format.keep_with_next = True
    if doc["definitions"]:
        t = d.add_table(rows=1, cols=3); borders(t); t.autofit = False
        wd = [int(W * x) for x in (.26, .4, .34)]
        for g, x in zip(t._tbl.tblGrid.findall(qn("w:gridCol")), wd):
            g.set(qn("w:w"), str(x // 635))
        for c, x, h in zip(t.rows[0].cells, wd, ("Measure", "What it means", "How it is worked out")):
            c.width = Emu(x); put(c, h, bold=True, color="#FFFFFF"); shade(c, BLUE)
        repeat_header(t.rows[0]); no_split(t.rows[0])
        for i, x in enumerate(doc["definitions"]):
            row = t.add_row(); no_split(row)
            for c, wv, v, b in zip(row.cells, wd, (x["label"], x["plain"] or "No description yet", x["formula"] or "Not written down yet"), (True, False, False)):
                c.width = Emu(wv); put(c, v, bold=b)
                if i % 2:
                    shade(c, PALE)
        about(t, "Measures", "What each measure means and how it is worked out"); hold(t)
        d.add_paragraph().paragraph_format.space_after = Pt(2)
    def line(k, v):
        p = d.add_paragraph(style="Report Detail")
        p.add_run(k + ": ").bold = True
        p.add_run(v)
    for k, v in doc["notes"]:
        line(k, v)
    if asked(doc):
        d.add_heading("What each section asked", 2)
        for k, v, _ in asked(doc):
            line(k, v)
    d.add_heading("About this report", 2)
    pairs(d, [(k, v, None) for k, v in meta(doc)], W, "About this report")
    b = io.BytesIO(); d.save(b)
    return b.getvalue(), "docx"

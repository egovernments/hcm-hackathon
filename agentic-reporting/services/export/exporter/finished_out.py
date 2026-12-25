"""Draws a finished document (see finished.py) as Word, in the styles of this service's own Word reports. The strings are printed as they came."""
import io, math, re
from datetime import datetime, timezone

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH as AL
from docx.shared import Cm, Emu, Pt
from lxml import etree
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_MARKER_STYLE
from pptx.oxml.ns import qn as q

from . import charts, columns, native
from .charts import BLUE, INK, MUTED, ON_WHITE, PALE, TONE
from .docx_out import RGB, about, borders, el, field, hold, no_split, para, put, repeat_header, shade, styles, qn

# A status is always a shape and its word. The colour only helps.
SHAPE = {"low": "▼", "moderate": "◐", "high": "●", "no_target": "○", "low_activity": "◉"}
SHADE = {"low": "bad", "moderate": "warn", "high": "good", "no_target": "none", "low_activity": "few"}
KIND = {"en": {"bar": "Bar chart", "column": "Column chart", "line": "Line chart"}, "fr": {"bar": "Graphique en barres", "column": "Histogramme", "line": "Courbe"}}
C, A = "http://schemas.openxmlformats.org/drawingml/2006/chart", "http://schemas.openxmlformats.org/drawingml/2006/main"
TARGET, BAR = "#B45309", "#A9CBDA"  # light bars: the dark figures are readable on them and beside them, in every program


def plain(name):
    """A name for the chart's own worksheet, where a leading = would become a formula and an address a link."""
    return "\u200b" + name if name[:1] in "={" or name.lower().startswith(("http", "ftp", "mailto:", "internal:", "external:")) else name or " "


def scale(values, target, line):
    """(lowest, highest, step) of the value axis, in round steps, with a little room above."""
    top, low = max([*values, target or 0]), min([*values, 0 if target is None else target])
    low = low if low < 0 or line and low > .5 * top else 0
    span = (top - low) or 1
    rough = span / 5
    p = 10 ** math.floor(math.log10(rough))
    step = next(p * k for k in (1, 2, 5, 10) if p * k >= rough * .999)
    lo = math.floor(low / step + 1e-9) * step
    hi = math.ceil(top / step - 1e-9) * step
    return lo, hi if hi - top > span * .04 else hi + step, step


def target_line(chart, series, colour):
    """The target as a line across bars or columns: a thin bar standing on an invisible one, on axes of its own that match the visible ones."""
    plot = chart._chartSpace.find(f".//{{{C}}}plotArea")
    first = next(x for x in plot if x.tag == q("c:barChart"))
    sers = first.findall(q("c:ser"))
    way = first.find(q("c:barDir")).get("val")
    made = etree.fromstring(f'<c:barChart xmlns:c="{C}"><c:barDir val="{way}"/><c:grouping val="stacked"/><c:varyColors val="0"/></c:barChart>')
    for s, fill in zip(sers[1:3], ("<a:noFill/>", f'<a:solidFill><a:srgbClr val="{colour.lstrip("#")}"/></a:solidFill>')):
        n = etree.fromstring(f'<c:ser xmlns:c="{C}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:spPr>{fill}<a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/></c:ser>')
        for i, t in enumerate(("c:idx", "c:order", "c:tx")):
            n.insert(i, s.find(q(t)))
        for t in ("c:cat", "c:val"):
            n.append(s.find(q(t)))
        first.remove(s); made.append(n)
    for x in (f'<c:gapWidth xmlns:c="{C}" val="0"/>', f'<c:overlap xmlns:c="{C}" val="100"/>', f'<c:axId xmlns:c="{C}" val="50010"/>', f'<c:axId xmlns:c="{C}" val="50020"/>'):
        made.append(etree.fromstring(x))
    first.addnext(made)
    lo, hi, step = series
    cat, val = ("l", "b") if way == "bar" else ("b", "l")
    axes = [x for x in plot if x.tag in (q("c:catAx"), q("c:valAx"))]
    axes[-1].addnext(etree.fromstring(f'<c:valAx xmlns:c="{C}" xmlns:a="{A}"><c:axId val="50020"/><c:scaling><c:orientation val="minMax"/><c:max val="{hi!r}"/><c:min val="{lo!r}"/></c:scaling><c:delete val="0"/><c:axPos val="{val}"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="none"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:crossAx val="50010"/><c:crosses val="min"/><c:crossBetween val="between"/><c:majorUnit val="{step!r}"/></c:valAx>'))
    axes[-1].addnext(etree.fromstring(f'<c:catAx xmlns:c="{C}" xmlns:a="{A}"><c:axId val="50010"/><c:scaling><c:orientation val="{"maxMin" if way == "bar" else "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="{cat}"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="none"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:crossAx val="50020"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>'))


def chart(d, b, n, lang, width):
    rows, kind, pct = b["rows"], b["chart"], b["unit"] == "percent"
    vals = [r["value"] for r in rows if r["value"] is not None]
    lo, hi, step = scale(vals, b["target"], kind == "line")
    form = ('0"\u00a0"%' if lang == "fr" else "0%") if pct else "#,##0"
    if pct and step < .01 or not pct and step < 1:
        form = form.replace("0", "0.00" if step < .001 else "0.0", 1) if pct else "#,##0.0"
    cd = CategoryChartData(number_format="0.0%" if pct else "#,##0" if all(v.is_integer() for v in vals) else "#,##0.0")
    cd.categories = [plain(r["name"]) for r in rows]
    cd.add_series(plain(b["about"] or b["title"]), [r["value"] for r in rows])
    if b["target"] is not None and kind == "line":
        cd.add_series(plain(b["target_label"]), [b["target"]] * len(rows))
    elif b["target"] is not None:
        thin = (hi - lo) * (.004 if kind == "bar" else .012)
        cd.add_series(plain(b["target_label"]) + " ", [b["target"] - thin / 2] * len(rows))
        cd.add_series(plain(b["target_label"]), [thin] * len(rows))
    height = int(Cm(min(17, 2.2 + len(rows) * .62))) if kind == "bar" else int(Cm(7))
    gf = native.blank().shapes.add_chart({"bar": XL_CHART_TYPE.BAR_CLUSTERED, "column": XL_CHART_TYPE.COLUMN_CLUSTERED, "line": XL_CHART_TYPE.LINE_MARKERS}[kind], 0, 0, Emu(width), Emu(height), cd)
    c = gf.chart
    c.font.size, c.font.name, c.has_title, c.has_legend = Pt(9), "Calibri", False, False
    va, ca, plot = c.value_axis, c.category_axis, c.plots[0]
    va.minimum_scale, va.maximum_scale, va.major_unit = lo, hi, step
    va.major_gridlines.format.line.color.rgb = native.RGB("#DDE2E5"); va.format.line.fill.background()
    va.tick_labels.font.size, va.tick_labels.font.color.rgb = Pt(8), native.RGB(MUTED)
    va.tick_labels.number_format, va.tick_labels.number_format_is_linked = form, False
    ca.format.line.color.rgb = native.RGB("#B9C1C9"); ca.tick_labels.font.size, ca.has_major_gridlines = Pt(8), False
    if kind == "bar":
        ca.reverse_order = True
        va.tick_label_position = native.XL_TICK_LABEL_POSITION.HIGH
    elif len(rows) > 16:
        ca._element.find(q("c:noMultiLvlLbl")).addprevious(etree.fromstring(f'<c:tickLblSkip xmlns:c="{C}" val="{-(-len(rows) // 12)}"/>'))
    s = plot.series[0]
    if kind == "line":
        s.format.line.color.rgb, s.format.line.width, s.smooth = native.RGB(BLUE), Pt(2.25), False
        s.marker.size = 6
        s.marker.format.fill.solid(); s.marker.format.fill.fore_color.rgb = native.RGB(BLUE); s.marker.format.line.color.rgb = native.RGB("#FFFFFF")
    else:
        plot.gap_width = 45
        s.format.fill.solid(); s.format.fill.fore_color.rgb = native.RGB(BAR); s.format.line.color.rgb = native.RGB(BLUE); s.invert_if_negative = False
    # The labels are the given strings, never Word's own rounding. Long rows of columns or days name only the ends and extremes; the description has them all.
    here = [i for i, r in enumerate(rows) if r["value"] is not None]
    if kind != "bar" and len(rows) > 14:
        here = sorted({here[0], here[-1], min(here, key=lambda i: rows[i]["value"]), max(here, key=lambda i: rows[i]["value"])})
    key = False
    for i in here:
        r = rows[i]; mark = SHAPE.get(r["status"], "")
        roomy = kind == "bar" or len(rows) <= 6
        text = r["shown"] + (("  " if kind == "bar" else "\n") + mark + (" " + r["status_word"] if roomy else "") if mark else "")
        key = key or bool(mark and not roomy)
        inside = kind != "line" and b["target"] is not None and (r["value"] - lo) / (hi - lo) >= (.4 if kind == "bar" else .3)
        if inside and r["value"] >= b["target"] > r["value"] - (hi - lo) * (.25 if kind == "bar" else .2):
            inside = False  # the target line would run through it, so it stands at the foot
        dl = s.points[i].data_label
        tf = dl.text_frame; tf.text = text
        for p in tf.paragraphs:
            for run in p.runs:
                run.font.size, run.font.bold, run.font.color.rgb = Pt(9), True, native.RGB(INK)
        tf._txBody.find(q("a:bodyPr")).set("wrap", "none")
        dl.position = XL_LABEL_POSITION.ABOVE if kind == "line" else XL_LABEL_POSITION.OUTSIDE_END if b["target"] is None else XL_LABEL_POSITION.INSIDE_END if inside else XL_LABEL_POSITION.INSIDE_BASE
        # The same look again for the whole label: LibreOffice reads it here, Word in the text above.
        dl._dLbl.find(q("c:tx")).addnext(etree.fromstring(f'<c:txPr xmlns:c="{C}" xmlns:a="{A}"><a:bodyPr wrap="none"/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900" b="1"><a:solidFill><a:srgbClr val="{INK[1:]}"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-GB"/></a:p></c:txPr>'))
    if b["target"] is not None and kind == "line":
        g = plot.series[1]
        g.format.line.color.rgb, g.format.line.width, g.smooth = native.RGB(TARGET), Pt(1.75), False
        g.marker.style = XL_MARKER_STYLE.NONE
    elif b["target"] is not None:
        target_line(c, (lo, hi, step), TARGET)
    said = "; ".join(" ".join(x for x in (r["name"], r["shown"], r["status_word"]) if x) for r in rows if r["value"] is not None)
    colon = "\u00a0: " if lang == "fr" else ": "
    native.embed(d, c.part, width, height, n, b["title"] or b["about"], (KIND[lang][kind] + colon + (b["about"] or b["title"]) + ". " + said)[:2000])
    return key


FIGURE = re.compile(r"[-+\u2212]?\d(?:[\d \u00a0\u202f.,]*\d)?[ \u00a0\u202f]?%?")


def table(d, b, width):
    cols = b["columns"]
    t = d.add_table(rows=1, cols=len(cols)); borders(t); t.autofit = False
    show = lambda x: (SHAPE[x["status"]] + " " if x["status"] else "") + x["text"]
    room = width / 12700
    # Smaller type before a number breaks across two lines. Every row counts, and a French number with spaces in it is one number.
    for z in (9, 8, 7, 6):
        need = []
        for i, c in enumerate(cols):
            cells = [show(r[i]) for r in b["rows"]]
            word = max((charts.width(x, "NSB", z) for s in [c["label"], *cells] for x in s.split(" ")), default=20)
            full = max([charts.width(c["label"], "NSB", z) * .7, *(charts.width(s, "NSB", z) for s in cells)], default=20)
            floor = max(min(word, 130), columns.longest([s for s in cells if not FIGURE.search(s)], "NSB", z), columns.longest([m[0] for s in cells for m in FIGURE.finditer(s)], "NSB", z, True))
            need.append((floor + 15, max(floor, min(full, 330)) + 16))
        if sum(a for a, _ in need) <= room:
            break
    lo, hi = sum(a for a, _ in need), sum(x for _, x in need)
    k = 1 if hi <= room else max(0, (room - lo) / max(1, hi - lo))
    ws = [a + (x - a) * k for a, x in need]
    ws = [Pt(x * room / sum(ws)) if sum(ws) > room * .6 else Pt(x) for x in ws]
    for g, x in zip(t._tbl.tblGrid.findall(qn("w:gridCol")), ws):
        g.set(qn("w:w"), str(int(x / 635)))
    side = [AL.RIGHT if c["align"] == "right" else None for c in cols]
    for c, x, h, a in zip(t.rows[0].cells, ws, cols, side):
        c.width = x; put(c, h["label"], z, bold=True, color="#FFFFFF", align=a); shade(c, BLUE)
    repeat_header(t.rows[0]); no_split(t.rows[0])
    for n, r in enumerate(b["rows"]):
        row = t.add_row(); no_split(row)
        for c, x, v, a in zip(row.cells, ws, r, side):
            c.width = x
            if v["status"]:
                fg, bg = TONE[SHADE[v["status"]]]
                put(c, show(v), z, bold=True, color=fg, align=a); shade(c, bg)
            else:
                put(c, v["text"], z, align=a)
                if n % 2:
                    shade(c, PALE)
    about(t, b["title"] or cols[0]["label"], b["note"]); hold(t)
    d.add_paragraph().paragraph_format.space_after = Pt(4)


def lines(d, b, width):
    """Ruled lines to write on, then a place for each signature field."""
    def rules(t):
        t.autofit = False
        e = el("w:tblBorders")
        for s in ("bottom", "insideH"):
            e.append(el(f"w:{s}", val="single", sz=4, space=0, color="8A949B"))
        look = t._tbl.tblPr.find(qn("w:tblLook"))
        look.addprevious(e) if look is not None else t._tbl.tblPr.append(e)
    if b["lines"]:
        t = d.add_table(rows=b["lines"], cols=1); rules(t)
        for r in t.rows:
            r.height = Cm(.85); r.cells[0].width = Emu(width); no_split(r)
        about(t, b["title"]); hold(t, 40)
    if b["fields"]:
        d.add_paragraph().paragraph_format.space_after = Pt(0)
        t = d.add_table(rows=1, cols=len(b["fields"])); rules(t)
        t.rows[0].height = Cm(1)
        for c, f in zip(t.rows[0].cells, b["fields"]):
            c.width = Emu(width // len(b["fields"])); put(c, f, color=MUTED)
        about(t, b["title"])
    d.add_paragraph().paragraph_format.space_after = Pt(4)


def render(doc):
    charts.fonts()
    d = Document()
    cp, now = d.core_properties, datetime.now(timezone.utc).replace(tzinfo=None)
    cp.title, cp.subject, cp.comments, cp.category = doc["title"][:250], doc["subtitle"][:250], " | ".join(doc["header"])[:250], doc["kind"][:250]
    cp.author = cp.last_modified_by = "Report writer"
    cp.created = cp.modified = now
    cp.language, cp.keywords = {"en": "en-GB", "fr": "fr-FR"}[doc["lang"]], ""
    styles(d, numbered=False, lang=cp.language)
    s0 = d.sections[0]
    s0.page_width, s0.page_height = Cm(21), Cm(29.7)
    s0.left_margin = s0.right_margin = Cm(1.8); s0.top_margin, s0.bottom_margin = Cm(1.7), Cm(1.7)
    W = int(s0.page_width - s0.left_margin - s0.right_margin)
    fp = s0.footer.paragraphs[0]; fp.alignment = AL.CENTER
    for i, h in enumerate(doc["header"]):
        r = fp.add_run((" · " if i else "") + h); r.font.size, r.font.color.rgb, r.bold = Pt(8), RGB(MUTED), i == 0 or None
    fp.add_run("\n"); field(fp, "PAGE"); r = fp.add_run(" / "); r.font.size, r.font.color.rgb = Pt(8), RGB(MUTED); field(fp, "NUMPAGES")

    if doc["kind"]:
        para(d, doc["kind"], "Report Campaign")
    para(d, doc["title"], "Title")
    if doc["subtitle"]:
        para(d, doc["subtitle"], "Subtitle")
    para(d, "  |  ".join(doc["header"]), "Report Warning")
    if doc["origin"]:
        para(d, doc["origin"], "Report Note")

    n, legend = 0, bool(doc["legend"])
    for b in doc["blocks"]:
        t = b["type"]
        if t == "heading":
            d.add_heading(b["text"], 1)
            continue
        if b.get("title"):
            d.add_heading(b["title"], 2)
        if t == "text":
            for s in b["paragraphs"]:
                para(d, s)
        elif t == "list":
            for s in b["items"]:
                para(d, s, "List Bullet")
        elif t == "blank_lines":
            lines(d, b, W)
        else:
            key = False
            if t == "chart":
                if b["about"] and b["about"] != b["title"]:
                    para(d, b["about"], "Report Note")
                n += 1
                key = chart(d, b, n, doc["lang"], W)
            if b["note"]:
                para(d, b["note"], "Report Note").paragraph_format.keep_with_next = t != "chart"
            if t != "chart":
                table(d, b, W)
            used = {r["status"] for r in b["rows"]} if t == "chart" else {x["status"] for r in b["rows"] for x in r}
            if t == "chart" and b["target"] is not None and b["target_label"]:
                p = d.add_paragraph(style="Report Detail")
                r = p.add_run("┃ " if b["chart"] == "bar" else "━ "); r.font.bold, r.font.color.rgb = True, RGB(TARGET)
                p.add_run(b["target_label"])
            if key:
                p = d.add_paragraph(style="Report Detail")
                for k in (k for k in SHAPE if k in used):
                    r = p.add_run(f"{SHAPE[k]} {next(x['status_word'] for x in b['rows'] if x['status'] == k)}     "); r.font.color.rgb = RGB(ON_WHITE[SHADE[k]])
            if legend and used - {None}:
                para(d, doc["legend"], "Report Detail"); legend = False
    m = doc["method"]
    if m["title"]:
        d.add_heading(m["title"], 1)
    for s in m["paragraphs"]:
        para(d, s)
    if m["measures"]:
        table(d, {"title": m["title"], "note": "", "columns": [{"label": h, "align": "left"} for h in m["heads"]], "rows": [[{"text": x, "status": None} for x in r] for r in m["measures"]]}, W)
    if m["warning"]:
        para(d, m["warning"], bold=True)
    b = io.BytesIO(); d.save(b)
    return b.getvalue(), "docx"

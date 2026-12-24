"""Editable Office charts, shared by PowerPoint and Word."""
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_LEGEND_POSITION, XL_TICK_LABEL_POSITION
from pptx.util import Pt

from .axis import office_step
from .charts import SERIES, bar_fill
from .model import chart_data, chartable
from .silent import SILENT

RGB = lambda h: RGBColor.from_string(h.lstrip("#"))


def data(sec, groups):
    d = chart_data(sec, groups)
    cd = CategoryChartData(number_format="0.0%" if d["format"] == "percent" else "#,##0" if all(float(v or 0).is_integer() for _, vs in d["series"] for v in vs) else "#,##0.0")
    # An Office chart leaves an empty bar without a word, so the name says why.
    cd.categories = [f"{a} (no records)" if len(d["words"]) == 1 and d["words"][0][i] == SILENT else f"{a} (low activity)" if d["few"][i] else a for i, a in enumerate(d["cats"])]
    for n, vs in d["series"]:
        cd.add_series(n, vs)
    return d, cd


def kind_of(sec, d):
    ck, multi = chartable(sec), len(d["series"]) > 1
    if ck == "bar":
        return XL_CHART_TYPE.BAR_STACKED if multi and d["format"] != "percent" else XL_CHART_TYPE.BAR_CLUSTERED
    return XL_CHART_TYPE.COLUMN_CLUSTERED if ck == "columns" else XL_CHART_TYPE.LINE_MARKERS if len(d["cats"]) <= 31 and not multi else XL_CHART_TYPE.LINE


def style(chart, sec, d, size=11):
    ck, multi, n = chartable(sec), len(d["series"]) > 1, len(d["cats"])
    chart.font.size, chart.font.name = Pt(size), "Calibri"
    chart.has_title = False
    chart.has_legend = multi
    if multi:
        chart.legend.position, chart.legend.include_in_layout = XL_LEGEND_POSITION.TOP, False
        chart.legend.font.size = Pt(size)
    va, ca, plot = chart.value_axis, chart.category_axis, chart.plots[0]
    va.major_gridlines.format.line.color.rgb = RGB("#DDE2E5")
    va.format.line.fill.background()
    va.tick_labels.font.color.rgb = RGB("#505A5F"); va.tick_labels.font.size = Pt(size - 1)
    va.tick_labels.number_format, va.tick_labels.number_format_is_linked = ("0%" if d["format"] == "percent" else "#,##0"), False
    if step := office_step(d, ck == "bar" and multi):
        va.major_unit = step
    ca.format.line.color.rgb = RGB("#B9C1C9")
    ca.tick_labels.font.size = Pt(size - 1)
    ca.has_major_gridlines = False
    if ck == "line" and n > 16:
        from pptx.oxml.ns import qn
        from lxml import etree
        x = etree.Element(qn("c:tickLblSkip")); x.set("val", str(-(-n // 12)))
        ax = ca._element
        # Schema order: just before noMultiLvlLbl, which python-pptx always writes last.
        (ax.find(qn("c:noMultiLvlLbl"))).addprevious(x)
    if ck == "bar":
        ca.reverse_order = True
        va.tick_label_position = XL_TICK_LABEL_POSITION.HIGH
    if d["coverage"]:
        va.minimum_scale = 0
        if max(v or 0 for _, vs in d["series"] for v in vs) <= 1:
            va.maximum_scale = 1.0
    elif min((v or 0) for _, vs in d["series"] for v in vs) >= 0:
        va.minimum_scale = 0
    if ck != "line":
        plot.gap_width = 45
        if multi and d["format"] != "percent":
            plot.overlap = 100
    if not multi and (ck != "line" or n <= 14) and n <= 31:
        plot.has_data_labels = True
        dl = plot.data_labels
        dl.show_value, dl.font.size, dl.font.bold = True, Pt(size - 1 if n <= 14 else size - 3), True
        dl.number_format, dl.number_format_is_linked = ("0.0%" if d["format"] == "percent" else "#,##0" if all(float(v or 0).is_integer() for v in d["series"][0][1]) else "#,##0.0"), False
        dl.position = XL_LABEL_POSITION.ABOVE if ck == "line" else XL_LABEL_POSITION.OUTSIDE_END
    for i, s in enumerate(plot.series):
        if ck == "line":
            s.format.line.color.rgb, s.format.line.width, s.smooth = RGB(SERIES[i]), Pt(2.25), False
            if not multi and n <= 31:
                s.marker.size = 6
                s.marker.format.fill.solid(); s.marker.format.fill.fore_color.rgb = RGB(SERIES[i])
                s.marker.format.line.color.rgb = RGB("#FFFFFF")
        else:
            s.format.fill.solid(); s.format.fill.fore_color.rgb = RGB(SERIES[i])
            s.invert_if_negative = False
            if d["coverage"] and not multi:
                for j, v in enumerate(d["series"][0][1]):
                    p = s.points[j].format.fill
                    p.solid(); p.fore_color.rgb = RGB(bar_fill(d, j))


def into_word(document, sec, width_emu, height_emu, groups, n, words=None):
    """Puts a report's chart into the Word file."""
    from pptx.util import Emu
    d, cd = data(sec, groups)
    gf = blank().shapes.add_chart(kind_of(sec, d), 0, 0, Emu(width_emu), Emu(height_emu), cd)
    style(gf.chart, sec, d, 9)
    return embed(document, gf.chart.part, width_emu, height_emu, n, sec["title"], words or "Chart: " + sec["title"]), d


def blank():
    """An empty slide to build a chart on."""
    from pptx import Presentation
    prs = Presentation()
    return prs.slides.add_slide(prs.slide_layouts[6])


def embed(document, src, width_emu, height_emu, n, title, words):
    """Puts a real Word chart in its own paragraph: built by python-pptx, then its parts are moved into the Word file."""
    from docx.opc.constants import RELATIONSHIP_TYPE as RT
    from docx.opc.packuri import PackURI
    from docx.opc.part import Part
    from docx.oxml import parse_xml
    from xml.sax.saxutils import quoteattr
    book = src.chart_workbook.xlsx_part
    pkg = document.part.package
    xl = Part(PackURI(f"/word/embeddings/Microsoft_Excel_Sheet{n}.xlsx"), book.content_type, book.blob, pkg)
    part = Part(PackURI(f"/word/charts/chart{n}.xml"), src.content_type, b"", pkg)
    rid = part.relate_to(xl, RT.PACKAGE)
    old = src._element.find("{http://schemas.openxmlformats.org/drawingml/2006/chart}externalData")
    old.set("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id", rid)
    part._blob = src.blob
    cid = document.part.relate_to(part, RT.CHART)
    p = document.add_paragraph()
    p.add_run()._r.append(parse_xml(
        '<w:drawing xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        f'<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{int(width_emu)}" cy="{int(height_emu)}"/><wp:docPr id="{1000+n}" name="Chart {n}" title={quoteattr(title)} descr={quoteattr(words)}/><wp:cNvGraphicFramePr/>'
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" '
        f'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="{cid}"/></a:graphicData></a:graphic></wp:inline></w:drawing>'))
    return p

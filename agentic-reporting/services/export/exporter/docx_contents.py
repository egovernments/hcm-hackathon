"""The list of contents in a Word file."""
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt


def contents_field(p, lines, el):
    """A real contents field: Word fills in page numbers when someone updates it. Until then it shows these lines."""
    for kind, txt in (("begin", None), (None, ' TOC \\o "1-1" \\h \\z \\u '), ("separate", None)):
        r = p.add_run()
        if kind:
            r._r.append(el("w:fldChar", fldCharType=kind))
        else:
            i = OxmlElement("w:instrText")
            i.set(qn("xml:space"), "preserve")
            i.text = txt
            r._r.append(i)
    for i, line in enumerate(lines):
        r = p.add_run(line)
        r.font.size = Pt(9.5)
        if i < len(lines) - 1:
            r.add_break()
    p.add_run()._r.append(el("w:fldChar", fldCharType="end"))

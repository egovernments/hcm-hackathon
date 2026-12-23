"""What a file really holds: every number with its format, and every word, read back from the finished file."""
import io
import re
import zipfile

import openpyxl

C = "{http://schemas.openxmlformats.org/drawingml/2006/chart}"


def as_excel_prints(v, form):
    """The number a cell shows in this number format, read back. None: the format shows the full number."""
    form = form.split(";")[0]
    if form in ("General", "@", ""):
        return None
    places = len(m[1]) if (m := re.search(r"\.(0+)", form)) else 0
    return round(float(f"{v * 100:.{places}f}") / 100, 6) if "%" in form else round(float(f"{v:.{places}f}"), 6)


def workbook(b, where):
    """(where, number, its format) of every cell of a workbook, hidden ones too, and of the caches of its charts."""
    for w in openpyxl.load_workbook(io.BytesIO(b), data_only=True):
        for row in w.iter_rows():
            for c in row:
                if isinstance(c.value, (int, float)) and not isinstance(c.value, bool):
                    yield f"{where} {w.title}!{c.coordinate}", c.value, c.number_format
                elif isinstance(c.value, str):
                    yield f"{where} {w.title}!{c.coordinate}", c.value, "text"
    yield from package(b, where, inside=True)


def package(b, where, inside=False):
    """The same for an Office file: chart caches, workbooks inside it, and all its words (text, descriptions, properties)."""
    from lxml import etree
    z = zipfile.ZipFile(io.BytesIO(b))
    for n in z.namelist():
        at = f"{where} {n}"
        if n.endswith(".xlsx"):
            yield from workbook(z.read(n), at)
        elif n.endswith((".xml", ".rels")):
            x = etree.fromstring(z.read(n))
            for cache in x.iter(C + "numCache", C + "numLit"):
                form = cache.findtext(C + "formatCode") or "General"
                for v in cache.iter(C + "v"):
                    yield at, float(v.text), form
            if "/worksheets/" in n:
                continue  # its cells were read above
            for e in x.iter():
                if isinstance(e.tag, str) and e.text and not e.tag.startswith(C) and e.tag.rsplit("}")[-1] in ("t", "title", "subject", "description", "keywords", "lpwstr", "category", "comments"):
                    yield at, e.text, "text"
                for k in ("descr", "title", "name"):
                    if isinstance(e.tag, str) and e.get(k):
                        yield at, e.get(k), "text"


def stored(b, fmt):
    """Everything a file holds that is a number or could hold one."""
    if fmt == "xlsx":
        yield from workbook(b, "xlsx")
    elif fmt in ("docx", "pptx"):
        yield from package(b, fmt)
    elif b[:2] == b"PK":  # csv in a zip, or the Superset bundle
        z = zipfile.ZipFile(io.BytesIO(b))
        for n in z.namelist():
            yield f"{fmt} {n}", z.read(n).decode("utf-8-sig"), "text"
    elif fmt in ("csv", "message"):
        yield fmt, b.decode("utf-8-sig"), "text"
    elif fmt in ("pdf", "checklist"):
        import pypdfium2
        for i, p in enumerate(pypdfium2.PdfDocument(b)):
            yield f"{fmt} page {i + 1}", p.get_textpage().get_text_range(), "text"

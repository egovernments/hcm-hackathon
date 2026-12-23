"""Prints the figure under each code (QX000) of an Excel or Word file made by files.mjs, as JSON."""
import json, re, sys, zipfile
from xml.etree import ElementTree

path, out = sys.argv[1], {}
if path.endswith(".xlsx"):
    import openpyxl
    for r in openpyxl.load_workbook(path, data_only=True)["Data"].iter_rows(min_row=2, values_only=True):
        if isinstance(r[0], str) and re.match(r"QX\d{3}\b", r[0]) and r[0][:5] not in out:
            out[r[0][:5]] = {"value": r[5], "name": r[4]}
else:
    W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    said = ["".join(t.text or "" for t in p.iter(W + "t")).strip() for p in ElementTree.fromstring(zipfile.ZipFile(path).read("word/document.xml")).iter(W + "p")]
    said, codes = [s for s in said if s], []
    for s in said:  # a row of codes, then a row of as many figures
        if re.fullmatch(r"QX\d{3}(,.*)?", s):
            codes.append(s[:5])
        elif codes:
            out[codes.pop(0)] = s
print(json.dumps(out))

"""The note of a single figure says what it leaves out. It stands in the PDF, so it stands in Word, Excel and PowerPoint too. A stand-in answers for the data service."""
import io
import re
import unittest
import zipfile

import docx
import openpyxl
import pptx
import pypdf
from exporter import docx_out, model, pdf, pptx_out, xlsx_out
from tests.test_last_data import CAMPAIGN, StandIn

NOTE, OTHER = "Not in the percentage.", "Counted as not reached."


class Figures(StandIn):
    def pack(self):
        p = super().pack()
        p["catalogue"]["measures"] = [{**p["catalogue"]["measures"][0], "key": k, "label": k.replace("_", " ").capitalize()} for k in ("records", "treated", "treated_without_target")]
        return p

    def ask(self, query, now):
        if query["kind"] == "value":
            return {"data": {"rows": [{"group": "", "value": 1234, "values": {}, "count": 1}]}, "describes": ""}
        return super().ask(query, now)


def report(*notes, first=False):
    part = lambda i, note: {"id": f"p{i}", "title": f"Figure {'ABC'[i]}", "show": "kpi", "note": note, "query": {"kind": "value", "measure": "records"}}
    doc = model.write_out({"title": "Visits", "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": [part(i, n) for i, n in enumerate(notes)]}, "national", Figures(), "docx", now="2026-09-01T00:00:00Z")
    return {**doc, "parts_first": not first}  # a ready-made report has its single figures at the top, one somebody built has them where they were put


def word(doc):
    lines = [p.text for p in docx.Document(io.BytesIO(docx_out.render(doc)[0])).paragraphs]
    return lines[:lines.index("How the numbers were worked out")]


def all_words(b):
    """Every word an Office file holds, also where no page shows it."""
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        return " ".join(re.sub(r"<[^>]+>", " ", z.read(n).decode()) for n in z.namelist() if n.endswith((".xml", ".rels")))


class FigureNotes(unittest.TestCase):
    def test_word_has_the_notes_the_pdf_has(self):
        for first in (True, False):
            doc = report(NOTE, "", OTHER, first=first)
            lines, printed = word(doc), re.sub(r"\s+", " ", " ".join(p.extract_text() for p in pypdf.PdfReader(io.BytesIO(pdf.render(doc)[0])).pages))
            for text in (f"Figure A: {NOTE}", f"Figure C: {OTHER}"):
                with self.subTest(text, ready_made=first):
                    self.assertEqual(lines.count(text), 1, lines)
                    self.assertIn(text, printed)
            self.assertFalse([x for x in lines if x.startswith("Figure B:")])

    def test_excel_beside_the_figure_and_powerpoint_in_the_speaker_notes(self):
        sheet = openpyxl.load_workbook(io.BytesIO(xlsx_out.render(report(NOTE, "", OTHER))[0])).worksheets[0]
        beside = {r[0]: r[3] for r in sheet.iter_rows(values_only=True) if str(r[0]).startswith("Figure ")}
        self.assertTrue(beside["Figure A"].endswith(NOTE) and beside["Figure C"].endswith(OTHER), beside); self.assertNotIn("Counted", beside["Figure B"])
        said = "\n".join(s.notes_slide.notes_text_frame.text for s in pptx.Presentation(io.BytesIO(pptx_out.render(report(NOTE, "", OTHER))[0])).slides if s.has_notes_slide)
        self.assertIn(f"Figure A: {NOTE}", said); self.assertIn(f"Figure C: {OTHER}", said)

    def test_partners_get_a_note_only_when_marked_and_never_that_of_a_part_kept_from_them(self):
        """A note may not tell a partner that a figure was held back: an unmarked note stays out, and a part they may not have goes with its note."""
        part = lambda i, measure, **more: {"id": f"p{i}", "title": f"Figure {'ABC'[i]}", "show": "kpi", "note": f"{NOTE[:-1]} {i}.", "query": {"kind": "value", "measure": measure}, **more}
        parts = [part(0, "treated", internalOnly=False), part(1, "treated"), part(2, "treated_without_target", internalOnly=False)]
        for f, out in (("docx", docx_out), ("xlsx", xlsx_out), ("pptx", pptx_out)):
            doc = model.write_out({"title": "Visits", "campaign": "SMC 2026", "audience": "partner", "filters": [CAMPAIGN], "sections": parts}, "partner", Figures(), f, now="2026-09-01T00:00:00Z")
            text = all_words(out.render(doc)[0])
            with self.subTest(f):
                self.assertIn(f"{NOTE[:-1]} 0.", text)
                self.assertNotIn(f"{NOTE[:-1]} 1.", text)
                self.assertNotIn(f"{NOTE[:-1]} 2.", text)
                self.assertNotIn("Figure C", text)

    def test_without_notes_nothing_is_added(self):
        self.assertFalse([x for x in word(report("", "")) if x.startswith("Figure ")])


if __name__ == "__main__":
    unittest.main()

"""Texts people rewrote, with live figures in them, from the report to the finished file. On 24 December model.py lost its four calls to wording.py in
another change, and nothing turned red: a file printed “{{s0|value}}” as it stands and left the rewritten sentence out. So this goes through the files."""
import copy, time, unittest

from exporter import model
from exporter.formats import renderer
from exporter.lens import Lens
from tests.test_cycles import report, words_of

SAID, NOTE = "Of the target, {{*|share}} was reached", "Now at {{s0|value}}, as planned."


def rewritten(**part):
    r = report([[]])
    r["sections"][0].update(part)
    return r


class Reworded(unittest.TestCase):
    def file(self, spec, role="national", fmt="pdf"):
        doc = model.build(copy.deepcopy(spec), role, Lens(role, time.monotonic() + 60), fmt)
        return doc, words_of(fmt, renderer(fmt)(copy.deepcopy(doc))[0])

    def test_figures_stand_in_every_file(self):
        for fmt in ("pdf", "docx", "xlsx", "pptx"):
            with self.subTest(fmt):
                doc, text = self.file({**rewritten(note=NOTE), "said": SAID}, fmt=fmt)
                self.assertNotIn("{{", text)
                self.assertIn("Now at 85.2%, as planned.", text)
                self.assertIn("Of the target, 85.2% was reached", text)
                self.assertIn("target achievement 85.2%", text)  # the worked out sentence stays beside it
                self.assertEqual(doc["reworded"], ["said"])

    def test_a_partner_reads_none_of_it(self):
        doc, text = self.file({**rewritten(note=NOTE), "said": SAID}, "partner")
        self.assertNotIn("{{", text)
        self.assertNotIn("as planned", text)
        self.assertNotIn("Of the target", text)
        self.assertIn("83.5%", text)

    def test_what_cannot_be_filled_is_refused(self):
        for spec in (rewritten(note="Now {{s9|value}}."), rewritten(note="Now {{s0|secret}}."), rewritten(title="At {{s0|value}}"), {**report([[]]), "title": "At {{s0|value}}"}, {**report([[]]), "said": 5}):
            with self.subTest(spec.get("title")), self.assertRaises(model.BadSpec):
                self.file(spec)

    def test_other_reports_are_not_touched(self):
        doc, text = self.file(rewritten(note="Now {{campaign}} here."))
        self.assertNotIn("reworded", doc)
        self.assertNotIn("figures", doc["sections"][0])
        self.assertIn("Now {{campaign}} here.", text)

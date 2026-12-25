"""Made-up data carries the same words in every file as on the pages ("Made-up data"), from one place: synthetic_short and synthetic_words in config.json."""
import unittest
from unittest import mock

from exporter import policy
from exporter.formats import renderer
from tests.test_export import pdf_text
from tests.test_figure_notes import report
from tests.readers import stored


def said(f):
    b = renderer(f)(report(""))[0]
    return pdf_text(b) if f == "pdf" else b.decode() if f == "message" else " ".join(str(v) for _, v, _ in stored(b, f))


class Label(unittest.TestCase):
    def test_every_file_says_made_up_data(self):
        for f in ("pdf", "docx", "xlsx", "pptx", "csv", "message"):
            with self.subTest(f):
                text = said(f)
                self.assertIn("Made-up data", text); self.assertNotIn("synthetic", text.lower())

    def test_the_words_come_from_the_settings(self):
        other = {**policy.config(), "synthetic_short": "Practice data", "synthetic_words": "Practice data for a course"}
        with mock.patch.object(policy, "config", lambda: other):
            for f in ("pdf", "docx", "xlsx", "pptx", "csv", "message"):
                with self.subTest(f):
                    text = said(f)
                    self.assertIn("Practice data", text); self.assertNotIn("Made-up", text)


if __name__ == "__main__":
    unittest.main()

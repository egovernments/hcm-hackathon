"""A list of places with a problem that is rightly empty says so in every file; one from an area that sent nothing still says "No data". A stand-in answers for the data service."""
import re
import unittest

from exporter import model, nothing
from exporter.formats import renderer
from exporter.lens import Refused
from tests.test_export import pdf_text
from tests.test_last_data import CAMPAIGN, StandIn
from tests.readers import stored

FULL = "Every health facility here has a target, enough records and a report."


class Places(StandIn):
    def __init__(self, value=12):
        super().__init__()
        self.value = value

    def pack(self):
        p = super().pack()
        p["catalogue"]["dimensions"].append({"key": "performance_status", "label": "Status", "type": "string", "entity": "visits"})
        return p

    def ask(self, q, now):
        if q["kind"] != "breakdown":
            return super().ask(q, now)
        self.asked.append(q)
        if q.get("limit", 12) < 2:
            raise Refused("limit: Number must be greater than or equal to 2")  # as the real one does
        if any(f["dimension"] == "performance_status" for f in q.get("filters") or []):
            return {"data": {"rows": []}, "describes": ""}
        if self.value == "refused" or q["dimension"] == "community":
            raise Refused("not for this person")
        return {"data": {"rows": [{"group": "Clinic 1", "value": self.value, "count": 1}]}, "describes": ""}


def report(status, fmt="docx", value=12, lens=None, **more):
    q = {"kind": "breakdown", "dimension": "facility", "measure": "records", "filters": [{"dimension": "performance_status", "op": "in" if isinstance(status, list) else "eq", "value": status}]}
    parts = [{"id": "a", "title": "Places to look at", "show": "table", "internalOnly": False, "query": q}, {"id": "b", "title": "By facility", "show": "table", "internalOnly": False, "query": {**q, "filters": []}}]
    return model.write_out({"title": "Areas", "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": parts, **more}, more.pop("role", "national"), lens or Places(value), fmt, now="2026-09-01T00:00:00Z")


def first(doc):
    return next(s for s in doc["sections"] if s["id"] == "a")


class Nothing(unittest.TestCase):
    def test_the_words_follow_the_statuses(self):
        for status, words in ((["No target", "Low activity", "Not reported"], f"None. {FULL}"), (["Not reported", "Low activity"], "None. Every health facility here has enough records and a report."),
                              ("Low", "None. No health facility here is low."), (["Low", "Not reported"], "None. No health facility here is low or not reported.")):
            with self.subTest(status):
                self.assertEqual(first(report(status))["message"], words)

    def test_an_area_without_data_never_reads_as_good_news(self):
        for value in (None, 0, "refused"):
            with self.subTest(value):
                s = first(report("Low", value=value))
                self.assertFalse(s.get("none"))
                self.assertTrue(s["message"].startswith("No records"), s["message"])

    def test_a_status_the_whole_report_is_limited_to_and_other_filters_keep_their_words(self):
        limit = {"dimension": "performance_status", "op": "eq", "value": "Low"}
        self.assertFalse(first(report("Low", filters=[CAMPAIGN, limit])).get("none"))
        self.assertIsNone(nothing.sentence({"kind": "breakdown", "filters": [{"dimension": "movement_status", "op": "eq", "value": "On the way"}]}, [], "ward"))

    def test_partner_versions_stay_as_they_are(self):
        self.assertFalse(any(s.get("none") or "None." in s["message"] for s in report("Low", audience="partner")["sections"]))

    def test_every_file_says_it_and_not_no_data(self):
        for f in ("pdf", "docx", "xlsx", "pptx", "csv", "message"):
            with self.subTest(f):
                b = renderer(f)(report(["No target", "Low activity", "Not reported"], f))[0]
                text = pdf_text(b) if f == "pdf" else b.decode() if f == "message" else " ".join(str(v) for _, v, _ in stored(b, f))
                text = re.sub(r"\s+", " ", text)
                self.assertIn("None", text); self.assertIn(FULL, text)
                for words in ("No data", "No records match", "no records.", "have no figures", "has no figures", "No figures"):
                    self.assertNotIn(words, text)

    def test_a_report_of_nothing_else_has_the_sentence_as_its_headline(self):
        q = {"kind": "breakdown", "dimension": "facility", "measure": "records", "filters": [{"dimension": "performance_status", "op": "eq", "value": "Low"}]}
        kept = {"id": "b", "title": "Another list", "show": "table", "query": {**q, "dimension": "community", "filters": []}}
        spec = {"title": "Low places", "campaign": "SMC 2026", "filters": [CAMPAIGN, {"dimension": "lga", "op": "eq", "value": "Belepim"}], "sections": [{"id": "a", "title": "Low places", "show": "table", "query": q}, kept]}
        doc = model.write_out(spec, "national", Places(), "message", now="2026-09-01T00:00:00Z")
        self.assertEqual(doc["answer"]["line"], "SMC 2026, Belepim district: no health facility here is low")
        self.assertIn("no health facility here is low", renderer("message")(doc)[0].decode())

    def test_a_fault_still_reads_like_one(self):
        self.assertEqual(nothing.head({"status": "refused", "message": "x"}), ("Not available", "x"))
        self.assertEqual(nothing.head({"status": "empty", "message": "x"}), ("No data", "x"))

    NONE = "No calls have arrived for this area and these dates. That says nothing about how the campaign went."

    def calls(self, fmt, own=(NONE, NONE, NONE), **more):
        kinds = [{"kind": "value", "measure": "tasks"}, {"kind": "breakdown", "dimension": "ward", "measure": "tasks"}, {"kind": "breakdown", "dimension": "facility", "measure": "tasks"}]
        parts = [{"id": f"p{i}", "title": t, "show": "table", "internalOnly": False, "mayBeEmpty": True, "emptyText": e, "query": q} for i, (t, e, q) in enumerate(zip(("Calls", "Calls by ward", "Who called"), own, kinds))]
        before = {"id": "t", "title": "Before you read this", "show": "text", "internalOnly": False, "text": "Each call is what one person told us.", "query": {}}
        return model.write_out({"title": "What people called in", "campaign": "SMC 2026", "filters": [CAMPAIGN], "sections": [before, *parts], **more}, "national", more.get("lens") or StandIn(), fmt, now="2026-09-01T00:00:00Z")

    def test_a_report_without_a_single_call_says_its_own_sentence_once_in_every_file(self):
        for f in ("pdf", "docx", "xlsx", "pptx", "csv", "message"):
            with self.subTest(f):
                b = renderer(f)(self.calls(f))[0]
                text = pdf_text(b) if f == "pdf" else b.decode() if f == "message" else " ".join(str(v) for _, v, _ in stored(b, f))
                text = re.sub(r"\s+", " ", text)
                self.assertIn("No calls have arrived for this area and these dates.", text)
                self.assertNotIn("No records", text)
                self.assertNotIn("No data", text)
                if f in ("pdf", "docx", "message"):
                    self.assertEqual(text.count("No calls have arrived"), 1)
        doc = self.calls("pdf"); self.assertGreater(len(renderer("phone")(self.calls("phone"))[0]), 1000)
        self.assertEqual([s["title"] for s in doc["sections"]], ["Before you read this", "Parts with nothing to show"])
        self.assertIn("Who called", doc["sections"][1]["text"])

    def test_its_own_words_never_make_good_news_of_missing_data(self):
        for own in (("No facility was under 70%.", "No issues were found.", self.NONE), (self.NONE, self.NONE, "")):  # different reasons, or a part without words of its own
            self.assertTrue(all(s["message"].startswith("No records") for s in self.calls("pdf", own)["sections"] if s["status"] == "empty"))
            self.assertEqual(sum(s["status"] == "empty" for s in self.calls("pdf", own)["sections"]), 3)
        self.assertNotIn("No calls have arrived", str(self.calls("pdf", audience="partner")["answer"]))


if __name__ == "__main__":
    unittest.main()

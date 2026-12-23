"""How far the data goes, as every file says it: for the report's own campaign and place, whoever reads it. A stand-in answers for the data
service, with another hour for each place, so nothing has to run."""
import json
import unittest

from exporter import model
from exporter.lens import Refused

CAMPAIGN = {"dimension": "campaign", "op": "eq", "value": "SMC 2026"}
# The last visit of each place, in UTC; the campaign is in Lagos, one hour ahead.
LAST = {(): "19:00", ("Zemebodor",): "18:00", ("Belepim",): "16:00", ("Belozu",): "15:00", ("Belepim", "Kelodor"): "17:00", ("Nowhere",): None}
SAID = {"state": "7 to 8 pm", "lga": "5 to 6 pm", "ward": "4 to 5 pm"}
PLACE = {"state": "Zemebodor", "lga": "Belepim", "ward": "Belozu"}


def one(level, value):
    return {"dimension": level, "op": "in" if isinstance(value, list) else "eq", "value": value}


class StandIn:
    """Sees everything, as a national reader does. Answers from LAST by the places it is asked about."""

    def __init__(self, knows=True):
        self.knows, self.asked = knows, []

    def pack(self):
        dims = [{"key": k, "label": v, "type": "string", "entity": "visits"} for k, v in (("campaign", "Campaign"), ("state", "State or county"), ("lga", "LGA or district"), ("ward", "Ward"), ("facility", "Health facility"), ("cycle", "Cycle"))]
        ms = [{"key": k, "label": k.capitalize(), "entity": "visits", "format": "number", "nature": "adds"} for k in ("tasks", "records")]
        return {"pack": "campaign", "source": "test", "boards": [], "entities": {}, "catalogue": {"dimensions": dims, "measures": ms}}

    def pack_yaml(self):
        return ""

    def explain(self, query):
        return {}

    def ask(self, query, now):
        self.asked.append(query)
        named = [f for f in query.get("filters") or [] if f["dimension"] in ("state", "lga", "ward", "facility")]
        places = tuple(x for f in named for x in (f["value"] if isinstance(f["value"], list) else [f["value"]]))
        if query["kind"] == "data_up_to":
            if not self.knows:
                raise Refused("not a question it knows")
            h = LAST[places]
            return {"data": {"day": h and "2026-08-31", "hour": h, "from": h and f"2026-08-31T{h}", "to": None}}
        if query["kind"] == "series" and query["measure"] == "tasks":
            return {"data": {"rows": [{"group": f"2026-08-31T{t}+00:00", "value": 5} for t in ("08:00", LAST[places])] if LAST[places] else []}}
        return {"data": {"rows": []}, "describes": ""}


def report(filters=(), part=(), **more):
    q = {"kind": "breakdown", "measure": "records", "dimension": "facility", "limit": 5, "filters": list(part)}
    return {"title": "Visits", "campaign": "SMC 2026", "filters": [CAMPAIGN, *filters], "sections": [{"id": "a", "title": "Visits", "show": "table", "query": q}], **more}


def build(spec, lens=None, fmt="pdf"):
    return model.write_out(spec, "national", lens or StandIn(), fmt, now="2026-09-01T00:00:00Z")


class LastData(unittest.TestCase):
    def says(self, doc, hours):
        """The line under the title, "Last data" beside it and the sentence in an empty part: all the same."""
        want = f"31 August 2026, {hours}"
        self.assertEqual(doc["fresh"], f"Data up to {want}")
        self.assertIn(f"Data up to {want}", doc["under"])
        self.assertTrue(doc["sections"][0]["message"].endswith(f" The last data is from {want}."), doc["sections"][0]["message"])
        self.assertEqual(json.dumps(doc, default=str).count(" pm"), json.dumps(doc, default=str).count(hours) + json.dumps([doc["generated"], doc["data_time"]]).count(" pm"))

    def test_a_national_reader_of_a_report_about_one_place(self):
        for level, name in PLACE.items():
            with self.subTest(level):
                self.says(build(report([one(level, name)])), SAID[level])
        self.says(build(report([one("lga", ["Belepim", "Kelodor"])])), "6 to 7 pm")

    def test_a_report_about_everywhere(self):
        self.says(build(report()), "8 to 9 pm")

    def test_every_part_about_the_same_place(self):
        self.says(build(report(part=[one("lga", "Belepim")])), "5 to 6 pm")

    def test_worked_out_from_the_counts_when_the_question_is_not_known(self):
        self.says(build(report([one("lga", "Belepim")]), StandIn(knows=False)), "5 to 6 pm")

    def test_only_campaign_and_place_are_asked_about(self):
        lens = StandIn()
        build(report([one("lga", "Belepim"), one("cycle", "2"), {"dimension": "ward", "op": "neq", "value": "Belozu"}]), lens)
        asked = [q["filters"] for q in lens.asked if q["kind"] == "data_up_to"]
        self.assertEqual(asked, [[CAMPAIGN, one("lga", "Belepim")]])

    def test_a_place_without_records_is_named(self):
        doc = build(report([one("ward", "Nowhere")]))
        self.assertIn("This campaign has no records in Nowhere", doc["sections"][0]["message"])


if __name__ == "__main__":
    unittest.main()

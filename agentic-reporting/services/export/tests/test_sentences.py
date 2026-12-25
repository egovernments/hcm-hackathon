"""The sentences of a message: one wording with the page (tests/sentences.json), and nothing said that the reader's own answers don't give."""
import json, pathlib, re, time, unittest
from unittest import mock

from exporter import model, sentences, wording
from exporter.lens import Lens, Refused
from tests.test_cycles import ONE, THREE, TWO, cycle, report

CASES = json.loads((pathlib.Path(__file__).parent / "sentences.json").read_text())
BY_CYCLE = {"id": "c", "title": "By cycle", "show": "table", "query": {"kind": "breakdown", "dimension": "cycle", "measure": "target_achievement", "limit": 10}}


class Asked:
    """The real data service, but some answers are refused or lack a figure."""

    def __init__(self, role, refuse=lambda q: False, change=lambda q, data: None):
        self.real, self.refuse, self.change, self.seen = Lens(role, time.monotonic() + 60), refuse, change, []

    def __getattr__(self, name):
        return getattr(self.real, name)

    def ask(self, q, now):
        self.seen.append(q)
        if self.refuse(q):
            raise Refused(403, "not for this person")
        got = json.loads(json.dumps(self.real.ask(q, now)))
        self.change(q, got["data"])
        return got


def words(role, spec, **k):
    doc = model.build(spec, role, Lens(role, time.monotonic() + 60), "pdf")
    lens = Asked(role, **k)
    sentences.more(doc, spec, lens)
    return wording.words(doc, spec)["main"], lens.seen


def at(level, *names):
    return {"dimension": level, "op": "eq" if len(names) == 1 else "in", "value": names[0] if len(names) == 1 else list(names)}


def with_cycles(*filters):
    r = report([list(filters)])
    r["sections"].append(BY_CYCLE)
    return r


class OneWording(unittest.TestCase):
    def test_trend(self):
        for x in CASES["trend"]:
            with self.subTest(x["case"]):
                n = x.get("numbers") or [1, 2, 3]
                cycles = [(i, d / t if t and d is not None else None, t, r) for i, (d, t, r) in zip(n, x["cycles"])]
                self.assertEqual(sentences.trend(cycles, [(a, t) for a, t, _ in x.get("clinics", [])]), x["says"])

    def test_started(self):
        for x in CASES["started"]:
            with self.subTest(x["case"]):
                self.assertEqual(sentences.started(x["overall"], x["there"], x["left"], x["last"]), x["text"] and {"text": x["text"], "short": x["short"]})

    def test_districts(self):
        for x in CASES["districts"]:
            with self.subTest(x["case"]):
                self.assertEqual(sentences.furthest([tuple(r) for r in x["rows"]], x.get("about", {})), x["says"])

    def test_reached(self):
        for x in CASES["reached"]:
            with self.subTest(x["case"]):
                self.assertEqual(sentences.reached(x["place"], x["done"] / x["target"]), x["says"])


class Look(unittest.TestCase):
    def test_the_first_place(self):
        """The mail may add what was found there, so it is told which place, and from which area, days and cycles."""
        for x in CASES["look"]:
            with self.subTest(x["case"]):
                got = words(x["role"], report([x["filters"]], **({"dates": x["dates"]} if "dates" in x else {})))[0]
                f = got["first"]
                self.assertEqual((got["look"], f and [f["level"], f["place"], f["text"], f["about"]]), (x["says"], x["first"]))
                if f:
                    self.assertEqual((f["about"], f["area"]), (got["about"], [{"level": y["dimension"], "place": y["value"]} for y in x["filters"] if y["dimension"] == "lga"]))


class PartnerLook(unittest.TestCase):
    def look(self, spec=None, **k):
        return words("partner", spec or report([[]]), **k)[0]["look"]

    def test_nothing_when_a_district_is_held_back(self):
        for key in ("value", "treated", "target", "records"):
            def hide(q, data):
                r = next((r for r in data["rows"] if r["group"] == "Belepim"), None) if q.get("dimension") == "lga" else None
                if r:
                    (r if key == "value" else r["values"])[key] = None
            with self.subTest(key):
                self.assertEqual(self.look(change=hide), "")

    def test_no_district_under_the_line(self):
        def fine(q, data):
            for r in data["rows"]:
                r["value"] = max(r["value"], .7)
        self.assertEqual(self.look(change=fine), "No district is under 70% of its target.")
        self.assertEqual(self.look(report([[cycle("neq", ONE)]]), change=fine), "")

    def test_somebody_else_reading_the_partner_form(self):
        """One state has to be chosen, by the reader's own area or by a filter."""
        spec = lambda *f: {**report([list(f)]), "audience": "partner"}
        self.assertEqual(words("national", spec(at("state", "Zemebodor")))[0]["look"], "Look first at Dovavimi: 50.9% of its target.")
        for f in ([], [at("state", "Zemebodor", "Tovunambo")], [at("state", "Zemebodor"), at("lga", "Dovavimi")]):
            with self.subTest(f):
                got, asked = words("national", spec(*f))
                self.assertEqual((got["look"], got["first"], [q for q in asked if q.get("dimension") == "lga"]), ("", None, []))

    def test_small_counts(self):
        def few(q, data):
            data["rows"] = [{"group": "Dovavimi", "value": .6, "values": {"treated": 12, "target": 20, "records": 14}}]
        self.assertEqual(self.look(report([[cycle("neq", ONE)]]), change=few), "")  # 8 still to reach
        self.assertEqual(self.look(change=lambda q, data: [r["values"].update(records=4) for r in data["rows"]] and None), "")

    def test_refused_or_switched_off(self):
        self.assertEqual(self.look(refuse=lambda q: q.get("dimension") == "lga"), "")
        with mock.patch.object(sentences, "PARTNER_LOOK", False):
            got, asked = words("partner", report([[]]))
        self.assertEqual((got["look"], got["first"], [q for q in asked if q.get("dimension") == "lga"]), ("", None, []))

    def test_no_file_changes(self):
        """The extra answers sit in one drawer of the document that no file and no page opens, and only /words fills it."""
        spec = with_cycles()
        doc = model.build(spec, "partner", Lens("partner", time.monotonic() + 60), "pdf")
        before = json.dumps(doc, default=str, sort_keys=True)
        sentences.more(doc, spec, Asked("partner"))
        self.assertIn("Look first at Dovavimi", doc["more"]["look"])
        self.assertEqual(json.dumps({k: v for k, v in doc.items() if k != "more"}, default=str, sort_keys=True), before)
        root = pathlib.Path(sentences.__file__).parent
        self.assertEqual([p.name for p in sorted(root.glob("*.py")) if re.search(r"""["']more["']""", p.read_text())], ["main.py", "sentences.py"])


class Plain(unittest.TestCase):
    def says(self, spec, plain, role="national"):
        got = words(role, spec)[0]
        self.assertEqual(got["plain"], plain)
        return got

    def test_whole_cycles_and_days(self):
        self.says(report([[]]), "The campaign reached 85.2% of its target.")
        self.says(report([[cycle("in", [ONE, TWO])]]), "The campaign reached 87.4% of its target in Cycle 1 and Cycle 2.")
        self.says(report([[cycle("eq", THREE)]]), "The campaign reached 80.7% of its target from 27 to 31 August 2026: 40,106 of 49,680.")
        self.says(report([[]], dates={"from": "2026-08-28", "to": "2026-08-28"}), "The campaign reached 82.0% of its target on 28 August 2026: 8,147 of 9,936.")

    def test_places(self):
        self.says(report([[at("lga", "Dovavimi")]]), "Dovavimi reached 50.9% of its target.")
        got = self.says(report([[at("lga", "Dovavimi", "Kelodor")]]), "Dovavimi and Kelodor reached 69.3% of their target: 21,504 of 31,035.")
        self.assertIsNone(got["trend"])

    def test_a_health_facility_is_its_own_place(self):
        got = words("national", report([[at("facility", "Velunaka Clinic")]]))[0]
        self.assertEqual((got["look"], got["first"]["place"], got["first"]["area"]), ("", "Velunaka Clinic", [{"level": "facility", "place": "Velunaka Clinic"}]))

    def test_nothing_recorded_is_never_a_share(self):
        got = self.says(report([[at("lga", "Nowhere")]]), "Nothing recorded yet in Nowhere for SMC 2026.")
        self.assertEqual((got["trend"], got["started"], got["result"]), (None, None, None))

    def test_a_ward_is_named_with_its_district(self):
        """Where the place isn't the subject. As the subject it keeps its bare name: “Belozu reached …”."""
        r = report([[]], [at("lga", "Belepim"), at("ward", "Belozu")])
        r["sections"][0]["query"]["measure"] = "households_missed"
        self.says(r, "18 enrolled households still to visit in Belozu ward, Belepim.")
        self.assertTrue(words("national", report([[]], [at("lga", "Belepim"), at("ward", "Belozu")]))[0]["plain"].startswith("Belozu reached "))
        self.assertEqual(sentences.spot({}, [at("ward", "Belozu"), at("facility", "F1")]), "F1, Belozu ward")

    def test_other_figures(self):
        r = report([[], []])
        for s, m in zip(r["sections"], ("tasks", "success_rate")):
            s["query"]["measure"] = m
        self.says(r, "139,152 visits so far, 92.4% of them successful.")

    def test_only_girls_is_not_the_target_of_everybody(self):
        self.assertIsNone(words("national", report([[at("gender", "Female")]]))[0]["plain"])

    def test_pure(self):
        self.assertEqual(sentences.no_target("Zemebodor", 248, "treatments", " from 3 to 5 July 2026"), "No target set for Zemebodor from 3 to 5 July 2026: 248 treatments given, and we can't say if that is enough.")
        self.assertEqual(sentences.figure([("tasks", "Visits", 200, "200")], " in Belepim", ""), "200 visits so far in Belepim.")
        self.assertEqual(sentences.figure([("refusal_rate", "refusals", .27, "27.0%")], " in Zemebodor", ""), "Refusals in Zemebodor: 27.0%.")
        self.assertEqual(sentences.figure([("died", "deaths", "Under 10", "Under 10")], " in Zemebodor", ""), "Deaths in Zemebodor: Under 10.")

    def test_different_days_say_nothing(self):
        got = words("national", report([[cycle("in", [ONE, TWO])], []]))[0]
        self.assertEqual((got["none"], got["plain"], got["trend"], got["started"]), ("mixed", None, None, None))


class Trend(unittest.TestCase):
    def test_for_our_own_people(self):
        for role, text in (("national", "It fell from 88.1% in cycle 1 to 80.7% in cycle 3."), ("state", "It fell from 86.9% in cycle 1 to 79.2% in cycle 3."), ("district", "It fell from 91.4% in cycle 1 to 85.7% in cycle 3.")):
            with self.subTest(role):
                self.assertEqual(words(role, report([[]]))[0]["trend"], text)
        self.assertEqual(words("national", report([[cycle("neq", ONE)]]))[0]["trend"], "It fell from 86.8% in cycle 2 to 80.7% in cycle 3.")

    def test_none_for_one_cycle_or_days(self):
        for spec in (report([[cycle("eq", TWO)]]), report([[]], dates={"from": "2026-08-02", "to": "2026-08-31"})):
            self.assertIsNone(words("national", spec)[0]["trend"])

    def test_a_partner_reads_it_from_their_own_figures(self):
        for spec in (report([[]]), with_cycles()):
            self.assertEqual(words("partner", spec)[0]["trend"], "It fell from 86.9% in cycle 1 to 79.2% in cycle 3.")
        with mock.patch.object(sentences, "PARTNER_TREND", False):
            got, asked = words("partner", report([[]]))
        self.assertEqual((got["trend"], [q for q in asked if q.get("dimension") == "cycle"]), (None, []))

    def test_a_partner_with_one_cycle_held_back(self):
        for key in ("value", "treated", "target", "records"):
            for held in (None, 4):
                def hide(q, data):
                    for r in data["rows"]:
                        if r["group"] == TWO and key == "value":
                            r["value"] = None
                        elif r["group"] == TWO:
                            r["values"][key] = held
                with self.subTest(key=key, held=held):
                    got = words("partner", with_cycles(), change=hide)[0]
                    self.assertIsNone(got["trend"])
                    self.assertEqual(got["plain"], "Zemebodor reached 83.5% of its target.")

    def test_a_partner_with_one_cycle_missing(self):
        got = words("partner", with_cycles(), change=lambda q, data: data["rows"].pop())[0]
        self.assertIsNone(got["trend"])

    def test_a_refused_question_takes_only_its_own_sentence(self):
        full = words("national", report([[]]))[0]
        got = words("national", report([[]]), refuse=lambda q: q.get("dimension") == "cycle")[0]
        self.assertEqual(got, {**full, "trend": None})


    def test_held_back_is_never_zero_for_our_own_people_either(self):
        for key, value in (("treated", None), ("target", None), ("records", None)):
            def hide(q, data):
                for r in data["rows"]:
                    if q.get("dimension") == "cycle" and r["group"] == THREE:
                        r["value"], r["values"][key] = None, value
            with self.subTest(key):
                self.assertIsNone(words("national", report([[]]), change=hide)[0]["trend"])


class Started(unittest.TestCase):
    """The made-up campaign has started everywhere, so the answers about places are set here."""
    ROWS = [{"facility": "A", "place_state": "Postponed"}] * 12 + [{"facility": "B", "place_state": "Not started yet, as far as we can tell"}] * 30

    def answer(self, q, data):
        if q.get("entity") == "sync_cycles":
            data["records"], data["truncated"] = self.ROWS, False
        elif q.get("measures") == [sentences.STARTED]:
            data["rows"] = [{"value": .72, "values": {sentences.STARTED: .93}}]

    def test_said(self):
        got = words("national", report([[]]), change=self.answer)[0]
        self.assertEqual(got["started"], {"text": "93.0% where the campaign has started. Left out: 12 communities postponed, 30 not started.", "short": "93.0% where the campaign has started."})

    def test_never_asked_for_a_partner(self):
        got, asked = words("partner", with_cycles(), change=self.answer)
        self.assertIsNone(got["started"])
        self.assertFalse([q for q in asked if q.get("entity") or sentences.STARTED in q.get("measures", [])])

    def test_refused_or_cut_short(self):
        full = words("national", report([[]]), change=self.answer)[0]
        cut = lambda q, data: (self.answer(q, data), data.update(truncated=True) if q.get("entity") else None)
        for k in ({"change": self.answer, "refuse": lambda q: q.get("entity") == "sync_cycles"}, {"change": self.answer, "refuse": lambda q: q.get("measures") == [sentences.STARTED]}, {"change": cut}):
            self.assertEqual(words("national", report([[]]), **k)[0], {**full, "started": None})

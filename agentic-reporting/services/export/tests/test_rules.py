"""Rules that need no running service, so the automatic checks include them: which finished documents may be for partners
(exporter/finished.py), and how figures and dates are written (exporter/fmt.py)."""
import unittest
from datetime import datetime, timezone

from exporter import finished, fmt, policy
from exporter.lens import Denied
from exporter.model import BadSpec

NOW = datetime(2026, 9, 2, 15, 30, tzinfo=timezone.utc)  # a Wednesday
utc = lambda *a: datetime(*a, tzinfo=timezone.utc)


def document(header=("Made-up data",), **more):
    return {"version": 1, "lang": "en", "title": "Results", "header": list(header), "blocks": [{"type": "text", "paragraphs": ["Some words."]}], **more}


def check(doc, role=None):
    return finished.check(doc, policy.config()["finished"], role)


class PartnerDocuments(unittest.TestCase):
    """A finished document for partners may only come from made-up data, and has to say so in its header. In doubt it is refused."""
    REAL = "Anonymised data. Totals only, not for sharing"

    def refused(self, doc, role=None):
        with self.assertRaises(Denied) as e:
            check(doc, role)
        self.assertEqual((e.exception.status, str(e.exception)), (403, policy.NO_PARTNER_VERSION))

    def test_refused_wherever_partners_are_named(self):
        for more in ({"title": "Results for partners"}, {"subtitle": "Partner version"}, {"kind": "PARTNER REPORT"}, {"title": "Résultats pour les partenaires"}, {"subtitle": "Version destinée aux Partenaires"}):
            with self.subTest(more):
                self.refused(document([self.REAL], **more)); self.refused(document(["Draft"], **more))
                check(document(["Made-up data"], **more)); check(document(["Draft", "Données fictives"], **more))
        self.refused(document([self.REAL, "This version is for partners."])); self.refused(document(["Pour les partenaires"]))

    def test_refused_for_a_partner_whatever_it_says(self):
        self.refused(document([self.REAL]), "partner"); self.refused(document(["Draft"]), "partner"); check(document(), "partner")

    def test_the_line_has_to_begin_with_it(self):
        for line in ("Not made-up data", "This is no made-up data", "Real and made-up data", "Pas de données fictives"):
            with self.subTest(line):
                self.refused(document([line]), "partner")
        # Said in the text or the title it does not count: only the header is printed on every page.
        self.refused(document(["Draft"], title="Made-up data", subtitle="Made-up data"), "partner")

    def test_internal_documents_may_hold_real_data(self):
        for role in (None, "national", "state", "district"):
            self.assertEqual(check(document([self.REAL]), role)["header"], [self.REAL])

    def test_the_header_cannot_be_left_out(self):
        for header in ([], ["  "], ["\u202e"]):
            with self.assertRaises(BadSpec):
                check(document(header))

    def test_charts_hold_the_figure_as_written_for_partners_only(self):
        chart = {"type": "chart", "title": "Share", "chart": "bar", "unit": "percent", "rows": [{"name": "A", "value": 0.8353607, "shown": "83.5%"}, {"name": "B", "value": None, "shown": ""}]}
        value = lambda d, role=None: [r["value"] for r in check({**d, "blocks": [chart]}, role)["blocks"][0]["rows"]]
        self.assertEqual(value(document()), [0.8353607, None]); self.assertEqual(value(document(), "partner"), [0.835, None]); self.assertEqual(value(document(title="For partners")), [0.835, None])

    def test_the_figure_as_it_is_written(self):
        for v, shown, unit, want in ((0.8353607, "83.5%", "percent", 0.835), (0.8353607, "83,5\u00a0%", "percent", 0.835), (0.8353607, "84 %", "percent", 0.84), (-0.0512, "\u22125.1%", "percent", -0.051), (0.0512, "+5.1%", "percent", 0.051),
                                     (1234.5678, "1,235", "count", 1235), (1234.5678, "1\u202f235", "count", 1235), (1234.5678, "1.235", "count", 1235), (12.34, "12,3", "count", 12.3), (149040.0, "149,040", "count", 149040),
                                     (0.8353607, "about four in five", "percent", 0.835), (0.8353607, "12%", "percent", 0.835), (None, "–", "percent", None)):
            with self.subTest(shown=shown):
                self.assertEqual(finished.as_shown(v, shown, unit), want)


class Figures(unittest.TestCase):
    def test_numbers(self):
        for v, kind, want in ((149040, "number", "149,040"), (149040.0, "number", "149,040"), (0, "number", "0"), (None, "number", "–"), ("", "number", "–"), ("Under 10", "number", "Under 10"), (1234.5, "number", "1,234"), (45.67, "number", "45.7"), (4.567, "number", "4.57"),
                              (0.8353607, "percent", "83.5%"), (0.9496, "percent", "94.9%"), (0.0, "percent", "0.0%"), (1.0, "percent", "100.0%"), (12.5, "percent", "1,250.0%"), (None, "percent", "–"), ("Too few to show", "percent", "Too few to show"), (12, "duration", "12.0"), (-0.051, "percent", "-5.1%")):
            with self.subTest(v=v, kind=kind):
                self.assertEqual(fmt.number(v, kind), want)
        self.assertEqual([fmt.number(v, "percent", True) for v in (0.051, -0.051, 0)], ["+5.1%", "-5.1%", "0.0%"])

    def test_the_stored_number_is_the_printed_one(self):
        for v, kind, want in ((0.8353607732044659, "percent", 0.835), (0.9496, "percent", 0.949), (1234.5678, "number", 1235), (45.67, "number", 45.7), (4.567, "number", 4.57), (12.34, "duration", 12.3), (9.0765432, "geo", 9.08), (149040, "number", 149040), (None, "percent", None), ("Not shown", "percent", "Not shown")):
            self.assertEqual(fmt.printed(v, kind), want, (v, kind))

    def test_status_words(self):
        self.assertEqual([fmt.status_word(x) for x in ("LOW", "NO TARGET", "LOW ACTIVITY", None, "NG_ST_LGA1")], ["Low", "No target", "Low activity", "(not recorded)", "NG_ST_LGA1"])
        self.assertEqual([fmt.status_cell(x) for x in ("NO RECORDS", "HIGH")], ["–", "High"])
        self.assertEqual(fmt.verdict({"value": "No records", "status": "NO RECORDS", "text": "target of 500"}), ["No records", "target of 500"])


class Dates(unittest.TestCase):
    def setUp(self):
        fmt.use_zone(None); self.addCleanup(fmt.use_zone, None)

    def test_midnight_belongs_to_the_day_before(self):
        self.assertEqual(fmt.upto(utc(2026, 9, 1)), "Data up to 31 August 2026"); self.assertEqual(fmt.upto(utc(2026, 9, 1, 20)), "Data up to 1 September 2026, 8:00 pm UTC")

    def test_the_campaigns_own_time(self):
        self.assertEqual(fmt.when(utc(2026, 8, 31, 23, 30)), "31 August 2026, 11:30 pm UTC"); fmt.use_zone("Africa/Lagos")
        self.assertEqual(fmt.when(utc(2026, 8, 31, 23, 30)), "1 September 2026, 12:30 am"); self.assertEqual(fmt.bucket("2026-08-31T23:00:00Z", "hour"), "1 Aug, 12:00 am".replace("Aug", "Sep"))

    def test_both_ends_are_counted(self):
        self.assertEqual([fmt.span(datetime(*a), datetime(*b)) for a, b in (((2026, 7, 3), (2026, 7, 5)), ((2026, 7, 2), (2026, 8, 31)), ((2025, 12, 30), (2026, 1, 2)), ((2026, 7, 3), (2026, 7, 3)))], ["3 to 5 July 2026", "2 July to 31 August 2026", "30 December 2025 to 2 January 2026", "3 July 2026"])

    def test_ranges(self):
        for t, want in (({"from": "2026-07-02", "to": "2026-09-01"}, (utc(2026, 7, 2), utc(2026, 9, 1))), ({"last": "24h"}, (utc(2026, 9, 1, 15, 30), NOW)), ({"last": "7d"}, (utc(2026, 8, 26, 15, 30), NOW)), ({"period": "day"}, (utc(2026, 9, 2), NOW)), ({"period": "day", "offset": -1}, (utc(2026, 9, 1), utc(2026, 9, 2))),
                        ({"period": "week"}, (utc(2026, 8, 31), NOW)), ({"period": "week", "offset": -1}, (utc(2026, 8, 24), utc(2026, 8, 31))), ({"period": "week", "offset": -1, "count": 2}, (utc(2026, 8, 17), utc(2026, 8, 31))), ({"period": "month", "offset": -1}, (utc(2026, 8, 1), utc(2026, 9, 1))), ({"period": "month", "offset": -1, "count": 3}, (utc(2026, 6, 1), utc(2026, 9, 1))),
                        ({"period": "quarter"}, (utc(2026, 7, 1), NOW)), ({"period": "year", "offset": -1}, (utc(2025, 1, 1), utc(2026, 1, 1))), ({"last": "soon"}, None), ({}, None), (None, None)):
            with self.subTest(t):
                self.assertEqual(fmt.resolve_time(t, NOW), want)

    def test_ranges_in_words(self):
        for t, want in (({"from": "2026-07-02", "to": "2026-09-01"}, "2 Jul 2026 to 31 Aug 2026"), ({"from": "2026-07-02", "to": "2026-07-03"}, "2 Jul 2026"), (None, "all dates"), ({"last": "2h"}, "2 September 2026, 1:30 pm UTC to 2 September 2026, 3:30 pm UTC")):
            self.assertEqual(fmt.time_words(t, NOW), want)

    def test_points_in_time(self):
        self.assertEqual([fmt.bucket("2026-08-03", g) for g in ("day", "month", "quarter", "year")], ["3 Aug 2026", "Aug 2026", "Q3 2026", "2026"]); self.assertEqual(fmt.bucket("Cycle 1"), "Cycle 1")
        self.assertEqual([fmt.at("2026-08-03", g) for g in ("day", "week", "month")], ["on 3 August", "in the week of 3 August", "in Aug 2026"])


class Text(unittest.TestCase):
    def test_nothing_hidden_in_what_people_type(self):
        self.assertEqual(fmt.clean("a\x00b\u202ec\r\nd\u2069"), "abc\nd"); self.assertEqual(fmt.clean(None), ""); self.assertEqual(fmt.clean("x" * 30, 10), "x" * 10); self.assertEqual(fmt.one_line(" a \n  b\t c "), "a b c")

    def test_bold_and_lists(self):
        self.assertEqual(fmt.rich("Look **here** now\n\n- one\n• two\n3. three"), [(False, [("Look ", False), ("here", True), (" now", False)]), (True, [("one", False)]), (True, [("two", False)]), (False, [("3. three", False)])])
        self.assertEqual(fmt.plain("**A**\n- b"), "A\n• b")


if __name__ == "__main__":
    unittest.main()

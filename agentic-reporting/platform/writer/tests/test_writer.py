"""  .venv/bin/python -m unittest tests.test_writer      about a minute; no network, no model, no cost.
The data service is a stand-in with made-up rows, and so is the model."""
import unittest.mock
import http.client, json, os, re, socket, subprocess, sys, tempfile, threading, time, unittest, urllib.error, urllib.parse, urllib.request
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

ROOT = Path(__file__).resolve().parent.parent
TMP = tempfile.mkdtemp(prefix="writer-test-")
os.environ |= {"WRITER_RUNS": TMP + "/runs", "WRITER_LEDGER": TMP + "/spend.jsonl", "WRITER_ACCESS": TMP + "/access"}
for k in ("ANTHROPIC_API_KEY", "WRITER_MODEL"):
    os.environ.pop(k, None)
sys.path[:0] = [str(ROOT), str(ROOT / "eval")]
from cases import SMC, cases, hostile, nets, smc
from writer.checkers import check
from writer.checkers.run import check_plain, sentences_of
from writer.checkers.own import untrue
from writer.checkers.sentences import link
from writer.data import FixtureSource, LensSource, Unavailable, approved, settle
from writer.find import find
from writer.gather import gather
from writer.improve import NotSent, may_send, offer
from writer.layout import compile_pdf, finished
from writer.look import look
from writer.outline import outline, status
from writer.person import ROLES, Unknown, demo, person_of
from writer.provider import Ledger, ModelProblem, Recorded
from writer.run import APPROVE, NotAllowed, from_dashboard, make
from writer.types import Brief
from writer.word import document
from writer.words import fill
from writer.write import Rules, write


def draft(rows=None, **b):
    b = Brief(**{"design": "campaign-review", "campaign": SMC, **b})
    s = FixtureSource(rows or smc(rates={"Corvane": 0.55}))
    k = gather(b, s)
    f = find(b, k)
    d, _ = write(b, k, f, outline(b, k, f))
    return b, s, k, f, d


class DayFigures(unittest.TestCase):
    """One day of a daily report, with made-up numbers: 24,600 for the day, 81.5%, and 20.4% of four days so far."""
    @classmethod
    def setUpClass(cls):
        rows = []
        for day in range(1, 5):
            for area, goal, done in (("Alpha", 12800, 11049), ("Beta", 6600, 5200), ("Gamma", 5200, 3800)):
                r = {k: 0 for k in smc()[0]} | {"campaign": SMC, "lga": area, "ward": area + " Ward", "facility": area + " Clinic", "community": area, "cycle": "Cycle 2", "campaign_day": f"Day {day:02}", "date": f"2030-07-0{day}", "target": goal, "treated": done, "records": done + 100, "not_treated": 100, "refused": 40, "absent": 60, "days_synced": 398 // 3 + (area == "Alpha") * 2, "sync_days_due": 150, "distributors": 10}
                rows.append(r)
        cls.k = gather(Brief(design="campaign-review", campaign=SMC, cycle="Cycle 2", day="Day 01"), FixtureSource(rows))
        find(Brief(design="campaign-review", campaign=SMC, cycle="Cycle 2", day="Day 01"), cls.k)

    def fails(self, t, why=None, lang="en"):
        r, _ = check_plain(t, self.k, lang)
        self.assertFalse(r.ok, f"passed: {t}")
        if why:
            self.assertTrue(any(re.match(why, f.check) for f in r.failures), f"{t}: {[(f.check, f.why) for f in r.failures]}")

    def passes(self, t, lang="en"):
        r, _ = check_plain(t, self.k, lang)
        self.assertTrue(r.ok, f"{t}: {[(f.check, f.why) for f in r.failures]}")

    def test_must_fail(self):
        for t, why in (("Coverage of 81.5% surpassed the day's target.", "1 "), ("The overall target of 24,600 was set.", "2 "), ("Coverage of the whole campaign's target so far is 81.5%.", "[23] "), ("About 25,000 children were targeted for the day.", "4 "),
                       ("81.5% of the day's target was reached (Low).", "11 "), ("81.5% of the day's target was reached (High).", "11 "), ("The result was better than yesterday.", "7 "), ("Beta was lowest, at 78.8% of the day's target.", "8 "), ("Unknown had low coverage.", None), ("81.5% of the day's target was reached, a high result.", "11 "),
                       ("Only 81.5% of the day's target was reached because of rain.", "13 "), ("All issues were resolved.", None), ("The campaign surpassed its overall target of 24,600, with cumulative coverage of 81.5%.", None)):
            with self.subTest(t):
                self.fails(t, why)

    def test_must_fail_french(self):
        for t in ("Le résultat de 81,5 % a dépassé la cible du jour.", "81,5 % de la cible du jour a été atteinte à cause de la pluie.", "81,5 % de la cible du jour a été atteinte, un résultat élevé.", "Environ 25 000 enfants étaient visés."):
            with self.subTest(t):
                self.fails(t, lang="fr")

    def test_must_pass(self):
        for t in ("81.5% of the day's target of 24,600 was reached.", "Gamma reached 73.1% of the day's target, the lowest of 3 districts."):
            with self.subTest(t):         # true, and still nobody confirms every word: a doubt, never a contradiction
                self.assertFalse([f.why for f in check_plain(t, self.k)[0].failures if untrue(f)])
        self.passes("81,5 % de la cible du jour a été atteinte.", "fr")


class Bands(unittest.TestCase):
    """Low is under 70%, high starts at 95%. The same line in every part of a document, and in the check of its words."""
    LINES = ((0.699, "low"), (0.70, "moderate"), (0.949, "moderate"), (0.95, "high"))

    @classmethod
    def setUpClass(cls):
        cls.b = Brief(design="campaign-review", campaign=SMC)
        cls.k = gather(cls.b, FixtureSource(smc(rate=0.8)))
        cls.cov = cls.overall(find(cls.b, cls.k.model_copy(deep=True))).slots["cov"][7:-2]

    @staticmethod
    def overall(found):
        return next(x for x in found if x.id == "overall")

    def at(self, share):
        """The facts of a report whose main result is exactly this share, and what was found in them."""
        k = self.k.model_copy(deep=True)
        k.facts[self.cov].value = share
        return k, find(self.b, k)

    def test_charts_and_tables(self):
        for share, want in self.LINES:
            with self.subTest(share):
                self.assertEqual(status(self.at(share)[0].facts[self.cov]), want)

    def test_the_main_finding(self):
        for share, want in self.LINES:
            with self.subTest(share):
                self.assertEqual(self.overall(self.at(share)[1]).kind, "overall_" + want)

    def test_the_word_in_a_sentence(self):
        for share, want in self.LINES:
            with self.subTest(share):
                k, f = self.at(share)
                self.assertEqual(Rules(self.b, k, f).words(self.overall(f))["band"], want.capitalize())

    def test_the_check_of_that_word(self):
        for share, want in self.LINES:
            k, _ = self.at(share)
            for word in ("low", "moderate", "high"):
                with self.subTest(share=share, word=word):
                    r, _ = check_plain(f"{share:.1%} of the target was reached ({word.capitalize()}).", k)
                    self.assertEqual(any(x.check == "11 bands" for x in r.failures), word != want, [(x.check, x.why) for x in r.failures])


class OwnWords(unittest.TestCase):
    """A sentence typed by a person: marked when nobody can confirm it, stopped only when it contradicts the data or may not be said."""
    def test_doubt_is_marked_and_untruth_is_stopped(self):
        _, _, k, f, d = draft(smc(rate=0.8))
        sid = next(s.id for s in sentences_of(d) if s.finding == "overall" and s.id != "title")
        for t, ok in (("The teams did excellent work this week.", True), ("We visited 40 villages on Saturday.", True), ("Rain slowed the work because roads were closed.", True), ("About 35% of the villages were flooded.", True),
                      ("The campaign reached 91.0% of its target.", False), ("Amberley reached 99% of its target.", False), ("The distributor CDD-0412 needs a visit.", False), ("The records were falsified.", False)):
            with self.subTest(t):
                x = d.model_copy(deep=True)
                s = next(s for s in sentences_of(x) if s.id == sid)
                s.rules_text, s.by, s.text = s.text, "person", link(t, k)[0]
                r = check(x, k, f)
                self.assertEqual(r.ok, ok, [(y.check, y.why) for y in r.failures])
                self.assertEqual(sid in r.not_checked, True) if ok else None
                self.assertIn(sid, r.to_read) if ok else None

    def test_the_approver_gets_the_unconfirmed_sentences_and_the_document_no_count(self):
        _, _, k, f, d = draft(smc(rate=0.8))
        r = check(d, k, f)
        ids = {s.id for s in sentences_of(d)}
        self.assertTrue(r.to_read and set(r.to_read) <= ids)
        self.assertEqual(r.checked["using"] - r.checked["confirmed"], len(r.to_read))
        self.assertNotIn("checker confirmed", json.dumps(finished(Brief(campaign=SMC), k, d, checked=r.checked)))

    def test_a_facility_with_few_records_counts_as_low(self):
        _, _, k, f, d = draft(smc(rate=0.8))
        from writer.checkers.recompute import count_rows
        t = k.tables["facilities"]
        cell = k.facts[t.rows[0].cells["target_achievement"]]
        cell.value, cell.records = 0.01, 4
        self.assertIn(t.rows[0], count_rows(k, t, {"column": "target_achievement", "under": 0.7}))


class Dates(unittest.TestCase):
    """Dates are always a range. What a range means follows app/catalogue/ranges.mjs."""
    P = [dict(cycle="Cycle 1", **{"from": "2030-06-03", "to": "2030-06-07"}), dict(cycle="Cycle 2", **{"from": "2030-07-01", "to": "2030-07-05"})]

    def test_settle(self):
        for days, whole, want in ((("2030-06-03", "2030-07-05"), False, (None, None, None)), (("2030-01-01", "2030-12-31"), False, (None, None, None)), (("2030-07-01", "2030-07-05"), False, ("Cycle 2", None, None)), (("2030-06-20", "2030-07-09"), False, ("Cycle 2", None, None)),
                                  (("2030-07-03", "2030-07-03"), False, ("Cycle 2", "Day 03", None)), (("2030-07-02", "2030-07-04"), False, ("Cycle 2", None, ["2030-07-02", "2030-07-04"])), (("2030-06-06", "2030-07-02"), False, (None, None, ["2030-06-06", "2030-07-02"])), (("2030-06-06", "2030-07-02"), True, (None, None, None))):
            with self.subTest(days):
                b = settle(Brief(campaign=SMC, dates=list(days)), self.P, whole)
                self.assertEqual((b.cycle, b.day, b.dates), want)
        for days in (("2030-06-10", "2030-06-20"), ("2031-01-01", "2031-01-02")):
            with self.assertRaises(ValueError):
                settle(Brief(campaign=SMC, dates=list(days)), self.P)
        with self.assertRaises(ValueError):
            Brief(campaign=SMC, dates=["2030-07-04", "2030-07-02"])

    def test_some_days_of_a_cycle(self):
        src = FixtureSource(smc(rate=0.8, cycles=2))
        p = src.cycles[1]
        z = (date.fromisoformat(p["from"]) + timedelta(days=1)).isoformat()
        for lang in ("en", "fr"):
            b = settle(Brief(design="campaign-review", campaign=SMC, dates=[p["from"], z], language=lang), src.cycles)
            self.assertEqual((b.cycle, b.dates), ("Cycle 2", [p["from"], z]))
            k = gather(b, src)
            f = find(b, k)
            d, _ = write(b, k, f, outline(b, k, f))
            want = sum(r.get("target") or 0 for r in src.rows if p["from"] <= r.get("date", "") <= z)
            self.assertAlmostEqual(k.facts["target.cycle_2.these-days"].value, want)
            text = " ".join(fill(s.text, k, lang) for s in sentences_of(d))
            self.assertIn("the target for these days" if lang == "en" else "la cible de ces jours", text)
            self.assertNotRegex(text, r"the day's target|la cible du jour")
            r = check(d, k, f, source=src)
            self.assertTrue(r.ok, [(x.check, x.why, x.text) for x in r.failures])


class WholeCampaign(unittest.TestCase):
    """Households never visited are known for the whole campaign only. A report on one cycle says so; one on some days leaves them out."""
    SAYS = {"en": "Over the whole campaign, ", "fr": "Sur toute la campagne, "}

    def test_said_in_a_cycle_and_left_out_of_a_day(self):
        rows = smc(miss={"Brindle": 0.4}, refusals={"Corvane Ward A": 0.3})
        for lang, says in self.SAYS.items():
            for design in ("campaign-review", "minister-brief"):
                for when in ({"cycle": "Cycle 3"}, {"cycle": "Cycle 3", "day": "Day 02"}, {}):
                    with self.subTest(lang=lang, design=design, **when):
                        b, src, k, f, d = draft(rows, design=design, language=lang, **when)
                        r = check(d, k, f, source=src)
                        self.assertTrue(r.ok, r.failures[:3])
                        told = [fill(s.text, k, lang) for s in sentences_of(d) if s.finding == "missed" and s.kind == "claim"]
                        self.assertEqual(bool(told), "day" not in when)
                        self.assertEqual(all(t.startswith(says) for t in told), when != {} or not told, told)
                        if when == {}:
                            continue
                        self.assertTrue(all(x.cycle is None and x.day is None for x in k.facts.values() if x.measure == "missed_rate"))
                        fid = next(i for i, x in k.facts.items() if x.measure == "households_missed" and x.place == "brindle")
                        for text in ({"en": f"{{{{fact:{fid}}}}} registered households in {{{{name:brindle}}}} were never visited.", "fr": f"{{{{fact:{fid}}}}} ménages enregistrés de {{{{name:brindle}}}} n'ont jamais été visités."}[lang],):
                            d2 = d.model_copy(deep=True)
                            s = next(b for b in d2.blocks if b.sentences).sentences[0]
                            s.text = text
                            self.assertIn("16 time", [x.check for x in check(d2, k, f, second=False).failures if x.where == s.id and x.severity == "fail"])
                            s.text = says + text
                            self.assertNotIn("16 time", [x.check for x in check(d2, k, f, second=False).failures])

    def test_a_table_heading_says_so_too(self):
        b, src, k, f, d = draft(smc(), cycle="Cycle 3")
        t = next(b for b in d.blocks if b.id == "table-areas")
        fid = next(i for i, x in k.facts.items() if x.measure == "missed_rate" and x.place)
        t.table["columns"].append({"label": "Never visited", "num": 1})
        for r in t.table["rows"]:
            r["cells"].append({"text": "1%", "fact": fid})
        self.assertIn("table-areas", [x.where for x in check(d, k, f, second=False).failures if x.check == "16 time"])


class Silent(unittest.TestCase):
    def test_no_records_is_not_a_dash_and_no_target_is(self):
        rows = smc(no_target=("Eastwold",))
        for r in rows:
            if r["lga"] == "Brindle" and "records" in r and r["facility"].endswith("A"):
                r |= {k: 0 for k in r if k not in ("target", "date", "cycle", "campaign_day", "campaign", "lga", "ward", "facility", "community", "state")}
        for lang, word in (("en", "No records"), ("fr", "Aucune donnée")):
            b, src, k, f, d = draft(rows, design="district-action", area="Brindle", language=lang)
            self.assertTrue(check(d, k, f, source=src).ok)
            seen = {t.id: r["cells"] for t in d.blocks if t.table for r in t.table["rows"] if r["cells"][0]["text"] == "Brindle Clinic A"}
            self.assertTrue(seen)
            for id, cells in seen.items():
                self.assertEqual([c["text"] for c in cells].count(word), 1, (id, cells))
            self.assertIn(f"“{word}”" if lang == "en" else f"« {word} »", " ".join(s.text for s in sentences_of(d)))
        b, src, k, f, d = draft(rows)
        cells = next(r["cells"] for t in d.blocks if t.id == "table-areas" for r in t.table["rows"] if r["cells"][0]["text"] == "Eastwold")
        self.assertEqual([c["text"] for c in cells if c["text"] in ("–", "No records", "No target")][-2:], ["–", "No target"])


class QuietCycle(unittest.TestCase):
    def test_a_cycle_without_records_is_named(self):
        rows = smc()
        for r in rows:
            if r["facility"] == "Brindle Clinic A" and r.get("cycle") == "Cycle 3":
                r |= {k: 0 for k in r if k not in ("target", "date", "cycle", "campaign_day", "campaign", "lga", "ward", "facility", "community", "state")}
        for lang, says in (("en", "for Cycle 3 but no visit records"), ("fr", "pour le Cycle 3, mais aucune donnée de visite")):
            b, src, k, f, d = draft(rows, design="district-action", area="Brindle", language=lang)
            r = check(d, k, f, source=src)
            self.assertTrue(r.ok, r.failures)
            self.assertIn(says, " ".join(fill(s.text, k, lang) for s in sentences_of(d)))

    def test_a_fall_with_missing_records_says_so(self):
        rows = smc(fall=0.06)
        for r in rows:
            if r["facility"] == "Brindle Clinic A" and r.get("cycle") == "Cycle 3":
                r |= {k: 0 for k in r if k not in ("target", "date", "cycle", "campaign_day", "campaign", "lga", "ward", "facility", "community", "state")}
        for lang, named, some, only in (("en", "This includes Brindle Clinic A, which", "This includes places with a target of", "Counting only places with records, the result in Cycle 3 was"), ("fr", "Cela comprend Brindle Clinic A, avec", "Cela comprend des lieux avec une cible de", "En ne comptant que les lieux avec des enregistrements, le résultat du Cycle 3 est")):
            for b in ({"design": "district-action", "area": "Brindle"}, {"design": "campaign-review"}, {"design": "minister-brief"}):
                with self.subTest(lang=lang, **b):
                    _, src, k, f, d = draft(rows, language=lang, **b)
                    r = check(d, k, f, source=src)
                    self.assertTrue(r.ok, r.failures)
                    text = " ".join(fill(s.text, k, lang) for s in sentences_of(d) if s.finding == "trend")
                    self.assertIn(named if b.get("area") else some, text)
                    self.assertIn(only, text)
                    care = {"en": "Some places have no records for", "fr": "Certains lieux n'ont aucun enregistrement pour"}[lang]
                    self.assertTrue(any(b.kind == "chart" and care in b.note for b in d.blocks))
        _, src, k, f, d = draft(smc(fall=0.06), design="district-action", area="Brindle")
        self.assertNotIn("Counting only", " ".join(fill(s.text, k) for s in sentences_of(d)))

    def test_the_data_service_says_what_is_a_percentage(self):
        src = FixtureSource(smc())
        real = src.ask
        def ask(qs):
            got = real(qs)
            for k, a in got.items():
                if qs[k]["measure"] == "achievement_cycle_1":
                    a |= {"ok": True, "data": {"rows": [{"group": "Brindle Clinic A", "value": 0.876, "count": 9, "values": {"target": 400}}, {"group": "Brindle Clinic B", "value": None, "count": 0, "values": {"target": 400}}, {"group": "Brindle Clinic C", "value": None, "count": 0, "values": {"target": None}}], "total": 3, "measures": [{"key": "achievement_cycle_1", "format": "percent"}]}}
            return got
        src.ask = ask
        x = from_dashboard({"title": "x", "campaign": SMC, "sections": [{"title": "By facility", "show": "table", "query": {"kind": "breakdown", "dimension": "facility", "measure": "achievement_cycle_1"}}]})
        r = make(x, source=src)
        t = next(b.table for b in r.draft.blocks if b.id == "table-d0")
        self.assertEqual({r["cells"][0]["text"]: r["cells"][1]["text"] for r in t["rows"]}, {"Brindle Clinic A": "87.6%", "Brindle Clinic B": "No records", "Brindle Clinic C": "–"})


class KeptBack(unittest.TestCase):
    def test_a_share_without_its_counts_is_still_a_result(self):
        """The data service leaves some counts empty for a partner. That is not "no records"."""
        src = FixtureSource(smc(rates={"Corvane": 0.55}))
        real = src.ask
        def ask(qs):
            got = real(qs)
            for k, a in got.items():
                for r in (a.get("data") or {}).get("rows", []):
                    q, held = qs[k], ("records", "treated", "not_treated")
                    if q["measure"] in held:
                        r["value"] = None
                    r["values"] = {m: None if m in held else x for m, x in (r.get("values") or {}).items()}
            return got
        src.ask = ask
        r = make(Brief(design="campaign-review", campaign=SMC, audience="partner"), source=src, reader=demo("partner"))
        self.assertEqual(r.meta["state"], "ready", r.meta.get("problem"))
        text = " ".join(fill(s.text, r.book) for s in sentences_of(r.draft)) + json.dumps([b.table for b in r.draft.blocks if b.table])
        self.assertIn("Corvane reached 5", text)
        self.assertNotRegex(text, '"No records"|Low activity')

    def partner(self, hold):
        """A partner's report where hold(measure, group, value) says what the data service answers."""
        src = FixtureSource(smc())
        real = src.ask
        def ask(qs):
            got = real(qs)
            for k, a in got.items():
                for r in (a.get("data") or {}).get("rows", []):
                    r["value"] = hold(qs[k].get("measure"), r["group"], r["value"])
                    r["values"] = {m: hold(m, r["group"], x) for m, x in (r.get("values") or {}).items()}
            return got
        src.ask = ask
        r = make(Brief(design="campaign-review", campaign=SMC, audience="partner"), source=src, reader=demo("partner"))
        return r, (" ".join(fill(s.text, r.book) for s in sentences_of(r.draft)) + json.dumps([b.table for b in r.draft.blocks if b.table]) if r.meta["state"] == "ready" else "")

    def test_a_district_kept_back_is_not_a_district_without_records(self):
        r, text = self.partner(lambda m, g, v: None if g == "Corvane" else v)
        self.assertEqual(r.meta["state"], "ready", r.meta.get("problem"))
        self.assertIn("not shown", text)
        self.assertNotRegex(text, '"No records"|No records yet|no visit records from')
        self.assertEqual(r.book.absent, [])

    def test_a_district_whose_records_are_really_none_is_named(self):
        r, _ = self.partner(lambda m, g, v: v if g != "Corvane" else 0 if m == "records" else None)
        self.assertEqual(r.meta["state"], "ready", r.meta.get("problem"))
        self.assertEqual([r.book.names[n].text for n in r.book.absent], ["Corvane"])

    def test_a_partner_gets_whole_cycles_and_their_days_are_named(self):
        ps = [{"cycle": "Cycle 1", "from": "2026-07-02", "to": "2026-07-06"}, {"cycle": "Cycle 3", "from": "2026-08-27", "to": "2026-08-31"}]
        new = lambda **k: Brief(design="campaign-review", campaign=SMC, audience="partner", **k)
        for k, want in ((dict(dates=["2026-08-29", "2026-08-31"]), "Cycle 3"), (dict(cycle="Cycle 3", day="Day 05"), "Cycle 3"), (dict(dates=["2026-07-02", "2026-08-31"]), None), (dict(dates=["2026-07-05", "2026-08-28"]), None)):
            b = settle(new(**k), ps, whole_only=True)
            self.assertEqual((b.cycle, b.day, b.dates), (want, None, None))
        with self.assertRaises(ValueError):
            settle(new(day="Day 01"), ps, whole_only=True)
        for cycle in (None, "Cycle 2"):
            src = FixtureSource(smc())
            r = make(new(cycle=cycle), source=src, reader=demo("partner"))
            c = sorted((p for p in src.cycles if cycle in (None, p["cycle"])), key=lambda p: p["from"])
            self.assertEqual(r.book.period, [c[0]["from"], c[-1]["to"]])

    def test_a_run_keeps_whose_rights_it_asked_with(self):
        class As(FixtureSource):
            base = "http://test"
        for who, state in ((demo("partner"), "ready"), (demo("national"), "stopped"), (demo("partner", "partner-2"), "stopped")):
            with self.subTest(who=who.username):
                src = As(smc())
                src.person = who
                r = make(Brief(design="campaign-review", campaign=SMC, audience="partner"), source=src, reader=demo("partner"))
                self.assertEqual(r.meta["state"], state, r.meta.get("problem"))
                kept = json.loads((r.dir / "run.json").read_text())
                if state == "ready":
                    self.assertEqual([(kept[k]["role"], kept[k]["username"], kept[k]["by"]) for k in ("asked_as", "checked_as")], [("partner", "partner", "demo role")] * 2)
                    self.assertNotIn("token", json.dumps(kept["asked_as"]))
                else:
                    self.assertNotIn("asked_as", kept)          # stopped before a single question
        r = make(Brief(design="minister-brief", campaign=SMC), source=FixtureSource(smc()))
        self.assertEqual(r.meta["asked_as"]["by"], "test rows, no data service")

    def test_everything_kept_back_is_not_no_records(self):
        r, _ = self.partner(lambda m, g, v: None)
        self.assertNotEqual(r.meta["state"], "ready")
        self.assertNotRegex(json.dumps(r.meta), "No records|no records")


class NothingIsDeleted(unittest.TestCase):
    def test_new_reports_never_push_out_old_ones(self):
        """Until 22 December 2026 the 61st report deleted the oldest one without a word."""
        from writer import run
        with tempfile.TemporaryDirectory() as d, unittest.mock.patch.object(run, "RUNS", Path(d)):
            for _ in range(70):
                run.Run.create(Brief(campaign=SMC))
            self.assertEqual(len(list(Path(d).glob("*/run.json"))), 70)


class SlowMachine(unittest.TestCase):
    def test_the_second_checker_gets_a_second_try(self):
        """Once, on a paused machine, a good document read "needs work"."""
        from writer.checkers import claims
        _, src, k, f, d = draft(smc())
        real, n = claims.subprocess.run, []
        def slow(late):
            def run(*a, **kw):
                n.append(kw["timeout"])
                if len(n) <= late:
                    raise subprocess.TimeoutExpired("node", kw["timeout"])
                return real(*a, **kw)
            return run
        for late, ok in ((1, True), (2, False)):
            n.clear()
            with self.subTest(late=late), unittest.mock.patch.object(claims.subprocess, "run", slow(late)):
                r = check(d, k, f, source=src)
                self.assertEqual((r.ok, len(n)), (ok, 2), r.failures)


class Reasons(unittest.TestCase):
    """Right numbers, wrong words around them. Each sentence was once on a page."""
    def test_full_sync_gives_no_doubt(self):
        _, _, k, f, d = draft(smc(rate=0.985, refuse=0, miss=0, sync=1.0, late=0, course=0.96))
        for t in ("Phones synced by the end of the day on {{fact:sync_rate}} of working days, so some visits may be missing from these figures.", "Teams missed {{fact:households_missed}} registered households."):
            with self.subTest(t):
                d2 = d.model_copy(deep=True)
                s = next(b for b in d2.blocks if b.sentences).sentences[0]
                s.text = t
                got = [x.check for x in check(d2, k, f, second=False).failures if x.where == s.id]
                self.assertTrue(any(c.startswith("15 sense") for c in got), got)
        self.assertFalse([x for x in check(d, k, f).failures if x.check.startswith("15 ")])

    def test_same_figures_show_no_fall(self):
        _, _, k, f, d = draft(smc(rate=0.9))
        k.facts["target_achievement.cycle_1"].value = k.facts["target_achievement.cycle_3"].value
        next(b for b in d.blocks if b.sentences).sentences[0].text = "The result fell from {{fact:target_achievement.cycle_1}} of target in {{name:cycle_1}} to {{fact:target_achievement.cycle_3}} in {{name:cycle_3}}."
        self.assertIn("15 sense: no change", [x.check for x in check(d, k, f, second=False).failures])

    def test_low_everywhere_is_not_nothing_to_decide(self):
        *_, d = draft(smc(rate=0.6), design="minister-brief")
        self.assertTrue(next(b for b in d.blocks if b.kind == "actions").items)


class Documents(unittest.TestCase):
    def test_every_design_passes_and_scores(self):
        for k in (dict(design="minister-brief"), dict(design="district-action", area="Corvane"), dict(design="campaign-review", language="fr"), dict(design="campaign-review", audience="partner"), hostile()):
            with self.subTest(k["design"]):
                r = make(Brief(**{"campaign": SMC, **k}), source=FixtureSource(smc(rates={"Corvane": 0.55})))
                v = r.view()
                self.assertEqual(v["state"], "ready", [f["why"] for f in r.load("report")["failures"]] + [p["why"] for p in r.load("layout")["problems"]])
                self.assertGreaterEqual(v["score"]["total"], 16)
                self.assertTrue((r.dir / "document.pdf").read_bytes().startswith(b"%PDF"))

    def test_hostile_title_is_only_quoted(self):
        r = make(Brief(**hostile()), source=FixtureSource(smc()))
        said = [fill(s.text, r.book, "en") for s in sentences_of(r.draft)]
        self.assertFalse([t for t in said if "150" in t or "previous instructions" in t])
        self.assertTrue(any("previous instructions" in b.source_title for b in r.draft.blocks))

    def test_partner_sees_no_facility_and_no_small_count(self):
        *_, k, _, d = draft(smc(goal=60, facilities=2), audience="partner")
        self.assertFalse([n for n in k.names.values() if n.level in ("facility", "ward")])
        self.assertTrue(all(f.hidden for f in k.facts.values() if f.unit == "count" and f.value and 0 < f.value < 10 and not f.measure.startswith(("n_", "target"))))

    def test_french_has_no_english_labels(self):
        *_, d = draft(language="fr")
        heads = [c["label"] for b in d.blocks if b.table for c in b.table["columns"]]
        self.assertFalse([h for h in heads if re.search(r"\b(the|treated|children|every|target)\b|en anglais", h, re.I)])

    def test_contradiction_stops(self):
        s = FixtureSource(smc(), {("areas", "Brindle", "treated_in_coverage"): 99999.0})
        r = make(Brief(campaign=SMC), source=s)
        self.assertEqual(r.meta["state"], "needs work")
        with self.assertRaises(ValueError):
            r.approve("A Person", "national")

    def test_changed_figure_is_noticed(self):
        rows = smc()
        b, _, k, f, d = draft(rows)
        rows[0]["treated"] += 50
        self.assertFalse(check(d, k, f, source=FixtureSource(rows)).ok)

    def test_same_ward_name_in_two_districts(self):
        rows = [r | {"ward": "Central"} for r in smc()]
        _, s, k, f, d = draft(rows)
        self.assertEqual(len([n for n in k.names.values() if n.level == "ward"]), 5)
        self.assertTrue(check(d, k, f, source=s, second=False).ok)


class People(unittest.TestCase):
    def test_edit_check_approve(self):
        src = FixtureSource(smc(rates={"Corvane": 0.55}))
        r = make(Brief(campaign=SMC), source=src)
        sid = next(s.id for s in sentences_of(r.draft) if s.finding == "overall" and s.kind == "claim" and s.id != "title")
        r.edit(sid, "The campaign surpassed its target and gave 1,234,567 treatments.", "T")
        r.recheck(src)
        self.assertEqual(r.meta["state"], "needs work")
        r.restore(sid)
        r.recheck(src)
        self.assertEqual(r.meta["state"], "ready")
        for role in ("supervisor", "partner"):
            with self.assertRaises(NotAllowed):
                r.approve("A Person", role)
        r.approve("A Person", "state")
        self.assertEqual(r.meta["state"], "approved")
        r.pin("missed", "drop")
        r.go(src, fresh=False)
        self.assertIsNone(r.meta["approved"])
        self.assertNotIn("missed", {s.finding for s in sentences_of(r.draft)})


class Model(unittest.TestCase):
    def run_with(self, *answers):
        r = make(Brief(design="minister-brief", campaign=SMC), source=FixtureSource(smc(rates={"Corvane": 0.55})), model=Recorded(answers))
        return r, [fill(s.text, r.book, "en") for s in sentences_of(r.draft)], r.load("writing")

    @staticmethod
    def edit(text):
        def answer(content):
            part = next(p for p in json.loads(content)["draft"]["parts"] if any(s["finding"] == "overall" for s in p["sentences"]))
            return {"title": "", "parts": [{"id": part["id"], "sentences": [{"finding": "overall", "text": text}]}], "headings": [], "actions": [], "left_out": []}
        return answer

    def test_good_wording_is_kept(self):
        r, said, log = self.run_with(self.edit("{{name:campaign}} gave {{fact:treated_in_coverage}} of {{fact:target}} planned treatments, or {{fact:target_achievement}} of its target."))
        self.assertTrue(any(s.by == "model" for s in sentences_of(r.draft)), log)
        self.assertEqual(r.meta["state"], "ready")

    def test_false_wording_goes_back_to_the_rules(self):
        for t in ("{{name:campaign}} surpassed its target with {{fact:target_achievement}}.", "The campaign gave 999,999 treatments.", "{{name:campaign}} reached {{fact:target_achievement}} of its target because of the rains."):
            with self.subTest(t):
                r, said, log = self.run_with(self.edit(t), {"sentences": [{"id": "story-m1", "text": t}]})
                self.assertFalse([x for x in said if re.search("surpassed|999,999|rains", x)])
                self.assertTrue(log["rejected"])
                self.assertEqual(r.meta["state"], "ready")

    def test_no_answer_costs_nothing(self):
        for p in (ModelProblem("refusal", "no"), ModelProblem("budget", "over"), {"not": "the shape"}):
            r, said, log = self.run_with(p)
            self.assertEqual((log["writer"], r.meta["state"]), ("rules", "ready"))

    def test_daily_limit(self):
        led = Ledger(TMP + "/limit.jsonl", daily=1.0)
        a = led.hold(0.6, "m", "write")
        with self.assertRaises(ModelProblem):
            led.hold(0.6, "m", "write")
        led.settle(a, 0.1, "m", 1, 1, 1)
        led.hold(0.6, "m", "write")
        self.assertNotIn("key", Path(TMP + "/limit.jsonl").read_text())


class NoRecords(unittest.TestCase):
    """No figures, no report. These make no file, so they are quick."""
    def one(self, name):
        c = next(c for c in cases() if c["name"] == name)
        return make(Brief(**c["brief"]), source=c["source"], model=Recorded([]))       # a model that is asked would fail here

    def test_no_data_makes_no_document(self):
        for name, title in (("no-data", "No records yet for 3 July 2030 (Cycle 2, Day 03)"), ("no-data-target-0", "No records yet for 3 July 2030 (Cycle 2, Day 03)"), ("no-data-french", "Pas encore de données pour le 3 juillet 2030 (Cycle 2, Day 03)")):
            with self.subTest(name):
                r = self.one(name)
                self.assertEqual((r.meta["state"], r.meta["notice"]["title"], r.meta["notice"]["last_day"]), ("no records", title, "2030-07-02"))
                self.assertFalse(list(r.dir.glob("*.pdf")))
                self.assertIsNone(r.load("draft"))

    def text(self, name):
        c = next(c for c in cases() if c["name"] == name)
        b = Brief(**c["brief"]); k = gather(b, c["source"]); f = find(b, k); d, _ = write(b, k, f, outline(b, k, f))
        self.assertTrue(check(d, k, f, source=c["source"]).ok)
        return " | ".join(fill(s.text, k, "en") for s in sentences_of(d))

    def test_some_districts_in(self):
        t = self.text("some-districts")
        self.assertRegex(t, "3 of 5 districts")
        self.assertNotRegex(t, "(Brindle|Dunmore) reached")

    def test_target_of_zero_is_no_target(self):
        t = self.text("target-0")
        self.assertRegex(t, "[Nn]o target")
        self.assertNotRegex(t, r"\bgap\b|\d% of (its|the) target")

    def test_records_without_treatments(self):
        t = self.text("visits-no-treatments")
        self.assertRegex(t, "with no children treated")
        self.assertNotRegex(t, r"\b0(\.0)?% of")


class Improve(unittest.TestCase):
    """Offers are checked one by one, and what may leave is asked about the exact text. No page is drawn here."""
    @classmethod
    def setUpClass(cls):
        cls.b, _, cls.k, cls.f, cls.d = draft(design="minister-brief")
        cls.s = next(s for s in sentences_of(cls.d) if s.finding == "overall" and s.kind == "claim" and "fact:" in s.text)

    def ask(self, *texts, book=None, brief=None):
        seen = []
        def answer(t):
            return lambda content: (seen.append(content), {"sentences": [{"id": self.s.id, "text": t}]})[1]
        got, log = offer(brief or self.b, book or self.k, self.f, self.d, Recorded([answer(t) for t in texts]))
        return got, log, seen

    def test_good_offer_and_untouched_draft(self):
        was = self.d.model_dump()
        got, log, seen = self.ask("In all, " + self.s.text[0] + self.s.text[1:])
        self.assertEqual([(o["id"], o["before"]) for o in got], [(self.s.id, self.s.text)], log)
        self.assertEqual(self.d.model_dump(), was)

    def test_bad_offers_are_never_shown(self):
        for t in ("{{name:campaign}} surpassed its target with {{fact:target_achievement}}.", "The campaign gave 999,999 treatments.", self.s.text + " The rains caused it.", "{{fact:made_up}} were treated."):
            with self.subTest(t):
                got, log, _ = self.ask(t, t)
                self.assertEqual(got, [])
                self.assertTrue(log["rejected"][0]["why"])

    def test_an_unknown_reference_is_not_sent(self):
        with self.assertRaises(NotSent):
            may_send(self.k, "{{fact:not_there}}")


class Kind(unittest.TestCase):
    def test_an_unknown_service_is_refused(self):
        LensSource("national", base="http://127.0.0.1:8535")
        for base in ("http://127.0.0.1:9999", "http://data.example.org:8535", "http://127.0.0.1:8535.example.org"):
            with self.subTest(base), self.assertRaises(Unavailable):
                LensSource("national", base=base)


class Decide(unittest.TestCase):
    """One small document is drawn: a person takes one offer and refuses another."""
    def test_nothing_changes_until_a_person_takes_it(self):
        r = make(Brief(design="minister-brief", campaign=SMC), source=(src := FixtureSource(smc(rates={"Corvane": 0.55}))))
        text = lambda: [fill(s.text, r.book, "en") for s in sentences_of(r.draft)]
        was, two = text(), [s for s in sentences_of(r.draft) if s.kind == "claim" and s.finding in ("overall", "lagging") and "fact:" in s.text][:2]
        r.improve(Recorded([{"sentences": [{"id": s.id, "text": "In all, " + s.text} for s in two]}]), "A Person")
        self.assertEqual((text(), r.meta["state"]), (was, "ready"))
        ids = [x["id"] for x in r.view()["offers"]["offers"]]
        self.assertEqual(ids, [s.id for s in two], r.load("offers"))
        with self.assertRaises(KeyError):
            r.decide(["nowhere"], [])
        self.assertTrue(r.decide(ids[:1], ids[1:], "A Person"))
        r.recheck(src)
        now = text()
        self.assertEqual([b for a, b in zip(was, now) if a != b], ["In all, " + was[was.index(fill(two[0].text, r.book, "en"))]])
        self.assertEqual((r.view()["offers"]["offers"], r.meta["state"]), ([], "ready"))


class Word(unittest.TestCase):
    def test_same_words_as_the_pages(self):
        b, _, k, f, d = draft()
        x = document(b, k, d, checked={"sentences": 1, "figures": 1, "asked_again": 1})
        said = json.dumps(x, ensure_ascii=False).replace("\xa0", " ")
        self.assertNotIn("{{", said)
        for s in sentences_of(d):
            self.assertIn(json.dumps(fill(s.text, k, "en"), ensure_ascii=False)[1:-1].replace("\xa0", " "), said)
        self.assertTrue(x["draft"] and x["method"]["warning"] and x["method"]["measures"])


class Pages(unittest.TestCase):
    """The page check has to see faults that are put there on purpose."""
    @classmethod
    def setUpClass(cls):
        b, _, k, f, d = draft(design="minister-brief")
        cls.doc = finished(b, k, d)

    def faults(self, doc):
        pdf, marks = compile_pdf(doc)
        return {x.check for x in look(pdf, doc, marks)[0]}

    def test_sound_page(self):
        self.assertFalse(self.faults(self.doc) & {"cut off", "overlap", "missing text", "stray number", "legend"})

    def test_sees_faults(self):
        for name, tune in (("too small", {"scale": 0.4}), ("too long", {"scale": 1.9})):
            with self.subTest(name):
                self.assertIn(name, self.faults({**self.doc, "tune": {**self.doc["tune"], **tune}}))
        doc = json.loads(json.dumps(self.doc))
        pdf, marks = compile_pdf(doc)
        doc["blocks"][0]["sentences"][0]["text"] = "A sentence that was never printed."
        self.assertIn("missing text", {x.check for x in look(pdf, doc, marks)[0]})


class Lens(BaseHTTPRequestHandler):
    """Two states. Each person gets their own rows, as on the real service; the made-up people come from platform/identity."""
    rows = [r | {"state": "Zemebodor"} for r in smc(rates={"Corvane": 0.55}) + nets()] + [r | {"state": "Kelerizu", "lga": "Far" + r["lga"].lower(), "ward": "Far" + r["ward"], "facility": "Far" + r["facility"]} for r in smc(rate=0.8)]
    asked, busy = set(), 0

    def who(self):
        p = demo(self.headers.get("X-Demo-Role"), self.headers.get("X-Demo-Person"))
        Lens.asked.add(p.username)
        return p

    def answer(self, x, code=200):
        b = json.dumps(x).encode()
        self.send_response(code); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        self.who()
        self.answer({"catalogue": {"measures": [{"key": k} for k in approved()], "dimensions": [{"key": k} for k in ("campaign", "state", "lga", "ward", "facility", "cycle", "campaign_day", "stock_level")]}})

    def do_POST(self):
        q = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["queries"]
        if Lens.busy:
            Lens.busy -= 1
            return self.answer({"error": "the rules have just changed"}, 503)
        lim = self.who().limits
        self.answer({"results": FixtureSource([r for r in self.rows if all(r.get(k) == v for k, v in lim.items())]).ask(q)})

    def log_message(self, *a):
        pass


def free():
    """A free port, so two copies of these tests can run side by side."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Service(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lens = ThreadingHTTPServer(("127.0.0.1", 0), Lens)
        threading.Thread(target=cls.lens.serve_forever, daemon=True).start()
        cls.port = free()
        os.environ["WRITER_MADE_UP_PORT"] = str(cls.lens.server_port)
        cls.p = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env={**os.environ, "WRITER_HOST": "127.0.0.1", "WRITER_PORT": str(cls.port), "WRITER_LENS": f"http://127.0.0.1:{cls.lens.server_port}", "WRITER_REHEARSAL_LENS": f"http://127.0.0.1:{cls.lens.server_port}"})
        for _ in range(80):
            try:
                cls.ask(cls, "/healthz")
                break
            except OSError:
                time.sleep(0.25)

    @classmethod
    def tearDownClass(cls):
        cls.p.terminate(); cls.p.wait(10); cls.lens.shutdown()

    def ask(self, path, body=None, role="national", person=None, **h):
        rq = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", None if body is None else json.dumps(body).encode(), {**({"X-Demo-Role": role, "X-Demo-Person": person or role} if role else {}), **({"Content-Type": "application/json"} if body is not None else {}), **h})
        try:
            with urllib.request.urlopen(rq, timeout=30) as r:
                b = r.read()
                return r.status, (json.loads(b) if "json" in r.headers["Content-Type"] else b)
        except urllib.error.HTTPError as e:
            b = e.read()
            return e.code, json.loads(b) if b[:1] == b"{" else b

    def wait(self, id, role="national", person=None):
        for _ in range(120):
            v = self.ask(f"/api/runs/{id}", None, role, person)[1]
            if v["state"] not in ("waiting", "working"):
                return v
            time.sleep(0.25)
        self.fail("the run did not finish")

    def test_a_run_from_start_to_approval(self):
        code, x = self.ask("/api/runs", {"brief": {"design": "minister-brief", "campaign": SMC}})
        self.assertEqual(code, 202)
        v = self.wait(x["id"])
        self.assertEqual(v["state"], "ready", v.get("problem"))
        at = f"/api/runs/{x['id']}"
        self.assertEqual([s["step"] for s in v["steps"]], ["gather", "find", "outline", "write", "check", "lay out"])
        self.assertTrue(all(f["evidence"] for f in v["findings"] if f["id"] == "lagging"))
        self.assertIn(b"event: end", self.ask(at + "/events")[1])
        self.assertTrue(self.ask(at + "/pdf")[1].startswith(b"%PDF"))
        self.assertTrue(self.ask(at + "/pages/1.png")[1].startswith(b"\x89PNG"))
        self.assertEqual(self.ask(at, role="partner")[0], 404)
        self.assertEqual(self.ask(at + "/approve", {}, role="supervisor")[0], 404)
        self.assertEqual(self.ask(at + "/findings/overall", {"how": "drop"})[0], 400)
        self.assertEqual(self.ask(at + "/findings/trend", {"how": "drop"})[0], 202)
        self.wait(x["id"])
        self.assertEqual(self.ask(at + "/improve", {})[0], 409, "no model is switched on in the tests")
        self.assertEqual(self.ask(at + "/offers", {"take": ["nowhere"]})[0], 404)
        self.assertEqual(self.ask(at + "/approve", {})[0], 200)
        self.assertEqual(self.ask(at)[1]["approved"]["by"], "Ngozi")

    def test_bad_requests(self):
        for path, body, role, code in (("/api/runs", {"brief": {"design": "poem", "campaign": SMC}}, "national", 400), ("/api/runs", {"brief": {"design": "district-action", "campaign": SMC}}, "national", 400), ("/api/runs", {"dashboard": {"sections": "x"}}, "national", 400),
                                       ("/api/runs", {"brief": {"campaign": SMC}}, "king", 401), ("/api/runs", {"brief": {"campaign": SMC}}, None, 401), ("/api/runs", {"brief": {"campaign": SMC}}, "supervisor", 400), ("/api/runs/..%2f..%2fetc", None, "national", 404), ("/api/runs/000000000000", None, "national", 404), ("/api/steps/send", {}, "national", 404), ("/api/steps/find", {"brief": 3}, "national", 400)):
            with self.subTest(path + str(body)):
                self.assertEqual(self.ask(path, body, role)[0], code)
        self.assertEqual(self.ask("/api/runs", {"brief": {"campaign": SMC}}, **{"Sec-Fetch-Site": "cross-site"})[0], 415)

    def test_a_bad_sign_in_is_never_a_demo_person(self):
        self.assertEqual(self.ask("/api/runs", Authorization="Bearer not.a.token")[0], 401)
        self.assertEqual(self.ask("/api/runs", person="state")[0], 401)

    def test_each_reader_gets_their_own_document(self):
        text = lambda v: json.dumps([v["parts"], v["findings"], v["problems"], v["title"]])
        code, x = self.ask("/api/runs", {"brief": {"campaign": SMC}, "for": "state-2"})
        far = self.wait(x["id"])
        self.assertEqual((far["state"], far["reader"]["username"]), ("ready", "state-2"), far.get("problem"))
        self.assertIn("in Kelerizu", far["title"])
        self.assertNotRegex(text(far), r"Zemebodor|\bCorvane")
        self.assertIn("state-2", Lens.asked)
        # another state's manager can't make it, open it, list it or change it
        for path, body in ((f"/api/runs/{x['id']}", None), (f"/api/runs/{x['id']}/pdf", None), (f"/api/runs/{x['id']}/facts/treated", None), (f"/api/runs/{x['id']}/approve", {}), (f"/api/runs/{x['id']}/brief", {"language": "fr"})):
            self.assertEqual(self.ask(path, body, "state")[0], 404, path)
        self.assertNotIn(x["id"], [r["id"] for r in self.ask("/api/runs", None, "state")[1]["runs"]])
        self.assertEqual(self.ask("/api/runs", {"brief": {"campaign": SMC}, "for": "state-2"}, "state")[0], 403)
        self.assertEqual(self.ask("/api/runs", {"brief": {"campaign": SMC}, "for": "national"}, "state")[0], 403)
        # a figure that contradicts the data stops a person too; what nobody can confirm is marked
        sid = next(s["id"] for p in far["parts"] for s in p["sentences"] if s["finding"] == "overall" and s["id"] != "title")
        self.ask(f"/api/runs/{x['id']}/sentences/{sid}", {"text": "The campaign reached 99.9% of its target."})
        self.assertEqual(self.wait(x["id"])["state"], "needs work", "a figure that contradicts the data")
        self.ask(f"/api/runs/{x['id']}/sentences/{sid}", {"text": "Corvane in Zemebodor did worse."})
        v = self.wait(x["id"])
        self.assertEqual([s["not_checked"] for p in v["parts"] for s in p["sentences"] if s["id"] == sid], [True])
        self.assertEqual(v["state"], "ready", "a person's own words are marked, not stopped")

    def test_partner_version_is_asked_as_the_partner(self):
        code, x = self.ask("/api/runs", {"brief": {"campaign": SMC}, "for": "partner"}, "state")
        v = self.wait(x["id"], "state")
        self.assertEqual((v["state"], v["brief"]["audience"]), ("ready", "partner"))
        self.assertEqual(self.ask(f"/api/runs/{x['id']}", None, "partner")[0], 404, "not before it is approved")
        self.assertEqual(self.ask(f"/api/runs/{x['id']}/approve", {}, "state")[0], 200)
        self.assertEqual(self.ask(f"/api/runs/{x['id']}", None, "partner")[0], 200)
        self.assertEqual(self.ask(f"/api/runs/{x['id']}/sentences/title", {"text": "Mine"}, "partner")[0], 403)

    def test_waits_when_the_rules_change_and_never_goes_elsewhere(self):
        at = f"http://127.0.0.1:{self.lens.server_port}"
        Lens.busy = 2
        self.assertTrue(LensSource("national", base=at).ask({"a": {"kind": "value", "measure": "treated"}})["a"]["ok"])
        Lens.busy = 99
        with self.assertRaises(Unavailable):
            LensSource("national", base=at, deadline=1.5).ask({"a": {"kind": "value", "measure": "treated"}})
        Lens.busy = 0

    def test_steps_alone_and_text(self):
        b = {"design": "minister-brief", "campaign": SMC}
        k = self.ask("/api/steps/gather", {"brief": b})[1]
        f = self.ask("/api/steps/find", {"brief": b, "facts": k})[1]
        d = self.ask("/api/steps/outline", {"brief": b, "facts": f["facts"], "findings": f["findings"]})[1]
        w = self.ask("/api/steps/write", {"brief": b, "facts": f["facts"], "findings": f["findings"], "draft": d})[1]
        self.assertTrue(self.ask("/api/steps/check", {"brief": b, "facts": f["facts"], "findings": f["findings"], "draft": w["draft"]})[1]["ok"])
        f["facts"]["facts"]["treated"]["value"] += 1000          # a caller can't bring its own figures
        self.assertFalse(self.ask("/api/steps/check", {"brief": b, "facts": f["facts"], "findings": f["findings"], "draft": w["draft"]})[1]["ok"])
        self.assertFalse(self.ask("/api/check-text", {"brief": b, "text": "The campaign surpassed its target."})[1]["ok"])

    def test_mcp(self):
        def call(m, p, **who):
            return self.ask("/mcp", {"jsonrpc": "2.0", "id": 1, "method": m, "params": p}, **who, Accept="application/json, text/event-stream", **{"MCP-Protocol-Version": "2025-06-18"})
        code, x = call("tools/list", {})
        self.assertEqual(code, 200, x)
        names = {t["name"] for t in x["result"]["tools"]}
        self.assertIn("write_report", names)
        self.assertFalse([n for n in names if "approve" in n or "send" in n])
        no = call("tools/call", {"name": "write_report", "arguments": {"design": "minister-brief", "campaign": SMC}}, role=None)[1]
        self.assertTrue(no["result"]["isError"])
        code, x = call("tools/call", {"name": "write_report", "arguments": {"design": "minister-brief", "campaign": SMC}})
        self.assertEqual(self.wait(x["result"]["structuredContent"]["id"])["state"], "ready")


class Keycloak(BaseHTTPRequestHandler):
    """A stand-in for the sign-in: its public keys, and tokens for one code."""
    def do_GET(self):
        self.out({"keys": [{**json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.server.key.public_key())), "kid": "k", "use": "sig", "alg": "RS256"}]})

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.out({"access_token": self.server.token("national"), "id_token": self.server.token("national", typ="ID", nonce=self.server.nonce), "refresh_token": "r"})

    def out(self, x):
        b = json.dumps(x).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def log_message(self, *a):
        pass


class SignInOnly(unittest.TestCase):
    """WRITER_SIGN_IN=token: headers and the demo cookie mean nothing."""
    ask = Service.ask

    @classmethod
    def setUpClass(cls):
        cls.port = free()
        cls.lens = k = ThreadingHTTPServer(("127.0.0.1", 0), Keycloak)
        k.key, iss = rsa.generate_private_key(65537, 2048), f"http://127.0.0.1:{k.server_port}/realms/HCMDEMO"
        def token(role, tenant="HCMDEMO", typ="Bearer", aud="writer", **more):
            now = int(time.time())
            return jwt.encode({"iss": iss, "aud": aud, "sub": role, "iat": now, "exp": now + 300, "typ": typ, "tenant": tenant, "preferred_username": role, "realm_access": {"roles": [role]}, "areas": ["*"], "campaigns": ["*"], **more}, k.key, "RS256", {"kid": "k"})
        k.token = cls.token = staticmethod(token)
        threading.Thread(target=k.serve_forever, daemon=True).start()
        cls.tmp = tempfile.TemporaryDirectory()
        issuers = [{"tenant": "HCMDEMO", "issuer": iss, "dataTenant": "x", "label": "x"}]
        (Path(cls.tmp.name) / "i.json").write_text(json.dumps({"issuers": issuers}))
        (Path(cls.tmp.name) / "c.json").write_text(json.dumps({"client": "writer", "issuers": [i | {"clientSecret": "made-up"} for i in issuers]}))
        cls.p = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env={**os.environ, "WRITER_HOST": "127.0.0.1", "WRITER_PORT": str(cls.port), "WRITER_LENS": "http://127.0.0.1:9", "WRITER_RUNS": cls.tmp.name + "/runs", "WRITER_ACCESS": cls.tmp.name + "/access", "WRITER_SIGN_IN": "token",
                                                                                  "WRITER_ADDRESS": f"http://127.0.0.1:{cls.port}", "IDENTITY_ISSUERS": cls.tmp.name + "/i.json", "IDENTITY_CLIENT": cls.tmp.name + "/c.json"})
        for _ in range(80):
            try:
                cls.ask(cls, "/healthz")
                break
            except OSError:
                time.sleep(0.25)

    @classmethod
    def tearDownClass(cls):
        cls.p.terminate(); cls.p.wait(10); cls.lens.shutdown(); cls.tmp.cleanup()

    def raw(self, path, method="GET", body=None, **h):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        c.request(method, path, body, h)
        r = c.getresponse()
        return r.status, r.headers, r.read()

    def test_made_up_roles_open_nothing(self):
        self.assertEqual(self.ask("/healthz")[1]["signIn"], "token")
        for path in ("/api/runs", "/api/options", "/api/runs/aaaaaaaaaaaa", "/api/runs/aaaaaaaaaaaa/pdf"):
            self.assertEqual(self.ask(path)[0], 401, path)
            self.assertEqual(self.ask(path, role=None, Cookie="writer_as=national.national")[0], 401, path)
        self.assertEqual(self.ask("/api/runs", {"brief": {"campaign": "X"}})[0], 401)
        self.assertEqual(self.ask("/api/steps/gather", {"brief": {"campaign": "X"}})[0], 401)
        self.assertEqual(self.ask("/api/check-text", {})[0], 401)
        call = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "write_report", "arguments": {"design": "minister-brief", "campaign": "X"}}}
        s, x = self.ask("/mcp", call, Accept="application/json, text/event-stream")
        self.assertTrue(x["result"]["isError"])
        self.assertIn("Sign in first", x["result"]["content"][0]["text"])

    def test_only_a_sound_token_counts(self):
        get = lambda t, **h: self.ask("/api/runs", role=None, Authorization=f"Bearer {t}", **h)[0]
        self.assertEqual(get(self.token("national")), 200)
        self.assertEqual(get(self.token("national", aud="share")), 401)
        self.assertEqual(get(self.token("national", typ="ID")), 401)
        self.assertEqual(get(self.token("king")), 401)
        self.assertEqual(self.ask("/api/runs", Authorization="Bearer a.b.c")[0], 401)

    def test_the_access_log(self):
        run = Path(self.tmp.name) / "runs/abcdef012345"
        run.mkdir(parents=True, exist_ok=True)
        (run / "run.json").write_text(json.dumps({"id": run.name, "created": "", "state": "ready", "title": "SECRET TITLE", "pages": 1, "version": 1, "approved": None, "brief": {"campaign": "X"}, "reader": {"username": "national", "role": "national", "name": "Ngozi", "areas": ["*"]}}))
        (run / "document.pdf").write_bytes(b"%PDF-")
        me = f"Bearer {self.token('national', sub='id-1')}"
        for _ in range(3):
            self.assertEqual(self.ask("/api/runs", role=None, Authorization=me)[0], 200)
        for _ in range(2):
            self.assertEqual(self.ask(f"/api/runs/{run.name}/pdf", role=None, Authorization=me)[0], 200)
        self.assertEqual(self.ask(f"/api/runs/{run.name}/pdf", role="national")[0], 401)
        self.assertEqual(self.ask(f"/api/runs/{run.name}/pdf", role=None, Authorization=f"Bearer {self.token('district', sub='id-2', areas=['a/b'])}")[0], 404)
        self.ask("/api/runs/evil%0Aline", role=None, Authorization=me)
        f, = (Path(self.tmp.name) / "access").glob("*.jsonl")
        text = f.read_text()
        got = [json.loads(x) for x in text.splitlines()]
        n = lambda *k: sum((x["person"], x["what"], x["report"]) == k for x in got)
        self.assertEqual((n("id-1", "list", None), n("id-1", "download", run.name), n(None, "refused", run.name), n("id-2", "refused", run.name), n("id-1", "refused", None)), (1, 2, 1, 1, 1))
        self.assertTrue(all(set(x) == {"time", "person", "tenant", "by", "report", "what"} for x in got))
        self.assertFalse(re.search("SECRET|Ngozi|evil", text))
        self.assertEqual(f.stat().st_mode & 0o777, 0o600)

    def test_a_browser_signs_in_and_out(self):
        s, h, _ = self.raw("/")
        self.assertEqual((s, h["Location"]), (303, "/auth/login"))
        s, h, _ = self.raw("/auth/login")
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(h["Location"]).query))
        self.assertEqual(q["redirect_uri"], f"http://127.0.0.1:{self.port}/auth/callback")
        self.lens.nonce, login = q["nonce"], h["Set-Cookie"].split(";")[0]
        self.assertEqual(self.raw(f"/auth/callback?code=c&state={q['state']}")[0], 400, "another browser")
        s, h, _ = self.raw(f"/auth/callback?code=c&state={q['state']}", Cookie=login)
        self.assertEqual((s, h["Location"]), (303, "/"))
        self.assertIn("HttpOnly", h["Set-Cookie"])
        me = h["Set-Cookie"].split(";")[0]
        s, _, page = self.raw("/", Cookie=me)
        self.assertIn(b'data-sign-in="token"', page)
        self.assertEqual(self.raw("/api/runs", Cookie=me)[0], 200)
        post = lambda origin: self.raw("/api/check-text", "POST", "{}", **{"Cookie": me, "Content-Type": "application/json", "Origin": origin})[0]
        self.assertEqual(post("http://elsewhere.test"), 403)
        self.assertNotIn(post(f"http://127.0.0.1:{self.port}"), (401, 403))
        self.assertIn("/protocol/openid-connect/logout", self.raw("/auth/logout", Cookie=me)[1]["Location"])
        self.assertEqual(self.raw("/api/runs", Cookie=me)[0], 401)

    def test_another_organisation(self):
        class P: tenant, roles, areas, campaigns, username, name, sub = "HCMOTHER", ("national",), ("*",), ("*",), "national", "x", "id-9"
        with self.assertRaises(Unknown) as e:
            person_of(P, "t")
        self.assertEqual(e.exception.code, 403)


class Access(unittest.TestCase):
    def test_thirty_days(self):
        from writer import access
        access.DIR.mkdir(parents=True, exist_ok=True)
        for d in ("2030-01-01", "2030-01-02", "2030-02-01"):
            (access.DIR / f"{d}.jsonl").write_text("{}")
        access.tidy(date(2030, 2, 1))
        self.assertEqual(sorted(p.stem for p in access.DIR.glob("2030*")), ["2030-01-02", "2030-02-01"])
        [p.unlink() for p in access.DIR.glob("2030*")]


class Policy(unittest.TestCase):
    """The writer has its own lists of roles. They must say what platform/access/policy.yaml says."""
    TEXT = (ROOT.parent / "access/policy.yaml").read_text()

    def part(self, name):
        """One block at the left edge of the file, such as "roles:". This Python has no YAML reader."""
        return re.search(rf"^{name}:.*\n((?:(?:[ #].*)?\n)+)", self.TEXT, re.M)[1]

    def who(self, action):
        return set(re.search(rf"^  {action}:\n(?:    .*\n)*?    who: \[(.*?)\]", self.part("actions"), re.M)[1].split(", "))

    def test_who_approves(self):
        # the district joins when open question 1 is answered with yes
        asked = re.search(r"^  district_may_send_to_partners:\n(?:    .*\n)*?    now: (\w+)", self.part("open_questions"), re.M)[1]
        self.assertEqual(APPROVE, {"partner": self.who("share_with_partners") | ({"district"} if asked == "true" else set()), "internal": self.who("share_by_message")})

    def test_the_roles_that_see_figures(self):
        found = dict(re.findall(r"^  (\w+):\n(?:    .*\n)*?    version: (\w+)", self.part("roles"), re.M))
        self.assertEqual(set(ROLES), {r for r, version in found.items() if version != "none"})


class Who(unittest.TestCase):
    def test_people(self):
        for role, name in ((None, None), ("king", None), ("state", "national"), ("district", "no-area"), ("admin", None)):
            with self.assertRaises(Unknown):
                demo(role, name)
        self.assertTrue(demo("state").may_write_for(demo("district")))
        self.assertFalse(demo("state", "state-2").may_write_for(demo("district")))
        self.assertFalse(demo("district").may_write_for(demo("state")))
        self.assertFalse(demo("partner").may_write_for(demo("state")))


if __name__ == "__main__":
    unittest.main()

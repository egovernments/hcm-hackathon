"""Renders every format through the running service, opens each file again, and compares its numbers with the data API asked separately.
    .venv/bin/python -m unittest discover -s tests -v        (needs EXPORT_URL and EXPORT_LENS, see tests/where.py)"""
import copy
import base64, collections, concurrent.futures, csv, io, json, math, os, re, sys, time, unittest, urllib.error, urllib.request, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import openpyxl, pypdf, pypdfium2, yaml
from docx import Document
from PIL import Image
from pptx import Presentation

from exporter import charts as chart, docx_out
from exporter import fmt, model, policy, ranges, small, superset_out
from exporter.lens import Lens, Person
from tests.kinds import kinds

from tests.where import LENS, SERVICE
PROJECT = policy.CATALOGUE.parents[2]
SAMPLES = {p.stem: json.loads(p.read_text()) for p in sorted((ROOT / "samples").glob("*.json"))}
FORMATS = ["pdf", "xlsx", "docx", "pptx", "csv", "superset", "phone", "message", "checklist"]
NOW = "2026-09-01T00:00:00Z"
_files = {}


WHO = {"X-Demo-Role": "national", "X-Demo-Person": "national"}


def as_(name):
    return {"X-Demo-Role": name.split("-")[0], "X-Demo-Person": name}


def post(url, body, who=WHO, **h):
    r = urllib.request.Request(url, json.dumps(body).encode() if not isinstance(body, bytes) else body, {"Content-Type": "application/json", **who, **h})
    try:
        with urllib.request.urlopen(r, timeout=100) as a:
            return a.status, a.headers, a.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def render(spec, format, role="national", **h):
    k = (json.dumps(spec, sort_keys=True), format, role)
    if k not in _files:
        for _ in range(20):
            s, head, body = post(f"{SERVICE}/render", {"spec": spec, "format": format}, as_(role), **h)
            if s != 429:
                break
            time.sleep(2)
        if s != 200:
            raise AssertionError(f"{format}: {s} {body[:300]}")
        _files[k] = body
    return _files[k]


def api(spec):
    """Every question of a spec, put to the data API directly: {section id: {measure key: [numbers]}}. None of the exporter's code is used."""
    qs = {}
    for s in spec["sections"]:
        q = s.get("query")
        if q:
            q = json.loads(json.dumps(q))
            q["filters"] = (q.get("filters") or []) + [f for f in spec.get("filters") or [] if f not in (q.get("filters") or [])]
            qs[s["id"]] = q
    # The data service takes eleven more measures in one question, so a wider table is asked in two halves and put together by its rows.
    wide = {k: q for k, q in qs.items() if len(q.get("measures") or []) > 11}
    ask = {**{k: q for k, q in qs.items() if k not in wide}, **{f"{k}|{i}": {**q, "measures": q["measures"][i * 11:(i + 1) * 11]} for k, q in wide.items() for i in range(2)}}
    _, _, b = post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": ask})
    got_ = json.loads(b)["results"]
    for k in wide:
        first, second = got_.pop(f"{k}|0"), got_.pop(f"{k}|1")
        name = lambda r: json.dumps([r.get("group"), r.get("by")])
        more = {name(r): r["values"] for r in second["data"]["rows"]}
        for r in first["data"]["rows"]:
            r["values"] = {**r["values"], **more[name(r)]}
        got_[k] = first
    out = {}
    for k, r in got_.items():
        if not r["ok"]:
            continue
        q, got = qs[k], collections.defaultdict(list)
        for row in r["data"]["rows"]:
            v = row.get("values") or {}
            if q["measure"] == "achievement_change" and 0 in (v.get("achievement_cycle_1"), v.get("achievement_cycle_3")):
                continue  # no records in one of the cycles: the files name the place under the list instead of showing a false fall
            if "records" in v and not v["records"]:  # it sent nothing: the files say No records where the answer has a share of 0
                row["value"], row["values"] = None if row["value"] == 0 else row["value"], {m: None if x == 0 else x for m, x in v.items()}
            got[q["measure"]].append(row["value"])
            for m, v in (row.get("values") or {}).items():
                got[m].append(v)
        out[k] = {"q": q, "m": dict(got), "records": r["data"].get("records") or [], "rows": r["data"]["rows"]}
    return out


def partner(spec):
    return {**spec, "audience": "partner"}


def near(a, b):
    return len(a) == len(b) and all(math.isclose(x, y, rel_tol=1e-9, abs_tol=1e-9) for x, y in zip(sorted(a), sorted(b)))


def nums(xs):
    return [x for x in xs if isinstance(x, (int, float)) and not isinstance(x, bool)]


def pdf_pages(b):
    """(text, width, height) of each page."""
    d = pypdfium2.PdfDocument(b)
    return [(p.get_textpage().get_text_range().replace("\r\n", "\n"), *p.get_size()) for p in d]


def pdf_text(b):
    return re.sub(r"\s+", " ", " ".join(t for t, _, _ in pdf_pages(b)))


def shown(spec, api_):
    """The figures a reader should find, written as the files write them."""
    return {fmt.number(v, kinds(LENS).get(m, "number")) for a in api_.values() for m, vs in a["m"].items() for v in vs if v is not None}


def beside_a_target(spec):
    """The same report as the files ask it: beside a target, or a share of it, stands the count with a target (test_onevalue.py)."""
    def one(q):
        ms = [q.get("measure"), *(q.get("measures") or [])] if q else []
        if "treated" not in ms or q.get("compute") or not (q["kind"] == "value" or {"target", "target_achievement"} & set(ms)): return q
        return {**q, "measure": "treated_in_coverage" if ms[0] == "treated" else ms[0], **({"measures": ["treated_in_coverage" if m == "treated" else m for m in ms[1:]]} if ms[1:] else {})}
    return {**spec, "sections": [{**s, "query": one(s["query"])} for s in spec["sections"]]}


class Formats(unittest.TestCase):
    """The internal samples: every number in every format is the API's."""
    names = [n for n, s in SAMPLES.items() if s.get("audience") != "partner"]

    def every(self, format):
        for n in self.names:
            with self.subTest(sample=n):
                yield SAMPLES[n], api(SAMPLES[n]), render(SAMPLES[n], format)

    def test_pdf(self):
        for spec, a, b in self.every("pdf"):
            d = pdf_pages(b); t = pdf_text(b)
            self.assertEqual(round(d[0][1]), 595)
            self.assertEqual(shown(spec, a) - set(t.replace("(", " ").replace(")", " ").split()), set())
            for w in ("Made-up data", "Data up to 31 August 2026", "Generated", "Filters", "National (simulated)", "past campaign", "How the numbers were worked out", f"Page 1 of {len(d)}"):
                self.assertIn(w, t)

    def test_pdf_repeats_table_headers(self):
        pages = [t for t, w, h in pdf_pages(render(SAMPLES["cumulative-smc"], "pdf")) if "Health facility" in t and w > h]
        self.assertGreaterEqual(len(pages), 3)

    def test_xlsx(self):
        for spec, a, b in self.every("xlsx"):
            wb = openpyxl.load_workbook(io.BytesIO(b))
            self.assertTrue({"Summary", "Definitions", "Data"} <= set(wb.sheetnames))
            got = collections.defaultdict(list)
            rows = list(wb["Data"].iter_rows(min_row=3, values_only=True)) if wb["Data"]["A1"].value != "Section" else list(wb["Data"].iter_rows(min_row=2, values_only=True))
            for r in rows:
                if r[6] and isinstance(r[5], (int, float)):
                    got[(r[0], r[6])].append(r[5])
            # A title may end with the dates of its part.
            title = {s["id"]: next((k for k, _ in got if k == s["title"] or k.startswith(s["title"] + ", ")), s["title"]) for s in spec["sections"]}
            for i, x in a.items():
                for m, vs in x["m"].items():
                    self.assertTrue(near(nums(vs), got[(title[i], m)]), (title[i], m))
            data = [w for w in wb if w.title not in ("Summary", "Definitions", "Data")]
            self.assertTrue(all(w.freeze_panes and w.auto_filter.ref for w in data))
            z = zipfile.ZipFile(io.BytesIO(b))
            self.assertTrue(any("/charts/chart" in n for n in z.namelist()))
            # The sheets people work in hold the same numbers as the Data sheet, but a share just under a limit is held under it, or Excel would print the limit.
            for i, x in a.items():
                if x["q"]["kind"] == "breakdown" and not x["q"].get("by") and x["m"]:
                    main = nums(fmt.held(v, {"key": x["q"]["measure"], "format": kinds(LENS).get(x["q"]["measure"], "number")}) for v in x["m"][x["q"]["measure"]])
                    self.assertTrue(any(near([v for v in nums(c.value for c in col[2:2 + len(x["rows"])])], main) for w in data for col in w.iter_cols()), title[i])

    def test_xlsx_one_sheet_per_status(self):
        wb = openpyxl.load_workbook(io.BytesIO(render(SAMPLES["cumulative-smc"], "xlsx")))
        self.assertTrue({"Low", "Moderate", "High"} <= set(wb.sheetnames))
        for s in ("Low", "High"):
            col = next(i for i, c in enumerate(wb[s][2]) if c.value == "Status")
            self.assertEqual({r[col] for r in wb[s].iter_rows(min_row=3, values_only=True) if r[col]}, {s})

    def test_docx(self):
        for spec, a, b in self.every("docx"):
            d = Document(io.BytesIO(b))
            t = " ".join(p.text for p in d.paragraphs) + " " + " ".join(c.text for tb in d.tables for r in tb.rows for c in r.cells)
            self.assertTrue([p for p in d.paragraphs if p.style.name.startswith("Heading 1")])
            values = {fmt.number(float(v.text), "percent" if "%" in (v.getparent().getparent().findtext("{*}formatCode") or "") else "number") for v in charts(b, "word") for v in [v]}
            self.assertEqual(shown(spec, a) - set(t.split()) - values, set())
            self.assertIn("Made-up data", t)

    def test_pptx(self):
        for spec, a, b in self.every("pptx"):
            p = Presentation(io.BytesIO(b))
            drawn = [[v for v in s.values] for sl in p.slides for sh in sl.shapes if sh.has_chart for s in sh.chart.plots[0].series]
            main = [nums(x["m"][x["q"]["measure"]]) for x in a.values() if x["m"]]
            pool = [v for m in main for v in m] + [0]
            self.assertTrue(drawn)
            for vs in drawn:
                for v in nums(vs):
                    self.assertTrue(any(math.isclose(v, x, rel_tol=1e-9, abs_tol=1e-9) for x in pool), v)
            t = " ".join(sh.text_frame.text for sl in p.slides for sh in sl.shapes if sh.has_text_frame)
            for x in a.values():
                if x["q"]["kind"] == "value":
                    self.assertTrue(shown(spec, {"x": x}) <= set(re.split(r"[\s:]+", t)))
            self.assertIn("Made-up data", t)

    def test_csv(self):
        for spec, a, b in self.every("csv"):
            z = zipfile.ZipFile(io.BytesIO(b))
            for (i, x) in a.items():
                n = [s["id"] for s in spec["sections"]].index(i) + 1
                f = next(f for f in z.namelist() if f.startswith(f"{n:02d}-"))
                rows = list(csv.reader(io.StringIO(z.read(f).decode("utf-8-sig"))))
                self.assertNotIn("Records", rows[0]); self.assertNotIn("Rows behind the figure", rows[0])
                for m, vs in x["m"].items():
                    cols = [[float(r[c]) for r in rows[1:] if re.fullmatch(r"-?[\d.]+(e-?\d+)?", r[c])] for c in range(len(rows[0]))]
                    self.assertTrue(any(near(nums(vs), c) for c in cols), (f, m))
            self.assertIn("Made-up data", z.read("00-about.csv").decode())

    def test_superset(self):
        for spec, a, b in self.every("superset"):
            z = zipfile.ZipFile(io.BytesIO(b)); y = {n: yaml.safe_load(z.read(n)) for n in z.namelist() if n.endswith(".yaml")}
            of = lambda k: [v for n, v in y.items() if f"/{k}/" in n]
            self.assertEqual(len([v for v in y.values() if v.get("type") == "Dashboard"]), 1)
            db, sets, ch, dash = of("databases")[0], {d["uuid"] for d in of("datasets")}, of("charts"), of("dashboards")[0]
            self.assertTrue(all(c["dataset_uuid"] in sets for c in ch))
            self.assertTrue(all(d["database_uuid"] == db["uuid"] for d in of("datasets")))
            self.assertEqual({p["meta"]["uuid"] for p in dash["position"].values() if isinstance(p, dict) and p.get("type") == "CHART"}, {c["uuid"] for c in ch})
            self.assertNotRegex(z.read(next(n for n in y if "/databases/" in n)).decode(), r"(?i)password:|:[^:/@X\s]+@")
            self.assertEqual(len(ch), len(a))

    def test_phone_message_checklist(self):
        for spec, a, b in self.every("phone"):
            im = Image.open(io.BytesIO(b)); self.assertEqual((im.format, im.width), ("PNG", 1080)); self.assertLess(im.height, 6000)
        for spec, a, b in self.every("message"):
            t = b.decode(); self.assertLess(len(t), 2500); self.assertIn("Made-up data", t)
            for x in a.values():
                if x["q"]["kind"] == "value":
                    self.assertTrue(any(v in t for v in shown(spec, {"x": x})))
        for spec, a, b in self.every("checklist"):
            t = pdf_text(b); self.assertIn("Mop-up checklist", t); self.assertIn("Team code", t)


def charts(b, kind):
    """Every number stored in an Office file's charts, and in the workbooks inside them."""
    from lxml import etree
    z = zipfile.ZipFile(io.BytesIO(b))
    out = []
    for n in z.namelist():
        if re.fullmatch(rf"{kind}/charts/chart[^/]*\.xml", n):
            out += etree.fromstring(z.read(n)).findall(".//{*}val//{*}v")
    return out


class Catalogue(unittest.TestCase):
    """The best-ranked reports of the catalogue, for both campaigns and both audiences."""

    def specs(self):
        cat = policy.catalogue()
        for key in ("campaign-review", "final-coverage", "cycle-comparison", "partner-summary"):
            r = next(r for r in cat["reports"] if r["key"] == key)
            for kind, campaign in (("SMC", "SMC 2026"), ("ITN", "Bed nets 2026")):
                if kind in r["campaignTypes"]:
                    secs = [{"id": f"s{i}", "title": s["title"], "show": s["show"], "query": s.get("query") or None, "text": s.get("text")} for i, s in enumerate(r["sections"]) if kind in s["campaignTypes"] and s.get("availability") == "now"]
                    yield key, {"id": key, "title": f"{r['title']}: {campaign}", "campaign": campaign, "filters": [{"dimension": "campaign", "op": "eq", "value": campaign}], "sections": secs}

    def test_reports(self):
        for key, spec in self.specs():
            with self.subTest(report=key, campaign=spec["campaign"]):
                a = api(beside_a_target(spec))
                want = [s for s in spec["sections"] if s["query"]]
                self.assertEqual(len(a), len([s for s in want if s["query"]["kind"] != "points"]) + sum(s["query"]["kind"] == "points" for s in want if s["id"] in a))
                self.assertEqual(shown(spec, a) - set(pdf_text(render(spec, "pdf")).split()), set())
                openpyxl.load_workbook(io.BytesIO(render(spec, "xlsx")))
                Document(io.BytesIO(render(spec, "docx"))); Presentation(io.BytesIO(render(spec, "pptx")))

    def test_partner_reports_have_no_small_counts(self):
        for key, spec in self.specs():
            with self.subTest(report=key, campaign=spec["campaign"]):
                no_small(self, partner(spec))
                safe = {m["key"] for m in policy.catalogue()["measures"] if m.get("partnerSafe") is True}
                ws = openpyxl.load_workbook(io.BytesIO(render(partner(spec), "xlsx")))["Data"]
                self.assertEqual({r[6] for r in ws.iter_rows(min_row=3, values_only=True) if r[6]} - safe - {"previous", "change", "share", "lat", "lon", "Name in the data"}, set())


def no_small(t, spec):
    """Opens every partner file and looks for a count from 1 to 9 in a column that counts people, visits or events."""
    lens = Lens("national", time.monotonic() + 60)
    cfg = policy.config(); rules = small.Rules(policy.definitions(lens.pack(), lens.pack_yaml(), cfg), cfg)
    ws = openpyxl.load_workbook(io.BytesIO(render(spec, "xlsx")))["Data"]
    for r in ws.iter_rows(min_row=2, values_only=True):
        if r[6] in rules.m and rules.people(r[6]) and isinstance(r[5], (int, float)):
            t.assertFalse(1 <= r[5] <= 9, r)
    label = {m["label"]: m["key"] for m in policy.catalogue()["measures"]}
    b = render(spec, "csv")
    if zipfile.is_zipfile(io.BytesIO(b)):
        z = zipfile.ZipFile(io.BytesIO(b)); files = {n: z.read(n) for n in z.namelist()}
    else:
        files = {"only.csv": b}  # one section left, so one plain file
    for n, raw in files.items():
        rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
        for c, h in enumerate(rows[0]):
            k = label.get(h)
            if k and rules.people(k):
                t.assertFalse([r for r in rows[1:] if re.fullmatch(r"[1-9](\.0)?", r[c])], (n, h))
    z = zipfile.ZipFile(io.BytesIO(render(spec, "superset")))
    for n in z.namelist():
        if "/datasets/" in n:
            t.assertNotIn("fact_", z.read(n).decode(), "a partner bundle must not read the campaign's tables")
    # Charts keep their numbers inside the file, twice: in the drawing and in a small workbook.
    for f, kind in (("docx", "word"), ("pptx", "ppt")):
        b = render(spec, f)
        true = small_values(spec, rules)
        for v in charts(b, kind):
            if "%" not in (v.getparent().getparent().findtext("{*}formatCode") or ""):
                t.assertFalse(1 <= float(v.text) <= 9 and float(v.text) in true, (f, v.text))
        z = zipfile.ZipFile(io.BytesIO(b))
        for n in z.namelist():
            if n.endswith(".xlsx"):
                for w in openpyxl.load_workbook(io.BytesIO(z.read(n))):
                    for r in w.iter_rows(min_row=2, min_col=2, values_only=True):
                        t.assertFalse([v for v in nums(r) if 1 <= v <= 9 and v in true and float(v).is_integer()], (f, n))


def small_values(spec, rules):
    return {v for x in api(spec).values() for m, vs in x["m"].items() if rules.people(m) for v in nums(vs) if 1 <= v <= 9}


class Maps(unittest.TestCase):
    """One pin for each place, as the app draws them."""
    F = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]

    def spec(self, **s):
        return {"title": "map", "campaign": "SMC 2026", "filters": self.F, "sections": [{"id": "m", "title": "Map", "show": "map", **s}]}

    def ask(self, q):
        return json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": {"q": {**q, "filters": self.F}}}, as_("state"))[2])["results"]["q"]["data"]

    def build(self, spec, role="state"):
        return model.build(spec, role, Lens(role, time.monotonic() + 60), "xlsx")["sections"][0]

    def test_a_pin_for_every_ward_with_the_value_of_the_data(self):
        for m in ("target_achievement", "dropoff_1_to_3"):
            spec = self.spec(mapMeasure=m, query={"kind": "points", "entity": "facility_cycles", "color": "ward"})
            truth = {r["group"]: r["value"] for r in self.ask({"kind": "breakdown", "dimension": "ward", "measure": m, "limit": 500})["rows"]}
            s = self.build(spec); ks = [c["key"] for c in s["columns"]]
            self.assertEqual(len(s["rows"]), len(truth)); self.assertEqual({r[0]: r[ks.index(m)] for r in s["rows"]}, truth)
            self.assertEqual("_status" in ks, m == "target_achievement")
            ws = openpyxl.load_workbook(io.BytesIO(render(spec, "xlsx", "state")))["Data"]
            got = {r[1]: r[5] for r in ws.iter_rows(min_row=2, values_only=True) if r[6] == m}
            self.assertEqual(set(got), set(truth))
            for k, v in truth.items():  # Excel keeps 15 to 16 digits
                self.assertAlmostEqual(got[k], v, 12)
            text = pdf_text(render(spec, "pdf", "state")); self.assertIn("One pin for each ward", text)

    def test_facilities_whose_status_changed_get_one_pin(self):
        q = {"kind": "points", "entity": "facility_cycles", "color": "performance_status", "label": "facility"}
        seen = collections.defaultdict(set)
        for r in self.ask(q)["records"]:
            seen[r["facility"]].add(r["performance_status"])
        s = self.build(self.spec(query=q))
        self.assertEqual({r[0]: r[1] for r in s["rows"]}, {k: next(iter(v)) if len(v) == 1 else "Different in each cycle" for k, v in seen.items()})
        self.assertEqual(len(s["rows"]), len(seen)); self.assertGreater(sum(len(v) > 1 for v in seen.values()), 0)

    def test_no_single_home_in_any_file(self):
        homes = {"kind": "points", "entity": "tasks"}
        got = json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": {"q": {**homes, "limit": 5000, "filters": self.F}}}, as_("state"))[2])["results"]["q"]
        if not got["ok"]:  # the access rules may keep home positions from everyone: then no file may have any
            d = self.build(self.spec(query=homes)); self.assertEqual((d["status"], d["rows"]), ("refused", [])); return
        raw = got["data"]["records"]
        for q in (homes, {**homes, "color": "outcome"}, {**homes, "label": "ward"}):
            spec = self.spec(query=q); s = self.build(spec)
            n = [c["key"] for c in s["columns"]].index("_positions")
            self.assertTrue(s["rows"]); self.assertTrue(all(r[n] >= 5 for r in s["rows"])); self.assertLess(len(s["rows"]), 401)
            if "label" not in q:
                m = re.search(r"([\d,]+) positions in squares with fewer", s["message"])
                self.assertEqual(sum(r[n] for r in s["rows"]) + (int(m[1].replace(",", "")) if m else 0), len(raw))
            z = zipfile.ZipFile(io.BytesIO(render(spec, "superset", "state")))
            for f in z.namelist():
                self.assertNotIn("fact_task", z.read(f).decode())
            text = render(spec, "csv", "state").decode("utf-8-sig")
            self.assertFalse([1 for r in raw if f"{r['lat']}," in text and len(str(r["lat"])) > 7])
        self.assertIn("counted in squares", pdf_text(render(self.spec(query=homes), "pdf", "state")).replace("\n", " "))
        d = model.build({**self.spec(query=homes), "audience": "partner"}, "state", Lens("state", time.monotonic() + 60), "xlsx")["sections"]
        self.assertEqual([x["id"] for x in d], ["none"])

    def test_partner_maps(self):
        s = model.build({**self.spec(mapMeasure="died", query={"kind": "points", "entity": "facility_cycles", "color": "facility"}), "audience": "partner"}, "state", Lens("state", time.monotonic() + 60), "xlsx")["sections"][0]
        self.assertEqual(s["id"], "none")  # the catalogue keeps facilities and wards from partners
        s = model.build({**self.spec(mapMeasure="died", query={"kind": "points", "entity": "facility_cycles", "color": "lga"}), "audience": "partner"}, "state", Lens("state", time.monotonic() + 60), "xlsx")["sections"][0]
        self.assertEqual((s["status"], s["rows"], s["message"]), ("refused", [], "Partners get totals by district, not the positions of places, so there is no map."))  # as for a partner's own report
        d = model.build({**self.spec(query={"kind": "points", "entity": "facility_cycles"}), "audience": "partner"}, "state", Lens("state", time.monotonic() + 60), "xlsx")["sections"]
        self.assertEqual([x["id"] for x in d], ["none"])

    def test_picture_deck_and_word_hold_the_map(self):
        spec = self.spec(mapMeasure="target_achievement", query={"kind": "points", "entity": "facility_cycles", "color": "ward"})
        self.assertTrue([sh for sl in Presentation(io.BytesIO(render(spec, "pptx", "state"))).slides for sh in sl.shapes if sh.name == "Map"])
        self.assertTrue(Document(io.BytesIO(render(spec, "docx", "state"))).inline_shapes)
        self.assertGreater(Image.open(io.BytesIO(render(spec, "phone", "state"))).height, 1200)


class Answer(unittest.TestCase):
    def test_treated_beside_coverage_is_the_treated_it_is_worked_out_from(self):
        """In the two sample reports, coverage stands beside the treated it is worked out from, and the others stand on their own."""
        for name in ("daily-smc", "cumulative-smc"):
            spec = json.loads((ROOT / "samples" / f"{name}.json").read_text())
            for s in spec["sections"]:
                q = s.get("query") or {}; ms = [q.get("measure"), *(q.get("measures") or [])]
                self.assertFalse("treated" in ms and "target_achievement" in ms, (name, s["id"]))
            d = model.build(copy.deepcopy(spec), "national", Lens("national", time.monotonic() + 90), "superset"); seen = 0
            for s in d["sections"]:
                ks = [c["key"] for c in s["columns"]]
                if s["status"] != "ok" or not {"target_achievement", "treated_in_coverage", "target"} <= set(ks):
                    continue
                for r in s["rows"]:
                    a, t, g = (r[ks.index(k)] for k in ("target_achievement", "treated_in_coverage", "target"))
                    if all(isinstance(x, (int, float)) for x in (a, t, g)) and g:
                        self.assertAlmostEqual(a, t / g, places=6, msg=(name, s["id"])); seen += 1
            self.assertGreater(seen, 3, name)
            self.assertIn("only in facilities with a target", next(x["formula"] for x in d["definitions"] if x["key"] == "target_achievement"))
            z = zipfile.ZipFile(io.BytesIO(superset_out.render(d)[0])); words = " ".join(z.read(n).decode() for n in z.namelist())
            self.assertIn("Treated, with a target", words); self.assertIn("Treated, no target set", words)
            p = model.build({**copy.deepcopy(spec), "audience": "partner"}, "national", Lens("national", time.monotonic() + 90), "xlsx")
            self.assertNotIn("treated_without_target", [c["key"] for s in p["sections"] for c in s["columns"]]); self.assertNotIn("no target set", json.dumps(p).lower())

    def test_a_headline_without_coverage_names_its_place(self):
        """The first figure of a report without a coverage figure still says which place it is about."""
        camp, at = {"dimension": "campaign", "op": "eq", "value": "SMC 2026"}, lambda d, v: {"dimension": d, "op": "eq", "value": v}
        for who, more, want in (("national", [], "SMC 2026: "), ("national", [at("state", "Zemebodor")], "SMC 2026, Zemebodor: "), ("state", [at("state", "Zemebodor"), at("lga", "Kelodor")], "SMC 2026, Kelodor: "), ("district", [], "SMC 2026, Belepim: ")):
            d = model.build({"title": "t", "campaign": "SMC 2026", "filters": [camp, *more], "sections": [{"id": "a", "title": "Areas that need a look", "show": "kpi", "query": {"kind": "value", "measure": "areas_flagged"}}]}, who, Lens(who, time.monotonic() + 60), "xlsx")
            self.assertTrue(d["answer"]["line"].startswith(want + "areas that need a look "), (who, d["answer"]["line"]))

    """What a reader sees first, and the words around the numbers."""

    def build(self, spec, role="national", fmt="pdf"):
        return model.build(spec, role, Lens(role, time.monotonic() + 60), fmt)

    def test_the_answer_equals_the_data(self):
        spec = SAMPLES["cumulative-smc"]
        a = self.build(spec)["answer"]
        f = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]
        qs = {"v": {"kind": "value", "measure": "target_achievement", "measures": ["treated_in_coverage", "target"], "filters": f},
              "p": {"kind": "breakdown", "dimension": "lga", "measure": "target_achievement", "measures": ["treated_in_coverage", "target"], "limit": 500, "filters": f}}
        got = json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": qs})[2])["results"]
        v = got["v"]["data"]["rows"][0]
        self.assertIn(f"{v['value']*100:.1f}%", a["line"])
        for k in ("treated_in_coverage", "target"):
            self.assertIn(f"{v['values'][k]:,}", a["detail"])
        # No district is without records here, so the order is by how many are still to treat, leaving out those that are High.
        worst = sorted((r for r in got["p"]["data"]["rows"] if r["value"] is not None and r["value"] < .95), key=lambda r: r["values"]["treated_in_coverage"] - r["values"]["target"])[:3]
        self.assertEqual([p["name"] for p in a["places"]], [r["group"] for r in worst])
        self.assertEqual([p["value"] for p in a["places"]], [f"{r['value']*100:.1f}%" for r in worst])

    def test_places_with_no_records_come_first(self):
        from exporter import answer
        row = lambda n, share, st, t, b: [n, share, st, t, b]
        c = [{"key": "lga", "label": "District", "kind": "dim"}, {"key": "v", "kind": "measure", "format": "percent"}, {"key": "_status", "kind": "dim"}, {"key": "t", "kind": "measure"}, {"key": "b", "kind": "measure"}]
        pl = {"status": "ok", "columns": c, "band": {"col": 2}, "rows": [row("Small and low", .4, "LOW", 40, 100), row("Silent", "No records", "NO RECORDS", None, 50), row("Big gap", .8, "MODERATE", 800, 1000), row("Fine", .99, "HIGH", 990, 1000)]}
        val = {"status": "ok", "columns": [c[1], c[3], c[4]], "rows": [[.85, 1830, 2150]]}

        class W:
            noun = staticmethod(lambda k: "ward")
            label = staticmethod(lambda k: {"v": "Coverage", "t": "Treated", "b": "Target"}[k])
        a = answer.write({"campaign_name": "C", "sections": []}, {"measure": "v", "top": "t", "bottom": "b", "without": None, "filters": [], "days": None}, val, pl, W, False)
        self.assertEqual([(p["name"], p["value"]) for p in a["places"]], [("Silent", "No records"), ("Big gap", "80.0%"), ("Small and low", "40.0%")])

    def test_page_one_and_contents(self):
        for n, spec in SAMPLES.items():
            pages = [t for t, _, _ in pdf_pages(render(spec, "pdf"))]
            flat = " ".join(pages[0].split())
            d = self.build(spec); a = d["answer"]
            if d["parts_first"]:  # its own parts open it, and the summary comes at the end
                self.assertIn(next(s["title"] for s in d["sections"]), flat, n); flat = " ".join(" ".join(pages).split())
            self.assertIn(a["line"][:40], flat, n)
            for p in a["places"]:
                self.assertIn(p["name"][:30], flat, n)
            self.assertEqual(any("Contents" in p for p in pages[:2]), len(pages) >= 6, n)

    def test_words(self):
        spec = copy.deepcopy(SAMPLES["cumulative-smc"])
        spec["sections"].append({"id": "c", "title": "Conclusion", "show": "text", "text": ""})
        t = " ".join(pdf_text(render(spec, "pdf")).split()) + render(spec, "message").decode()
        for bad in ("Conclusion", "entries.", "MODERATE", "Data as of", "00:00 UTC", "on 29 Jun"):
            self.assertNotIn(bad, t)
        m = render(spec, "message").decode()
        self.assertTrue(m.startswith("*SMC 2026") or m.startswith("*" + spec["title"])); self.assertIn("in the week of", t); self.assertNotIn("Most visits", m)

    def test_fallback_definitions_are_the_published_ones(self):
        """People who may not read the definitions get config.json's: they must say what the published ones say."""
        y = yaml.safe_load(Lens("national", time.monotonic() + 60).pack_yaml())["measures"]
        ms = {m.get("key") or k: m for k, m in (y.items() if isinstance(y, dict) else enumerate(y))}
        mine = policy.config()["definitions"]
        self.assertEqual({k: mine.get(k) for k, m in ms.items() if m.get("derived")}, {k: policy.plain(m["derived"]) for k, m in ms.items() if m.get("derived")})

    def test_colours_are_the_apps(self):
        t = json.loads((PROJECT / "ui/shared/tokens.json").read_text())["digit"]
        same = lambda a, b: self.assertEqual(a.lower(), b.lower())
        same(chart.NAVY, t["heading"]); [same(c, t[f"chart-{i}"]) for i, c in enumerate(chart.SERIES, 1)]
        for k, n in (("bad", "low"), ("warn", "moderate"), ("good", "high"), ("none", "no-target"), ("few", "low-activity"), ("silent", "not-reported")):
            same(chart.TONE_FILL[k], t[f"status-{n}-mark"]); same(chart.TONE[k][0], t[f"status-{n}-text"]); same(chart.TONE[k][1], t[f"status-{n}-bg"])


class Supplied(unittest.TestCase):
    """Parts that bring their own figures, such as those copied from a Superset dashboard."""
    BAR = {"id": "x", "title": "Nets by <b>store</b>", "show": "bar", "query": {}, "source": {"system": "superset", "ref": 1, "url": "http://x"},
           "data": {"columns": [{"key": "store", "label": "Store", "kind": "dimension"}, {"key": "n", "label": "=Nets", "kind": "measure", "format": "number"}, {"key": "p", "label": "Share", "kind": "measure", "format": "percent"}],
                    "rows": [["=1+1 North", 41237, 0.4531], ["South", 1812, 0.0199], ["East", 7, 0.0101], ["West", 0, 0]], "asOf": "2026-12-22T08:30:00Z",
                    "measures": {"n": {"label": "Nets", "plain": "Nets in the store", "formula": {"words": "sum of nets", "sql": "SUM(n)"}, "format": "number"}}}}
    KPI = {"id": "k", "title": "Nets in stores", "show": "kpi", "query": {}, "source": {"system": "superset"}, "data": {"columns": [{"key": "n", "kind": "measure"}], "rows": [[43056]], "asOf": "2026-12-22"}}
    LINE = {"id": "l", "title": "Nets by day", "show": "line", "query": {}, "source": {"system": "superset"}, "data": {"columns": [{"key": "d", "kind": "time", "grain": "day"}, {"key": "n", "kind": "measure"}], "rows": [["2026-08-02", 510], ["2026-08-01", 498], ["2026-08-03", 533]]}}

    def spec(self, *secs, **k):
        return {"title": "Copied", "campaign": "SMC 2026", "sections": copy.deepcopy(list(secs)), **k}

    def test_drawn_in_every_format_with_its_source(self):
        spec = self.spec(self.KPI, self.BAR, self.LINE)
        said = "From Superset, read 22 December 2026, 9:30 am"
        pdf = " ".join(pdf_text(render(spec, "pdf")).split())
        for w in ("41,237", "1,812", "45.3%", "43,056", "533", said, "Not from the reporting data service.", "sum of nets", "Nets by <b>store</b>"):
            self.assertIn(w, pdf)
        self.assertNotIn("SUM(n)", pdf); self.assertIn("SUM(n)", " ".join(pdf_text(render(spec, "pdf", role="analyst")).split()))
        docx = Document(io.BytesIO(render(spec, "docx"))); self.assertIn(said, "\n".join(p.text for p in docx.paragraphs).replace("\n", " ")); self.assertEqual(len(charts(render(spec, "docx"), "word")) > 0, True)
        wb = openpyxl.load_workbook(io.BytesIO(render(spec, "xlsx")))
        cells = [c for ws in wb for r in ws.iter_rows() for c in r if c.value is not None]
        self.assertIn(41237, [c.value for c in cells]); self.assertTrue(any(said in str(c.value) for c in cells))
        self.assertFalse([c.value for c in cells if c.data_type == "f" and "SUBTOTAL" not in str(c.value)])
        deck = Presentation(io.BytesIO(render(spec, "pptx"))); self.assertTrue(any(sh.has_chart for sl in deck.slides for sh in sl.shapes))
        self.assertIn(b"41237", zipfile.ZipFile(io.BytesIO(render(spec, "csv"))).read(next(n for n in zipfile.ZipFile(io.BytesIO(render(spec, "csv"))).namelist() if "by" in n.lower())))
        for f in ("superset", "phone", "message", "checklist"):
            self.assertTrue(render(spec, f))

    def test_partners(self):
        gone = self.build(self.spec(self.BAR, audience="partner"))
        self.assertEqual([s["id"] for s in gone["sections"]], ["none"])
        self.assertEqual([s["id"] for s in self.build(self.spec(self.BAR), "partner")["sections"]], ["none"])
        d = self.build(self.spec({**self.BAR, "internalOnly": False}, audience="partner")); s = d["sections"][0]  # not even when its author cleared it
        self.assertEqual((s["status"], s["rows"]), ("refused", [])); self.assertIn("can't go into a version for partners", s["message"]); self.assertNotIn("41237", json.dumps(d))
        from exporter import supplied
        sec = {"id": "x", "title": "x", "note": "", "show": "bar", "text": "", "status": "ok", "message": "", "columns": [], "rows": [], "query": {}, "total": 0}
        supplied.fill(sec, copy.deepcopy(self.BAR), True, False); rows = {r[0]: r[1:] for r in sec["rows"]}  # the second lock still holds
        self.assertEqual(rows["East"], ["Under 10", "Too few to show"]); self.assertEqual(rows["West"][0], 0)
        self.assertEqual(rows["South"][0], "Not shown", "a total would give East away"); self.assertEqual(rows["=1+1 North"], [41237, 0.4531])

    def build(self, spec, role="national"):
        return model.build(spec, role, Lens(role, time.monotonic() + 60), "pdf")

    def test_shapes_that_do_not_fit(self):
        s = copy.deepcopy(self.BAR); s["show"] = "kpi"
        self.assertEqual(self.build(self.spec(s))["sections"][0]["show"], "table")
        s = copy.deepcopy(self.BAR); s["show"] = "map"; s["data"]["columns"][1]["key"] = "lat"
        d = self.build(self.spec(s))["sections"][0]
        self.assertNotIn(41237, [v for r in d["rows"] for v in r]); self.assertIn("left out", d["message"])
        s = copy.deepcopy(self.BAR); s["data"]["rows"][0] = [{"a": 1}, 1, 1]
        self.assertEqual(post(f"{SERVICE}/render", {"spec": self.spec(s), "format": "pdf"})[0], 400)

    def test_random_lists_survive_a_known_total(self):
        import random
        from exporter import supplied
        rnd = random.Random(4)
        for _ in range(400):
            vals = [rnd.choice([0, rnd.randint(1, 9), rnd.randint(10, 14), rnd.randint(10, 400)]) for _ in range(rnd.randint(1, 6))]
            sec = {"columns": [{"kind": "dim"}, {"kind": "measure", "format": "number"}], "rows": [[str(i), v] for i, v in enumerate(vals)]}
            supplied.hide(sec)
            shown = [r[1] for r in sec["rows"]]
            left = sum(vals) - sum(v for v in shown if isinstance(v, int))
            t, b = shown.count("Under 10"), shown.count("Not shown")
            self.assertFalse([v for v in shown if isinstance(v, int) and 0 < v < 10])
            if t and b:
                self.assertGreaterEqual(min(9, left - (t - 1) - 10 * b) - 1, 4 if any(isinstance(v, int) and v for v in shown) else 0)


class SmallNumbers(unittest.TestCase):
    """Counts under 10 in partner files, and what would give them away."""

    @classmethod
    def setUpClass(cls):
        cls.spec = partner(SAMPLES["cumulative-smc"])
        cls.real = SAMPLES["cumulative-smc"]
        class Open(Lens):
            """The ordinary address, on purpose: these rules are the second lock, and must hold even if the data service kept nothing back."""
            def for_partners(self):
                pass
        cls.lens = lambda s: Open("national", time.monotonic() + 100)

    def build(self, spec, role="national"):
        """As if partners could see wards and facilities, where the small counts are. The catalogue now keeps those from them, and this lock must hold without that."""
        from unittest import mock
        cat = copy.deepcopy(policy.catalogue())
        for e in cat["entities"]:
            for f in e.get("fields") or []:
                if f.get("key") in ("ward", "facility"):
                    f["partnerSafe"] = True
        with mock.patch.object(policy, "catalogue", lambda: cat):
            return model.build(spec, role, self.lens(), "csv")

    def test_files(self):
        for n in SAMPLES:
            with self.subTest(sample=n):
                no_small(self, partner(SAMPLES[n]))

    def test_role_partner_is_enough(self):
        for spec, role in ((self.real, "partner"), (self.spec, "national")):
            d = self.build(spec, role)
            self.assertEqual(d["audience"], "partner")
            if role == "partner":
                continue  # the data service gives this person districts only
            self.assertTrue(any(v == small.UNDER for s in d["sections"] for r in s["rows"] for v in r))
            self.assertIn("Small numbers", dict(d["notes"]))
        self.assertFalse(any(v in small.WORDS for s in self.build(self.real)["sections"] for r in s["rows"] for v in r if isinstance(v, str)))

    def test_words_match_the_share_service(self):
        js = (PROJECT / "services/share/message.mjs").read_text()
        self.assertIn("Too few to show", js); self.assertRegex(js, r"`Under \$\{\w+\}`")
        self.assertEqual((small.UNDER, small.FEW), ("Under 10", "Too few to show"))

    def test_zero_targets_and_large_counts_stay(self):
        a, d = api(self.real), self.build(self.spec)
        zero = sum(v == 0 for x in a.values() for m, vs in x["m"].items() for v in vs)
        self.assertGreater(zero, 0)
        fac = next(s for s in d["sections"] if s["query"].get("kind") == "breakdown" and s["query"]["dimension"] == "facility")
        ks = [c["key"] for c in fac["columns"]]
        self.assertTrue(any(r[ks.index("died")] == 0 for r in fac["rows"]))
        self.assertTrue(all(isinstance(r[ks.index("target")], (int, float)) or r[ks.index("target")] is None for r in fac["rows"]))

    def test_recover_a_hidden_number_from_totals(self):
        """An attacker with only the partner file: takes each hidden count from its total, from the rest of its row, and from its rate."""
        for n in ("cumulative-smc", "daily-smc"):
            with self.subTest(sample=n):
                self.attack(SAMPLES[n])

    def attack(self, spec):
        d = self.build(partner(spec))
        # What a reader can use as totals: every whole-campaign figure, even one from another report, asked fresh.
        q = {"kind": "value", "measure": "treated", "measures": ["records", "not_treated", "absent", "refused", "ineligible", "referred", "died", "spaq1", "spaq2"], "filters": spec["filters"]}
        r = self.lens().ask(q, NOW)["data"]["rows"][0]
        total = {"treated": r["value"], **r["values"]}
        tried = 0
        for s in d["sections"]:
            if s["status"] != "ok" or s["query"].get("kind") != "breakdown":
                continue
            ks = [c["key"] for c in s["columns"]]; rows = s["rows"]
            for i, k in enumerate(ks):
                held = [r for r in rows if r[i] in (small.UNDER, small.HELD)]
                if not held:
                    continue
                tried += len(held)
                whole = not s.get("maybe_more") and k in total and not s["query"].get("by") or (k in total and s["query"].get("by") == "lga" and not s.get("maybe_more"))
                if whole:
                    left = total[k] - sum(nums(r[i] for r in rows))
                    under = [r for r in held if r[i] == small.UNDER]
                    self.assertNotEqual(len(held), 1, f"{s['title']} / {k}: one gap in a column with a known total")
                    if len(held) == len(under):
                        self.assertTrue(len(under) + 4 <= left <= 9 * len(under) - 4, f"{s['title']} / {k}: {len(under)} gaps add up to {left}")
                for r in held:
                    row = dict(zip(ks, r))
                    for whole_, parts in (("records", ("treated", "not_treated")), ("treated", ("spaq1", "spaq2"))):
                        if k in (whole_, *parts) and all(x in row for x in (whole_, *parts)):
                            self.assertGreaterEqual(sum(isinstance(row[x], str) for x in (whole_, *parts)), 2, (s["title"], r))
                    for rate, (num, den) in {"target_achievement": ("treated", "target"), "population_coverage": ("records", "target"), "treatment_coverage": ("treated", "records")}.items():
                        if rate in row and k in (num, den):
                            self.assertIn(row[rate], (small.FEW, None), (s["title"], rate, r))
        self.assertGreater(tried, 3)

    def test_every_answer_stays_possible(self):
        """Small made-up tables, solved by trying every whole number: each hidden count must keep at least 5 possible values."""
        import random
        rnd = random.Random(7)
        rules = small.Rules({k: {"key": k, "agg": "sum", "entity": "e", "field": k} for k in ("a", "b", "c", "target")},
                            {"small_counts": {**policy.config()["small_counts"], "sums": [["a", "b", "c"]], "same": {}, "same_by": {}, "average_parts": {}}})
        col = lambda k: {"key": k, "kind": "measure"}
        seen = 0
        for _ in range(40):
            rows = [["p%d" % i, None, rnd.choice([0, 1, 2, 5, 9, 11, 14, 30]), rnd.choice([0, 3, 8, 12, 25])] for i in range(rnd.randint(2, 4))]
            for r in rows:
                r[1] = r[2] + r[3]
            truth = json.loads(json.dumps(rows))
            t = [sum(r[i] for r in rows) for i in (1, 2, 3)]
            secs = [{"id": "x", "query": {"kind": "breakdown", "dimension": "g", "measure": "a", "measures": ["b", "c"]}, "columns": [{"key": "g", "kind": "dim"}, col("a"), col("b"), col("c")], "rows": rows},
                    {"id": "y", "query": {"kind": "value", "measure": "a", "measures": ["b", "c"]}, "columns": [col("a"), col("b"), col("c")], "rows": [list(t)]}]
            small.protect(secs, rules, None)
            shown_ = {r[0]: r[1:] for r in secs[0]["rows"]}; tot = secs[1]["rows"][0]
            for g, (_, *tr) in zip([r[0] for r in truth], truth):
                for i, v in enumerate(shown_[g]):
                    if v == small.UNDER:
                        seen += 1
                        lo, hi = possible(shown_, tot, g, i)
                        self.assertGreaterEqual(hi - lo, 4, (truth, shown_, tot, g, i))
                        self.assertTrue(lo <= tr[i] <= hi)
        self.assertGreater(seen, 30)

    def test_running_totals_and_changes_give_nothing_away(self):
        f = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}, {"dimension": "outcome", "op": "eq", "value": "Died"}]
        spec = {"title": "t", "audience": "partner", "filters": f, "sections": [
            {"title": "run", "show": "line", "query": {"kind": "series", "measure": "tasks", "grain": "day", "compute": {"steps": [{"op": "running_total"}]}}},
            {"title": "cmp", "show": "kpi", "query": {"kind": "value", "measure": "tasks", "time": {"period": "day", "offset": -1}, "compare": "previous_period"}},
            {"title": "list", "show": "table", "query": {"kind": "rows", "entity": "tasks", "columns": ["lga", "outcome"], "limit": 50}}]}
        d = self.build(spec)
        self.assertEqual(len(d["sections"]), 2)  # the list of single people is left out, and titles nobody marked for partners are replaced
        self.assertNotIn("run", [s["title"] for s in d["sections"]])
        self.assertEqual((d["sections"][0]["status"], d["sections"][0]["rows"]), ("refused", []))
        self.assertTrue(all(isinstance(v, str) or v in (0, None) for v in d["sections"][1]["rows"][0]), d["sections"][1]["rows"])


def possible(rows, tot, g, i):
    """The lowest and highest whole number a hidden cell can hold, given everything on show: a plain search, written apart from the exporter."""
    from scipy.optimize import linprog
    names = sorted(rows); var = {(n, j): x for x, (n, j) in enumerate((n, j) for n in names for j in range(3))}
    N = len(var) + 3; A, b = [], []
    def eq(d, v):
        line = [0] * N
        for k, f in d.items():
            line[k] = f
        A.append(line); b.append(v)
    bounds = [(0, None)] * N
    for (n, j), x in var.items():
        v = rows[n][j]
        bounds[x] = (v, v) if not isinstance(v, str) else (1, 9) if v == small.UNDER else (0, None)
    for j in range(3):
        T = len(var) + j
        bounds[T] = (tot[j], tot[j]) if not isinstance(tot[j], str) else (1, 9) if tot[j] == small.UNDER else (0, None)
        eq({T: -1, **{var[(n, j)]: 1 for n in names}}, 0)
    for n in names:
        eq({var[(n, 0)]: 1, var[(n, 1)]: -1, var[(n, 2)]: -1}, 0)
    c = [0] * N; c[var[(g, i)]] = 1
    r = [linprog([s * x for x in c], A_eq=A, b_eq=b, bounds=bounds, integrality=[1] * N) for s in (1, -1)]
    return r[0].fun, -r[1].fun


class Safety(unittest.TestCase):
    def test_a_stop_while_drawing_leaves_nothing(self):
        """Its own folder, closed to other accounts, and emptied at the next start. Another file beside it stays."""
        import shutil, signal, socket, stat, subprocess, tempfile
        top = Path(tempfile.mkdtemp()); own = top / "own"; own.mkdir(mode=0o755); (own / "hack-export-old").mkdir(); (own / "hack-export-old" / "doc.json").write_text("{}"); (top / "beside").write_text("x")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
        env = {**os.environ, "EXPORT_HOST": "127.0.0.1", "EXPORT_PORT": str(port), "EXPORT_TMP": str(own)}
        def start():
            p = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            self.assertIn("hack-export on", p.stdout.readline()); return p
        p = start()
        try:
            self.assertEqual(list(own.glob("hack-export-*")), []); self.assertEqual(stat.S_IMODE(own.stat().st_mode), 0o700); self.assertTrue((top / "beside").exists())
            (own / "hack-export-now").mkdir(); (own / "hack-export-now" / "doc.json").write_text("{}")  # as if it were drawing
            second = subprocess.run([sys.executable, "-B", "server.py"], cwd=ROOT, env=env, capture_output=True, text=True, timeout=60)
            self.assertNotEqual(second.returncode, 0); self.assertTrue((own / "hack-export-now" / "doc.json").exists())  # the port is taken, so it emptied nothing
            p.send_signal(signal.SIGKILL); p.communicate(timeout=20)
            p = start(); self.assertEqual(list(own.glob("hack-export-*")), [])
        finally:
            p.kill(); p.communicate(); shutil.rmtree(top, ignore_errors=True)

    BAD = {"title": "=HYPERLINK(\"http://x.invalid\",\"click\")", "subtitle": "<script>alert(1)</script> & <b>bold</b>", "campaign": "+1+cmd|' /C calc'!A0",
           "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}],
           "sections": [{"id": "a", "title": "@SUM(1+1)*cmd", "note": "</w:t><w:p/> {{ 7*7 }} {% raw %}", "show": "bar", "query": {"kind": "breakdown", "dimension": "lga", "measure": "treated"}},
                        {"id": "b", "title": "-2+3+cmd|' /C calc'!A0", "show": "text", "text": "=1+1\n\n<img src=x onerror=alert(1)> \u202egnp.exe \x07 [link](javascript:alert(1))"},
                        {"id": "c", "title": "Not a measure", "show": "table", "query": {"kind": "value", "measure": "no_such_measure"}},
                        {"id": "d", "title": "No records", "show": "table", "query": {"kind": "breakdown", "dimension": "lga", "measure": "treated", "filters": [{"dimension": "lga", "op": "eq", "value": "Nowhere"}]}}]}

    def test_every_format_opens_with_hostile_text_and_failed_sections(self):
        for f in FORMATS:
            with self.subTest(format=f):
                b = render(self.BAD, f)
                if f in ("pdf", "docx"):
                    t = pdf_text(b) if f == "pdf" else " ".join(p.text for p in Document(io.BytesIO(b)).paragraphs)
                    self.assertIn("<script>alert(1)</script>", t); self.assertIn("No records match", t); self.assertIn("no_such_measure", t)
                if f == "pptx":
                    Presentation(io.BytesIO(b))

    def test_no_formula_in_sheets_or_csv(self):
        wb = openpyxl.load_workbook(io.BytesIO(render(self.BAD, "xlsx")))
        self.assertEqual([c.coordinate for w in wb for r in w.iter_rows() for c in r if c.data_type == "f" and not re.fullmatch(r"=SUBTOTAL\(109,[A-Z]+\d+:[A-Z]+\d+\)", c.value)], [])
        z = zipfile.ZipFile(io.BytesIO(render(self.BAD, "csv")))
        for n in z.namelist():
            for r in csv.reader(io.StringIO(z.read(n).decode("utf-8-sig"))):
                for c in r:
                    self.assertFalse(re.match(r"\s*[=@]|\s*[+-](?![\d.]+$)", c), (n, c))

    def test_superset_text_is_inert(self):
        z = zipfile.ZipFile(io.BytesIO(render(self.BAD, "superset")))
        dash = yaml.safe_load(z.read(next(n for n in z.namelist() if "/dashboards/" in n)))
        code = " ".join(p["meta"]["code"] for p in dash["position"].values() if isinstance(p, dict) and p.get("type") == "MARKDOWN")
        self.assertNotIn("<script", code); self.assertNotIn("<img", code); self.assertNotRegex(code, r"(?<!\\)\]\(")
        for n in z.namelist():
            if "/datasets/" in n:
                self.assertNotRegex(yaml.safe_load(z.read(n))["sql"], r"\{\{|\{%")

    def test_a_campaign_is_always_chosen(self):
        s = {"title": "t", "sections": [{"title": "all", "show": "kpi", "query": {"kind": "value", "measure": "treated"}}]}
        d = model.build(s, "national", Lens("national", time.monotonic() + 30), "csv")["sections"][0]
        self.assertEqual(d["status"], "refused"); self.assertIn("campaign", d["message"])
        d = model.build({**s, "campaign": "SMC 2026"}, "national", Lens("national", time.monotonic() + 30), "csv")["sections"][0]
        self.assertEqual(d["query"]["filters"], [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}])

    def test_limits_come_from_the_data(self):
        b = policy.config()["bands"]
        for hint, want in (("Low under 70%, Moderate 70 to 89%, High 90% and over", (.7, .9)), ("Low under 70%, Moderate 70% to under 95%, High 95% and over", (.7, .95)), ("nothing said", (b["low_below"], b["high_from"]))):
            got = policy.limits([hint], b); self.assertEqual((got["low_below"], got["high_from"]), want)

    def test_bad_requests(self):
        ok = {"title": "t", "campaign": "SMC 2026", "sections": [{"title": "a", "show": "kpi", "query": {"kind": "value", "measure": "treated"}}]}
        for body, want in (({"spec": ok, "format": "exe"}, 400), ({"spec": ok, "format": "pdf", "role": "root"}, 400), ({"spec": {}, "format": "pdf"}, 400), ({"spec": {**ok, "sections": ok["sections"] * 99}, "format": "pdf"}, 400),
                           ({"spec": {**ok, "sections": [{"show": "../x"}]}, "format": "pdf"}, 400), (b"[1]", 400), (b"{", 400), (b"x" * 600_000, 413)):
            s, h, b = post(f"{SERVICE}/render", body)
            self.assertEqual(s, want, b[:200]); self.assertIn("message", json.loads(b))
        self.assertEqual(post(f"{SERVICE}/render", json.dumps({"spec": ok, "format": "csv"}).encode(), **{"Content-Type": "text/plain"})[0], 415)

    def test_headers(self):
        s, h, b = post(f"{SERVICE}/render", {"spec": {"title": "Résumé \"x\"\r\nX-Bad: 1 / ../..", "campaign": "SMC 2026", "sections": [{"title": "a", "show": "kpi", "query": {"kind": "breakdown", "dimension": "lga", "measure": "treated", "filters": [{"dimension": "lga", "op": "eq", "value": "Nowhere"}]}}]}, "format": "message"}, as_("partner"))
        self.assertEqual(s, 200); self.assertIsNone(h.get("X-Bad"))
        self.assertRegex(h["Content-Disposition"], r'^attachment; filename="[\w.-]+"; filename\*=UTF-8\'\'[\w.%-]+$')
        self.assertEqual(h["X-Report-Audience"], "partner")
        self.assertEqual(json.loads(base64.b64decode(h["X-Report-Problems"]))[0]["status"], "empty")

    def test_many_at_once(self):
        spec = SAMPLES["partner-summary"]
        with concurrent.futures.ThreadPoolExecutor(14) as ex:
            got = list(ex.map(lambda i: post(f"{SERVICE}/render", {"spec": spec, "format": "csv"})[0], range(14)))
        self.assertTrue(set(got) <= {200, 429}); self.assertGreater(got.count(200), 1)


class People(unittest.TestCase):
    """Files are made for one person, from the protected data service, and hold only what that person may see."""
    C = {"dimension": "campaign", "op": "eq", "value": "SMC 2026"}

    def spec(self, *filters, **k):
        return {"title": "Coverage", "campaign": "SMC 2026", "filters": [self.C, *filters], "sections": [
            {"id": "a", "title": "Coverage", "show": "kpi", "query": {"kind": "value", "measure": "target_achievement"}},
            {"id": "b", "title": "Coverage by district", "show": "bar", "query": {"kind": "breakdown", "dimension": "lga", "measure": "target_achievement", "measures": ["target", "treated"], "limit": 100, "sort": "asc"}},
            {"id": "c", "title": "Every facility", "show": "table", "query": {"kind": "breakdown", "dimension": "facility", "measure": "target_achievement", "limit": 200}}], **k}

    def places(self, who):
        qs = {d: {"kind": "breakdown", "dimension": d, "measure": "records", "limit": 500} for d in ("lga", "ward", "facility")}
        r = json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": qs}, as_(who))[2])["results"]
        return {x["group"] for d in qs for x in r[d]["data"]["rows"] if x["group"]}

    def test_nobody_named_no_file(self):
        body = {"spec": self.spec(), "format": "message"}
        for who, want in (({}, 401), ({"X-Demo-Role": "district"}, 401), ({"X-Demo-Person": "district"}, 401), (as_("district-9"), 401), ({"X-Demo-Role": "national", "X-Demo-Person": "district"}, 401), ({"Authorization": "Bearer x.y.z"}, 401), ({"Authorization": "nonsense", **as_("national")}, 401)):
            s, _, b = post(f"{SERVICE}/render", body, who)
            self.assertEqual(s, want, (who, b))
        self.assertEqual(post(f"{SERVICE}/render", {**body, "role": "national"}, as_("district"))[1]["X-Report-Audience"], "internal")

    def test_a_district_file_has_no_other_district(self):
        other = self.places("national") - self.places("district")
        self.assertGreater(len(other), 100)
        for f in ([], [{"dimension": "lga", "op": "eq", "value": "Kelodor"}], [{"dimension": "lga", "op": "in", "value": ["Kelodor", "Belepim"]}]):
            asked = {x for y in f for x in (y["value"] if isinstance(y["value"], list) else [y["value"]])}
            for kind in ("xlsx", "csv", "pdf"):
                b = render(self.spec(*f), kind, "district")
                t = pdf_text(b) if kind == "pdf" else " ".join(str(c) for ws in openpyxl.load_workbook(io.BytesIO(b)) for r in ws.iter_rows(values_only=True) for c in r) if kind == "xlsx" else " ".join(zipfile.ZipFile(io.BytesIO(b)).read(n).decode() for n in zipfile.ZipFile(io.BytesIO(b)).namelist()) if b[:2] == b"PK" else b.decode()
                self.assertEqual({p for p in other - asked if p in t}, set())
        d = model.build(self.spec({"dimension": "lga", "op": "eq", "value": "Kelodor"}), "district", Lens("district", time.monotonic() + 60), "pdf")
        self.assertTrue(all(s["status"] == "empty" for s in d["sections"])); self.assertIn("only area this person may see", d["sections"][0]["message"])

    def test_no_answer_is_shared(self):
        a, b = (model.build(self.spec(), "district", Lens(__import__("exporter.lens", fromlist=["Person"]).Person(role="district", name=n), time.monotonic() + 60), "pdf") for n in ("district", "district-2"))
        self.assertNotEqual(a["sections"][0]["rows"], b["sections"][0]["rows"]); self.assertIn("Belepim", a["answer"]["line"]); self.assertIn("Kelodor", b["answer"]["line"])

    def test_one_district_goes_down_to_wards(self):
        d = model.build(self.spec(), "district", Lens("district", time.monotonic() + 60), "pdf")
        s = d["sections"][1]
        self.assertEqual((s["title"], s["query"]["dimension"]), ("Coverage by ward", "ward")); self.assertGreater(len(s["rows"]), 1)
        one = self.spec({"dimension": "facility", "op": "eq", "value": d["sections"][2]["rows"][0][0]})
        got = model.build(one, "district", Lens("district", time.monotonic() + 60), "pdf")
        self.assertEqual([s["id"] for s in got["sections"]], ["a"]); self.assertIn("nothing to compare", dict(got["notes"])["Left out"])
        same = self.spec(); same["sections"].append({"id": "w", "title": "Wards", "show": "table", "query": {**same["sections"][1]["query"], "dimension": "ward"}})
        self.assertEqual([s["id"] for s in model.build(same, "district", Lens("district", time.monotonic() + 60), "pdf")["sections"]], ["a", "c", "w"])

    def test_known_definitions_match_the_figures(self):
        have = {m["key"] for m in Lens("national", time.monotonic() + 60).pack()["catalogue"]["measures"]}
        qs, seen = {}, set()
        for camp in ("SMC 2026", "Bed nets 2026", "Bed nets 2025"):
            for k, d in policy.config()["definitions"].items():
                if isinstance(d, str) and k in have:
                    day = [{"dimension": "campaign_day", "op": "eq", "value": "Day 03"}] if "day" in k or "so_far" in k else []
                    qs[f"{k}|{camp}"] = {"kind": "breakdown", "dimension": "lga", "measure": k, "measures": re.findall(r"[a-z]\w*", d), "limit": 50, "filters": [{"dimension": "campaign", "op": "eq", "value": camp}, *day]}
        for n in range(0, len(qs), 20):
            r = json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": dict(list(qs.items())[n:n + 20])})[2])["results"]
            for k, x in r.items():
                key = k.split("|")[0]
                for row in x["data"]["rows"]:
                    if row["value"] is not None and None not in row["values"].values():
                        self.assertAlmostEqual(eval(policy.config()["definitions"][key], {}, row["values"]), row["value"], 9, k); seen.add(key)
        self.assertEqual(seen, {k for k, d in policy.config()["definitions"].items() if isinstance(d, str) and k in have})


class PartnerWords(unittest.TestCase):
    """Words nobody marked for partners, searched for in every byte of every format: properties, alt text, notes, hidden sheets, chart data."""
    M = "ZEBRAMARK"

    def spec(self, audience):
        M, v, b = self.M, {"kind": "value", "measure": "target_achievement"}, {"kind": "breakdown", "dimension": "lga", "measure": "target_achievement", "measures": ["target", "treated"], "limit": 50, "sort": "asc"}
        S = [{"title": "Coverage", "note": M, "show": "kpi", "query": v, "text": M}, {"title": M, "show": "text", "text": f"- Treated: **{M}**"}, {"title": M, "show": "text", "text": M, "internalOnly": True},
             {"title": f"By {M}", "note": M, "show": "bar", "query": b}, {"title": M, "show": "table", "query": b, "internalOnly": True}, {"title": M, "show": "line", "query": {"kind": "series", "measure": "treated", "grain": "day"}, "internalOnly": "yes"},
             {"title": M, "show": "table", "query": {}, "data": {"columns": [{"key": "a", "label": M, "kind": "dimension"}], "rows": [[M]]}, "source": {"system": "superset"}},
             {"title": M, "show": "map", "note": M, "query": {"kind": "points", "entity": "facility_cycles", "label": "lga"}, "mapMeasure": "target_achievement"},
             {"title": "Cleared", "show": "text", "text": "CLEAREDWORD", "internalOnly": False}]
        return {"id": M, "title": f"{M} 75,195", "subtitle": M, "campaign": "SMC 2026", "audience": audience, "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}], "sections": S, "createdBy": M, "draft": {"x": M}}

    def inside(self, d):
        yield d
        if d[:2] == b"PK":
            z = zipfile.ZipFile(io.BytesIO(d))
            for n in z.namelist():
                yield n.encode(); yield from self.inside(z.read(n))
        elif d[:4] == b"%PDF":
            yield pdf_text(d).encode()
            r = pypdf.PdfReader(io.BytesIO(d))
            for i in range(1, r.trailer["/Size"]):  # every object, so titles, bookmarks and notes are read too
                o = r.get_object(i)
                yield repr(o).encode()
                if isinstance(o, pypdf.generic.StreamObject):
                    yield o.get_data()

    def test_no_unmarked_word_in_any_file(self):
        for who, audience in (("partner", "partner"), ("partner", "internal"), ("national", "partner")):
            for f in FORMATS:
                with self.subTest(who=who, audience=audience, format=f):
                    s, h, b = post(f"{SERVICE}/render", {"spec": self.spec(audience), "format": f}, as_(who))
                    self.assertEqual(s, 200, b[:200])
                    parts = [*self.inside(b), str(h).encode()]
                    self.assertFalse([p[:80] for p in parts if self.M.encode() in p.replace(b"\0", b"")])
                    if f in ("pdf", "docx", "xlsx", "csv", "superset", "pptx"):
                        self.assertTrue(any(b"CLEAREDWORD" in p for p in parts))
        self.assertTrue(any(self.M.encode() in p for p in self.inside(post(f"{SERVICE}/render", {"spec": self.spec("internal"), "format": "docx"})[2])), "the search itself works")

    def test_titles(self):
        t = lambda **k: model.partner_title({"title": "x", "sections": [], **k}, policy.catalogue())
        self.assertEqual(t(title="75,195 treated", titleForPartners=True), "Campaign report"); self.assertEqual(t(title="My words"), "Campaign report"); self.assertEqual(t(title="My words", titleForPartners=True), "My words")
        self.assertEqual(t(title="My words", basedOn="final-coverage"), "Final coverage against target"); self.assertEqual(t(title="Final coverage against target"), "Final coverage against target")


class WordAndWords(unittest.TestCase):
    """Word's own features, text marks, dates and times."""

    def spec(self, **k):
        return {"title": "Final coverage", "campaign": "SMC 2026", "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}], "sections": [
            {"title": "Coverage", "show": "kpi", "query": {"kind": "value", "measure": "target_achievement"}},
            {"title": "By district", "show": "bar", "query": {"kind": "breakdown", "dimension": "lga", "measure": "target_achievement", "measures": ["target", "treated"], "limit": 50}},
            {"title": "Map", "show": "map", "query": {"kind": "points", "entity": "facility_cycles", "label": "facility", "color": "performance_status", "filters": [{"dimension": "cycle", "op": "eq", "value": "Cycle 3"}]}},
            {"title": "Conclusion", "show": "text", "text": "- Children treated: **75,195**.\n- Two"}], **k}

    def test_docx_uses_words_own_features(self):
        b = render(self.spec(), "docx", "district"); d = Document(io.BytesIO(b))
        self.assertEqual(d.core_properties.title, "Final coverage")
        self.assertEqual([p.text for p in d.paragraphs if p.style.name == "Title"], ["Final coverage"])
        heads = [p.text for p in d.paragraphs if p.style.name == "Heading 1"]
        self.assertEqual(heads[-1], "How the numbers were worked out"); self.assertNotIn("Overview", heads); self.assertFalse([h for h in heads if re.match(r"\d", h)])
        first = [c.text for r in d.tables[0].rows for c in r.cells]
        self.assertNotIn("Role", first); self.assertIn("Role", [c.text for r in d.tables[-1].rows for c in r.cells])
        W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        for t in d.tables[:-1]:
            if len(t.columns) > 2:
                self.assertTrue(t.rows[0]._tr.findall(f".//{W}tblHeader")); self.assertTrue(all(p.paragraph_format.keep_with_next for c in t.rows[0].cells for p in c.paragraphs))
        pics = re.findall(rb'<wp:docPr [^>]*descr="([^"]+)"', zipfile.ZipFile(io.BytesIO(b)).read("word/document.xml"))
        self.assertEqual(len(pics), 2); self.assertTrue(any(p.startswith(b"Map: ") for p in pics)); self.assertTrue(any(p.startswith(b"Bar chart: ") for p in pics))
        names = zipfile.ZipFile(io.BytesIO(b)).namelist(); self.assertTrue(any("/charts/chart" in n for n in names)); self.assertTrue(any("/embeddings/" in n for n in names))
        items = [p for p in d.paragraphs if p.style.name == "List Bullet"]
        self.assertEqual([p.text for p in items], ["Children treated: 75,195.", "Two"]); self.assertEqual([r.text for r in items[0].runs if r.bold], ["75,195"])

    def test_marks_never_print(self):
        for f in ("pdf", "docx", "pptx", "xlsx", "csv", "phone", "superset"):
            b = render(self.spec(), f, "district")
            t = pdf_text(b) if f == "pdf" else " ".join(p.text for p in Document(io.BytesIO(b)).paragraphs) if f == "docx" else " ".join(sh.text_frame.text for sl in Presentation(io.BytesIO(b)).slides for sh in sl.shapes if sh.has_text_frame) if f == "pptx" else " ".join(str(c) for ws in openpyxl.load_workbook(io.BytesIO(b)) for r in ws.iter_rows(values_only=True) for c in r) if f == "xlsx" else ""
            self.assertNotIn("**", t, f)
            if t:
                self.assertIn("75,195", t, f)

    def test_times_are_the_campaigns(self):
        from datetime import datetime, timezone
        at = datetime(2026, 12, 22, 14, 47, tzinfo=timezone.utc)
        for camp, want in (("SMC 2026", "22 December 2026, 3:47 pm"), ("Bed nets 2026", "22 December 2026, 2:47 pm")):
            fmt.use_zone(policy.time_zone(camp)); self.assertEqual(fmt.when(at), want)
        fmt.use_zone(None); self.assertTrue(fmt.when(at).endswith(" UTC"))
        self.assertNotIn("UTC", pdf_text(render(self.spec(), "pdf", "district")))


class NoRecords(unittest.TestCase):
    """A place with a target that sent nothing: "No records", never 0%, no status, never among the Low ones. With made-up answers, so nothing is asked but
    the catalogue: once as the data service answers today (0), once as it will (empty, and sorted last)."""
    def test_drop_offs_and_cycles_without_records(self):
        """What the data service sends from 23 December on, as fixed rows: an empty share needs its reason, and few records are named, not ranked."""
        from exporter import silent
        ms = [{"key": k, "entity": "e", "format": f} for k, f in [(k, "percent") for k in ("dropoff_1_to_2", "dropoff_1_to_3", "full_course_rate", "achievement_cycle_3", "achievement_change")] + [(k, "number") for k in
              ("children_lost_1_to_3", "children_seen_cycle_1", "children_seen_cycle_2", "children_seen_cycle_3", "records_cycle_1", "records_cycle_3", "treated_cycle_1", "treated_cycle_3")]]
        need = silent.needs(ms); self.assertEqual(need["dropoff_1_to_3"], ("children_seen_cycle_1", "children_seen_cycle_3")); self.assertEqual(need["children_lost_1_to_3"], need["dropoff_1_to_3"])
        self.assertEqual(need["achievement_cycle_3"], ("records_cycle_3",)); self.assertEqual(need["achievement_change"], ("records_cycle_1", "records_cycle_3"))
        partner = silent.needs([m for m in ms if not m["key"].startswith(("records_", "children_seen"))]); self.assertEqual(partner["achievement_cycle_3"], ("treated_cycle_3",)); self.assertNotIn("dropoff_1_to_3", partner)
        self.assertNotIn("dropoff_1_to_3", silent.needs([m for m in ms if m["key"] != "children_seen_cycle_3"]))  # before that release nothing changes
        def got(measure, value, counts, held=False):
            q = {"kind": "breakdown", "dimension": "facility", "measure": measure, "limit": 5}; sent, added = silent.asking(q, need)
            return silent.mark(q, added, need, {"rows": [{"group": "A", "value": value, "count": 9, "values": dict(zip(added, counts))}]}, held)["rows"][0]["value"]
        self.assertEqual(got("dropoff_1_to_3", None, (557, 0)), "No records"); self.assertEqual(got("children_lost_1_to_3", 40, (557, 40)), 40)
        self.assertEqual(got("dropoff_1_to_3", 0, (557, 40)), 0)  # a real 0%: nobody was lost
        self.assertEqual(got("achievement_cycle_3", None, (None,)), "No records"); self.assertEqual(got("achievement_cycle_3", None, (541,)), None)  # records, so it is the target that is missing
        for f, want in (("(a / b) * (n / n)", "a / b"), ("(a / b) * (x / x) * (y / y) * (z / z)", "a / b"), ("a * (x / x) * (y / y)", "a"), ("(a / b) * (x / y)", "(a / b) * (x / y)"), ("a / b", "a / b"), ("a * b * (x / x)", "a * b * (x / x)")):
            self.assertEqual(policy.plain(f), want)
        few = {"dimension": "cycles_compared", "op": "neq", "value": "Low activity in a cycle"}
        self.assertTrue(silent.few_out(few)); self.assertFalse(silent.few_out({**few, "op": "eq"})); self.assertFalse(silent.few_out({**few, "value": "No records in a cycle"}))
        self.assertEqual(model.below({"few_named": ["B", "C", "D", "E"], "query": {}, "columns": [], "rows": []}), "Low activity: B, C, D and 1 other")

    def test_an_empty_share_from_elsewhere_is_never_called_no_target(self):
        """Figures handed over by the bridge come without a reason. "No target" is said only beside a target that is missing or 0."""
        class W: measures = {k: {"key": k, "label": k, "format": f} for k, f in (("achievement_cycle_3", "percent"), ("target_cycle_3", "number"))}
        def word(row, given=True):
            cols = [{"key": "facility", "label": "f", "kind": "dim"}, {"key": "achievement_cycle_3", "label": "Target achievement, cycle 3", "kind": "measure", "format": "percent"}, {"key": "target_cycle_3", "label": "t", "kind": "measure", "format": "number"}][:len(row)]
            sec = {"columns": cols, "rows": [list(row)], "status": "ok", "show": "table", "query": {"kind": "breakdown", "dimension": "facility", "measure": "achievement_cycle_3", **({"_given": "s"} if given else {})}}
            model.add_band(sec, W, policy.config()); return sec["rows"][0][2]
        self.assertEqual(word(("A", None)), None); self.assertEqual(word(("A", None, 550)), None); self.assertEqual(word(("A", None, 0)), "NO TARGET"); self.assertEqual(word(("A", None, None)), "NO TARGET")
        self.assertEqual(word(("A", "No records")), "NO RECORDS"); self.assertEqual(word(("A", None), given=False), "NO TARGET"); self.assertEqual(word(("A", 0.5)), "LOW")

    PLACES = {"Silent Clinic": (None, None, 550), "Real Zero Clinic": (40, 0, 400), "Low Clinic": (180, 150, 500), "Middle Clinic": (430, 400, 500), "High Clinic": (520, 490, 500), "Untargeted Clinic": (30, 25, None)}
    F = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}, {"dimension": "cycle", "op": "eq", "value": "Cycle 3"}]

    @classmethod
    def setUpClass(cls):
        real = Lens("national", time.monotonic() + 60); cls.pack, cls.yaml = real.pack(), real.pack_yaml()

    def lens(self, later, places=None):
        test, places = self, places or self.PLACES

        class Made(Lens):
            asked = []

            def __init__(self):
                super().__init__("national", time.monotonic() + 60)
                self._pack, self._yaml = copy.deepcopy(test.pack), test.yaml

            def ahead(self, queries, now):
                pass

            def _open(self, *a):
                raise AssertionError("a unit test asked the data service")

            def _ask(self, q, now):
                self.asked.append(q)
                share = {"target_achievement", "population_coverage"}

                def row(name, ps, day=None):
                    add = lambda i: None if all(p[i] is None for p in ps) else sum(p[i] or 0 for p in ps)
                    r, t, g = add(0), add(1), add(2)
                    if day == "2026-08-29":
                        r = t = None
                    v = {"records": r, "treated": t, "treated_in_coverage": t, "target": g, "treated_cycle_1": 100, "treated_cycle_3": t, "records_cycle_1": 100, "records_cycle_3": r, "achievement_cycle_1": .9}
                    for k in share:
                        v[k] = None if not g or (later and not r) else (t or 0) / g
                    v["achievement_cycle_3"] = (t or 0) / g if g else None  # stays 0 after the release too
                    v["achievement_change"] = v["achievement_cycle_3"] - .9 if g else None
                    x = {"group": day or name, "value": v.get(q["measure"]), "count": 40, "values": {m: v.get(m) for m in q.get("measures") or []}}
                    return x
                only = next((f["value"] for f in q.get("filters") or [] if f["dimension"] == "facility"), None)
                ps = {k: p for k, p in places.items() if only in (None, k)}
                if q.get("dimension") == "campaign":
                    rows = [{"group": "SMC 2026", "value": 1, "count": 1, "values": {}}]
                elif q["kind"] == "value":
                    rows = [row(q["measure"], list(ps.values()))]
                elif q["kind"] == "series":
                    rows = [row("", list(ps.values()), f"2026-08-{d}") for d in (27, 28, 29, 30, 31)]
                elif q.get("dimension") in ("lga", "facility"):
                    rows = sorted((row(k, [p]) for k, p in ps.items()), key=lambda r: (r["value"] is None, (r["value"] or 0) * (1 if q.get("sort") == "asc" else -1)))[:q.get("limit", 12)]
                else:
                    rows = [row("One", list(ps.values()))]
                return {"ok": True, "data": {"rows": rows, "format": "percent" if q["measure"] in share or "achievement" in q["measure"] else "number"}}
        return Made()

    def spec(self, *parts, filters=()):
        q = lambda x: {"measure": "target_achievement", **x}
        return {"id": "", "title": "Made up", "subtitle": "", "campaign": "SMC 2026", "audience": "internal", "filters": [*self.F, *filters], "theme": "digit", "createdBy": "", "createdAt": "",
                "sections": [{"id": f"s{i}", "title": t, "show": show, "query": q(x)} for i, (t, show, x) in enumerate(parts)]}

    def whole(self):
        one = [{"dimension": "facility", "op": "eq", "value": "Silent Clinic"}]
        return self.spec(("One place", "kpi", {"kind": "value", "filters": one}), ("All facilities", "bar", {"kind": "breakdown", "dimension": "facility", "sort": "asc", "limit": 500}),
                         ("With counts", "table", {"kind": "breakdown", "dimension": "facility", "measures": ["records", "treated", "target"], "sort": "asc", "limit": 500}),
                         ("By day", "line", {"kind": "series", "grain": "day"}))

    def both(self):
        for later in (False, True):
            with self.subTest(after_the_release=later):
                yield later

    def test_the_share_the_status_and_the_counts(self):
        for later in self.both():
            d = model.build(self.whole(), "national", self.lens(later), "xlsx"); one, bar, tab, days = d["sections"]
            self.assertEqual(one["rows"][0][0], "No records"); self.assertEqual(one["takeaway"], "Target achievement: No records")
            for s in (bar, tab):
                ks = [c["key"] for c in s["columns"]]; at = {r[0]: r for r in s["rows"]}; st = lambda n: at[n][s["band"]["col"]]
                self.assertEqual(at["Silent Clinic"][ks.index("target_achievement")], "No records"); self.assertEqual(st("Silent Clinic"), "NO RECORDS")
                self.assertEqual(fmt.cell("NO RECORDS", {"kind": "dim", "status": True}), "–")
                self.assertEqual(at["Real Zero Clinic"][ks.index("target_achievement")], 0); self.assertEqual(st("Real Zero Clinic"), "LOW")
                self.assertEqual(st("Untargeted Clinic"), "NO TARGET"); self.assertIsNone(at["Untargeted Clinic"][ks.index("target_achievement")])
                self.assertEqual(s["takeaway"], "2 of 6 health facilities are Low"); self.assertEqual(s["rows"][-1][0], "Silent Clinic")
            self.assertNotIn("records", [c["key"] for c in bar["columns"]])  # asked, but not shown
            t = dict(zip([c["key"] for c in tab["columns"]], model.totals(tab))); self.assertEqual(t["target"], 2450)  # its target still counts
            self.assertEqual([r[1] for r in days["rows"]].count("No records"), 1); self.assertNotIn(0, [r[1] for r in days["rows"]])
            a = d["answer"]; self.assertIn(fmt.number(1065 / 2450, "percent"), a["line"]); self.assertEqual((a["places"][0]["name"], a["places"][0]["value"], a["places"][0]["text"]), ("Silent Clinic", "No records", "target of 550"))
            self.assertTrue(any("never 0%" in t for _, t in d["notes"]))

    def test_a_handful_of_records_is_low_activity_and_is_never_left_out(self):
        from exporter.formats import renderer
        P = {**self.PLACES, "Handful Clinic": (8, 7, 450)}; said = "2 of 7 health facilities are Low, and 1 has low activity (fewer than 10 records)"
        for later in self.both():
            for f in FORMATS:
                d = json.loads(json.dumps(model.build(self.whole(), "national", self.lens(later, P), f))); _, bar, tab, _ = d["sections"]
                for s in (bar, tab):
                    self.assertEqual(s["takeaway"], said); self.assertEqual({r[0]: r[s["band"]["col"]] for r in s["rows"]}["Handful Clinic"], "LOW ACTIVITY"); self.assertIn("LOW ACTIVITY", s["band"]["words"])
                    self.assertFalse({"_n", "_sent"} & {c["key"] for c in s["columns"]}); self.assertTrue(all(len(r) == len(s["columns"]) for r in s["rows"]))
                self.assertIn(("Handful Clinic", "LOW ACTIVITY", "1.6%", "443 short of its target"), [(p["name"], p["status"], p["value"], p["text"]) for p in d["answer"]["places"]])
                b, _ = renderer(f)(d)
                if f == "pdf":
                    self.assertIn("1.6%, low activity", pdf_text(b))
                if f == "checklist":
                    self.assertIn("Handful Clinic", pdf_text(b)); self.assertIn("Silent Clinic", pdf_text(b))
                if f == "xlsx":
                    wb = openpyxl.load_workbook(io.BytesIO(b)); at = lambda n: {str(c) for r in wb[n].iter_rows(values_only=True) for c in r}
                    self.assertIn("Handful Clinic", at("Low activity")); self.assertNotIn("Handful Clinic", at("Low"))
            short = model.build(self.spec(("L", "bar", {"kind": "breakdown", "dimension": "facility", "sort": "asc", "limit": 2})), "national", self.lens(later, P), "xlsx")["sections"][0]
            self.assertEqual(short["takeaway"], said)  # counted over every place, not over the two on show
            one = model.build(self.spec(("C", "kpi", {"kind": "value"}), filters=[{"dimension": "facility", "op": "eq", "value": "Handful Clinic"}]), "national", self.lens(later, P), "pdf")
            self.assertIn("1.6% (Low activity)", one["answer"]["line"])

    def test_places_that_a_short_list_no_longer_shows(self):
        from exporter.formats import renderer
        part = lambda n, **x: ("Short", "table", {"kind": "breakdown", "dimension": "facility", "sort": "asc", "limit": n, **x})
        line = lambda later, places, p, **k: model.below(model.build(self.spec(p, ("All", "table", {"kind": "breakdown", "dimension": "facility", "sort": "asc", "limit": 500})), k.pop("role", "national"), self.lens(later, places), "xlsx")["sections"][0])
        one = "No records from 1 more: Silent Clinic"
        self.assertEqual(line(True, None, part(3)), one)
        self.assertEqual(line(False, None, part(3)), one)
        for later in (False, True):  # a silent place takes no row from a ranked one, in either order; a real 0% does
            for sort, want in (("asc", ["Real Zero Clinic", "Low Clinic", "Middle Clinic"]), ("desc", ["High Clinic", "Middle Clinic", "Low Clinic"])):
                self.assertEqual([r[0] for r in model.build(self.spec(part(3, sort=sort)), "national", self.lens(later), "xlsx")["sections"][0]["rows"]], want)
        self.assertEqual(line(True, None, part(500)), "")  # a full list has it at its end
        self.assertEqual(line(True, None, part(3, sort="desc")), "")
        self.assertEqual(line(True, None, part(3, filters=[{"dimension": "performance_status", "op": "eq", "value": "Low"}])), "")
        for n, want in ((2, "No records from 2 more: Quiet 1, Quiet 2"), (3, "No records from 3 more: Quiet 1, Quiet 2, Quiet 3"), (4, "No records from 4 more: Quiet 1, Quiet 2, Quiet 3 and 1 other"), (9, "No records from 9 more: Quiet 1, Quiet 2, Quiet 3 and 6 others")):
            P = {**{k: v for k, v in self.PLACES.items() if v[0]}, **{f"Quiet {i}": (None, None, 50) for i in range(n, 0, -1)}}
            self.assertEqual(line(True, P, part(3)), want)
        c = model.build(self.spec(part(3, measure="achievement_change")), "national", self.lens(True), "xlsx")["sections"][0]
        self.assertNotIn("Silent Clinic", [r[0] for r in c["rows"]]); self.assertEqual(model.below(c), "No records in one of the cycles from 1 more: Silent Clinic")
        for show in ("table", "bar"):
            for f in FORMATS:
                with self.subTest(format=f, show=show):
                    d = json.loads(json.dumps(model.build(self.spec(("Short", show, part(3)[2]), ("Short too", "table", part(2)[2])), "national", self.lens(True), f))); b, _ = renderer(f)(d)
                    if f in ("phone", "message"):
                        continue  # a picture; and a message without lists
                    said = pdf_text(b) if b[:4] == b"%PDF" else " ".join(z.read(n).decode("utf-8", "ignore") for z in [zipfile.ZipFile(io.BytesIO(b))] for n in z.namelist())
                    self.assertIn(one, said)
        big = {**{f"Clinic {i:02d}": (100, 60 + i, 100) for i in range(14)}, "Silent Clinic": (None, None, 550)}  # a slide holds ten of these rows
        b, _ = renderer("pptx")(json.loads(json.dumps(model.build(self.spec(part(500)), "national", self.lens(True, big), "pptx"))))
        self.assertTrue(any((sh.has_text_frame and one in sh.text_frame.text) or any("Silent Clinic" in c.text for r in (sh.table.rows if sh.has_table else []) for c in r.cells) for sl in Presentation(io.BytesIO(b)).slides for sh in sl.shapes if sh.has_text_frame or sh.has_table))

    def test_figures_handed_over_are_drawn_as_given(self):
        """The Superset bridge answers its own sections and puts "_given" in their questions: a 0% there stays 0%, as on the dashboard."""
        rows = [["Zero", 0, 0, 550], ["Empty", None, 0, 300], ["Few", .02, 8, 400], ["Fine", .8, 500, 600]]
        made = self.lens(False); own = made.ask

        def ask(q, now):
            if "_given" not in q:
                return own(q, now)
            return {"data": {"rows": [{"group": r[0], "series": None, "value": r[1], "values": {m: dict(records=r[2], target=r[3])[m] for m in q.get("measures") or []}, "count": None} for r in rows]}, "describes": ""}
        made.ask = ask
        for ms in (["records", "target"], ["target"]):
            q = {"kind": "breakdown", "dimension": "facility", "measures": ms, "sort": "asc", "limit": 5, "_given": "s0"}
            s = model.build(self.spec(("Given", "bar", q)), "national", made, "xlsx")["sections"][0]; ks = [c["key"] for c in s["columns"]]
            self.assertEqual([[r[0], r[ks.index("target_achievement")]] for r in s["rows"]], [r[:2] for r in rows])
            self.assertEqual([r[ks.index("_status")] for r in s["rows"]], ["NOT REPORTED", "NOT REPORTED", "LOW ACTIVITY", "MODERATE"] if "records" in ms else ["LOW", None, "LOW", "MODERATE"])  # it has a target of 300, so not "No target"
            self.assertNotIn("NO RECORDS", s["band"]["words"]); self.assertEqual(model.below(s), "")
        # The bridge's limit counts the groups of the first column, here 2 states; the sentence counts the rows people see.
        rows = [[f"State {i % 2}", i / 10, 50, 600] for i in range(4)]
        s = model.build(self.spec(("Given", "bar", {"kind": "breakdown", "dimension": "facility", "measures": ["records", "target"], "sort": "asc", "limit": 2, "_given": "s0"})), "national", made, "xlsx")["sections"][0]
        self.assertEqual(len(s["rows"]), 4); self.assertIn("Showing the lowest 4; there may be more.", s["message"])

    def test_rankings_and_short_lists(self):
        for later in self.both():
            for sort, word, first in (("asc", "Lowest", "Real Zero Clinic"), ("desc", "Highest", "High Clinic")):
                p = {k: v for k, v in self.PLACES.items() if k != "Low Clinic"} if sort == "asc" else {k: v for k, v in self.PLACES.items() if k in ("High Clinic", "Silent Clinic")}
                s = model.build(self.spec(("L", "bar", {"kind": "breakdown", "dimension": "facility", "sort": sort, "limit": 3})), "national", self.lens(later, p), "xlsx")["sections"][0]
                self.assertEqual(s["rows"][0][0], first); self.assertNotIn("Silent", s["takeaway"])
                if sort == "desc":
                    self.assertEqual(s["takeaway"], f"{word} target achievement: {first}, 98.0%" if len(p) > 2 else f"{first}: 98.0%")

    def test_a_report_about_the_silent_place(self):
        for later in self.both():
            d = model.build(self.spec(("Coverage", "kpi", {"kind": "value"}), filters=[{"dimension": "facility", "op": "eq", "value": "Silent Clinic"}]), "national", self.lens(later), "pdf")
            self.assertIn("no records", d["answer"]["line"]); self.assertIn("550", d["answer"]["detail"]); self.assertIsNone(d["answer"]["status"])

    def test_cycles_and_changes(self):
        for later in self.both():
            s = model.build(self.spec(("C", "table", {"kind": "breakdown", "dimension": "facility", "measure": "achievement_cycle_3", "measures": ["achievement_cycle_1", "achievement_change"], "limit": 500})), "national", self.lens(later), "xlsx")["sections"][0]
            ks = [c["key"] for c in s["columns"]]; r = dict(zip(ks, next(r for r in s["rows"] if r[0] == "Silent Clinic")))
            self.assertEqual((r["achievement_cycle_3"], r["achievement_cycle_1"], r["achievement_change"]), ("No records", .9, "No records"))
            z = dict(zip(ks, next(r for r in s["rows"] if r[0] == "Real Zero Clinic"))); self.assertEqual(z["achievement_cycle_3"], 0); self.assertAlmostEqual(z["achievement_change"], -.9)

    def test_every_format(self):
        from exporter.formats import renderer
        for later in self.both():
            for f in FORMATS:
                with self.subTest(format=f):
                    doc = json.loads(json.dumps(model.build(self.whole(), "national", self.lens(later), f)))
                    b, _ = renderer(f)(doc); files = [b] if b[:2] != b"PK" else [z.read(n) for z in [zipfile.ZipFile(io.BytesIO(b))] for n in z.namelist()]
                    if f == "phone":
                        self.assertEqual(Image.open(io.BytesIO(b)).format, "PNG"); continue
                    said = pdf_text(b) if b[:4] == b"%PDF" else " ".join(x.decode("utf-8", "ignore") for x in files)
                    self.assertIn("no records", said.lower())
                    near_ = [said[m.start():m.start() + 60] for m in re.finditer("Silent Clinic", said)] if f in ("pdf", "message", "csv") else []
                    self.assertFalse([x for x in near_ if re.search(r"\b0(\.0+)?%|\bLow\b", re.split("Real Zero|Low Clinic|Middle|High Clinic|Untargeted", x)[0])], near_)

    def test_office_charts_leave_a_gap(self):
        from exporter import docx_out, xlsx_out
        for later in self.both():
            d = json.loads(json.dumps(model.build(self.whole(), "national", self.lens(later), "xlsx")))
            z = zipfile.ZipFile(io.BytesIO(xlsx_out.render(d)[0])); line = next(t for n in z.namelist() if "charts/chart" in n for t in [z.read(n).decode()] if "lineChart" in t)
            v = line[line.index("<c:val>"):line.index("</c:val>")]
            self.assertIn('<c:ptCount val="5"/>', v); self.assertNotIn('idx="2"', v); self.assertNotIn("<c:v>0</c:v>", v); self.assertNotIn('dispBlanksAs val="zero"', line)
            z = zipfile.ZipFile(io.BytesIO(docx_out.render(d)[0])); self.assertTrue(any("Silent Clinic (no records)" in z.read(n).decode() for n in z.namelist() if "charts/chart" in n))

    def test_the_status_sheets(self):
        from exporter import xlsx_out
        b = xlsx_out.render(json.loads(json.dumps(model.build(self.whole(), "national", self.lens(False), "xlsx"))))[0]; wb = openpyxl.load_workbook(io.BytesIO(b))
        names = lambda ws: {str(c) for r in ws.iter_rows(values_only=True) for c in r}
        self.assertNotIn("Silent Clinic", names(wb["Low"])); self.assertIn("Silent Clinic", names(wb["No records"]))

    def test_superset_leaves_it_empty(self):
        from exporter import superset_out
        if not self.yaml:
            self.skipTest("this person is not shown the definitions")
        p = superset_out.Pack(self.yaml, "duckdb", None); ds = superset_out.Dataset(p, "performance")
        self.assertRegex(ds.agg("target_achievement"), r"^CASE WHEN COALESCE\(SUM\(.*records.*\), 0\) <> 0 THEN .* END$"); self.assertNotIn("CASE", ds.agg("treated"))

    def test_an_empty_count_held_back_from_partners_is_not_called_no_records(self):
        from exporter import silent
        need = {"target_achievement": ("records",)}; q = {"kind": "breakdown", "dimension": "lga", "measure": "target_achievement"}
        for value, records, held, want in ((0, None, False, "No records"), (None, None, False, "No records"), (0, 0, False, "No records"), (0, 12, False, 0), (None, 12, False, None), (.5, None, False, .5),
                                           (0, None, True, None), (None, None, True, None), (0, 0, True, "No records"), (None, 0, True, "No records")):
            got = silent.mark(q, ["records"], need, {"rows": [{"group": "A", "value": value, "count": 4, "values": {"records": records}}]}, held)["rows"][0]
            self.assertEqual((got["value"], got["values"]), (want, {}), (value, records, held))
        q["measure"], need = "achievement_cycle_3", {"achievement_cycle_3": ("treated_cycle_3",)}
        for treated, want in ((None, "No records"), (0, 0)):  # a cycle with records but no treatments is a real 0%
            self.assertEqual(silent.mark(q, ["treated_cycle_3"], need, {"rows": [{"group": "A", "value": 0, "count": 4, "values": {"treated_cycle_3": treated}}]})["rows"][0]["value"], want)

    def test_a_rate_that_is_empty_without_records_keeps_its_headline(self):
        for a, b in (("(treated / target) * (records / records)", "treated / target"), ("treated / target", "treated / target"), ("(a / b) * (c / d)", "(a / b) * (c / d)"), ("(a / (b + c)) * (d / d)", "(a / (b + c)) * (d / d)")):
            self.assertEqual(policy.plain(a), b)
        q = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}, {"dimension": "cycle", "op": "eq", "value": "Cycle 3"}]
        d = model.build({"title": "t", "campaign": "SMC 2026", "filters": q, "sections": [{"id": "a", "title": "a", "show": "kpi", "query": {"kind": "value", "measure": "target_achievement"}}]}, "national", Lens("national", time.monotonic() + 60), "pdf")
        self.assertRegex(d["answer"]["line"], r"^SMC 2026, Cycle 3: target achievement \d"); self.assertEqual(len(d["answer"]["places"]), 3)
        # Known by its key: however the formula is written next time.
        from types import SimpleNamespace
        from exporter import answer
        w = SimpleNamespace(measures={"treated_in_coverage": {}, "target": {}})
        for f in ("nullif(treated_in_coverage, 0) / target + 0", None):
            self.assertEqual(answer.ratio("target_achievement", {"target_achievement": {"derived": f}}, w, policy.config()), ["treated_in_coverage", "target"])

    def test_what_is_asked(self):
        from exporter import silent
        need = silent.needs(self.pack["catalogue"]["measures"])
        for k in ("target_achievement", "target_achievement_once", "population_coverage", "coverage_of_day_target", "coverage_where_started", "net_coverage", "household_coverage", "people_coverage", "coverage_of_whole_target_so_far", "net_coverage_of_whole_target_so_far"):
            self.assertEqual(need[k], ("records",), k)
        self.assertEqual(need["achievement_cycle_2"], ("records_cycle_2",) if any(m["key"] == "records_cycle_2" for m in self.pack["catalogue"]["measures"]) else ("treated_cycle_2",))
        q = {"kind": "series", "measure": "target_achievement", "grain": "day", "compute": {"steps": [{"op": "change"}]}}; self.assertEqual(silent.asking(q, need), (q, []))


class DateRanges(unittest.TestCase):
    def test_hours_that_were_taken_out_are_not_midnight(self):
        """An hourly answer with midnight in every row has no hours in it, so only the day is named."""
        from types import SimpleNamespace as N
        from exporter.lens import Refused, Unavailable
        def said(hourly, own=Refused("not known here")):
            def ask(q, now):
                if q["kind"] == "data_up_to":
                    if isinstance(own, Exception):
                        raise own
                    return {"data": own}
                return {"data": {"rows": [{"group": g} for g in (hourly if q["grain"] == "hour" else ["2026-08-30T00:00", "2026-08-31T00:00"])]}}
            return model.last_data(N(ask=ask), {"campaign": "SMC 2026"}, N(measures={"m": {}}), {"last_measure": "m", "campaign_field": "campaign"}, "", "Africa/Lagos")
        self.assertRegex(said(["2026-08-31T00:00+00:00", "2026-08-31T16:00+00:00"]), "^31 August 2026, 5 to 6 pm$")
        self.assertEqual(said(["2026-08-30T00:00+00:00", "2026-08-31T00:00+00:00"]), "31 August 2026")
        self.assertEqual(said([]), "31 August 2026")
        # The data service's own answer comes first: with an hour, with the day only, and with no visits at all.
        early = ["2026-08-30T10:00+00:00"]
        self.assertEqual(said(early, {"day": "2026-08-31", "hour": "16:00", "from": "2026-08-31T16:00", "to": "2026-08-31T17:00"}), "31 August 2026, 5 to 6 pm")
        self.assertEqual(said(early, {"day": "2026-08-31", "hour": None, "from": None, "to": None}), "31 August 2026")
        self.assertEqual(said(early, {"day": None, "hour": None, "from": None, "to": None}), "")
        self.assertEqual(said(early, Unavailable("down")), "30 August 2026, 11 am to 12 pm")

    """Chosen dates: the summary says what the parts say, for the same dates, by the rules in catalogue/ranges.mjs."""
    A, B = "2026-07-03", "2026-07-05"
    C = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]

    def spec(self, dates=True, time=True, area=True, **k):
        t = {"time": {"from": "2026-07-03T00:00:00.000Z", "to": "2026-07-06T00:00:00.000Z"}} if time else {}
        b = {"kind": "breakdown", "measure": "target_achievement", "measures": ["target", "treated", "target_gap"], "limit": 100, "sort": "asc", **t}
        return {"title": "Coverage", "campaign": "SMC 2026", "filters": self.C + ([{"dimension": "lga", "op": "eq", "value": "Belepim"}] if area else []), **({"dates": {"from": self.A, "to": self.B}} if dates else {}), "sections": [
            {"id": "k", "title": "Target achievement", "show": "kpi", "query": {"kind": "value", "measure": "target_achievement", **t}}, {"id": "p", "title": "Population coverage", "show": "kpi", "query": {"kind": "value", "measure": "population_coverage", **t}},
            {"id": "d", "title": "Coverage by district", "show": "bar", "query": {**b, "dimension": "lga"}}, {"id": "f", "title": "Every facility", "show": "table", "query": {**b, "dimension": "facility", "limit": 200}}], **k}

    def build(self, spec, role="district", fmt="xlsx"):
        return model.build(spec, role, Lens(role, time.monotonic() + 90), fmt)

    def test_the_rules_are_the_shared_ones(self):
        import subprocess
        from exporter import ranges
        cat = policy.catalogue(); cases = []
        for a, b in (("2026-08-28", "2026-08-30"), (self.A, self.B), ("2026-07-05", "2026-07-05"), ("2026-07-10", "2026-07-20"), ("2026-06-01", "2026-06-02"), ("2026-07-01", "2026-09-10")):
            for r in cat["reports"]:
                for s in r["sections"]:
                    cases.append([s.get("query"), s.get("overRange"), {"from": a, "to": b}, "Bed nets 2026" if s.get("campaignTypes") == ["ITN"] else "SMC 2026"])
        js = f"import {{applyRange}} from {json.dumps(str(policy.CATALOGUE.parent / 'ranges.mjs'))};import {{readFileSync}} from 'node:fs';const [c,p]=JSON.parse(readFileSync(0,'utf8'));console.log(JSON.stringify(c.map(([q,r,d,n])=>applyRange(q,r,d,p,n)??null)))"
        got = json.loads(subprocess.run(["node", "--input-type=module", "-e", js], input=json.dumps([cases, cat["periods"]]), capture_output=True, text=True, check=True).stdout)
        self.assertGreater(len(cases), 500)
        for (q, r, d, n), want in zip(cases, got):
            self.assertEqual(ranges.apply_range(q, r, (d["from"], d["to"]), cat["periods"], n) or None, want or None)

    def test_page_one_in_every_format_says_what_the_parts_say(self):
        """Every figure on page 1 is in the report's parts for these dates, or is one of them less another."""
        rep_ = next(r for r in policy.catalogue()["reports"] if r["key"] == "final-coverage")
        spec = {**self.spec(), "basedOn": "final-coverage", "sections": [s for s in rep_["sections"] if s["query"].get("kind") in ("value", "breakdown") and not s.get("needs") and "ITN" not in (s.get("campaignTypes") or ["SMC"])][:7]}; qs = {}
        self.assertFalse(self.build(spec)["parts_first"])
        t = {"from": "2026-07-03T00:00:00Z", "to": "2026-07-06T00:00:00Z"}
        for d in ("ward", "facility"):
            qs[d] = {"kind": "breakdown", "dimension": d, "measure": "target_achievement", "measures": ["target", "treated", "target_gap", "population_coverage", "records"], "limit": 200, "time": t, "filters": spec["filters"]}
        qs["all"] = {k: v for k, v in qs["ward"].items() if k not in ("dimension", "limit")} | {"kind": "value"}
        r = json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": qs}, as_("district"))[2])["results"]
        true = set()
        for x in r.values():
            for row in x["data"]["rows"]:
                v = {"target_achievement": row["value"], **row["values"]}
                true |= {fmt.number(v[k], "percent" if "ach" in k or "cov" in k else "number") for k in v if v[k] is not None}
        for sec in self.build(spec)["sections"]:
            true |= {fmt.number(v, c.get("format", "number")) for row in sec["rows"] for v, c in zip(row, sec["columns"]) if isinstance(v, (int, float))}
        low = max(r["ward"]["data"]["rows"], key=lambda x: x["values"]["target_gap"])["group"]
        # Axis marks, the limits of Low and High, dates, days, page numbers and counts of rows are not figures from the data.
        fixed = {"3", "5", "2026", "22", "31", "2", "4", "1", "70%", "95%"}
        for f in FORMATS:
            with self.subTest(format=f):
                b = render(spec, f, "district")
                if f == "phone":
                    # A picture has no text to read, so what it is drawn from is checked.
                    d = self.build(spec); t1 = d["answer"]["line"] + ". " + d["answer"]["detail"] + " " + " ".join(f"{p['name']} {p['value']} {p['text']}" for p in d["answer"]["places"])
                elif f in ("pdf", "checklist"):
                    t1 = pdf_pages(b)[0][0]
                elif f == "docx":
                    ps = list(Document(io.BytesIO(b)).paragraphs); t1 = "\n".join(p.text for p in ps[:next(i for i, p in enumerate(ps) if p.style.name == "Heading 1")])
                elif f == "xlsx":
                    ws = openpyxl.load_workbook(io.BytesIO(b)).worksheets[0]; t1 = " ".join(str(c) for r_ in ws.iter_rows(values_only=True, max_row=16) for c in r_ if isinstance(c, str))
                elif f == "pptx":
                    t1 = " ".join(sh.text_frame.text for sl in list(Presentation(io.BytesIO(b)).slides)[:2] for sh in sl.shapes if sh.has_text_frame)
                elif f == "message":
                    t1 = b.decode()
                elif f == "superset":
                    z = zipfile.ZipFile(io.BytesIO(b)); dash = yaml.safe_load(z.read(next(n for n in z.namelist() if "/dashboards/" in n))); t1 = " ".join(p["meta"]["code"] for p in dash["position"].values() if isinstance(p, dict) and p.get("type") == "MARKDOWN").replace("\\", "")
                else:
                    continue  # CSV has no summary
                t1 = re.sub(r"\s+", " ", t1)
                self.assertIn("3 to 5 July 2026", t1)
                if f != "checklist":
                    self.assertIn(low, t1); self.assertIn(fmt.number(r["all"]["data"]["rows"][0]["value"], "percent"), t1)
                bare = re.sub(r"(Generated |role, )?\d{1,2} December 2026, \d{1,2}:\d\d [ap]m|Generated.*?[ap]m", "", t1)
                got = set(re.findall(r"\d[\d,]*(?:\.\d+)?%|\d{1,3}(?:,\d{3})+|\d+\.\d+", bare))
                self.assertEqual({x for x in got - true - fixed if x not in ("0%", "10%", "20%", "25%", "75%", "30%", "40%", "50%", "60%", "80%", "90%", "100%")}, set())

    def test_dates_only_in_the_parts(self):
        a, b, c = self.build(self.spec()), self.build(self.spec(dates=False)), self.build(self.spec(time=False))
        self.assertEqual(a["answer"], b["answer"]); self.assertEqual(a["answer"], c["answer"])
        self.assertTrue(a["answer"]["line"].startswith("SMC 2026, Belepim, 3 to 5 July 2026: target achievement"))
        self.assertEqual(a["upto"], "Data for 3 to 5 July 2026 (Cycle 1, days 2 to 4)"); self.assertEqual(a["title"], "Coverage: 3 to 5 July 2026"); self.assertEqual(a["sections"][2]["title"], "Coverage by ward, 3 to 5 July 2026")
        one = self.build({**self.spec(time=False), "dates": {"from": self.B, "to": self.B}}); self.assertEqual(one["upto"], "Data for 5 July 2026 (Cycle 1, day 4)")
        last = self.build({**self.spec(time=False), "dates": {"last": 3}}); self.assertEqual(last["upto"], "Data for 29 to 31 August 2026 (Cycle 3, days 3 to 5)")

    def test_catalogue_report_on_other_dates(self):
        """The whole catalogue report, as it is, for a district and for one ward: every status fits its share, and the map moves to the cycle of the dates."""
        r = next(r for r in policy.catalogue()["reports"] if r["key"] == "final-coverage"); b = policy.bands()
        ss = [s for s in r["sections"] if not s.get("needs") and "SMC" in (s.get("campaignTypes") or ["SMC"])]
        for more in ([], [{"dimension": "ward", "op": "eq", "value": "Belozu"}]):
            d = self.build({**self.spec(time=False), "basedOn": r["key"], "filters": self.spec()["filters"] + more, "sections": ss}); seen = 0
            self.assertNotIn("other dates", d["answer"]["detail"]); m = next(s for s in d["sections"] if s["query"].get("kind") == "points"); self.assertTrue(m["title"].endswith("Cycle 1, 2 to 6 July 2026"), m["title"])
            for s in d["sections"]:
                ks = [c["key"] for c in s["columns"]]
                if "_status" in ks and "target_achievement" in ks:
                    for x in s["rows"]:
                        v = x[ks.index("target_achievement")]; seen += 1
                        self.assertEqual(x[ks.index("_status")], "NO TARGET" if v is None else "LOW" if v < b["low_below"] else "HIGH" if v >= b["high_from"] else "MODERATE", (s["title"], x))
            self.assertGreater(seen, 3)

    def test_place_zeros_and_whole_cycles_are_said_once(self):
        r = next(r for r in policy.catalogue()["reports"] if r["key"] == "final-coverage")
        ss = [s for s in r["sections"] if not s.get("needs") and "SMC" in (s.get("campaignTypes") or ["SMC"])]
        d = self.build({**self.spec(time=False), "basedOn": r["key"], "filters": self.spec()["filters"] + [{"dimension": "ward", "op": "eq", "value": "Belozu"}], "sections": ss}, fmt="docx")
        self.assertEqual(d["subtitle"], "Belozu ward, Belepim district"); self.assertFalse(any("Belozu" in x for x in d["under"]))
        gone = {"treated_without_target", "target_without_records"}
        self.assertFalse(gone & {c["key"] for s in d["sections"] for c in s["columns"]}); self.assertEqual(d["answer"]["detail"].count("0 everywhere"), 1)
        for s in d["sections"]:
            self.assertTrue(all(len(x) == len(s["columns"]) for x in s["rows"])); b = (s.get("band") or {}).get("col")
            self.assertTrue(b is None or s["columns"][b]["key"].endswith("_status") or s["query"].get("kind") == "points", s["title"])
        m = next(s for s in d["sections"] if s["query"].get("kind") == "points"); self.assertIn("covers all of Cycle 1, not only 3 to 5 July 2026", m["note"])
        said = [v for _, v, _ in model.asked(d)]; self.assertEqual(sum("3 Jul 2026" in v for v in said), 1, said)
        # A report over all districts has places without a target, so there the column stays.
        d = self.build({"title": "t", "basedOn": r["key"], "campaign": "SMC 2026", "filters": self.C, "sections": ss}, "national", "docx")
        self.assertIn("treated_without_target", {c["key"] for s in d["sections"] for c in s["columns"]})

    def test_only_the_record_count_is_taken_for_records(self):
        """Any other column at 0 must not turn a place's status into "Not reported"."""
        from exporter import model as m
        cat = policy.catalogue(); w = m.Words(Lens("national", time.monotonic() + 60).pack(), cat, policy.config())
        counts = {"records", "facility_records"}; lists = [[k] for k in w.measures if k not in counts]
        for r in cat["reports"]:
            for s in r["sections"]:
                q = s.get("query") or {}
                if q.get("kind") == "breakdown":
                    lists.append([k for k in q.get("measures") or [] if k in w.measures])
        self.assertGreater(len(lists), 200)
        for ks in lists:
            for n, want in ((500, "MODERATE"), (5, "LOW ACTIVITY"), (0, "NOT REPORTED")):
                every = [k for k in dict.fromkeys([*ks, "target_achievement", "records"])]
                row = ["A", *(.8 if k == "target_achievement" else n if k in counts else 0 for k in every)]
                sec = {"title": "t", "query": {"kind": "breakdown", "dimension": "ward", "measure": "target_achievement", "measures": every}, "rows": [row],
                       "columns": [{"key": "ward", "label": "Ward", "kind": "dim"}, *({"key": k, "label": w.measures[k]["label"], "kind": "measure", "format": w.measures[k].get("format", "number")} for k in every)]}
                m.add_band(sec, w, policy.config()); self.assertEqual(sec["rows"][0][sec["band"]["col"]], want, (ks, n))
            if not counts & set(ks):  # and without a record count nothing is called unreported
                every = [k for k in dict.fromkeys(["target_achievement", *ks])]
                sec = {"title": "t", "query": {"kind": "breakdown", "dimension": "ward", "measure": "target_achievement", "measures": every}, "rows": [["A", *(.8 if k == "target_achievement" else 0 for k in every)]],
                       "columns": [{"key": "ward", "label": "Ward", "kind": "dim"}, *({"key": k, "label": w.measures[k]["label"], "kind": "measure", "format": w.measures[k].get("format", "number")} for k in every)]}
                m.add_band(sec, w, policy.config()); self.assertEqual(sec["rows"][0][sec["band"]["col"]], "MODERATE", ks)

    def test_a_state_is_not_called_a_county(self):
        for camp, value, noun in (("SMC 2026", "Zemebodor", "state"), ("Bed nets 2026", None, "county")):
            C = [{"dimension": "campaign", "op": "eq", "value": camp}]
            if value is None:
                r = Lens("national", time.monotonic() + 60).ask({"kind": "breakdown", "dimension": "state", "measure": "net_coverage", "filters": C, "limit": 5}, NOW)["data"]["rows"]; value = r[0]["group"] if isinstance(r[0], dict) else r[0][0]
            for f in ("docx", "message"):
                d = self.build({"title": "t", "campaign": camp, "filters": C + [{"dimension": "state", "op": "eq", "value": value}], "sections": [{"title": "Records", "show": "kpi", "query": {"kind": "value", "measure": "records"}}]}, "national", f)
                self.assertIn(f"{value} {noun}" if f == "docx" else f"One {noun}: {value}", d["subtitle"] if f == "docx" else " ".join(d["under"]))

    def test_the_unit_comes_from_the_catalogue(self):
        """Something counted again in every cycle says so: in its name (rounds), or in the note beside it."""
        k = lambda title, m: self.build({"title": "t", "campaign": "SMC 2026", "filters": self.C, "sections": [{"title": title, "show": "kpi", "query": {"kind": "value", "measure": m}}]}, "national")
        s = k("Communities", "places")["sections"][0]; self.assertEqual(s["title"], "Communities"); self.assertIn("counted once per cycle", s["note"])
        d = k("Rounds worth checking", "distributors_to_check"); self.assertEqual(d["sections"][0]["title"], "Rounds worth checking"); self.assertEqual(d["sections"][0]["columns"][0]["label"], "Rounds worth checking")

    def test_dates_over_the_whole_campaign_are_no_dates(self):
        r = next(r for r in policy.catalogue()["reports"] if r["key"] == "final-coverage")
        ss = [s for s in r["sections"] if not s.get("needs") and "SMC" in (s.get("campaignTypes") or ["SMC"])]
        base = {"title": r["title"], "basedOn": r["key"], "campaign": "SMC 2026", "filters": self.C}
        d = self.build({**base, "dates": {"from": "2026-07-02", "to": "2026-08-31"}, "sections": ss}, "national", "docx")
        self.assertEqual(d["title"], r["title"]); self.assertEqual(d["upto"], "Data for the whole campaign, 2 July to 31 August 2026"); self.assertFalse(d["mixed"]); self.assertEqual(d["odd"], 0)
        self.assertEqual(d["answer"]["line"], "SMC 2026: target achievement 85.2% (Moderate)")
        for s in d["sections"]:
            q = s["query"]; cycle = [f["value"] for f in q.get("filters") or [] if f["dimension"] == "cycle"]
            self.assertEqual((q.get("time"), cycle), (None, ["Cycle 3"] if q["kind"] == "points" else []), s["title"])
            self.assertTrue("whole campaign" not in s["title"] and (q["kind"] != "points" or "one cycle at a time: here Cycle 3" in s["note"]), (s["title"], s["note"]))

    def test_days_before_the_first_cycle_are_said_beside_the_campaign_s_dates(self):
        """Households are registered before the first cycle, so the cycles' dates alone aren't the figures' dates."""
        r = next(r for r in policy.catalogue()["reports"] if r["key"] == "registration")
        spec = {"title": r["title"], "basedOn": r["key"], "campaign": "SMC 2026", "filters": self.C, "sections": [s for s in r["sections"] if not s.get("needs")]}
        d = self.build(spec, "district", "docx"); s = next(s for s in d["sections"] if s["query"]["kind"] == "series")
        early = sorted(str(x[0])[:10] for x in s["rows"] if x[1] and str(x[0])[:10] < "2026-07-02"); self.assertTrue(early)
        line = f"Some figures here are from before the first cycle: {ranges.days(early[0], early[-1])}"
        self.assertEqual(d["under"][:2], ["Data for the whole campaign, 2 July to 31 August 2026", line])
        self.assertIn(line, " ".join(p.text for p in Document(io.BytesIO(docx_out.render(d)[0])).paragraphs[:5]))
        treated = {**spec, "sections": [{"title": "Treated", "show": "line", "query": {"kind": "series", "measure": "treated", "grain": "day"}}]}
        self.assertNotIn("first cycle", " ".join(self.build(treated, "district", "docx")["under"]))

    def test_area_only_in_the_parts(self):
        s = self.spec(area=False)
        for x in s["sections"]:
            x["query"]["filters"] = [{"dimension": "lga", "op": "eq", "value": "Belepim"}]
        self.assertEqual(self.build(s, "state")["answer"], self.build(self.spec(), "state")["answer"])

    def test_parts_that_differ_are_not_summed_up(self):
        s = self.spec(dates=False); s["sections"][1]["query"]["time"] = {"last": "7d"}
        d = self.build(s)
        self.assertIn("different dates", d["answer"]["line"]); self.assertEqual(d["answer"]["places"], []); self.assertNotRegex(d["answer"]["line"] + d["answer"]["detail"], r"%")
        self.assertTrue(d["sections"][0]["title"].endswith("3 to 5 July 2026")); self.assertTrue(d["sections"][1]["title"].endswith("25 to 31 August 2026"))

    def test_dates_are_where_people_look(self):
        for spec, want in ((self.spec(), "3 to 5 July 2026"), (self.spec(dates=False, time=False), "whole campaign, 2 July to 31 August 2026")):
            self.assertIn(want, pdf_pages(render(spec, "pdf", "district"))[0][0].replace("\n", " "))
            wb = openpyxl.load_workbook(io.BytesIO(render(spec, "xlsx", "district")))
            for ws in wb.worksheets:
                if ws.title not in ("Data", "Definitions"):
                    top = " ".join(str(c) for r in ws.iter_rows(values_only=True, max_row=5) for c in r if c); self.assertIn(want, top, ws.title)
            d = Document(io.BytesIO(render(spec, "docx", "district"))); self.assertIn(want, " ".join(p.text for p in d.paragraphs[:5]))
            self.assertIn(want, render(spec, "message", "district").decode())
            _, h, b = post(f"{SERVICE}/render", {"spec": spec, "format": "csv"}, as_("district"))
            z = zipfile.ZipFile(io.BytesIO(b)); self.assertIn(want, z.read("00-about.csv").decode())
            self.assertIn("3-to-5-July-2026" if "3 to" in want else "whole-campaign", h["Content-Disposition"])
            if "3 to" in want:
                self.assertTrue(all("3-to-5-july-2026" in n for n in z.namelist() if not n.startswith("00-")))

    def test_one_ward_goes_by_its_own_name(self):
        ward = [{"dimension": "ward", "op": "eq", "value": "Belozu"}]
        base = {**self.spec(area=False)}
        for filters, role in ((ward, "district"), (ward, "state"), ([{"dimension": "lga", "op": "eq", "value": "Belepim"}, *ward], "district"), ([{"dimension": "lga", "op": "eq", "value": "Belepim"}], "supervisor")):
            name = "Triavizu" if role == "supervisor" else "Belozu"
            spec = {**base, "filters": self.C + filters}
            d = self.build(spec, role)
            self.assertIn(name + ", 3 to 5 July 2026: target achievement", d["answer"]["line"])
            self.assertFalse([1 for s in d["sections"] for r in s["rows"] if "Belepim" in r], (filters, role)); self.assertFalse([s for s in d["sections"] if "district" in s["title"].lower()])
            only = {**spec, "sections": [spec["sections"][2]]}
            for s in self.build(only, role)["sections"]:
                self.assertNotIn("Belepim", json.dumps([s["title"], s["rows"], s.get("takeaway")]))
            for f in ("pdf", "docx", "message"):
                b = render(spec, f, role); t = pdf_text(b) if f == "pdf" else " ".join(p.text for p in Document(io.BytesIO(b)).paragraphs) if f == "docx" else b.decode()
                self.assertIn(name, t); self.assertNotRegex(t, r"Belepim[,:]? \d")

    def test_positions_and_days_in_the_daily_report(self):
        days = lambda n: [f"Day {i:02d}" for i in range(1, n + 1)]
        cyc = {"dimension": "cycle", "op": "eq", "value": "Cycle 1"}
        part = lambda t, m, f, r: {"title": t, "show": "kpi", "replay": r, "query": {"kind": "value", "measure": m, "filters": [cyc, *f]}}
        s = {"title": "Daily report", "campaign": "SMC 2026", "sections": [part("Coverage", "target_achievement", [{"dimension": "campaign_day", "op": "eq", "value": "Day 03"}], "day"),
             part("Treated so far", "treated", [{"dimension": "campaign_day", "op": "in", "value": days(3)}], "to date"), part("Target", "target", [], "cycle")]}
        d = self.build(s, "national")
        self.assertEqual([x["title"] for x in d["sections"]], ["Coverage, 4 July 2026", "Treated, facilities with a target, up to 4 July 2026", "Treated where there is no target, up to 4 July 2026", "Target, Cycle 1, 2 to 6 July 2026"])
        self.assertTrue(d["answer"]["line"].startswith("SMC 2026, 4 July 2026: ")); self.assertEqual(d["upto"], "Data for 4 July 2026 (Cycle 1, day 3)")


class BuiltAndEmpty(unittest.TestCase):
    """From the office test: a built report opens with its own parts, says how new its data is, and is never quietly empty."""
    spec, build, C, A, B = DateRanges.spec, DateRanges.build, DateRanges.C, DateRanges.A, DateRanges.B

    def words(self, spec, f, role):
        b = render(spec, f, role)
        if f == "pdf":
            return pdf_text(b).replace("\n", " ")
        if f == "docx":
            d = Document(io.BytesIO(b)); return " ".join(t.text for t in d.element.body.iter() if t.tag.endswith("}t") and t.text)
        if f == "pptx":
            return " ".join(sh.text_frame.text for sl in Presentation(io.BytesIO(b)).slides for sh in sl.shapes if sh.has_text_frame)
        if f == "xlsx":
            return " ".join(str(c) for r in openpyxl.load_workbook(io.BytesIO(b)).worksheets[0].iter_rows(values_only=True) for c in r if c is not None)
        return b.decode()

    def test_own_parts_first_with_their_limits(self):
        s = self.spec(area=False); s["filters"] = self.C + [{"dimension": "lga", "op": "in", "value": ["Belepim", "Kelodor"]}]
        s["sections"] = [s["sections"][2], s["sections"][0]]
        for f in ("pdf", "docx", "pptx", "xlsx", "message"):
            with self.subTest(format=f):
                t = self.words(s, f, "national")
                self.assertIn("Two districts: Belepim and Kelodor", t); self.assertRegex(t, r"Data up to 31 August 2026, 5 to 6 pm")  # their own last visit, not the campaign's
                a, b, c = t.index("Coverage by district"), t.index("Target achievement, 3 to 5 July"), t.index("two districts, 3 to 5 July 2026: target achievement")
                self.assertLess(max(a, b) if f != "xlsx" else b, c)
                if f != "xlsx":  # the workbook's front page lists single figures, then sheets
                    self.assertLess(a, b)

    def test_catalogue_report_keeps_its_summary_on_top(self):
        for r in policy.catalogue()["reports"]:
            self.assertFalse(model.changed({"basedOn": r["key"], "sections": r["sections"]}, policy.catalogue()), r["key"])
        r = next(r for r in policy.catalogue()["reports"] if r["key"] == "final-coverage")
        self.assertTrue(model.changed({"basedOn": r["key"], "sections": r["sections"][::-1]}, policy.catalogue()))

    def test_no_records_says_so_with_the_last_data(self):
        s = {**self.spec(time=False), "dates": {"from": "2026-07-12", "to": "2026-07-14"}}
        for f in ("pdf", "docx", "pptx", "xlsx", "message"):
            with self.subTest(format=f):
                t = self.words(s, f, "district")
                self.assertIn("no records for 12 to 14 July 2026 in Belepim", t); self.assertRegex(t, r"The last data is from 31 August 2026, \d+ to \d+ pm"); self.assertNotIn("Nothing to show", t)

    def test_a_failed_request_fails_the_download(self):
        import http.server, threading, unittest.mock as mock
        from exporter.lens import Unavailable
        bad = {"word": b"", "code": 500}
        class Fake(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def go(self, body=None):
                if body is not None and any(x in body for x in bad["word"].split(b"|")) or body is None and bad["word"] == b"pack":
                    self.send_response(bad["code"]); self.send_header("Content-Length", "0"); self.end_headers(); return
                q = urllib.request.Request(LENS + self.path, body, {k: v for k, v in self.headers.items() if k.startswith("X-") or k == "Content-Type"})
                try: r = urllib.request.urlopen(q, timeout=40); c, b = r.status, r.read()
                except urllib.error.HTTPError as e: c, b = e.code, e.read()
                self.send_response(c); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
            def do_GET(self): self.go()
            def do_POST(self): self.go(self.rfile.read(int(self.headers["Content-Length"])))
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake); threading.Thread(target=srv.serve_forever, daemon=True).start()
        given = mock.patch.dict(os.environ, {"EXPORT_MADE_UP_DATA": f"http://127.0.0.1:{srv.server_port}"}); given.start()  # it passes on the made-up data
        self.addCleanup(given.stop)  # back to what was given: taken away, every later test of a partner version on trial data was refused
        try:
            for who, word in (("district", b"population_coverage"), ("district", b'"facility"'), ("partner", b"target_achievement"), ("partner", b"pack"), ("district", b"tasks|data_up_to")):  # the last: both ways to the last data
                with self.subTest(who=who, word=word):
                    bad["word"] = word
                    s = self.spec(area=False, time=False, dates=False, audience="partner" if who == "partner" else "internal")
                    with self.assertRaises(Unavailable) as e:
                        model.build(s, who, Lens(who, time.monotonic() + 60, f"http://127.0.0.1:{srv.server_port}"), "docx")
                    if word == b"population_coverage":
                        self.assertIn("no file was made, because “Population coverage” could not be read", str(e.exception))
        finally:
            srv.shutdown()


class CountsOfPlaces(unittest.TestCase):
    """A sentence that counts places counts all of them in the area, never the rows of a list that was filtered or cut short."""
    SAYS = re.compile(r"([\d,]+) of (?:the first )?([\d,]+) ([a-z ]+?) (?:shown )?(?:is|are) (?:Low|marked|in trouble)")

    def ask(self, q, who):
        return json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": {"q": q}}, as_(who))[2])["results"]["q"]["data"]["rows"]

    def test_a_filtered_and_a_short_list(self):
        f = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]; day = [{"dimension": "cycle", "op": "eq", "value": "Cycle 3"}, {"dimension": "campaign_day", "op": "eq", "value": "Day 03"}]
        q = {"kind": "breakdown", "dimension": "facility", "measure": "target_achievement", "measures": ["target", "treated", "records"], "limit": 100, "sort": "asc"}
        low = {"dimension": "day_status", "op": "eq", "value": "Low"}
        parts = {"low list": {**q, "filters": [*day, low]}, "lowest five": {**q, "limit": 5, "filters": day}, "moderate list": {**q, "filters": [*day, {**low, "value": "Moderate"}]}}
        for who in ("state", "district"):
            every = self.ask({**q, "limit": 500, "filters": f + day}, who); n_low = sum(r["value"] is not None and r["value"] < .7 and r["values"]["records"] >= policy.bands()["low_activity_under"] for r in every)
            for name, x in parts.items():
                with self.subTest(who=who, part=name):
                    spec = {"title": "Daily", "campaign": "SMC 2026", "filters": f, "sections": [{"id": "a", "title": "Facilities", "show": "table", "query": x}]}
                    d = model.build(spec, who, Lens(who, time.monotonic() + 60), "message"); s = d["sections"][0]
                    t = render(spec, "message", who).decode()
                    for m in self.SAYS.finditer((s.get("takeaway") or "") + ". " + t):
                        self.assertEqual((int(m[1]), int(m[2].replace(",", ""))), (n_low, len(every)), m[0])
                    if name == "low list" and who == "state":
                        self.assertGreater(len(every), len(s["rows"])); self.assertIn(f"{n_low} of {len(every)} health facilities are Low", t)

    def test_every_report_in_the_catalogue(self):
        """Every sentence that counts, in every catalogue report: a list that was filtered or cut has none, unless it is about all places."""
        seen = 0
        for r in policy.catalogue()["reports"]:
            for camp, kind in (("SMC 2026", "SMC"), ("Bed nets 2026", "ITN")):
                ss = [s for s in r["sections"] if (s.get("query") or {}).get("kind") in ("breakdown", "rows", "points") and not s.get("needs") and kind in (s.get("campaignTypes") or [kind])]
                if not ss or r.get("campaignTypes") and kind not in r["campaignTypes"]:
                    continue
                spec = {"title": r["title"], "basedOn": r["key"], "campaign": camp, "filters": [{"dimension": "campaign", "op": "eq", "value": camp}], "sections": ss[:24]}
                d = model.build(spec, "state", Lens("state", time.monotonic() + 90), "pdf")
                for s in d["sections"]:
                    for m in self.SAYS.finditer((s.get("takeaway") or "") + ". "):
                        q = s["query"]; seen += 1
                        dim = q.get("dimension") or q.get("label") or q.get("color")
                        self.assertNotEqual(q["kind"], "rows", s["title"])
                        if q["kind"] == "breakdown":
                            w = model.Words(Lens("state", time.monotonic() + 60).pack(), policy.catalogue(), policy.config())
                            keep = [x for x in q.get("filters") or [] if x not in model.picked(q, w)]
                            self.assertEqual(int(m[2].replace(",", "")), len(self.ask({"kind": "breakdown", "dimension": dim, "measure": q["measure"], "limit": 500, **({"time": q["time"]} if q.get("time") else {}), "filters": keep}, "state")), (r["key"], s["title"], m[0]))
                        else:
                            self.assertFalse(s.get("cut"), s["title"])
        self.assertGreater(seen, 3)


class Finished(unittest.TestCase):
    """The report writer's finished documents. Its key is read from its file and never printed."""
    P = Path(__file__).resolve().parents[3] / "platform/writer"

    def setUp(self):
        self.key = {"X-Writer-Key": (self.P / "state/keys/export.key").read_text().strip()}
        self.docs = {f.stem: (lambda d: d.get("document", d))(json.loads(f.read_text())) for f in sorted((self.P / "samples").glob("word-*.json"))}

    def send(self, doc, who=None, fmt="docx", **more):
        return post(f"{SERVICE}/render", {"document": doc, "format": fmt, **more}, {**as_("national"), **self.key} if who is None else who)

    def test_no_partner_version_from_real_data(self):
        """Partners get files from made-up data only. In doubt the data is real."""
        real = lambda d, *more: {**d, "header": ["Draft", "Anonymised data. Totals only, not for sharing", *more]}; d = self.docs["word-falling"]; word = "This version is for partners. It holds totals by district only."
        for x, want in ((real(d), 200), (real(d, word), 403), ({**d, "header": [word]}, 403), ({**real(d), "subtitle": "Version destinée aux partenaires"}, 403), ({**d, "header": ["Draft", "Made-up data", word]}, 200), ({**d, "header": ["Données fictives", "Cette version est destinée aux partenaires."]}, 200)):
            s, _, b = self.send(x); self.assertEqual(s, want, (x["header"], b[:200]))
            if want == 403:
                self.assertIn("No partner version can be made from this data", json.loads(b)["message"])
        self.assertEqual(self.send(real(d), {**as_("partner"), **self.key})[0], 403)
        from exporter.lens import Denied
        class Other(Lens):
            asked = 0
            def _open(self, *a):
                Other.asked += 1; raise AssertionError("asked")
        spec = {"title": "t", "campaign": "SMC 2026", "filters": [], "sections": [{"id": "a", "title": "a", "show": "text", "text": "x"}]}
        for base in ("http://127.0.0.1:9907", "http://127.0.0.1:9901", "http://127.0.0.1:9902", "http://127.0.0.1:9901", "http://127.0.0.1:9999", os.environ.get("DATA_URL", "http://127.0.0.1:8535") + ".example.org", ""):
            for role, audience in (("national", "partner"), ("partner", "partner"), ("partner", "internal")):
                for f in FORMATS:
                    with self.assertRaises(Denied, msg=(base, role, f)):
                        model.build({**spec, "audience": audience}, role, Other(role, time.monotonic() + 20, base or "x"), f)
            self.assertEqual(Other.asked, 0, base)  # not even for its list of measures
            with self.assertRaises(AssertionError):  # an internal version goes on to ask its data service
                model.build({**spec, "audience": "internal"}, "national", Other("national", time.monotonic() + 20, base or "x"), "pdf")
            self.assertGreater(Other.asked, 0); Other.asked = 0

    def test_only_the_writer(self):
        d = self.docs["word-falling"]
        for who, want in ((as_("national"), 403), ({**as_("national"), "X-Writer-Key": "wrong"}, 403), ({**as_("national"), "X-Writer-Key": ""}, 403), ({**as_("national"), "X-Writer-Key": self.key["X-Writer-Key"][:-1]}, 403), (self.key, 401)):
            s, _, b = self.send(d, who); self.assertEqual(s, want); self.assertNotIn(self.key["X-Writer-Key"].encode(), b)
        self.assertEqual(self.send(d, fmt="pdf")[0], 400); self.assertEqual(self.send(d, spec={})[0], 400)

    def test_the_samples_are_drawn_as_given(self):
        self.assertEqual(len(self.docs), 3)
        for n, d in self.docs.items():
            s, _, b = self.send(d); self.assertEqual(s, 200, b[:300])
            w = Document(io.BytesIO(b)); z = zipfile.ZipFile(io.BytesIO(b)); ps = [p.text for p in w.paragraphs]
            cells = [c.text for t in w.tables for r in t.rows for c in r.cells]
            foot = w.sections[0].footer.paragraphs[0].text
            drawn = [z.read(x).decode() for x in sorted((x for x in z.namelist() if "/charts/chart" in x), key=lambda x: int(re.search(r"(\d+)\.xml", x)[1]))]
            for x in d["header"]:
                self.assertIn(x, foot)
            for x in (d["title"], d["subtitle"], d["method"]["warning"], *d["method"]["paragraphs"]):
                self.assertIn(x, ps)
            self.assertTrue(next(p for p in w.paragraphs if p.text == d["method"]["warning"]).runs[0].bold)
            self.assertEqual([p.text for p in w.paragraphs if p.style.name == "Heading 1"], [x["text"] for x in d["blocks"] if x["type"] == "heading"] + [d["method"]["title"]])
            self.assertEqual([p.text for p in w.paragraphs if p.style.name == "Heading 2"], [x["title"] for x in d["blocks"] if x.get("title")])
            cs = [x for x in d["blocks"] if x["type"] == "chart"]; self.assertEqual(len(cs), len(drawn))
            for c, x in zip(cs, drawn):
                labels = re.findall(r"<a:t>([^<]*)</a:t>", x)
                for r in c["rows"]:
                    self.assertTrue(any(l.startswith(r["shown"]) for l in labels), r)
                    self.assertTrue(not r.get("status_word") or any(l.endswith(r["status_word"]) and l[0] != l[-1] for l in labels), r)
                self.assertEqual(c["target"] is not None, "B45309" in x)
            for x in d["blocks"]:
                for s in x.get("paragraphs", []) + (x["items"] if x["type"] == "list" else []):
                    self.assertIn(s, ps)
                if x["type"] == "table":
                    for r in x["rows"]:
                        for c in r:
                            self.assertTrue(c["text"] in cells if not c.get("status") else any(len(k) == len(c["text"]) + 2 and k.endswith(" " + c["text"]) for k in cells), c)
                if x["type"] == "actions":
                    self.assertTrue(all(c in cells for r in x["rows"] for c in r))

    def test_strange_text_and_bad_shapes(self):
        base = {"version": 1, "lang": "en", "title": "<b>x</b> & {{y}} **z**", "header": ["Draft"], "blocks": [{"type": "chart", "title": "t", "chart": "bar", "unit": "count", "target": 5, "target_label": "Target", "rows": [{"name": "=1+1", "value": 1, "shown": "1"}, {"name": "", "value": None}]}]}
        s, _, b = self.send(base); self.assertEqual(s, 200, b[:300])
        self.assertIn(base["title"], [p.text for p in Document(io.BytesIO(b)).paragraphs])
        x = zipfile.ZipFile(io.BytesIO(b)); wb = openpyxl.load_workbook(io.BytesIO(x.read(next(n for n in x.namelist() if n.endswith(".xlsx")))))
        self.assertFalse([c.value for r in wb.active.iter_rows() for c in r if c.data_type == "f"])
        chart = base["blocks"][0]
        for bad in ({"version": 2}, {"lang": "de"}, {"header": []}, {"title": 5}, {"blocks": []}, {"blocks": [{"type": "picture"}]}, {"blocks": [{"type": "heading", "text": "x"}] * 81}, {"blocks": [chart] * 21}, {"title": "x" * 301}, {"blocks": [{**chart, "rows": [{"name": "a", "value": "5", "shown": "5"}]}]},
                    {"blocks": [{**chart, "rows": [{"name": "a", "value": 5}]}]}, {"blocks": [{**chart, "rows": [{"name": "a", "value": 5, "shown": "5", "status": "low"}]}]}, {"blocks": [{"type": "table", "columns": [{"label": "a"}], "rows": [[{"text": "1"}, {"text": "2"}]]}]}, {"blocks": [{"type": "table", "columns": [{"label": "a"}], "rows": [[{"text": "1"}]] * 501}]}, {"blocks": "x"}, {"method": []}):
            s, _, b = self.send({**base, **bad}); self.assertEqual(s, 400, (bad, b[:200])); self.assertIn("message", json.loads(b))
        self.assertEqual(self.send("text")[0], 400); self.assertEqual(self.send(None)[0], 400)


class SignIn(unittest.TestCase):
    """A sign-in token alone says who a file is for. One that doesn't hold gives nothing, and never a default role."""
    SPEC = {"title": "Districts", "campaign": "SMC 2026", "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}], "sections": [
        {"id": "a", "title": "By district", "show": "table", "query": {"kind": "breakdown", "dimension": "lga", "measure": "treated", "limit": 100}},
        {"id": "b", "title": "All wards", "show": "table", "query": {"kind": "breakdown", "dimension": "ward", "measure": "treated", "limit": 200}}]}

    def token(self, who):
        """From the identity service's test-only client (platform/identity/README.md). Never printed or kept."""
        import subprocess
        r = subprocess.run([str(PROJECT / "platform/identity/identity"), "token", "HCMDEMO", who], capture_output=True, text=True, timeout=60)
        if r.returncode or r.stdout.strip().count(".") != 2:
            self.skipTest("the identity service gave no test token")
        return r.stdout.strip()

    def send(self, headers, **body):
        return post(f"{SERVICE}/render", {"spec": self.SPEC, "format": "csv", **body}, headers)

    def rows(self, body):
        if not body.startswith(b"PK"):
            return {"one": list(csv.reader(io.StringIO(body.decode("utf-8-sig"))))}
        z = zipfile.ZipFile(io.BytesIO(body)); return {n: list(csv.reader(io.StringIO(z.read(n).decode("utf-8-sig")))) for n in z.namelist()}

    def test_who_opened_what_is_noted_as_a_claim_until_accepted(self):
        from exporter.lens import Person
        j = lambda x: "x." + base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip("=") + ".y"
        a = Person("Bearer " + j({"tenant": "HCMDEMO", "preferred_username": "national"})); self.assertEqual(a.noted(), "HCMDEMO.national(unconfirmed)")
        a.accepted = True; self.assertEqual(a.noted(), "HCMDEMO.national")
        self.assertEqual(Person("Acting " + j({"sub": "HCMDEMO.district", "role": "district"})).noted(), "HCMDEMO.district(unconfirmed)")
        self.assertEqual(Person("Bearer " + j({"tenant": "A", "preferred_username": "b\nok pdf who=C"})).noted(), "A.b_ok_pdf_who_C(unconfirmed)")
        self.assertEqual(Person("Bearer rubbish").noted(), "unknown(unconfirmed)")
        self.assertEqual(Person(role="state", name="state").noted(), "demo.state")

    def test_token_alone_gives_that_persons_area(self):
        t = self.token("district"); wards = {r["group"] for r in json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": {"q": {"kind": "breakdown", "dimension": "ward", "measure": "treated", "limit": 200, "filters": self.SPEC["filters"]}}}, as_("district"))[2])["results"]["q"]["data"]["rows"]}
        others = {r["group"] for r in json.loads(post(f"{LENS}/api/campaign/query", {"now": NOW, "queries": {"q": {"kind": "breakdown", "dimension": "lga", "measure": "treated", "limit": 200}}})[2])["results"]["q"]["data"]["rows"]} - {"Belepim"}
        self.assertGreater(len(others), 5)
        # Asking for another role as well changes nothing: a token decides.
        for h, body in (({"Authorization": f"Bearer {t}"}, {}), ({"Authorization": f"Bearer {t}", **as_("national")}, {"role": "national"})):
            s, _, b = self.send(h, **body); self.assertEqual(s, 200)
            files = self.rows(b); all_ = json.dumps(files)
            self.assertFalse([x for x in others if x in all_]); self.assertIn("Belepim", all_); self.assertNotIn("National", all_); self.assertNotIn("simulated", all_)
            names = {r[0] for n, x in files.items() if not n.startswith("00-") for r in x[1:] if r and not r[0].startswith("# ")}
            self.assertEqual(names - {"Belepim"}, wards)

    def test_a_scheduled_run_has_the_role_in_its_ticket(self):
        """share/tickets.mjs writes role, not realm_access. It is only read here: a ticket nobody signed gives nothing."""
        from exporter.lens import Person
        enc = lambda x: base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip("=")
        t = f'{enc({"alg": "EdDSA", "typ": "acting+jwt"})}.{enc({"role": "national", "tenant": "HCMDEMO"})}.eA'
        self.assertEqual((Person(token=f"Acting {t}").role, Person(token=f"Bearer {t}").role), ("national", None))
        for extra in ({}, as_("national")):
            s, _, b = self.send({"Authorization": f"Acting {t}", **extra}); self.assertEqual(s, 401, b[:200])

    def test_without_the_made_up_headers(self):
        import os, subprocess, sys
        r = subprocess.run([sys.executable, "-B", "-c", "import server\ntry: server.person({'X-Demo-Role': 'national', 'X-Demo-Person': 'national'})\nexcept server.Problem as e: print(e.status, e.code)"], cwd=ROOT, env={**os.environ, "EXPORT_DEMO_HEADERS": "off"}, capture_output=True, text=True, timeout=30)
        self.assertEqual(r.stdout.strip(), "401 who", r.stderr[-300:])

    def test_a_token_that_does_not_hold_gives_401(self):
        t = self.token("district"); h, p, sig = t.split(".")
        pad = lambda x: json.loads(base64.urlsafe_b64decode(x + "=" * (-len(x) % 4)))
        enc = lambda x: base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip("=")
        c = pad(p); no = enc({"alg": "none", "typ": "JWT"})
        bad = {"rubbish": "x", "not three parts": "a.b", "changed role": f"{h}.{enc({**c, 'realm_access': {'roles': ['national']}})}.{sig}", "changed area": f"{h}.{enc({**c, 'areas': []})}.{sig}",
               "expired": f"{h}.{enc({**c, 'exp': 1600000000})}.{sig}", "expired, no signature": f"{no}.{enc({**c, 'exp': 1600000000})}.", "no signature": f"{no}.{p}.", "empty": ""}
        for name, x in bad.items():
            for extra in ({}, as_("national")):
                with self.subTest(token=name, demo=bool(extra)):
                    s, _, b = self.send({"Authorization": f"Bearer {x}", **extra}); self.assertEqual(s, 401, b[:200])

    def test_nobody_gives_401(self):
        for h in ({}, {"X-Demo-Role": "national"}, {"X-Demo-Person": "national"}):
            s, _, b = self.send(h, role="national"); self.assertEqual(s, 401, b[:200])


class PartnerDates(unittest.TestCase):
    """A partner's totals have no days. So a partner version covers the whole campaign and says so everywhere, whatever dates the report has."""
    WRONG = re.compile(r"29 (to|–|-) ?31|29 Aug|2026-08-29")

    def spec(self, camp="SMC 2026", sent=False):
        r = next(x for x in policy.catalogue()["reports"] if x["key"] == "partner-summary"); kind = "SMC" if camp == "SMC 2026" else "ITN"
        secs = [{**copy.deepcopy(s), "id": f"s{i}", "internalOnly": False} for i, s in enumerate(r["sections"]) if kind in s["campaignTypes"]]
        if sent:  # as the app sends it: the dates are in the questions already, with what they cover in words
            for s in secs:
                if s["query"]["kind"] != "series":
                    s["query"]["time"] = {"from": "2026-08-29T00:00:00Z", "to": "2026-09-01T00:00:00Z"}; s["covers"] = "29 to 31 August 2026"
        return {"id": "p", "title": r["title"], "campaign": camp, "audience": "partner", "keepTitles": True, "dates": {"from": "2026-08-29", "to": "2026-08-31"}, "filters": [{"dimension": "campaign", "op": "eq", "value": camp}], "sections": secs}

    def test_whole_campaign_everywhere(self):
        for camp, days_ in (("SMC 2026", "2 July to 31 August 2026"), ("Bed nets 2026", None)):
            for sent in (False, True):
                for role, name in (("partner", "partner"), ("partner", "partner-2"), ("national", "national"), ("state", "state"), ("state", "state-2")):
                    here = name == "national" or (name == "state-2") == (camp == "Bed nets 2026")  # each campaign ran in some states only
                    with self.subTest(camp=camp, sent=sent, who=name):
                        d = model.build(self.spec(camp, sent), role, Lens(Person(role=role, name=name), time.monotonic() + 60), "pdf")
                        said = json.dumps({k: v for k, v in d.items() if k != "raw_filters"}, default=str)
                        self.assertNotRegex(said, self.WRONG); self.assertEqual((d["days"], d["whole"]), ("whole campaign", True)); self.assertIn("whole campaign", d["upto"])
                        self.assertIn(days_ or "31 August 2026", d["upto"]); self.assertEqual(dict((n[0], n[1]) for n in d["notes"])["Dates"], ranges.PARTNER_DATES)
                        kpis = [s for s in d["sections"] if s["query"].get("kind") == "value"]; self.assertTrue(kpis); self.assertEqual({s["status"] for s in kpis}, {"ok" if here else "empty"})

    def test_a_report_without_dates_says_the_same(self):
        for camp in ("SMC 2026", "Bed nets 2026"):
            s = self.spec(camp); del s["dates"]; s["subtitle"] = "29 to 31 August"
            for role, name in (("partner", "partner"), ("partner", "partner-2"), ("national", "national"), ("state", "state")):
                d = model.build(s, role, Lens(Person(role=role, name=name), time.monotonic() + 60), "pdf")
                self.assertNotRegex(json.dumps(d, default=str), self.WRONG); self.assertTrue(d["whole"]); self.assertIn("whole campaign", d["upto"]); self.assertNotRegex(d["title"], "(?i)cycle|round")

    def test_every_format_and_its_file_name(self):
        for f in FORMATS:
            s, h, b = post(f"{SERVICE}/render", {"spec": self.spec(), "format": f}, as_("partner")); self.assertEqual(s, 200, b[:200])
            self.assertIn("whole-campaign", h["Content-Disposition"]); self.assertNotRegex(h["Content-Disposition"], self.WRONG)

    def test_the_report_inside_keeps_its_dates(self):
        d = model.build({**self.spec(), "audience": "internal"}, "national", Lens("national", time.monotonic() + 60), "pdf"); self.assertIn("29 to 31 August 2026", d["days"])

    def test_only_the_reports_own_dates_give_way(self):
        """Needs no service."""
        cat = policy.catalogue(); now = fmt.parse_time(NOW)
        class W: measures = {}; fields = {}
        q = {"kind": "value", "measure": "treated"}; day = {"period": "day", "offset": -1}
        s = {"campaign": "SMC 2026", "dates": {"from": "2026-08-29", "to": "2026-08-31"}, "sections": [
            {"query": {**q, "time": ranges.time("2026-08-29", "2026-08-31"), "compare": "previous_period"}, "overRange": "dates", "covers": "x"}, {"query": {**q, "time": day}, "overRange": "dates"},
            {"query": {**q, "time": ranges.time("2026-08-31", "2026-08-31")}, "overRange": "end-day", "covers": "x"}, {"query": {**q, "time": ranges.time("2026-08-29", "2026-08-31")}, "ownDates": True}]}
        out, changed = ranges.for_partners(s, cat, W, now); qs = [x["query"] for x in out["sections"]]
        self.assertTrue(changed); self.assertEqual(out["dates"], {"from": "2026-07-02", "to": "2026-08-31"}); self.assertFalse([x for x in out["sections"] if "covers" in x])
        self.assertEqual(qs[0], q); self.assertEqual(qs[1]["time"], day); self.assertEqual(qs[2:], [x["query"] for x in s["sections"][2:]])  # one day stays one day, and is refused
        bare = {"campaign": "SMC 2026", "sections": [{"query": q}]}; self.assertEqual(ranges.for_partners(bare, cat, W, now), (bare, False))


class PartnerSource(unittest.TestCase):
    """Needs no service. A partner version takes every number from the partner address, or is refused; the ordinary address is never asked."""
    C = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]
    SPEC = {"title": "Districts", "campaign": "SMC 2026", "audience": "partner", "filters": C, "sections": [
        {"id": "a", "title": "By district", "show": "table", "query": {"kind": "breakdown", "dimension": "lga", "measure": "treated", "limit": 50}}]}

    def lens(self, who="national", there=True, named="campaign_partner", base=os.environ.get("DATA_URL", "http://127.0.0.1:8535")):
        asked, catalogue = [], {"measures": [{"key": k, "label": k.capitalize(), "entity": "totals", "format": "number", "nature": "adds"} for k in ("treated", "records", "target")],
                                "dimensions": [{"key": k, "label": k, "entity": "totals", "type": "text"} for k in ("campaign", "state", "lga")], "entities": []}
        class Fake(Lens):
            def _once(self, url, limit, body):
                path = url.split("/api/")[1].split("?")[0]; asked.append(path)
                if path.startswith("campaign_partner") and not there:
                    raise urllib.error.HTTPError(url, 404, "no such pack", {}, io.BytesIO(b'{"error": "no such pack"}'))
                secret = 4242 if path.startswith("campaign/") else None  # what the ordinary address gives and the partner address keeps back
                if path.endswith("/query"):
                    qs = json.loads(body)["queries"]
                    row = lambda g, v, q: {"group": g, "value": v, "count": 9, "values": {m: v for m in q.get("measures") or []}}
                    return json.dumps({"results": {k: {"ok": True, "describes": "", "data": {"rows": [row("SMC 2026", 9000, q)] if q.get("dimension") == "campaign" else [row("Seen", 5000, q), row("Kept", secret, q)]}} for k, q in qs.items()}}).encode()
                if path.endswith("/pack"):
                    return b'{"yaml": ""}'
                return json.dumps({"pack": named if path == "campaign_partner" else "campaign", "catalogue": catalogue, "boards": []}).encode()
        return Fake(Person(role=who, name=f"{who}-{id(asked)}"), time.monotonic() + 20, base), asked

    def test_only_the_partner_address_is_asked(self):
        for role, audience in (("national", "partner"), ("partner", "internal"), ("state", "partner")):
            l, asked = self.lens("state" if role == "state" else "national"); d = model.build({**self.SPEC, "audience": audience}, role, l, "pdf")
            self.assertEqual({p.split("/")[0] for p in asked}, {"campaign_partner"}); self.assertIn("campaign_partner/query", asked)
            self.assertNotIn("4242", json.dumps(d)); self.assertNotIn("4,242", json.dumps(d))
        l, asked = self.lens(); d = model.build({**self.SPEC, "audience": "internal"}, "national", l, "pdf")
        self.assertEqual({p.split("/")[0] for p in asked}, {"campaign"}); self.assertIn("4242", json.dumps(d))  # so the check above can see it

    def test_answers_are_never_mixed_up(self):
        l, asked = self.lens(); q = {"kind": "breakdown", "dimension": "lga", "measure": "treated"}
        at = lambda: {r["group"]: r["value"] for r in l._ask(q, NOW)["data"]["rows"]}
        self.assertEqual(at()["Kept"], 4242); l.for_partners(); self.assertIsNone(at()["Kept"]); self.assertEqual(asked, ["campaign/query", "campaign_partner/query"])  # same person, same question

    def test_refused_when_nobody_answers_as_a_partner(self):
        from exporter.lens import Denied, Unavailable
        for kw, what in (({"there": False}, Denied), ({"named": "campaign"}, Unavailable), ({"base": "http://127.0.0.1:9907"}, Denied)):
            l, asked = self.lens(**kw)
            with self.assertRaises(what):
                model.build(self.SPEC, "national", l, "pdf")
            self.assertFalse([p for p in asked if p.split("/")[0] == "campaign"], kw)
        l, asked = self.lens(); given = copy.deepcopy(self.SPEC); given["sections"][0]["query"]["_given"] = "a"
        with self.assertRaises(Denied):
            model.build(given, "national", l, "pdf")
        self.assertEqual(asked, [])


class PartnerAddress(unittest.TestCase):
    """A partner version takes every number from the data service's partner address, whoever makes it. Beside one number from the ordinary address
    a left-out one could be worked out (Kraitte, SMC 2026: treated minus share times target was one facility)."""
    C = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]
    SPEC = {"title": "Districts", "campaign": "SMC 2026", "filters": C, "sections": [
        {"id": "a", "title": "By district", "show": "table", "query": {"kind": "breakdown", "dimension": "lga", "measure": "target_achievement", "measures": ["target", "treated", "records"], "limit": 100}},
        {"id": "b", "title": "All", "show": "kpi", "query": {"kind": "value", "measure": "treated"}}]}

    def made(self, who, audience="partner", role=None):
        paths = []
        class Seen(Lens):
            def _once(self, url, limit, body):
                paths.append(url.split("/api/")[1].split("?")[0].split("/")[0]); return super()._once(url, limit, body)
        return model.build({**self.SPEC, "audience": audience}, role or who, Seen(who, time.monotonic() + 60), "pdf"), set(paths)

    def rows(self, doc):
        return {r[0]: dict(zip([c["key"] for c in s["columns"]], r)) for s in doc["sections"] if s["title"] == "By district" for r in s["rows"]}

    def test_every_number_comes_from_the_partner_address(self):
        for who in ("national", "state"):
            inside, paths = self.made(who, "internal"); self.assertEqual(paths, {"campaign"})  # first, so that its answers are there to be mixed up
            for kw in ({}, {"audience": "internal", "role": "partner"}):
                doc, paths = self.made(who, **kw); self.assertEqual(paths, {"campaign_partner"}); self.assertEqual(doc["audience"], "partner")
            self.assertEqual(self.made(who, "internal")[0]["sections"][0]["rows"], inside["sections"][0]["rows"])
        self.assertEqual(self.made("partner")[1], {"campaign"})  # there a partner gets the same, for the own state

    def test_the_known_gap_is_closed(self):
        got, inside = self.rows(self.made("national")[0]), self.rows(self.made("national", "internal")[0])
        self.assertIsInstance(inside["Kraitte"]["treated_in_coverage"], int); self.assertNotIsInstance(got["Kraitte"]["treated"], (int, float)); self.assertNotIsInstance(got["Kraitte"]["records"], (int, float))
        self.assertGreater(sum(isinstance(r["treated"], int) for r in got.values()), 2)

    def test_same_as_the_partners_own(self):
        got = self.rows(self.made("national")[0])
        for p in ("partner", "partner-2"):
            own = {r[0]: r for s in model.build({**self.SPEC, "audience": "partner"}, "partner", Lens(Person(role="partner", name=p), time.monotonic() + 60), "pdf")["sections"] if s["title"] == "By district" for r in s["rows"]}
            self.assertTrue(own); self.assertEqual(own, {k: list(got[k].values()) for k in own})

    def test_only_those_who_may_share_with_partners(self):
        from exporter.lens import Denied
        for who in ("district", "supervisor", "analyst"):
            with self.assertRaises(Denied) as e:
                self.made(who)
            self.assertEqual((e.exception.status, str(e.exception)), (403, policy.NOT_FOR_YOU))


class PartnersOwnShare(unittest.TestCase):
    """A partner signs in and is given a share, but not the count on top of it. It may be shown only where nothing kept back can be worked out."""
    F = [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]

    def run_(self, rows, shown=("target", "treated")):
        cfg = policy.config(); defs = {k: {"key": k, "agg": "sum"} for k in ("treated", "target")}
        defs["target_achievement"] = {"key": "target_achievement", "format": "percent", "derived": "treated_in_coverage / target"}
        r = small.Rules(defs, cfg); q = {"kind": "breakdown", "dimension": "lga", "measure": "target_achievement", "measures": ["target"], "filters": self.F}
        self.assertEqual(r.helpers(q), ["treated"])
        cols = [{"key": "lga", "kind": "dim"}, *({"key": k, "kind": "measure", "helper": k not in ("target_achievement", *shown)} for k in ("target_achievement", "target", "treated"))]
        sec = {"id": "a", "query": {**q, "measures": ["target", "treated"]}, "columns": cols, "rows": [list(x) for x in rows]}
        small.protect([sec], r, NOW); return {x[0]: x[1] for x in sec["rows"]}

    def test_the_rule(self):
        for shown in (("target", "treated"), ("target",), ()):
            got = self.run_([["Same", .5, 1000, 500], ["One place without a target", .5, 1000, 523], ["One person more", .5, 1000, 501], ["Few treated", .05, 100, 5], ["Few aimed at", 1.0, 8, 8], ["Target kept back", .5, None, 500],
                             ["Count kept back too", .5, 1000, None], ["Kept back, few treated", .05, 100, None], ["Kept back, few aimed at", 1.0, 8, None], ["Share kept back", None, 1000, 500], ["Also the same", .75, 2000, 1500]], shown)
            self.assertEqual(got, {"Same": .5, "Also the same": .75, "Count kept back too": .5, "Share kept back": None, **dict.fromkeys(("One place without a target", "One person more", "Few treated", "Few aimed at", "Target kept back", "Kept back, few treated", "Kept back, few aimed at"), small.FEW)}, shown)

    def test_the_share_is_the_data_services_own(self):
        lens = Lens("partner", time.monotonic() + 90)
        for d in ("lga", None):
            q = {"kind": "breakdown", "dimension": d, "measure": "target_achievement", "limit": 50, "filters": self.F} if d else {"kind": "value", "measure": "target_achievement", "filters": self.F}
            want = {r["group"] if d else 0: (r["value"], r["values"]) for r in lens.ask({**q, "measures": ["target", "treated"]}, NOW)["data"]["rows"]}
            doc = model.build({"title": "t", "campaign": "SMC 2026", "audience": "partner", "filters": self.F, "sections": [{"id": "a", "title": "a", "show": "table" if d else "kpi", "query": q}]}, "partner", Lens("partner", time.monotonic() + 90), "xlsx")
            s = doc["sections"][0]; i = [c["key"] for c in s["columns"]].index("target_achievement"); self.assertNotIn("treated", [c["key"] for c in s["columns"]])
            for r in s["rows"]:
                v, m = want[r[0] if d else 0]; same = v is not None and m["target"] is not None and m["target"] >= 10 and (v * m["target"] >= 10 if m["treated"] is None else abs(v * m["target"] - m["treated"]) < .01 and m["treated"] >= 10)
                # The data service's own share, stored as it is printed (tests/test_stored.py); which ones are kept back is decided on the exact one.
                self.assertEqual(r[i], round(float(f"{v * 100:.1f}") / 100, 4) if same else r[i] if v is None else small.FEW, r)
            self.assertTrue(any(isinstance(r[i], float) for r in s["rows"]))


class CodeNames(unittest.TestCase):
    def test_codes_read_as_in_the_app(self):
        from exporter.fmt import label_value
        for code, name in (("FEVER", "Fever"), ("SICK", "Sick child"), ("MALNOURISHED", "Malnourished"), ("VOMITING", "Vomiting"), ("DIARRHOEA", "Diarrhoea"), ("DROWSINESS", "Drowsiness"),
                           ("SKIN_RASH", "Skin rash"), ("SIDE_EFFECT", "Side effect"), ("NG_ST_LGA1", "NG_ST_LGA1"), ("LLIN", "LLIN"), ("Belepim", "Belepim"), ("", "(not recorded)")):
            self.assertEqual(label_value(code), name)


def broken_numbers(b):
    """Numbers of a PDF that go on in the next line of the same table cell: (page, first part, second part). Read from where the words stand on the page."""
    out, figure = [], re.compile(r"[-+\u2212]?[\d.,%]*\d[\d.,%]*")
    for n, page in enumerate(pypdfium2.PdfDocument(b), 1):
        t = page.get_textpage(); boxes = [t.get_rect(i) for i in range(t.count_rects())]
        words = [(x, w) for x in boxes for w in [t.get_text_bounded(*x).strip()] if figure.fullmatch(w)]
        for (l, lo, r, hi), a in words:
            for (l2, lo2, r2, hi2), z in words:
                # The same edge, right under each other. Numbers on neighbouring map pins are short and stand anywhere.
                if 0 <= lo - hi2 < 5 and min(abs(r - r2), abs(l - l2)) < 1.5 and len(a + z) > 3:
                    out.append((n, a, z))
    return out


class WholeNumbers(unittest.TestCase):
    """A number never breaks across two lines, in no table: the columns are as wide as their longest number, the bold total included."""
    # Made up: the widths of the table "Results by district" of the end-of-campaign review, whose total broke into "149,04" and "0".
    LABELS = ("Target achievement", "Target", "Visit records", "Treated", "Treated where there is no target", "Target in places with no records", "Not treated", "SPAQ 1 treatments", "SPAQ 2 treatments", "Absent", "Refused", "Ineligible")

    def section(self, tens, columns=12, rows=10):
        cols = [{"key": "district", "label": "District", "kind": "dim"}, {"key": "status", "label": "Status", "kind": "dim", "status": True}]
        for i in range(columns):
            pct = i == 0
            cols.append({"key": f"m{i}", "label": self.LABELS[i % 12], "kind": "measure", "format": "percent" if pct else "number", "nature": "ratio" if pct else "adds"})
        body = [[f"Place {r}", "Moderate"] + [0.8888 if i == 0 else 14904 * 10 ** tens + r for i in range(columns)] for r in range(rows)]
        return {"id": "a", "title": "Results", "show": "table", "status": "ok", "columns": cols, "rows": body, "query": {"kind": "breakdown", "limit": 200}, "band": {"col": 1, "words": ["Moderate"]}}

    def figures(self, sec):
        from exporter.model import totals
        t = totals(sec); self.assertTrue(t)
        return {fmt.cell(v, c) for r in [*sec["rows"], t] for v, c in zip(r, sec["columns"]) if c["kind"] == "measure" and v is not None}

    def test_pdf(self):
        import io
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.platypus import SimpleDocTemplate
        from exporter import charts, pdf
        charts.fonts()
        for tens, columns, side in ((0, 12, A4), (0, 12, landscape(A4)), (1, 12, landscape(A4)), (3, 12, landscape(A4)), (4, 24, landscape(A4)), (5, 4, A4)):
            sec, b = self.section(tens, columns), io.BytesIO(); w = side[0] - 2 * pdf.M
            made = pdf.tables(sec, w, pdf.styles()) if hasattr(pdf, "tables") else [pdf.table(sec, w, pdf.styles())]
            SimpleDocTemplate(b, pagesize=side, leftMargin=pdf.M - 6, rightMargin=pdf.M - 6).build(made)
            with self.subTest(tens=tens, columns=columns, width=round(w)):
                self.assertEqual(broken_numbers(b.getvalue()), [])
                words = set(pdf_text(b.getvalue()).split())
                self.assertEqual(self.figures(sec) - words, set())
                for t in made:
                    if hasattr(t, "_argW"):
                        self.assertLessEqual(sum(t._argW), w + .01)

    def test_word(self):
        """Every cell of the Word table is wide enough for its number, in Calibri or the wider Roboto."""
        from docx import Document
        from docx.shared import Cm
        from exporter import charts, docx_out
        charts.fonts()
        for tens, columns, cm in ((0, 12, 17.4), (0, 12, 26.1), (3, 12, 26.1), (4, 24, 26.1), (5, 4, 17.4)):
            sec, d = self.section(tens, columns), Document(); docx_out.styles(d); getattr(docx_out, "grids", docx_out.grid)(d, sec, Cm(cm))
            seen, bad = set(), set()
            for t in d.tables:
                self.assertLessEqual(sum(c.width for c in t.rows[0].cells), Cm(cm) + 12700)
                for r in t.rows:
                    for c in r.cells:
                        for x in c.paragraphs[0].runs:
                            seen.add(x.text)
                            if re.search(r"\d", x.text) and not re.search("[A-Za-z]", x.text) and charts.width(x.text, "NSB" if x.bold else "NS", x.font.size.pt) > c.width.pt - 8:
                                bad.add(x.text)
            with self.subTest(tens=tens, columns=columns, cm=cm):
                self.assertEqual(bad, set()); self.assertEqual(self.figures(sec) - seen, set())

    def test_the_writers_word_tables(self):
        """Finished documents too, where a French number has spaces in it. A long number far down the table counts as well."""
        from docx import Document
        from docx.shared import Cm
        from exporter import charts, finished_out
        charts.fonts()
        for number in ("149,040", "1 490 400", "1\u202f490\u202f400,5\u00a0%"):
            cell = lambda x: {"text": x, "status": None}
            rows = [[cell("Nom assez long du district")] + [cell("12")] * 9 for _ in range(320)]; rows[310] = [cell("Total")] + [cell(number)] * 9
            d = Document(); finished_out.styles(d)
            finished_out.table(d, {"title": "T", "note": "", "columns": [{"label": f"Colonne {i}", "align": "right" if i else "left"} for i in range(10)], "rows": rows}, int(Cm(17.4)))
            t = d.tables[0]; c = t.rows[311].cells[5]; x = c.paragraphs[0].runs[0]
            with self.subTest(number=number):
                self.assertEqual(x.text, number); self.assertLessEqual(charts.width(number, "NS", x.font.size.pt), c.width.pt - 8)
                self.assertLessEqual(sum(c.width for c in t.rows[0].cells), Cm(17.4) + 127000)

    def test_powerpoint(self):
        import io
        from pptx import Presentation
        from exporter import charts
        r = next(x for x in policy.catalogue()["reports"] if x["key"] == "campaign-review")
        spec = {"title": r["title"], "campaign": "SMC 2026", "sections": [{**s, "id": f"s{i}"} for i, s in enumerate(r["sections"]) if "SMC" in (s.get("campaignTypes") or ["SMC"])], "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]}
        charts.fonts(); n = 0
        for sl in Presentation(io.BytesIO(render(spec, "pptx"))).slides:
            for sh in sl.shapes:
                if sh.has_table:
                    for r_ in sh.table.rows:
                        for j, c in enumerate(r_.cells):
                            x = c.text_frame.paragraphs[0].runs[0]
                            if re.search(r"\d", x.text) and not re.search("[A-Za-z]", x.text):
                                n += 1; self.assertLessEqual(charts.width(x.text, "NS", x.font.size.pt), sh.table.columns[j].width.pt - 14.4, x.text)
        self.assertGreater(n, 10)

    def test_the_end_of_campaign_review(self):
        """The report it was seen in, as the service draws it."""
        r = next(x for x in policy.catalogue()["reports"] if x["key"] == "campaign-review")
        secs = [{**s, "id": f"s{i}"} for i, s in enumerate(r["sections"]) if "SMC" in (s.get("campaignTypes") or ["SMC"])]
        spec = {"title": r["title"], "campaign": "SMC 2026", "sections": secs, "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}]}
        for role in ("national", "state", "district"):
            with self.subTest(role=role):
                b = render(spec, "pdf", role)
                self.assertEqual(broken_numbers(b), [])
        self.assertIn("149,040", pdf_text(render(spec, "pdf")))

    def test_the_check_sees_a_broken_number(self):
        import io
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Table
        from exporter import charts
        charts.fonts(); st = ParagraphStyle("x", fontName="NS", fontSize=8, leading=10, alignment=2)
        for w, want in ((38, 1), (60, 0)):
            b = io.BytesIO(); SimpleDocTemplate(b).build([Table([[Paragraph("149,040", st)], [Paragraph("139,152", st)]][:1], colWidths=[w])])
            self.assertEqual(len(broken_numbers(b.getvalue())), want, w)


class FromADashboard(unittest.TestCase):
    """Reports made from a dashboard read as on the reading page: tab names as headings, no zero rows for days out of stock, dates in words."""
    TAB = "The parts below are from this tab of the dashboard."

    def spec(self, **more):
        stock = lambda *rows: {"columns": [{"key": "facility", "label": "Health facility", "kind": "dimension"}, {"key": "stock_out_days", "label": "Days out of stock", "kind": "measure", "format": "number"}], "rows": [list(r) for r in rows], "from": "superset", "asOf": "2026-09-01T08:00:00Z", "measures": {}}
        part = lambda i, title, **k: {"id": i, "origin": i, "title": title, "show": "text", "query": {}, "internalOnly": False, **k}
        return {"title": "Weekly review", "campaign": "SMC 2026", "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}], "sections": [
            part("tab_1", "Overview", text=self.TAB),
            {"id": "k", "title": "Treated", "show": "kpi", "query": {"kind": "value", "measure": "treated"}, "internalOnly": False},
            part("tab_2", "Empty tab", text=self.TAB),
            part("tab_3", "Stock", text="The parts below are under this heading on the dashboard."),
            part("c1", "Where to look", text="They are not ranked: see “Health facilities”."),
            part("c2", "Health facilities by days out of stock", show="table", data=stock(("CDD-A", 4), ("CDD-B", 0), ("CDD-C", 0), ("CDD-D", None), ("CDD-E", 11))),
            part("c3", "Stores by days out of stock", show="bar", data=stock(("CDD-F", 0), ("CDD-G", 0))),
            part("drafted_conclusion", "Conclusion", note="Drafted by fixed rules from the figures above. Check it and make it yours.", text="• Target achievement: 85.2%.\n• Target achievement fell from 87.2% on 2026-07-02 to 73.0% on 2026-08-31.\n• Target achievement by cycle: from 80.7% in Cycle 3 to 88.1% in Cycle 1.\n• Seen on 2026-07-02 in Kelodor."),
            part("tab_4", "Last tab", text=self.TAB)], **more}

    def words(self, fmt_, spec=None, role="national"):
        import io, zipfile
        b = render(spec or self.spec(), fmt_, role)
        if fmt_ == "pdf":
            return pdf_text(b)
        z = zipfile.ZipFile(io.BytesIO(b))
        keep = r"(word/document|ppt/(slides|charts)/[^/]+|xl/sharedStrings|.*\.ya?ml|.*\.csv)(\.xml)?"
        return re.sub(r"\s+", " ", " ".join(re.sub(r"<[^>]+>", " ", z.read(n).decode("utf-8", "replace")) for n in z.namelist() if re.fullmatch(keep, n)))

    def test_as_on_the_page(self):
        for f in ("pdf", "docx", "pptx", "xlsx", "superset"):
            t = self.words(f)
            with self.subTest(format=f):
                for gone in ("from this tab", "under this heading", "Empty tab", "Last tab", "not ranked", "Where to look", "CDD-B", "CDD-F", "Drafted by fixed rules"):
                    self.assertNotIn(gone, t)
                for there in ("CDD-A", "CDD-D", "CDD-E", "The other 2 shown on the dashboard had no such day: they never ran out", "None of the 2 shown on the dashboard ever ran out", "from 87.2% on 2 July 2026 to 73.0% on 31 August 2026", "by cycle: highest 88.1% in cycle 1, lowest 80.7% in cycle 3", "Seen on 2026-07-02 in Kelodor"):
                    self.assertIn(there, t)
                if f != "xlsx":  # there the parts are sheets
                    self.assertIn("Overview", t); self.assertIn("Stock", t)

    def test_a_list_is_a_list(self):
        import io
        from docx import Document
        ps = [(p.style.name, p.text) for p in Document(io.BytesIO(render(self.spec(), "docx"))).paragraphs]
        self.assertEqual(sum(s == "List Bullet" for s, _ in ps), 4); self.assertFalse([t for _, t in ps if t.startswith("•")])
        self.assertEqual([t for s, t in ps if s == "Report Tab"], ["Overview", "Stock"])

    def test_partner_version(self):
        """Figures from outside stay out, words need their mark, and a heading with nothing under it goes."""
        spec = self.spec(audience="partner")
        for s in spec["sections"]:
            if s.get("data") or s["id"] == "drafted_conclusion":  # as drafts are saved
                s["internalOnly"] = True
        for f in ("pdf", "docx"):
            t = self.words(f, spec, "partner")
            for gone in ("from this tab", "under this heading", "Empty tab", "Last tab", "CDD-", "Stock"):
                self.assertNotIn(gone, t.replace("Targets and stock", ""))

    def test_the_line(self):
        from exporter import dashboard
        cols = [{"key": "f", "kind": "dimension"}, {"key": "stock_out_days", "kind": "measure"}]
        for rows, want in (([["a", 1], ["b", 0]], (1, "The other one shown on the dashboard had no such day: it never ran out.")), ([["a", 1], ["b", None]], (2, "")), ([["a", 0]] * 10, (0, "None of the 10 shown on the dashboard ever ran out.")), ([["a", 2]] + [["b", 0]] * 9, (1, "The other 9 shown on the dashboard had no such day: they never ran out."))):
            left, line = dashboard.never_out(cols, rows); self.assertEqual((len(left), line), want)
        self.assertEqual(dashboard.never_out([*cols, {"key": "x", "kind": "measure"}], [["a", 0, 1]])[1], ""); self.assertEqual(dashboard.never_out([cols[0], {"key": "refused", "kind": "measure"}], [["a", 0]])[1], "")

    def test_same_words_as_the_page(self):
        """The page's own rules, run on the same parts, give the same parts."""
        import shutil, subprocess
        from exporter import dashboard
        ts = Path(os.environ.get("PAGE_RULES", policy.PROJECT / "ui/app/src/superset/plain.ts"))
        if not shutil.which("node") or not ts.exists():
            self.skipTest("no page code here")
        parts = self.spec()["sections"] + [{"id": "x", "title": "Ten lowest LGAs", "show": "bar", "origin": "c9", "query": {"kind": "breakdown", "dimension": "cycle", "measure": "treated"}}, {"id": "y", "title": "LGA (red)", "show": "text", "origin": "c8", "text": "Low (red) is under 70%. High (green) is 95% and over.", "query": {}},
                                           {"id": "z", "title": "LGAs", "show": "text", "text": "Low (red)", "query": {}}, {"id": "v", "title": "LGA list", "show": "table", "origin": "c7", "query": {"kind": "breakdown", "dimension": "lga", "measure": "treated"}}]
        js = f"import {{ plain, onlyThere, isHeading }} from {json.dumps(str(ts))}; const p = JSON.parse(process.argv[1]); console.log(JSON.stringify([p.filter((s) => !onlyThere(s)).map(plain), p.map(isHeading)]));"
        r = subprocess.run(["node", "--input-type=module", "-e", js, json.dumps(parts)], capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr[-400:]); page, heads = json.loads(r.stdout)
        self.assertEqual(dashboard.sections(parts), page); self.assertEqual([dashboard.is_heading(s) for s in parts], heads)


if __name__ == "__main__":
    unittest.main()

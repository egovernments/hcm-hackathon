"""The page and the PDF of every report, for every kind of reader: both come from one document, so the page may hold no figure the PDF doesn't have, and the PDF
no part the page lacks. That counts for the lengths of bars too: they say no more than the words beside them. Asks a data service: EXPORT_LENS and, for partners, EXPORT_MADE_UP_DATA."""
import json
import re
import time
import unittest

from exporter import layout, model, policy
from exporter.formats import renderer
from exporter.lens import Lens, Person
from tests.test_export import pdf_text

NOW = "2026-09-01T00:00:00Z"
CAMPAIGNS = {"SMC": "SMC 2026", "ITN": "Bed nets 2026"}
NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?%?")


def reports(who):
    partner = who.startswith("partner")
    for r in policy.catalogue()["reports"]:
        for kind, camp in CAMPAIGNS.items():
            secs = [{**s, "id": f"s{i}"} for i, s in enumerate(r["sections"]) if kind in (s.get("campaignTypes") or [kind])]
            if secs:
                yield f"{r['key']}, {camp}, {who}", {"title": r["title"], "basedOn": r["key"], "campaign": camp, "audience": "partner" if partner else "internal", "filters": [{"dimension": "campaign", "op": "eq", "value": camp}], "sections": secs}


def words(x, key=""):
    """Every text a reader of the page can find in its answer. `sizes` and `n` are drawing, checked apart."""
    if isinstance(x, dict):
        for k, v in x.items():
            if k == "names" and x.get("kind") in ("line", "columns"): v = v[:1] + v[-1:]  # an axis of days: paper names some of them
            if k not in ("sizes", "id", "bands"): yield from words(v, k)
    elif isinstance(x, list):
        for v in x: yield from words(v, key)
    elif isinstance(x, str): yield x
    elif isinstance(x, (int, float)) and not isinstance(x, bool) and key not in ("n", "column"): yield str(x)


def amount(t):
    m = NUMBER.fullmatch(t.replace("−", "").strip())
    return float(m[0].replace(",", "").rstrip("%")) if m else None


class OnePage:
    who = ""

    def test_page_and_pdf_say_the_same(self):
        seen = 0
        for name, spec in reports(self.who):
            with self.subTest(name):
                doc = model.build(spec, self.who.split("-")[0], Lens(Person(role=self.who.split("-")[0], name=self.who), time.monotonic() + 90), "pdf", NOW)
                page = json.loads(json.dumps(layout.page(doc)))
                raw = pdf_text(renderer("pdf")(doc)[0]); pdf, flat = set(NUMBER.findall(raw)), re.sub(r"\s+", "", raw)
                extra = {n: t for t in words(page) for n in NUMBER.findall(t) if n not in pdf and n not in flat}
                self.assertEqual(extra, {}, "figures only the page has")
                parts = [b for b in page["blocks"] if b["type"] == "part"]; at = [flat.find(re.sub(r"\s+", "", f"{b['n']}.  {b['title']}")) for b in parts]
                self.assertNotIn(-1, at, "a part the PDF doesn't have")
                self.assertEqual(sum(len(b["tiles"]) for b in page["blocks"] if b["type"] == "tiles") + len(parts) + sum(b["type"] == "tab" for b in page["blocks"]), len(doc["sections"]))
                for b in parts:
                    self.lengths(b)
                    seen += bool(b["table"])
        self.assertGreater(seen, 5)

    def lengths(self, b):
        """A bar without a figure in words has no length, and the lengths of the others follow from the words."""
        for s in (b["chart"] or {}).get("series", []):
            pairs = [(amount(w), size) for w, size in zip(s["words"], s["sizes"]) if w is not None]
            self.assertFalse([w for (a, size), w in zip(pairs, [w for w in s["words"] if w is not None]) if a is None and size is not None], b["title"])
            known = [(a, abs(size)) for a, size in pairs if a and size]
            if known:
                top = max(known); step = 1 if any("." not in w for w in s["words"] if w) else .1
                for a, size in known:
                    self.assertAlmostEqual(size, top[1] * a / top[0], delta=.0011 + step / top[0], msg=b["title"])


for _who in ("national", "state", "district", "partner", "partner-2"):
    _name = "Page" + "".join(x.capitalize() for x in _who.split("-"))
    globals()[_name] = type(_name, (OnePage, unittest.TestCase), {"who": _who, "__doc__": f"As {_who}."})


if __name__ == "__main__":
    unittest.main()

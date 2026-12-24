"""Where numbers come from. Two sources with one method, `ask`: the live data service, and small made-up sets for tests."""
import json, os, re, time, urllib.error, urllib.request
from datetime import date
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .person import demo

PROJECT = Path(__file__).resolve().parents[3]
CATALOGUE = Path(os.environ.get("WRITER_CATALOGUE", PROJECT / "app/catalogue/catalogue.json"))
LENS = os.environ.get("WRITER_LENS", os.environ.get("DATA_URL", "http://127.0.0.1:8535"))

# What the reporting pack says about each measure, made by app/catalogue/definitions.mjs. No formula and no rounding is written down here.
DEFINITIONS = json.loads(Path(os.environ.get("WRITER_DEFINITIONS", PROJECT / "app/catalogue/definitions.json")).read_text())
# Shares the checker divides again and compares. That is a check: every figure shown is the data service's own.
DIVIDED_AGAIN = ("target_achievement", "population_coverage", "treatment_coverage", "net_coverage", "household_coverage", "people_coverage",
                 "sync_rate", "record_issue_rate", "duplicate_rate", "full_course_rate")


def halves(formula):
    """The top and the bottom of a share. Factors such as "* (records / records)" only leave it empty where nobody has reported."""
    m = re.fullmatch(r"\(?(\w+) / (\w+)\)?", re.sub(r" \* \((\w+) / \1\)", "", formula))
    if not m:
        raise ValueError(f"not one number divided by another: {formula}")
    return m[1], m[2]


RATIOS = {k: halves(DEFINITIONS["measures"][k]["formula"]) for k in DIVIDED_AGAIN}
RATIOS |= {"missed_rate": ("households_missed", "households_enrolled"),            # in the pack an average over households: the same number
           "dropoff_1_to_3": ("children_lost_1_to_3", "children_cycle_1")}           # the pack divides children_not_again_1_3, which has no name in the catalogue
PARTNER = {"treated_in_coverage": "cov_treated", "nets_in_coverage": "cov_nets"}      # the partner rules call the top of a coverage something else
WAS = {v: k for k, v in PARTNER.items()}
NOT_FOR_PARTNERS = {"households_in_coverage", "people_in_coverage", "records_in_coverage"}
SAME = {"itn_households_visited": "households_visited", **WAS}   # two names for one number
WHOLE = {"treated_in_coverage": "treated", "nets_in_coverage": "nets_distributed", "households_in_coverage": "itn_households_visited", "people_in_coverage": "people_covered", "records_in_coverage": "records"}
GOAL = {top: goal for top, goal in RATIOS.values() if top.endswith("_in_coverage")}


class Unavailable(Exception):
    """The data service did not answer."""


class Withheld(Unavailable):
    """It answered, and this partner may not have the figures. That is not the same as no records, and trying again doesn't help."""
    def __init__(self):
        super().__init__("There are no figures this partner may see for this choice. Choose another campaign or another time.")


_catalogue = {}


def catalogue():
    m = CATALOGUE.stat().st_mtime
    if _catalogue.get("m") != m:
        _catalogue.update(m=m, d=json.loads(CATALOGUE.read_text()))
    return _catalogue["d"]


def periods(campaign):
    """Each cycle of a campaign with its first and last day, from the catalogue's own list."""
    return [p for p in catalogue().get("periods", []) if p["campaign"] == campaign]


def settle(b, cycles=None, whole_only=False):
    """What a range of dates means here, by the catalogue's date rules (app/catalogue/ranges.mjs). Changes the brief and returns it.
    The whole campaign: no limit. Exactly one cycle: that cycle. One day: that day. Anything else stays a range, cut to days of the campaign.
    `whole_only`: this reader's figures are known for whole cycles. Dates inside one cycle are that cycle, all others the whole campaign."""
    ps = sorted(periods(b.campaign) if cycles is None else cycles, key=lambda p: p["from"])
    if whole_only and b.day:
        if len(ps) > 1 and not b.cycle:
            raise ValueError("Partner figures are known for whole cycles only. Choose a cycle.")
        b.day = None
    if not b.dates:
        return b
    if not ps:
        raise ValueError("The days of this campaign are not known, so choose a cycle instead.")
    (a, z), many = b.dates, len(ps) > 1
    hit = [p for p in ps if p["from"] <= z and p["to"] >= a]
    if not hit:
        raise ValueError("The campaign had no working days in those dates. Choose other days.")
    a, z = max(a, hit[0]["from"]), min(z, hit[-1]["to"])
    b.cycle = b.day = b.dates = None
    if (a, z) == (ps[0]["from"], ps[-1]["to"]):
        return b
    last = hit[-1]
    if many and len(hit) == 1:
        b.cycle = last["cycle"]
    if whole_only or many and (a, z) == (last["from"], last["to"]):
        return b
    if a == z:
        b.day = f"Day {(date.fromisoformat(a) - date.fromisoformat(last['from'])).days + 1:02d}"
    else:
        b.dates = [a, z]
    return b


def approved():
    """Measures the catalogue lists and that run today. Nothing else may be asked for."""
    return {m["key"]: m for m in catalogue()["measures"] if m.get("availability") == "now"}


class LensSource:
    """The data service with the access rules on. Every question is asked as one person, and the service decides what they get.
    Without an answer there is no document: the open copy on 8510 is never asked instead."""
    name = "live"

    def __init__(self, person="national", now="2026-09-01T00:00:00Z", base=None, deadline=60):
        self.person = demo(person) if isinstance(person, str) else person
        self.now, self.base, self.deadline = now, base or LENS, deadline
        self.limits = self.person.limits
        rehearsal = os.environ.get("WRITER_REHEARSAL_LENS") if not os.environ.get("WRITER_MODEL") else None       # another copy of the made-up data; never believed where a model could be sent its figures
        made_up = {"8510", "8535", os.environ.get("WRITER_MADE_UP_PORT", "8535")}
        if self.base != rehearsal and (not (at := re.fullmatch(r"http://127\.0\.0\.1:(\d+)/?", self.base)) or at[1] not in made_up):
            raise Unavailable("this writer works with the made-up campaign data only")

    def headers(self):
        """X-App says which program asks, for the count and the audit page. It opens nothing: who is asking says the token."""
        p = self.person
        return {"Content-Type": "application/json", "User-Agent": "hack-writer", "X-App": "writer", **({"Authorization": f"Bearer {p.token}"} if p.token else {"X-Demo-Role": p.role, "X-Demo-Person": p.username})}

    def may_ask(self):
        """(measures, ways to split) this person has. Partners have fewer."""
        c = self.call("/api/campaign", None, time.monotonic() + self.deadline)["catalogue"]
        return {m["key"] for m in c["measures"]}, {d["key"] for d in c["dimensions"]}

    def call(self, path, body, end):
        wait = 0.3
        while True:
            try:
                with urllib.request.urlopen(urllib.request.Request(self.base + path, body, self.headers()), timeout=max(1, end - time.monotonic())) as r:
                    return json.loads(r.read(25_000_000))
            except urllib.error.HTTPError as e:
                if e.code in (429, 503) and time.monotonic() + wait < end:
                    time.sleep(wait)                    # the rules have just changed, or it is busy: wait for the same service
                    wait = min(wait * 1.7, 4)
                    continue
                if e.code in (401, 403):
                    raise Unavailable("the data service does not let this person see these figures") from e
                raise Unavailable(f"the data service answered {e.code}") from e
            except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
                raise Unavailable(f"the data service did not answer ({type(e).__name__})") from e

    def ask(self, queries):
        keys, end, out = list(queries), time.monotonic() + self.deadline, {}
        parts = [{k: queries[k] for k in keys[i::4]} for i in range(4) if keys[i::4]]
        with ThreadPoolExecutor(4) as pool:
            for got in pool.map(lambda p: self.post(p, end), parts):
                out.update(got)
        return out

    def post(self, part, end):
        if not part:
            return {}
        try:
            return self.call("/api/campaign/query", json.dumps({"now": self.now, "queries": part}).encode(), end)["results"]
        except KeyError as e:
            raise Unavailable("the data service gave an answer nobody can read") from e


class FixtureSource:
    """Made-up rows with the same answers as the data service, for the evaluation set. Counts add up; percentages are divided.
    `override` replaces single answers, to plant data that contradicts itself."""
    name = "fixture"

    def __init__(self, rows, override=None, limits=None):
        self.rows, self.override, self.limits = rows, override or {}, limits or {}
        days = {}
        for r in rows:
            r.get("date") and days.setdefault(r.get("cycle"), []).append(r["date"][:10])
        self.cycles = [{"cycle": c or "Single round", "from": min(d), "to": max(d)} for c, d in days.items()]
        self.aimed = {(g, r.get("facility"), r.get("cycle")) for r in rows for g in set(GOAL.values()) if r.get(g)}
        self.heard = {(r.get("community"), r.get("facility"), r.get("cycle")) for r in rows if r.get("records")}

    def may_ask(self):
        return None, None

    def value(self, rows, m):
        if m in RATIOS:
            a, b = (self.value(rows, x) for x in RATIOS[m])
            return a / b if a is not None and b else None
        m = WAS.get(m, m)
        if m in WHOLE:
            rows, m = [r for r in rows if (GOAL[m], r.get("facility"), r.get("cycle")) in self.aimed], WHOLE[m]
        elif m in ("treated_without_target", "nets_without_target"):
            g, m = ("target", "treated") if m[0] == "t" else ("target_nets", "nets_distributed")
            rows = [r for r in rows if (g, r.get("facility"), r.get("cycle")) not in self.aimed]
        elif m in ("target_without_records", "target_nets_without_records"):
            rows, m = [r for r in rows if (r.get("community"), r.get("facility"), r.get("cycle")) not in self.heard], m[: -len("_without_records")]
        v = [r[SAME.get(m, m)] for r in rows if r.get(SAME.get(m, m)) is not None]
        return float(sum(v)) if v else None

    def ask(self, queries):
        out = {}
        for k, q in queries.items():
            rows = [r for r in self.rows if all(self.keep(r, f) for f in q.get("filters", []))]
            if (t := q.get("time")):
                rows = [r for r in rows if t["from"][:10] <= r.get("date", "") < t["to"][:10]]
            ms = [q["measure"], *q.get("measures", [])] if "measure" in q else []
            if q["kind"] == "value":
                got = [self.row(q["measure"], None, rows, ms)]
            elif q["kind"] in ("breakdown", "series"):
                dim, by = q.get("dimension", "date"), q.get("by")
                rows = [r for r in rows if dim in r]
                groups = {}
                for r in rows:
                    groups.setdefault((r.get(dim), r.get(by) if by else None), []).append(r)
                got = [self.row(g, s, rs, ms) for (g, s), rs in groups.items()]
                got = [g for g in got if any(v is not None for v in (g["value"], *g["values"].values()))]
                got.sort(key=lambda r: str(r["group"]))
                got = got[: q.get("limit", 500)]
            else:
                out[k] = {"ok": False, "kind": "refused", "error": "not in the test data"}
                continue
            for r in got:
                for (qk, g, m), v in self.override.items():
                    if qk == k and g == r["group"]:
                        if m == q.get("measure"):
                            r["value"] = v
                        r["values"][m] = v
            out[k] = {"ok": True, "data": {"rows": got}, "describes": "test data"}
        return out

    @staticmethod
    def keep(r, f):
        v, w = r.get(f["dimension"]), f["value"]
        return {"eq": lambda: v == w, "in": lambda: v in w, "neq": lambda: v != w, "lte": lambda: v is not None and v <= w}[f["op"]]()

    def row(self, g, s, rows, ms):
        r = {"group": g, "value": self.value(rows, ms[0]), "count": len(rows), "values": {m: self.value(rows, m) for m in ms[1:]}}
        return {**r, "series": s} if s is not None else r

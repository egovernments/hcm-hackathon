"""Settings and shared paths. Read at call time, so config edits need no code change."""
import json, os, re, threading
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ROOT.parent.parent
CATALOGUE = Path(os.environ.get("EXPORT_CATALOGUE", PROJECT / "app/catalogue/catalogue.json"))
LENS_CONFIG = Path(os.environ.get("EXPORT_LENS_CONFIG", PROJECT / "app/lenspack.yaml"))
LENS = os.environ.get("EXPORT_LENS", os.environ.get("DATA_URL", "http://127.0.0.1:8535"))
PACK = "campaign"
PARTNER_PACK = "campaign_partner"  # the same address answers as a partner of that state would be answered, for those who may share with partners
NOT_FOR_YOU = "Only national and state officers can make a version for partners"
NO_PARTNER_VERSION = "No partner version can be made from this data. For now, only made-up data may go into one. Choose the internal version instead"
ROLES = ("national", "state", "district", "supervisor", "partner", "analyst")


def config():
    return json.loads((ROOT / "config.json").read_text())


def limits(hints, bands):
    """LOW and HIGH as the data itself states them ("Low under 70%, ... High 95% and over"), so a change there reaches every file."""
    for h in hints:
        lo, hi = re.search(r"(?i)\blow\W+(?:is\s+)?(?:under|below)\s+(\d+(?:\.\d+)?)\s*%", h or ""), re.search(r"(?i)\bhigh\W+(?:is\s+)?(?:from\s+)?(\d+(?:\.\d+)?)\s*%", h or "")
        if lo and hi and 0 < float(lo[1]) < float(hi[1]) <= 100:
            return {**bands, "low_below": float(lo[1]) / 100, "high_from": float(hi[1]) / 100, "from_data": True}
    return bands


_bands = threading.local()


def use_bands(b):
    _bands.now = b


def bands():
    return getattr(_bands, "now", None) or config()["bands"]


def made_up(base):
    """Is this data service known to hold made-up data only? In doubt it is not."""
    known = [*(config().get("made_up_data") or []), *os.environ.get("EXPORT_MADE_UP_DATA", "").split()]
    return isinstance(base, str) and base.removesuffix("/").removesuffix("/api").rstrip("/") in known


def lens_config():
    """The pack's fixed "now" and tenant, from the data server's own config."""
    try:
        d = read_yaml(LENS_CONFIG.read_text())
        p = next((p for p in d.get("packs", []) if PACK in str(p.get("pack", ""))), (d.get("packs") or [{}])[0])
        return {"now": str(p["now"]) if p.get("now") else None, "tenant": p.get("tenant")}
    except Exception:
        return {"now": None, "tenant": None}


def catalogue():
    """The plain-language layer. Missing or half-written: the pack's own labels are used."""
    try:
        return json.loads(CATALOGUE.read_text())
    except Exception:
        return {}


@lru_cache(maxsize=8)
def read_yaml(text):
    """The pack's own definitions. Read once per version, with the fast parser: the plain one took a second for each file. Don't change what it returns."""
    import yaml
    return yaml.load(text, getattr(yaml, "CSafeLoader", yaml.SafeLoader)) or {}


def plain(formula):
    """(treated / target) * (records / records) is treated / target: the second half only makes it empty where nothing was sent. The headline,
    the notes and the rules for small numbers need the counts behind a rate, and silent.py already knows about no records."""
    s = formula.strip()
    while (m := re.fullmatch(r"(.+?)\s*\*\s*\(\s*(\w+)\s*/\s*(\w+)\s*\)", s)) and m[2] == m[3]:
        s = m[1]
    if s == formula.strip():
        return formula
    m = re.fullmatch(r"\(([^()]+)\)", s)
    return m[1].strip() if m else s if re.fullmatch(r"\w+", s) else formula


def definitions(pack, pack_yaml, cfg):
    """How each measure is worked out: the data's own definitions where this person is shown them, else what the catalogue publishes
    (config.json, checked against the figures in the tests). A rate known to neither is left out of partner files."""
    own = "partner" in str(pack.get("pack"))  # the partners' totals: each figure there is written in parts nobody asks for
    if pack_yaml and not own:
        return {m["key"]: {**m, "derived": plain(m["derived"])} if isinstance(m.get("derived"), str) else m for m in read_yaml(pack_yaml).get("measures") or []}
    out = {}
    for m in pack["catalogue"]["measures"]:
        d = cfg["definitions"].get(m["key"])
        x = {k: m.get(k) for k in ("key", "entity", "format")}
        if isinstance(d, str):
            x["derived"] = d
        elif isinstance(d, dict):
            x.update(d)
        elif own:
            x.update({"agg": "sum"} if m.get("format", "number") == "number" else {})
        elif m.get("nature") in ("adds", "distinct"):
            x["agg"] = "sum" if m["nature"] == "adds" else "count_distinct"
        out[m["key"]] = x
    return out


def time_zone(campaign):
    z = config().get("time_zones") or {}
    return z.get(campaign) or z.get("default")


def matches(pattern, *texts):
    return any(t and re.search(pattern, str(t)) for t in texts)

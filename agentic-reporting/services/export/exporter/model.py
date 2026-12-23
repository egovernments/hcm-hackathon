"""Turns a report spec into one plain document: every format is drawn from this, so their numbers can't differ."""
import json, re
from datetime import datetime, timedelta, timezone

from zoneinfo import ZoneInfo
from . import answer, dashboard, fmt as words_, maps, places, policy, ranges, small, supplied
from .fmt import at, cell, clean, day, label_value, number, one_line, parse_time, printed, status_word, time_words, upto, when
from .silent import CHANGE, COMPARED, COUNTS as RECORDS, CYCLE, FEW, LOST, NONE_SENT, SILENT, few_out
from .lens import Denied, Lens, Listing, NotAsked, Refused, Unavailable

SHOWS = ("kpi", "bar", "line", "table", "map", "text")
BANDS = ["LOW", "MODERATE", "HIGH", "NO TARGET", "LOW ACTIVITY", "NOT REPORTED", NONE_SENT]  # NOT REPORTED is the data's own word
TONES = {
    "LOW": "bad", "MODERATE": "warn", "HIGH": "good", "NO TARGET": "none", "LOW ACTIVITY": "few", "NOT REPORTED": "silent", NONE_SENT: "silent", "NOT SHOWN": "none", "DIFFERENT IN EACH CYCLE": "none",
    "NEEDS A LOOK": "bad", "WITHIN THE USUAL RANGE": "good", "TOO FEW TO JUDGE": "none", "NEVER SYNCED": "bad", "LOW SYNCED": "warn",
    "ON TRACK": "good", "BEHIND": "bad", "CRITICAL": "bad", "AT RISK": "warn", "ACTIVE": "bad", "RESOLVED": "good", "OK": "good",
    "STOPPED SYNCING": "bad", "LOW (UNDER HALF THE DAYS)": "bad", "SOME DAYS MISSED": "warn", "EVERY DAY": "good",
    "ADDS UP": "good", "WAITING FOR SYNC": "warn", "DOES NOT ADD UP": "bad", "ON THE WAY": "warn", "RECEIVED": "good",
    "RECORDS NOT SYNCED": "warn", "IN BALANCE": "good", "BALANCED": "good", "SHORT": "bad", "SURPLUS": "warn", "NOT BALANCED": "bad",
}
OPS = {"eq": "is", "neq": "is not", "in": "is one of", "not_in": "is none of", "gte": "is at least", "lte": "is at most",
       "between": "is between", "contains": "contains", "subtree": "is in", "segment": "is in"}


class BadSpec(ValueError):
    pass


def tone(word):
    return TONES.get(str(word).upper())


def check_spec(spec, limits):
    if not isinstance(spec, dict):
        raise BadSpec("spec must be an object")
    secs = spec.get("sections")
    if not isinstance(secs, list) or not secs:
        raise BadSpec("spec.sections must list at least one section")
    if len(secs) > limits["sections"]:
        raise BadSpec(f"a report can have at most {limits['sections']} sections")
    fs = spec.get("filters") or []
    if not isinstance(fs, list) or len(fs) > 20:
        raise BadSpec("spec.filters must be a list of at most 20 filters")
    for f in fs:
        if not isinstance(f, dict) or not isinstance(f.get("dimension"), str) or f.get("op", "eq") not in OPS or "value" not in f:
            raise BadSpec("each filter needs a dimension, a known op and a value")
    if spec.get("audience", "internal") not in ("internal", "partner", "", None):
        raise BadSpec("spec.audience must be internal or partner")
    for s in secs:
        if not isinstance(s, dict):
            raise BadSpec("each section must be an object")
        if s.get("show", "table") not in SHOWS:
            raise BadSpec(f"section.show must be one of {', '.join(SHOWS)}")
        if not isinstance(s.get("mapMeasure"), (str, type(None))):
            raise BadSpec("section.mapMeasure must be a measure")
        if s.get("query") is not None and not isinstance(s["query"], dict):
            raise BadSpec("section.query must be an object")
        if s.get("data") is not None and not isinstance(s["data"], dict):
            raise BadSpec("section.data must be an object")
        if supplied.wants(s) and (why := supplied.check(s)):
            raise BadSpec(why)


class Words:
    """Labels and definitions: the catalogue's plain words over the pack's own."""

    def __init__(self, pack, cat, cfg):
        c = pack["catalogue"]
        self.cfg, self.campaign = cfg, None
        self.dims = {d["key"]: dict(d) for d in c["dimensions"]}
        self.measures = {m["key"]: dict(m) for m in c["measures"]}
        for m in cat.get("measures") or []:
            if m.get("key") in self.measures:
                self.measures[m["key"]].update({k: v for k, v in {"label": m.get("label"), "plain": m.get("plain"), "formula": m.get("formula"),
                    "good": m.get("goodDirection"), "internal": m.get("internal"), "safe": m.get("partnerSafe")}.items() if v is not None})
        # Partners see only what the catalogue marks as theirs: unmarked counts as internal.
        self.sensitive, self.safe = set(), {k for k, m in self.measures.items() if m.get("safe") is True}
        self.fields = {e.get("key"): {f.get("key") for f in e.get("fields") or []} for e in cat.get("entities") or []}
        for e in cat.get("entities") or []:
            for f in e.get("fields") or []:
                d = self.dims.get(f.get("key"))
                if d and d.get("entity") == e.get("key"):
                    d.update({"label": f.get("label") or d["label"], "plain": f.get("plain")})
                    if f.get("sensitive"):
                        self.sensitive.add(f["key"])
                    if f.get("partnerSafe") is True:
                        self.safe.add(f["key"])

        # The partners' own table is not in the catalogue. Its fields have the same names, so they take the same words and the same marks.
        self.grain = {e.get("key"): e.get("grain") or "" for e in cat.get("entities") or []}
        known, new = {}, set()
        for e in cat.get("entities") or []:
            for f in e.get("fields") or []:
                x = known.setdefault(f.get("key"), {"label": f.get("label"), "plain": f.get("plain"), "safe": True})
                x["safe"] &= f.get("partnerSafe") is True and not f.get("sensitive")
        for k, d in self.dims.items():
            if d.get("entity") not in self.fields or d["entity"] in new:
                new.add(d["entity"]); self.fields.setdefault(d["entity"], set()).add(k)
                x = known.get(k)
                if x:
                    d.update({"label": x["label"] or d["label"], "plain": x["plain"]})
                    if x["safe"]:
                        self.safe.add(k)

    def label(self, k):
        x = self.measures.get(k) or self.dims.get(k)
        return one_line(x["label"], 120) + (", once per cycle" if self.per_cycle(k) else "") if x else one_line(k, 80)

    def noun(self, k):
        """The word for one place of this kind in this campaign: SMC 2026 has states, Bed nets 2026 has counties. Not known: place."""
        a = one_line((self.dims.get(k) or {}).get("label") or k, 80).lower()
        return a if " or " not in a else next((v for p, v in self.cfg["place_nouns"].get(k, {}).items() if re.search(p, self.campaign or "")), "place")

    def per_cycle(self, k):
        """Counts each person again in every cycle, by the catalogue's own words: 8 of these over three cycles are not 8 people."""
        m = self.measures.get(k) or {}
        return self.grain.get(m.get("entity"), "").endswith(" and cycle") and "once per cycle" in f"{m.get('plain') or ''} {m.get('hint') or ''}".lower() and "cycle" not in str(m.get("label")).lower()

    def internal(self, k):
        """Not for partners: the catalogue does not mark it as safe, or it is one of the data-quality columns today's partner reports drop."""
        return k not in self.safe or policy.matches(self.cfg["internal_measure"], k) or (k in self.dims and policy.matches(self.cfg["not_for_partners_dimension"], k))

    def add_formulas(self, pack_yaml):
        """Where the catalogue has no formula yet, the pack's own definition in words."""
        d = policy.read_yaml(pack_yaml)
        grain = {k: str(e.get("grain", "rows")).replace("one row per ", "") for k, e in (d.get("entities") or {}).items()}
        for m in d.get("measures") or []:
            x = self.measures.get(m.get("key"))
            if not x or x.get("formula"):
                continue
            if isinstance(m.get("derived"), str):
                s = re.sub(r"[a-z][a-z0-9_]*", lambda t: self.label(t[0]) if t[0] in self.measures else t[0], m["derived"])
                x["formula"] = s.replace(" / ", " ÷ ").replace(" - ", " − ").replace(" * ", " × ")
            else:
                what = grain.get(m.get("entity"), "rows").split(",")[0]
                kind = {"count": f"Count, one for each {what}", "sum": f"Added up, from one figure for each {what}", "avg": f"Average, from one figure for each {what}", "median": "Middle value", "count_distinct": "Count of different " + str(m.get("field", "values")).replace("_", " "),
                        "max": "Highest value", "min": "Lowest value", "p90": "90 in 100 are at or under this"}.get(m.get("agg"), "")
                x["formula"] = kind + (f", only where {m['filter']}" if kind and isinstance(m.get("filter"), str) and len(m["filter"]) < 80 else "")

    def campaign_key(self, q):
        """The dimension that names the campaign for this question, or None when its table has none."""
        ent = q.get("entity") or (self.measures.get(q.get("measure")) or {}).get("entity")
        have = sorted((k for k in self.fields.get(ent, ()) if policy.matches(self.cfg["campaign_dimension"], k) and k in self.dims), key=len)
        return have[0] if have else None

    def place(self, k):
        d = self.dims.get(k) or {}
        return policy.matches(self.cfg["place_dimension"], k, d.get("label"))


def for_partner(q, w):
    """The query without what partners don't see, or None when nothing else is left. Also how many were dropped."""
    if any(w.internal(q[k]) for k in ("dimension", "by", "color", "size", "label") if q.get(k)) or any(w.internal(f.get("dimension", "")) for f in q.get("filters") or [] if isinstance(f, dict)):
        return None, 1
    if q.get("kind") == "points" and not maps.place_of(q, w.cfg):
        return None, 1  # single spots are for internal copies
    if q.get("kind") == "points":
        q = {k: v for k, v in q.items() if k != "size"}
    if q.get("kind") == "rows":
        cols = q.get("columns") or []
        if policy.matches(w.cfg["small_counts"]["person_lists"], q.get("entity")):
            return None, 1  # one line per person or visit: counting lines would give the small numbers back
        keep = [c for c in cols if not w.internal(c)]
        # A list that has lost most of its columns no longer says anything.
        return ({**q, "columns": keep} if len(keep) * 2 > len(cols) else None), len(cols) - len(keep)
    if "measure" not in q:
        return q, 0
    ms = [q["measure"], *(q.get("measures") or [])]
    keep = [m for m in ms if not w.internal(m)]
    gone = len(ms) - len(keep)
    steps = (q.get("compute") or {}).get("steps") or []
    if any(w.internal(s["to"]) for s in steps if isinstance(s, dict) and s.get("to")):
        return None, gone + 1
    if not keep:
        return None, gone
    if gone and keep[0] != q["measure"] and q.get("compute"):
        return None, gone  # the steps belonged to the dropped measure
    q = {**q, "measure": keep[0], "measures": keep[1:]}
    if not q["measures"]:
        q.pop("measures")
    return q, gone


def kept_from_partners(s):
    """Marked by its author as internal. Anything but a plain "no" counts as marked, as in the share service."""
    v = s.get("internalOnly")
    return v is not None and v is not False


def partner_title(spec, cat):
    """A typed title can hold a figure, so partners get the template's own unless its author marked it for them (titleForPartners: true) and it has no number."""
    t, own = one_line(spec.get("title"), 160), {r.get("key"): one_line(r.get("title"), 160) for r in cat.get("reports") or []}
    if t in own.values() or (t and spec.get("titleForPartners") is True and not re.search(r"\d", t)):
        return t
    keys = [spec.get("basedOn"), *(s.get("report") for s in spec["sections"])]
    return next((own[k] for k in keys if isinstance(k, str) and own.get(k)), "Campaign report")


def neutral(q, w):
    """A title made from the question, for a partner file whose own title nobody has cleared: titles can hold figures too."""
    m = w.label(q["measure"]) if q.get("measure") else None
    k, by = q.get("kind"), lambda x: " by " + low(w.label(x))
    if k == "breakdown":
        return m + by(q["dimension"]) + (f" and {low(w.label(q['by']))}" if q.get("by") else "")
    if k == "series":
        return f"{m} each {q.get('grain', 'day')}" + (by(q["by"]) if q.get("by") else "")
    if k == "points":
        return w.label(q.get("label") or q.get("color") or "place") + " on the map"
    return m or "List"


def own_area(lens, w, now_s, role=None):
    """(level, name) when the data service shows this person one place only: a report with no filter must not read as if it covered everywhere."""
    best = None
    for p in ("state", *w.cfg["place_order"])[:{"state": 2, "district": 3}.get(role)]:  # no further down than a person of this role can be limited to
        if p not in w.dims:
            continue
        try:
            got = {r["group"] for r in lens.ask({"kind": "breakdown", "dimension": p, "measure": "records", "limit": 500}, now_s)["data"]["rows"]} - {None, "", "(none)"}
        except Refused:
            continue
        if len(got) > 1:
            break
        if got:
            best = p, one_line(got.pop(), 120)
    return best


def filter_words(f, w):
    v = f.get("value")
    d = f["dimension"]
    name = lambda x: one_line(label_value(x), 120)
    if isinstance(v, list):
        v = (" and " if f.get("op") == "between" else ", ").join(name(x) for x in v[:12]) + (f" and {len(v)-12} more" if len(v) > 12 else "")
    else:
        v = name(v)
    return f"{w.label(d)} {OPS.get(f.get('op', 'eq'), f.get('op'))} {v}"


def query_words(q, w, now, shared=(), colour=None):
    k = q.get("kind")
    ms = [w.label(m) for m in [q.get("measure"), *(q.get("measures") or [])] if m]
    if k == "value":
        s = ", ".join(ms) + ", for everything the filters keep"
    elif k == "breakdown":
        s = f"{', '.join(ms)}, for each {w.label(q.get('dimension', ''))}"
    elif k == "series":
        s = f"{', '.join(ms)}, for each {q.get('grain', 'day')}"
    elif k == "rows":
        s = "A list of " + ", ".join(w.label(c) for c in q.get("columns", []))
    elif k == "points":
        s = f"One pin for each {w.label(q.get('label') or q.get('color') or '')}, at the average position of its records" if maps.place_of(q, w.cfg) else "How many positions fall in each map square" if maps.homes_in(q, w.cfg) else "Single spots, rounded to about 1 km"
        if colour:
            s += f", coloured by {w.label(colour)}"
    else:
        return "A question the data service answers"
    if q.get("by"):
        s += f", split by {w.label(q['by'])}"
    for st in (q.get("compute") or {}).get("steps") or []:
        op = st.get("op")
        s += {"running_total": "; then added up day by day", "change": "; then each step compared with the one before",
              "rolling": f"; then a rolling {st.get('fn')} over {st.get('window')} steps", "over_time": f"; then the {st.get('fn')} over time",
              "ratio": f"; divided by {w.label(st.get('to', ''))}"}.get(op, "")
    s += f"; dates: {time_words(q['time'], now)}" if q.get("time") else "; all dates"
    if q.get("compare"):
        s += "; compared with the period before"
    fs = [f for f in q.get("filters") or [] if f not in shared]
    if fs:
        s += "; only where " + " and ".join(filter_words(f, w) for f in fs)
    return s + "."


def table(q, data, w):
    """The answer as columns and rows, each column under its own key."""
    kind = q.get("kind")
    blank = lambda v: None if v in ("", "(none)") else v
    m = lambda k: {"key": k, "label": w.label(k), "kind": "measure", "format": w.measures.get(k, {}).get("format", "number")}
    if kind in ("rows", "points"):
        cols, rec = [], data.get("records") or []
        keys = list(q.get("columns") or []) if kind == "rows" else [k for k in (q.get("label"), "color", "size", "lat", "lon") if k]
        if kind == "points":
            keys = [k for k in dict.fromkeys(q.get(k, k) if k in ("color", "size") else k for k in keys) if k not in ("color", "size")]
        for k in keys:
            if k in ("lat", "lon"):
                cols.append({"key": k, "label": {"lat": "Latitude", "lon": "Longitude"}[k], "kind": "measure", "format": "geo"})
            elif k in w.measures:
                cols.append(m(k))
            else:
                t = (w.dims.get(k) or {}).get("type") == "time"
                cols.append({"key": k, "label": w.label(k), "kind": "time" if t else "dim", "grain": "hour" if t else None})
        return cols, [[blank(r.get(k)) for k in keys] for r in rec]
    got = data.get("rows") or []
    extra = q.get("measures") or []
    cols = []
    if kind == "breakdown":
        cols.append({"key": q["dimension"], "label": w.label(q["dimension"]), "kind": "dim"})
    elif kind == "series":
        cols.append({"key": "group", "label": "Week of" if q.get("grain") == "week" else q.get("grain", "day").capitalize(), "kind": "time", "grain": q.get("grain", "day")})
    if q.get("by"):
        cols.append({"key": q["by"], "label": w.label(q["by"]), "kind": "dim"})
    main = m(q["measure"])
    if data.get("format"):
        main["format"] = data["format"]
    if (q.get("compute") or {}).get("steps"):
        main.update(label=one_line(data.get("label") or main["label"], 120)[:1].upper() + one_line(data.get("label") or main["label"], 120)[1:], computed=True)
    cols += [main, *(m(k) for k in extra)]
    if q.get("share"):
        cols.append({"key": "share", "label": "Share of all", "kind": "measure", "format": "percent"})
    if q.get("compare"):
        cols += [{"key": "previous", "label": "Period before", "kind": "measure", "format": main["format"]}, {"key": "change", "label": "Change", "kind": "measure", "format": "percent"}]
    cols.append({"key": "_n", "label": "Rows behind the figure", "kind": "measure", "format": "number"})
    sent = kind == "breakdown" and any("sent" in r for r in got)
    if sent:
        cols.append({"key": "_sent", "label": "Records behind the status", "kind": "measure", "format": "number"})
    rows = []
    for r in got:
        c = r.get("compare") or (data.get("compare") if kind == "value" else None) or {}
        rows.append([*([] if kind == "value" else [blank(r.get("group"))]), *([blank(r.get("series"))] if q.get("by") else []), r.get("value"), *((r.get("values") or {}).get(k) for k in extra),
                     *([r.get("share")] if q.get("share") else []), *([c.get("previous"), c.get("delta")] if q.get("compare") else []), r.get("count"), *([r.get("sent")] if sent else [])])
    return cols, rows


PAGES = ("pdf", "docx", "pptx", "phone")  # files to read; the others are data, or have no line under the title


def add_band(sec, w, cfg):
    """A status column: the data's own when it has one, else worked out from coverage by today's rules."""
    cols, rows = sec["columns"], sec["rows"]
    for i, c in enumerate(cols):
        if c["kind"] == "dim" and rows:
            seen = {str(r[i]) for r in rows if r[i] not in (None, "")}
            if seen and all(tone(v) for v in seen) and not re.search(r"(?i)priority|serious|severity", c["key"] + c["label"]):
                order = [b for b in BANDS if b in {v.upper() for v in seen}]
                words = sorted(seen, key=lambda v: (order.index(v.upper()) if v.upper() in order else 99, {"bad": 0, "warn": 1, "good": 2}.get(tone(v), 3), v))
                sec["band"] = {"col": i, "words": words, "derived": False}
                c["status"] = True
                return
    b = policy.bands()
    if sec["query"].get("kind") != "breakdown" or sec["query"].get("compute"):
        return
    rates = [i for i, c in enumerate(cols) if c["kind"] == "measure" and c.get("format") == "percent" and c["key"] in w.measures and policy.matches(b["coverage_measure"], c["key"], c["label"])]
    ci = next((i for i in rates if cols[i]["key"] == sec["query"].get("measure")), next((i for i in rates if not policy.matches(cfg["past_measure"], cols[i]["key"])), None))
    if ci is None or (w.measures[cols[ci]["key"]].get("good") == "down"):
        return
    # The API's own count is rows behind the answer; a measure called records is what "records" means in the field.
    vi = next((i for i, c in enumerate(cols) if c["kind"] == "measure" and c["key"] in w.measures and c["key"] in RECORDS), None)

    hi = next((i for i, c in enumerate(cols) if c["key"] == "_sent"), None) if vi is None and not CYCLE.match(cols[ci]["key"]) else None

    cycle = CYCLE.match(cols[ci]["key"])
    ti = next((i for i, c in enumerate(cols) if c["key"] == (f"target_cycle_{cycle[1]}" if cycle else "target")), None)
    handed = "_given" in sec["query"] or sec.get("supplied")

    def word(r):
        n = (r[vi] or 0) if vi is not None else r[hi] if hi is not None and not isinstance(r[ci], str) else None
        if n == small.UNDER:
            return "LOW ACTIVITY"
        if isinstance(n, str):
            n = None
        if r[ci] == SILENT:  # said by silent.mark, for figures asked by this service. Figures handed over by others are drawn as they came
            return NONE_SENT
        if n == 0:
            return "NOT REPORTED"
        if isinstance(r[ci], str):
            return "NOT SHOWN"
        if n is not None and n < b["low_activity_under"]:
            return "LOW ACTIVITY"
        if r[ci] is None and handed and (ti is None or r[ti] not in (0, None)):
            return None  # an empty share that came without its reason: no target, no records, or kept back. Nothing is claimed
        if r[ci] is None:
            return "NO TARGET"
        return "LOW" if r[ci] < b["low_below"] else "HIGH" if r[ci] >= b["high_from"] else "MODERATE"

    for r in rows:
        r.insert(ci + 1, word(r))
    few, none, empty = (any(r[ci + 1] == x for r in rows) for x in ("LOW ACTIVITY", NONE_SENT, "NOT REPORTED"))
    cols.insert(ci + 1, {"key": "_status", "label": "Status", "kind": "dim", "status": True})
    sec["band"] = {"col": ci + 1, "words": [*(BANDS[:5] if vi is not None else BANDS[:4]), *(["LOW ACTIVITY"] if vi is None and few else []), *(["NOT REPORTED"] if empty or vi is not None and "_given" in sec["query"] else []), *([NONE_SENT] if none or vi is not None and "_given" not in sec["query"] else []), *(["NOT SHOWN"] if any(r[ci + 1] == "NOT SHOWN" for r in rows) else [])], "derived": True, "from": cols[ci]["label"], "activity": vi is not None or few}


def pivot(sec, w):
    """A split answer (one row per group and part) as a grid, the way people read it."""
    q = sec["query"]
    ks = [c["key"] for c in sec["columns"]]
    if not q.get("by") or q["by"] not in ks or q.get("measures") or q.get("compare") or q.get("share") or not sec["rows"]:
        return
    gi, bi = 0, ks.index(q["by"])
    vi = next(i for i, c in enumerate(sec["columns"]) if c["key"] == q["measure"])
    parts, groups, val = {}, {}, {}
    for r in sec["rows"]:
        v = r[vi] if isinstance(r[vi], (int, float)) else 0
        parts[r[bi]] = parts.get(r[bi], 0) + v
        groups.setdefault(r[gi], 0)
        val[(r[gi], r[bi])] = r[vi]
    if len(parts) > 12 or (len(val) == len(groups) and w.place(q["by"])):
        return  # too many parts, or the split only names the bigger place each one is in
    numbered = all(re.search(r"\d", str(p)) for p in parts)
    order = sorted(parts, key=(lambda p: str(p)) if numbered else (lambda p: (-parts[p], str(p))))
    named = status_word if all(tone(p) for p in parts) else label_value
    sec.pop("band", None)
    c = sec["columns"][vi]
    if q["kind"] == "breakdown" and q.get("sortBy", "value") == "value":
        tot = {g: sum(v for (a, _), v in val.items() if a == g and isinstance(v, (int, float))) for g in groups}
        groups = dict.fromkeys(sorted(groups, key=lambda g: tot[g] if q.get("sort") == "asc" else -tot[g]))
    blank = 0 if w.measures.get(q["measure"], {}).get("nature") in ("adds", "distinct") and not c.get("computed") else None
    sec["grid"] = {
        "columns": [sec["columns"][gi]] + [{**c, "label": named(p), "series": True} for p in order],
        "rows": [[g] + [val.get((g, p), blank) for p in order] for g in groups],
    }


def tidy(sec):
    """The API's own "Records" counts rows behind an answer (community and day pairs, say), which reads like visit records. It is left out."""
    for i in reversed([i for i, c in enumerate(sec["columns"]) if c["key"] in ("_n", "_sent")]):
        sec["columns"].pop(i)
        for r in sec["rows"]:
            r.pop(i)
        if (sec.get("band") or {}).get("col", -1) > i:
            sec["band"]["col"] -= 1


def zeros(doc, w):
    """Columns and key figures that are 0 wherever they stand in this report are said once in a sentence instead."""
    seen = {}
    for s in doc["sections"]:
        if s["status"] != "ok" or not s["query"] or s.get("supplied") or s.get("grid"):
            continue
        for i, c in enumerate(s["columns"]):
            if c["kind"] == "measure":
                seen.setdefault(c["key"], []).append((s, all(type(r[i]) in (int, float) and r[i] == 0 for r in s["rows"])))
    none = [k for k, at in seen.items() if k in w.measures and all(z for _, z in at) and all(s["query"].get("kind") == "value" or s["query"].get("kind") == "breakdown" and s["query"].get("measure") != k for s, _ in at)]
    if not none:
        return ""
    for s in list(doc["sections"]):
        ks = [c["key"] for c in s["columns"]]
        if s["status"] != "ok" or not set(ks) & set(none):
            continue
        if s["query"].get("kind") == "value":
            if all(c["kind"] != "measure" or c["key"] in none for c in s["columns"]):
                doc["sections"].remove(s)
            continue
        for i in reversed([i for i, k in enumerate(ks) if k in none]):
            s["columns"].pop(i)
            for r in s["rows"]:
                r.pop(i)
            if (s.get("band") or {}).get("col", -1) > i:
                s["band"]["col"] -= 1
    names = [f"“{w.label(k)}”" for k in none]
    return (names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]) + (" is" if len(names) == 1 else " are") + " 0 everywhere in this report, so no table shows " + ("it." if len(names) == 1 else "them.")


def only_with_target(k, formula, defs, cfg):
    """A coverage counts only facilities that have a target, above and below the line. The formula says so, or the numbers beside it seem not to add up."""
    d = cfg["definitions"].get(k) or (defs.get(k) or {}).get("derived")
    return f"{formula}, only in facilities with a target" if formula and isinstance(d, str) and "_in_coverage" in d and " / " in d and "facilit" not in formula else formula


def asked(doc):
    """What each section asked: (title, words, query). The dates most of them share are said once at the top."""
    rows = [(s["title"], s["words"], s.get("sql")) for s in doc["sections"] if s.get("words")]
    every = [("Every section", "Only where " + " and ".join(doc["filters"]) + ".", None)] if doc["filters"] and rows else []
    when = [m[1] for _, t, _ in rows if (m := re.search(r"; dates: ([^;.]+)", t))]
    common = max(set(when), key=when.count) if when else None
    if common and when.count(common) > 1:
        every.append(("Dates", f"{common}, unless a line says otherwise.", None))
        end = f", {doc.get('days')}"
        rows = [(k.removesuffix(end), t.replace(f"; dates: {common}", "", 1), x) if f"; dates: {common}" in t else (k, t, x) for k, t, x in rows]
    return every + rows


def low(label):
    """A label inside a sentence: LGA and SPAQ keep their capitals."""
    a = label.split()[0]
    return label if a.isupper() and len(a) > 1 else label[0].lower() + label[1:]


def before(q):
    t = q.get("time") or {}
    if t.get("period") and t.get("count", 1) == 1:
        return f"the {t['period']} before"
    m = re.fullmatch(r"(\d+)([hdw])", str(t.get("last", "")))
    return f"the {m[1]} {dict(h='hours', d='days', w='weeks')[m[2]]} before" if m else "the period before"


def plural(label):
    if " or " in label:
        return " or ".join(plural(x) for x in label.split(" or "))
    s = label if label.split()[0].isupper() else label[0].lower() + label[1:]
    return s[:-1] + "ies" if s.endswith("y") and s[-2:-1] not in "aeiou" else s if s.endswith("s") else s + "s"


def picked(q, w):
    """The filters that choose some of the rows, such as status is Low. Area, campaign and dates are not among them: they say what the report is about."""
    return [f for f in q.get("filters") or [] if isinstance(f, dict) and not few_out(f) and not (f["dimension"] in (*w.cfg["place_order"], "community", *ranges.CUT, "state", "country", "campaign_type") or policy.matches(w.cfg["campaign_dimension"], f["dimension"]))]


MOST = 500  # the most groups the data service gives


def every_place(q, w):
    """The question behind "3 of 10 districts are Low": the same places with nothing picked out. None when the answer has no such count."""
    if q.get("kind") != "breakdown" or q.get("dimension") not in w.cfg["place_order"] or q.get("by") or q.get("compute") or not (q.get("measure") in (CHANGE, *LOST) or policy.matches(policy.bands()["coverage_measure"], q.get("measure") or "")):
        return None
    gone = picked(q, w)
    if not gone and int(q.get("limit", 12)) >= MOST:
        return None
    n = {k: v for k, v in q.items() if k not in ("filters", "share", "other", "compare")}
    keep = [f for f in q.get("filters") or [] if f not in gone]
    return {**n, "limit": MOST, **({"filters": keep} if keep else {})}


def low_count(sec, w):
    """(how many places are Low, how many there are), over every place of that sort in the area, or None when that isn't known. Rows of a filtered or shortened list never count as "all"."""
    q, band = sec["query"], sec.get("band")
    if not band or q.get("kind") not in ("breakdown", "points") or (q["kind"] == "breakdown" and q["dimension"] not in w.cfg["place_order"]) or (q["kind"] == "points" and not maps.place_of(q, w.cfg)):
        return None
    part = bool(picked(q, w)) or sec.get("maybe_more") or sec.get("cut")
    names = lambda s: {r[0] for r in s["rows"] if tone(r[s["band"]["col"]]) == "bad"}
    if not part:
        return len(names(sec)), len({r[0] for r in sec["rows"]})
    every = sec.get("every")
    if not every or not every.get("band") or len(every["rows"]) >= MOST:
        return None
    mine, true = names(sec), names(every)
    # The list has to hold exactly the Low places, or a part of them when it is only the top of a longer list.
    if mine != true and not (sec.get("maybe_more") and mine <= true):
        return None
    return len(true), len({r[0] for r in every["rows"]})


def few_words(sec):
    """A place with a handful of records has no status yet, but against a big target it is one to look at: said beside the Low ones, never left out."""
    s = sec.get("every") if (sec.get("every") or {}).get("band") else sec
    n = len({r[0] for r in s["rows"] if str(r[s["band"]["col"]]).upper() == "LOW ACTIVITY"})
    return f", and {n:,} {'has' if n == 1 else 'have'} low activity (fewer than {policy.bands()['low_activity_under']} records)" if n else ""


def few_named(q, w):
    """The question that names the places a ranking of cycles left out, because they had a handful of records in one of them."""
    out = [f for f in q.get("filters") or [] if few_out(f)]
    if q.get("kind") != "breakdown" or q.get("by") or len(out) != 1 or not w.place(q["dimension"]) or COMPARED[out[0]["dimension"]] not in w.measures:
        return None
    return {"kind": "breakdown", "dimension": q["dimension"], "measure": COMPARED[out[0]["dimension"]], "limit": MOST, **({"time": q["time"]} if q.get("time") else {}),
            "filters": [*(f for f in q["filters"] if f is not out[0] and f not in picked(q, w)), {"dimension": out[0]["dimension"], "op": "eq", "value": FEW}]}


def quiet(sec, w):
    """Every place without records behind a list with the worst first, by name, whether the list still holds it or not. Empty when that isn't known."""
    q = sec["query"]
    if q.get("kind") != "breakdown" or (q.get("sort") != "asc" and q.get("measure") not in LOST) or q.get("sortBy", "value") == "group" or q.get("by") or not w.place(q["dimension"]) or picked(q, w):
        return []
    s = sec.get("every") if sec.get("maybe_more") or sec.get("cut") else sec
    if not s or len(s["rows"]) >= MOST:
        return []
    vi = next((i for i, c in enumerate(s["columns"]) if c["key"] == q["measure"]), None)
    return sorted({cell(r[0], s["columns"][0]) for r in s["rows"] if r[vi] == SILENT}) if vi is not None else []


def below(sec, shown=None):
    """The line under a lowest-first list: the places without records that it doesn't show. The app has the same words."""
    few = names_words(sec.get("few_named") or [])
    few = f"Low activity: {few}" if few else ""
    if sec.get("never_out"):
        return sec["never_out"]
    if not sec.get("quiet"):
        return few
    on = {cell(r[0], sec["columns"][0]) for r in (sec["rows"] if shown is None else shown)}
    names = [x for x in sec["quiet"] if x not in on]
    where = " in one of the cycles" if sec["query"].get("measure") in (CHANGE, *LOST) else ""  # they do have records in another
    none = f"No records{where} from {len(names):,} more: {names_words(names)}" if names else ""
    return ". ".join(x for x in (none, few) if x)


def names_words(names):
    rest = len(names) - 3
    return ", ".join(names[:3]) + (f" and {rest:,} other{'s' if rest > 1 else ''}" if rest > 0 else "")


def takeaway(sec, w):
    """One sentence a person can check against the rows: which is highest, which day was biggest. Plain counting, no AI."""
    q, rows, cols = sec["query"], sec["rows"], sec["columns"]
    k = q.get("kind")
    if not rows:
        return ""
    band = sec.get("band")
    if band and k in ("breakdown", "rows", "points"):
        bad = [x for x in band["words"] if tone(x) == "bad"]
        if any(r[band["col"]] in bad for r in rows):
            hit = [r for r in rows if r[band["col"]] in bad]
            some = low_count(sec, w)
            if not some:
                return ""  # a list of the Low ones can't say how many of all are Low
            words = [b for b in bad if any(r[band["col"]] == b for r in hit)] or bad[:1]
            what = " or ".join(status_word(b) if b.upper() in BANDS else f"marked “{status_word(b)}”" for b in words[:2]) if len(words) < 3 else "in trouble"
            n, total = some
            thing = plural(cols[0]["label"]) if total != 1 else low(cols[0]["label"])
            return f"{n:,} of {total:,} {thing} {'is' if n == 1 else 'are'} {what}" + few_words(sec)
    if k == "rows":
        return ""
    if k == "points" and sec.get("pin"):
        c, got = cols[1], [r for r in rows if isinstance(r[1], (int, float))]
        if got and not any(small.hidden(r[1]) for r in rows):
            down = w.measures.get(c["key"], {}).get("good") == "down"
            a = (max if down else min)(got, key=lambda r: r[1])
            return f"{'Highest' if down else 'Lowest'} {low(c['label'])}: {cell(a[0], cols[0])}, {cell(a[1], c)}"
    if k == "points":
        return f"{len(rows):,} {plural(cols[0]['label']) if maps.place_of(q, w.cfg) else 'squares' if sec.get('squares') else 'spots'} on the map"
    vi = next((i for i, c in enumerate(cols) if c["key"] == q.get("measure")), None)
    if vi is None:
        return ""
    c = cols[vi]
    if k == "value":
        return f"{c['label']}: {cell(rows[0][vi], c)}"
    grid = sec.get("grid")
    if grid:
        tot = {}
        nat = w.measures.get(q["measure"], {}).get("nature")
        if nat != "adds" or c.get("computed"):
            return ""
        if any(small.hidden(x) for r in grid["rows"] for x in r[1:]):
            return ""
        for r in grid["rows"]:
            for i, x in enumerate(r[1:], 1):
                tot[i] = tot.get(i, 0) + (x or 0)
        i = max(tot, key=tot.get)
        s = sum(tot.values())
        if k == "breakdown" and s and tot[i] / s < 0.5:
            g = max(grid["rows"], key=lambda r: sum(x or 0 for x in r[1:]))
            if not w.place(q["dimension"]) and not sec.get("maybe_more") and not sec.get("cut") and not picked(q, w):
                return f"{cell(g[0], cols[0])} is the largest group: {number(sum(x or 0 for x in g[1:]))} of {number(s)}"
            return f"Most {low(c['label'])}: {cell(g[0], cols[0])}, {number(sum(x or 0 for x in g[1:]), c['format'])}"
        if picked(q, w) or sec.get("maybe_more") or sec.get("cut") or k == "breakdown" and len(grid["rows"]) >= q.get("limit", 12):
            return ""  # a share of the rows on show is not a share of everything
        return f"{grid['columns'][i]['label']} makes up {tot[i]/s*100:.0f}% of {low(c['label'])}{' shown' if k=='breakdown' and len(grid['rows'])>=q.get('limit',12) else ''}" if s else ""
    pts = [r for r in rows if isinstance(r[vi], (int, float))]
    if not pts or any(small.hidden(r[vi]) for r in rows):  # with hidden figures, "highest" may not be true
        return ""
    if k == "series":
        a, z = max(pts, key=lambda r: r[vi]), pts[-1]
        if c.get("computed") and any(s.get("op") == "running_total" for s in (q.get("compute") or {}).get("steps") or []):
            return f"{cell(z[vi], c)} by {'the end of the week of ' + at(z[0], 'week')[15:] if cols[0].get('grain') == 'week' else cell(z[0], cols[0])}"
        g = cols[0].get("grain", "day")
        return f"{c['label']} peaked at {cell(a[vi], c)} {at(a[0], g)}" + (f"; the last {g} had {cell(z[vi], c)}" if a is not z else "")
    if len(pts) == 1 or (q.get("sortBy") == "group" and policy.matches(w.cfg["no_total_dimension"], q["dimension"]) and w.measures.get(q["measure"], {}).get("nature") == "adds"):
        if len(pts) > 1:
            return ""  # steps of a chain: the first is always the biggest
        return f"{cell(pts[0][0], cols[0])}: {cell(pts[0][vi], c)}"
    asc = q.get("sort") == "asc" and q.get("sortBy") != "group"
    adds = w.measures.get(q["measure"], {}).get("nature") == "adds" and not c.get("computed")
    top = ("fewest" if asc else "most") if adds else ("lowest" if asc else "highest")
    a = (min if asc else max)(pts, key=lambda r: r[vi])
    tied = sum(r[vi] == a[vi] for r in pts)
    if tied == 2:
        x, y = [cell(r[0], cols[0]) for r in pts if r[vi] == a[vi]]
        return f"{top.capitalize()} {low(c['label'])}: {x} and {y}, {cell(a[vi], c)} each"
    if tied > 2:
        if picked(q, w) or sec.get("maybe_more") or sec.get("cut"):
            return ""
        return f"{tied} {plural(cols[0]['label'])} share the {top} {low(c['label'])}: {cell(a[vi], c)}"
    if adds and not asc and not w.place(q["dimension"]) and not sec.get("maybe_more") and not sec.get("cut") and not picked(q, w) and not policy.matches(w.cfg["no_total_hint"], w.measures[q["measure"]].get("hint")):
        return f"{cell(a[0], cols[0])} is the largest group: {cell(a[vi], c)} of {cell(sum(r[vi] for r in pts), c)}"
    return f"{top.capitalize()} {low(c['label'])}: {cell(a[0], cols[0])}, {cell(a[vi], c)}"


def asking(q, cfg):
    """A map's question as it is sent: all of a place's positions are needed for its average, not the first few."""
    if q.get("kind") != "points":
        return q
    return {k: v for k, v in q.items() if k not in (("limit", "size") if maps.place_of(q, cfg) or not maps.homes_in(q, cfg) else ("limit", "size", "color", "label"))}


def last_data(lens, spec, w, cfg, now_s, zone):
    """When the newest record was made: (words, True) or None when there is none. The data service gives clock times by the hour."""
    m = cfg["last_measure"]
    fs = {"filters": [{"dimension": cfg["campaign_field"], "op": "eq", "value": spec["campaign"]}]} if spec.get("campaign") else {}
    def words(at):
        a = parse_time(at).astimezone(ZoneInfo(zone)); b = a + timedelta(hours=1)
        t = lambda x: f"{x.hour % 12 or 12} {'am' if x.hour < 12 else 'pm'}"
        return f"{ranges.days(a.date().isoformat(), a.date().isoformat())}, {t(a) if t(a)[-2:] != t(b)[-2:] else t(a)[:-3]} to {t(b)}"
    try:  # the data service's own answer: the last day also counts when its visits may not show their hour
        got = lens.ask({"kind": "data_up_to", **fs}, now_s)["data"]
        return "" if not got["day"] else words(got["from"]) if got.get("from") else ranges.days(got["day"], got["day"])
    except (Refused, Unavailable, KeyError, TypeError):
        pass  # it doesn't know this question, or not for this person: worked out from the counts by hour, as before
    if m not in w.measures:
        return None
    try:
        rows = lens.ask({"kind": "series", "measure": m, "grain": "hour", "time": {"last": "14d"}, **fs}, now_s)["data"]["rows"]
        # Midnight in every row means the hours were taken out, not that everything came at night: then only the day is named.
        if any(r["group"][11:16] != "00:00" for r in rows):
            return words(rows[-1]["group"])
        rows = lens.ask({"kind": "series", "measure": m, "grain": "day", **fs}, now_s)["data"]["rows"]
        return ranges.days(rows[-1]["group"][:10], rows[-1]["group"][:10]) if rows else ""
    except Refused:
        return None


def changed(spec, cat):
    """True when someone built this report or changed its parts, so it is not a catalogue report as written.
    Another column is not a change: the catalogue gains some, and a report saved before that is still the same report."""
    def sign(s):
        q = s.get("query") or {}
        return json.dumps([s.get("show"), *(q.get(k) for k in ("kind", "measure", "dimension", "by", "entity", "color", "grain"))], sort_keys=True)
    mine = [sign(s) for s in spec["sections"] if (s.get("query") or {}).get("kind")]
    def same(r, least):
        got = [s for s in r.get("sections") or [] if (s.get("query") or {}).get("kind")]
        # A report keeps the parts for its own type of campaign only.
        for t in {None, *(t for s in got for t in s.get("campaignTypes") or [])}:
            theirs = [sign(s) for s in got if t is None or t in (s.get("campaignTypes") or [t])]
            it = iter(theirs)
            if len(mine) >= least * len(theirs) and all(any(x == y for y in it) for x in mine):
                return True
        return False
    rs = cat.get("reports") or []
    based = next((r for r in rs if r.get("key") == spec.get("basedOn")), None)
    # A role sees fewer parts and some wait for data, so parts may be missing. Without a source, most of a report has to be there.
    return bool(mine) and not (same(based, 0) if based else any(same(r, .5) for r in rs))


NUMBERS = "no one two three four five six seven eight nine ten".split()


def limit_words(filters, w):
    """What the author limited the report to, in a line: Two districts: Belepim and Kelodor."""
    out = []
    for f in filters:
        k, v, op = f["dimension"], f.get("value"), f.get("op", "eq")
        if k in ranges.CUT or policy.matches(w.cfg["campaign_dimension"], k):
            continue
        vs = v if isinstance(v, list) else [v]
        if op in ("eq", "in") and vs and w.place(k):
            one = w.noun(k); n = len(vs)
            many = one if n == 1 else one[:-1] + "ies" if one.endswith("y") else one + "s"
            names = [one_line(x, 60) for x in vs]
            names = names if n <= 6 else names[:5] + [f"{n - 5} more"]
            out.append(f"{(NUMBERS[n] if n <= 10 else str(n)).capitalize()} {many}: " + (names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]))
        else:
            out.append(filter_words(f, w))
    return "; ".join(out)


def place_words(filters, w):
    """The one place a report is about, smallest first: Belozu ward, Belepim district."""
    order, one = ["state", *w.cfg["place_order"]], {}
    for f in filters:
        if f["dimension"] in order and f.get("op", "eq") == "eq" and isinstance(f.get("value"), str):
            one[f["dimension"]] = one_line(f["value"], 60)
    return ", ".join(one[k] + ("" if k == "facility" or w.noun(k) in one[k].lower() else " " + w.noun(k)) for k in reversed(order) if k in one)


def build(spec, role, lens, fmt, now=None):
    """The document, with its questions sent to the data service together."""
    if role == "partner" or isinstance(spec, dict) and spec.get("audience") == "partner":
        if not policy.made_up(getattr(lens, "base", None)):
            raise Denied(403, policy.NO_PARTNER_VERSION)  # before anything is asked
        if isinstance(spec, dict) and any(isinstance(x, dict) and isinstance(x.get("query"), dict) and "_given" in x["query"] for x in spec.get("sections") or []):
            raise Denied(403, "Figures handed over by another service can't go into a partner version. Make it from the report itself")  # nobody can tell which address they came from
        lens.for_partners()
    if isinstance(lens, Lens):
        check_spec(spec, policy.config()["limits"])
        try:
            dry = Listing(lens, lens.pack(), lens.pack_yaml())
            write_out(spec, role, dry, fmt, now)
        except Exception:
            pass  # the real reading below says what is wrong
        else:
            if dry.asked:
                qs = [q for q, _ in dry.asked]
                # Someone who sees one district, or a report about one, is shown wards instead: that question goes along too.
                order = policy.config()["place_order"]
                wd = Words(lens.pack(), policy.catalogue(), policy.config())
                for q in list(qs):
                    d = q.get("dimension")
                    if picked(q, wd) and every_place(q, wd):
                        qs.append(every_place(q, wd))
                    if q.get("kind") == "breakdown" and d in order[:-1] and (role in ("district", "supervisor") or any(f.get("dimension") == d and f.get("op", "eq") == "eq" for f in q.get("filters") or [])) and q.get("limit", 12) != 500:
                        qs.append({**q, "dimension": order[order.index(d) + 1]})
                lens.ahead(qs, dry.asked[0][1])
    return write_out(spec, role, lens, fmt, now)


def write_out(spec, role, lens, fmt, now=None):
    """The document. `fmt` only sets how many rows a section may hold."""
    cfg = policy.config()
    lim = cfg["limits"]
    check_spec(spec, lim)
    spec = {**spec, "sections": dashboard.sections(spec["sections"])}
    given = len(spec["sections"])
    partner = spec.get("audience") == "partner" or role == "partner"
    signed_in = getattr(getattr(lens, "who", None), "signed_in", False)
    pack = lens.pack()
    # The partners' own tables hold totals only, and an empty number there was left out on purpose.
    totals_only = "partner" in str(pack.get("pack"))
    w = Words(pack, policy.catalogue(), cfg)
    w.campaign = one_line(spec.get("campaign"), 120)
    cfg["bands"] = policy.limits([d.get("hint") for k, d in w.dims.items() if "status" in k], cfg["bands"])
    policy.use_bands(cfg["bands"])
    zone = policy.time_zone(one_line(spec.get("campaign"), 160))
    words_.use_zone(zone)
    pack_yaml = ""
    pack_yaml = lens.pack_yaml()
    if pack_yaml:
        w.add_formulas(pack_yaml)
    defs = policy.definitions(pack, pack_yaml, cfg)
    c = pack["catalogue"]
    w.raw_labels = {x["key"]: x["label"] for x in c["dimensions"] + c["measures"]}
    lc = policy.lens_config()
    data_time = parse_time(now or lc["now"] or datetime.now(timezone.utc).replace(microsecond=0).isoformat())
    now_s = data_time.strftime("%Y-%m-%dT%H:%M:%SZ")
    max_rows = lim["sheet_rows"] if fmt in ("xlsx", "csv") else lim["doc_rows"]
    filters = [{"dimension": f["dimension"], "op": f.get("op", "eq"), "value": f["value"]} for f in spec.get("filters") or []]
    doc = {
        "title": partner_title(spec, policy.catalogue()) if partner else one_line(spec.get("title"), 160) or "Untitled report", "subtitle": "" if partner else one_line(spec.get("subtitle"), 240), "zone": zone, "how": "" if signed_in else " (simulated)", "reader": "partner" if partner else role,  # a partner version is passed on, so it doesn't name the role of who made it
       
        "campaign": one_line(spec.get("campaign"), 160) or "All campaigns in the data", "audience": "partner" if partner else "internal", "role": role,
        "upto": upto(data_time), "data_time": when(data_time), "data_day": day(data_time), "now": now_s, "generated": when(datetime.now(timezone.utc)),
        "filters": [filter_words(f, w) for f in filters], "synthetic": cfg["synthetic_words"] if cfg.get("synthetic") else None,
        "created_by": one_line(spec.get("createdBy"), 60), "source_name": cfg["source_name"], "source_words": cfg["source_name"] + " when this file was made", "source_kind": pack.get("source"),
        "sections": [], "definitions": [], "notes": [], "bands": cfg["bands"], "raw_filters": filters,
    }
    doc["campaign_name"] = one_line(spec.get("campaign"), 160) or "All campaigns"
    doc["id"] = one_line(spec.get("id") or spec.get("title"), 120) or "report"
    if fmt == "superset":
        doc["pack"] = {"yaml": pack_yaml, "tenant": lc["tenant"]}
        doc["dim_labels"] = {k: w.label(k) for k in w.dims}
    if cfg.get("past_campaign"):
        doc["campaign"] = f"{doc['campaign']} ({cfg['past_words'].lower()})"
    rules = small.Rules(defs, cfg) if partner else None
    if partner:
        # Nobody can check a rate for small numbers without knowing what it is made of.
        w.safe -= {k for k in w.measures if not (defs.get(k) or {}).get("agg") and not (defs.get(k) or {}).get("derived")}
    # Titles written in the catalogue are ours, so partners may read them. A title someone typed may hold a figure.
    curated = {x.get("title") for r in policy.catalogue().get("reports") or [] for x in r.get("sections") or []}
    if partner:
        spec = {**spec, "sections": [s for s in spec["sections"] if not kept_from_partners(s)]}
    kept_back = partner and len(spec["sections"]) < given
    undated = False
    if partner:
        spec, undated = ranges.for_partners({**spec, "campaign": one_line(spec.get("campaign"), 160)}, policy.catalogue(), w, data_time)
    dates = ranges.Dates({**spec, "campaign": one_line(spec.get("campaign"), 160)}, policy.catalogue(), w, data_time)
    known, shadows, todo, pins, own, brought, alone, placed = None, [], [], [], [], [], [], []
    dropped, used, hidden, blurred = 0, {}, set(), False
    for i, s in enumerate(spec["sections"]):
        show = s.get("show", "table")
        sec = {"id": one_line(s.get("id") or f"s{i+1}", 60), "title": one_line(s.get("title"), 160) or f"Section {i+1}", "note": clean(s.get("note"), 2000).replace("**", "").strip(), "show": show,
               "text": clean(s.get("text")).strip(), "status": "ok", "message": "", "columns": [], "rows": [], "query": {}, "total": 0}
        q = s.get("query") or None
        cleared = not partner or s.get("internalOnly") is False
        if not cleared:
            # Words are for partners only when marked so: a missing mark means internal.
            kept_back |= bool(sec["note"] or sec["text"])
            sec["note"] = sec["text"] = ""
        if supplied.wants(s):
            if not cleared:
                dropped += 1
                continue
            if partner:  # every number for partners comes from the data service's partner address. Where these came from can't be checked
                sec.update(status="refused", message="Figures from outside the reporting data service can't go into a version for partners.")
                doc["sections"].append(sec)
                continue
            brought += supplied.fill(sec, s, partner, role == "analyst")
            doc["sections"].append(sec)
            if sec["status"] == "ok":
                own.append(sec)
            continue
        if show == "text" and not q:
            if sec["text"]:  # an empty text part is a prompt to its author, not something to print
                sec["status"] = "text"
                if dashboard.is_heading(s):
                    sec.update(text="", note="", heading=True)
                doc["sections"].append(sec)
            continue
        if not q:
            sec.update(status="refused", message="This section has no question to answer yet.")
            doc["sections"].append(sec)
            continue
        q = json.loads(json.dumps(dates.follow({**s, "query": q}) if q.get("kind") else q))
        s = {**s, "query": json.loads(json.dumps(q))}
        if partner:
            if s.get("mapMeasure") and w.internal(s["mapMeasure"]):
                dropped += 1
                continue
            q, gone = for_partner(q, w)
            dropped += gone
            if q is None:
                continue
            if not cleared and sec["title"] not in curated:
                sec["title"] = neutral(q, w)
        if q.get("kind") == "rows":
            keep = [x for x in q.get("columns") or [] if x not in w.sensitive]
            hidden |= set(q.get("columns") or []) - set(keep)
            q["columns"] = keep
        have = [json.dumps(f, sort_keys=True) for f in q.get("filters") or []]
        ck = w.campaign_key(q)
        # Tables about areas name the campaign with their own field.
        mine = [{**f, "dimension": ck} if ck and policy.matches(cfg["campaign_dimension"], f["dimension"]) else f for f in filters]
        q["filters"] = (q.get("filters") or []) + [f for f in mine if json.dumps(f, sort_keys=True) not in have]
        split = [q.get("dimension"), q.get("by"), *(q.get("columns") or []), *(f.get("dimension") for f in q["filters"] if f.get("op", "eq") == "eq")]
        if ck and not any(policy.matches(cfg["campaign_dimension"] + "|^campaign_type$", d) for d in split if d):
            if known is None:
                try:
                    known = {r["group"] for r in lens.ask({"kind": "breakdown", "dimension": "campaign", "measure": "records", "limit": 50}, now_s)["data"]["rows"]}
                except Refused:
                    known = set()
            if spec.get("campaign") in known:
                q["filters"].append({"dimension": ck, "op": "eq", "value": spec["campaign"]})
                added = f"Campaign is {one_line(spec['campaign'], 160)}"
                if not doc["filters"]:
                    doc["filters"].append(added)
            else:
                sec.update(status="refused", query=q, message="Choose one campaign first. Without it, children in one campaign and households in another would be added together.")
                doc["sections"].append(sec)
                continue
        if not q["filters"]:
            q.pop("filters")
        try:
            others = [x["query"] for j, x in enumerate(spec["sections"]) if j != i and isinstance(x.get("query"), dict)]
            q, sec["title"], out = places.deepen(q, sec["title"], lambda x: lens.ask(asking(x, cfg), now_s)["data"], w, cfg, partner, others)
            if out and others:
                alone.append(sec["title"])
                continue
            if out and q["kind"] == "breakdown" and not q.get("compute"):
                # The report's only part: one figure, under the name of the place the report is about, not of the bigger place around it.
                sec["title"] = places.untitle(sec["title"], q["dimension"], w, cfg)
                q = {k: v for k, v in q.items() if k not in ("dimension", "by", "limit", "sort", "sortBy", "share", "other")} | {"kind": "value"}
                sec["show"] = "kpi"
        except Refused:
            pass  # asked again below, which says why
        except Unavailable as e:
            raise Unavailable(f"no file was made, because “{sec['title']}” could not be read: {one_line(e, 200)}. Try again in a minute") from e
        sec["query"] = q
        try:
            if q.get("kind") == "rows" and not q["columns"]:
                raise Refused("Every column of this list is marked sensitive, so it is left out of files.")
            ask, extra = q, []
            if partner and q.get("compute") and "measure" in q:
                # Steps such as running totals would show small counts by subtraction, so the plain figures are checked too.
                base = {k: v for k, v in q.items() if k not in ("compute", "share", "other")}
                more = rules.helpers(base)
                b2 = {**base, "measures": [*(base.get("measures") or []), *more]} if more else base
                c2, r2 = table(b2, lens.ask(b2, now_s)["data"], w)
                for c in c2:
                    c["helper"] = c["key"] in more
                shadows.append((sec, {"id": sec["id"], "query": base, "columns": c2, "rows": r2}))
            elif partner and "measure" in q:
                if q.get("compare") and not rules.count(q["measure"]):
                    q.pop("compare")  # the period before can't be checked for a rate
                extra = rules.helpers(q)
                if extra:
                    ask = {**q, "measures": [*(q.get("measures") or []), *extra]}
            if q["kind"] == "points":
                homes = maps.homes_in(q, cfg)
                ask = asking(q, cfg)
            if q["kind"] == "rows":
                ask = {**q, "limit": min(max_rows, int(q.get("limit", 50))) + 1}  # one more than shown, to know whether there are more
            try:
                ans = lens.ask(ask, now_s)
            except NotAsked:
                raise
            except Refused:
                if q["kind"] != "rows":
                    raise
                ans = lens.ask(q, now_s)
            cols, rows = table(ask, ans["data"], w)
            said = [clean(x, 300) for x in [*(ans["data"].get("notes") or []), ans["data"].get("computed")] if x]
            sec["describes"] = "" if extra else one_line(ans.get("describes"), 1500)
            for c in cols:
                if c["key"] in extra:
                    c["helper"] = True
            if q["kind"] == "points" and maps.place_of(q, cfg):
                all_places = {r[[c["key"] for c in cols].index(maps.place_of(q, cfg))] for r in rows} - {None, ""}
                cols, rows = maps.by_place(q, cols, rows, w, homes, partner)
                if len(rows) < len(all_places):
                    gone_places = len(all_places) - len(rows)
                    said.append(f"{gone_places} {'place' if gone_places == 1 else 'places'} with fewer than {cfg['squares']['least']} positions, or none, left off the map")
                blurred |= bool(homes)
                if s.get("mapMeasure"):
                    vq = maps.value_question(s["mapMeasure"], q, w)
                    more = [m for m in rules.helpers(vq) if m not in (vq.get("measures") or [])] if partner else []
                    va = {**vq, **({"measures": [*(vq.get("measures") or []), *more]} if vq.get("measures") or more else {})}
                    vc, vr = table(va, lens.ask(va, now_s)["data"], w)
                    for c in vc:
                        c["helper"] = c["key"] in more
                    pins.append((sec, {"id": sec["id"], "query": vq, "columns": vc, "rows": vr, "status": "ok", "show": "table"}))
            sec["columns"] = cols
            sec["total"] = len(rows)
            cut = max_rows if q["kind"] not in ("rows", "points") else min(max_rows if q["kind"] == "rows" else 5000, int(q.get("limit", 50)) if q["kind"] == "rows" else 5000)
            if len(rows) > cut:
                rows = rows[:cut]
                sec["cut"] = True
                sec["message"] = f"Showing the first {cut:,}; there are more." if q["kind"] == "rows" else f"Showing the first {cut:,} of {sec['total']:,} rows."
            if q["kind"] == "breakdown" and len({r[0] for r in rows}) == int(q.get("limit", 12)):
                sec["maybe_more"] = True
                many = len(rows) if "_given" in q else q.get("limit", 12)  # finished rows: their question's limit counts only groups of the first column
                sec["message"] = f"Showing {'the lowest' if q.get('sort') == 'asc' else 'the top'} {many}; there may be more." if q.get("sortBy", "value") in ("value", "measure") else f"Showing {len(rows)}; there may be more."
            if said:
                sec["message"] = " ".join([sec["message"], *(x[:1].upper() + x[1:].rstrip(".") + "." for x in said)]).strip()
            if q["kind"] == "points" and not maps.place_of(q, cfg):
                if homes:
                    cols, rows, say = maps.squares(rows, cols, cfg)
                    sec["columns"], sec["total"], sec["squares"] = cols, len(rows), True
                    sec["message"] = f"{sec['message']} {say}".strip()
                rows = [r if homes else [round(v, 2) if c.get("format") == "geo" and isinstance(v, float) else v for v, c in zip(r, cols)] for r in rows]
                blurred = True
            sec["rows"] = rows
            wq = None if partner or not rows else every_place(q, w)
            if wq and (picked(q, w) or sec.get("maybe_more")):
                try:
                    ec, er = table(wq, lens.ask(wq, now_s)["data"], w)
                    sec["every"] = {"query": wq, "columns": ec, "rows": er}
                except Refused:
                    pass
            nq = None if partner else few_named(q, w)
            if nq:
                try:
                    fc, fr = table(nq, lens.ask(nq, now_s)["data"], w)
                    sec["few_named"] = sorted({cell(r[0], fc[0]) for r in fr if r[0]})
                except Refused:
                    pass
            if not rows or (q["kind"] == "value" and all(v is None or (c["key"] == "_n" and not v) for v, c in zip(rows[0], sec["columns"]))):
                sec.update(status="empty", message="No records match this section's dates and filters.", rows=[])
        except Refused as e:
            why = one_line(e, 700)
            if totals_only and re.search(r"no time column|campaign_day", why):
                why = "Partners' figures are kept for each cycle, not each day, so single days can't be shown."
            elif totals_only and q.get("kind") == "points":
                why = "Partners get totals by district, not the positions of places, so there is no map."
            sec.update(status="refused", message=why)
        except Unavailable as e:
            # A file with a hole in it reads as "there is nothing", so there is no file.
            raise Unavailable(f"no file was made, because “{sec['title']}” could not be read: {one_line(e, 200)}. Try again in a minute") from e
        sec["before"] = before(q)
        sec["words"] = query_words(q, w, data_time, [*filters, *(f for f in q.get("filters") or [] if sec["note"] and few_out(f))], s.get("mapMeasure"))  # the list's note says who is left out
        if role == "analyst" and sec["status"] in ("ok", "empty"):
            sec["sql"] = clean((lens.explain(q) or {}).get("sql"), 6000)
        doc["sections"].append(sec)
        todo.append(sec)
        placed.append((s, sec))
    parts = [s for s, _ in placed]
    dates.settle(parts)
    area = own_area(lens, w, now_s, getattr(getattr(lens, "who", None), "role", None) or getattr(getattr(getattr(lens, "lens", None), "who", None), "role", None)) if role != "national" else None
    doc["area"] = f"{area[1]} ({w.label(area[0])}). This person sees no other area" if area else None
    for s in todo:
        if s["query"].get("kind") == "value" and w.per_cycle(s["query"].get("measure")) and "cycle" not in s["title"].lower():
            s["title"] += ", once per cycle"
    if dates.mixed or dates.span:
        # Every part says which dates it covers, in the shared words.
        for s, sec in placed:
            sec["days"] = dates.words(s, sec["query"])
            sec["title"] = re.sub(r"(?i),? last cycle$", "", sec["title"]) or sec["title"]  # the dates say which cycle
            if sec["days"].lower() not in sec["title"].lower() and not (dates.whole and sec["days"] == ranges.NONE):
                sec["title"] = f"{sec['title']}, {sec['days']}"
            whole = dates.of(sec["query"])
            if dates.set and dates.span and whole and whole[0] == "cycle":
                p = next((p for p in dates.periods if p["campaign"] == dates.campaign and p["cycle"] == whole[1]), None)
                if p and (p["from"], p["to"]) != dates.span:
                    why = f"{'A map shows' if sec['query'].get('kind') == 'points' else 'This part shows'} one cycle at a time: here {one_line(whole[1], 60)}." if dates.whole else f"{'Maps show whole cycles' if sec['query'].get('kind') == 'points' else 'This is counted for whole cycles'}, so this covers all of {one_line(whole[1], 60)}, not only {ranges.days(*dates.span)}."
                    sec["note"] = f"{sec['note']} {why}".strip()
    if dates.whole:
        mine = [p for p in dates.periods if p["campaign"] == dates.campaign]
        a, b = mine[0]["from"], mine[-1]["to"]
        over = ranges.time(b, b)["to"] <= now_s
        doc["days"], doc["whole"], doc["odd"] = ranges.NONE, True, len(dates.odd)
        doc["upto"] = f"Data for the whole campaign, {ranges.days(a, b)}" if over else "Data for the whole campaign so far"
    elif dates.span:
        doc["days"], which = ranges.days(*dates.span), dates.which()
        doc["upto"] = f"Data for {doc['days']}" + (f" ({which})" if which else "")
        doc["odd"] = len(dates.odd)
        if doc["days"].lower() not in doc["title"].lower():
            doc["title"] = f"{doc['title']}: {doc['days']}"
    elif not dates.mixed:
        mine = [p for p in dates.periods if p["campaign"] == dates.campaign]
        one = {dates.of(s["query"]) for s in parts}
        if mine and (one == {None} or None in one):
            a, b = min(p["from"] for p in mine), max(p["to"] for p in mine)
            if ranges.time(b, b)["to"] <= now_s:
                doc["upto"], doc["whole"] = f"Data for the whole campaign, {ranges.days(a, b)}", True
    if dates.mixed:
        doc["upto"] = "Data for different dates: each part says which"
    doc["mixed"] = dates.mixed
    last = last_data(lens, {"campaign": spec["campaign"]} if spec.get("campaign") else {}, w, cfg, now_s, zone)
    doc["last"] = last
    day_iso = (data_time - timedelta(seconds=1)).date().isoformat()
    fresh = "" if last == "" else "Data up to " + (last or ranges.days(day_iso, day_iso))
    if doc["upto"].startswith("Data up to") and fresh:
        doc["upto"] = fresh
    norm = lambda f: json.dumps({"op": "eq", **f}, sort_keys=True)
    lists = [{norm(f) for f in s["query"].get("filters") or [] if isinstance(f, dict)} for s in parts]
    shared = [json.loads(x) for x in sorted(set.intersection(*lists) if lists else [])]
    limits = filters + [f for f in shared if norm(f) not in {norm(x) for x in filters}]
    open_ = [f for f in limits if not (partner and w.internal(f["dimension"]))]
    doc["limits"] = limit_words(open_, w)
    named = place_words(open_, w) if fmt in PAGES and not doc["subtitle"] else ""
    if named:
        doc["subtitle"] = named
    several = next((f for f in limits if f.get("op") == "in" and isinstance(f.get("value"), list) and w.place(f["dimension"])), None)
    doc["several"] = limit_words([several], w).split(":")[0].lower() if several else ""
    doc["fresh"] = fresh
    # The lines under the title: which dates, how new the data is, and what the report is limited to.
    doc["under"] = list(dict.fromkeys(x for x in (doc["upto"], fresh, limit_words([f for f in open_ if not place_words([f], w)], w) if named else doc["limits"]) if x))
    ends = f" The last data is from {last}." if last else f" This campaign has no records{' in ' + area[1] if area else ''} yet." if last == "" else ""
    for s in todo:
        if s["status"] == "empty":
            when_ = s.get("days") if s.get("days") not in (None, ranges.NONE) else ""
            said = f"No records {'' if when_.startswith(('on ', 'up to ')) else 'for '}{when_}" if when_ else "No records match this section's dates and filters"
            s["message"] = said + (f" in {area[1]}, the only area this person may see." if area else ".") + ends
    doc["parts_first"] = changed(spec, policy.catalogue())
    head = None if dates.mixed else answer.plan(spec, defs, w, cfg, partner, area[0] if area else None, [s for s in parts if s not in dates.odd] if dates.span else parts, dates)
    levels = ["state", *cfg["place_order"]]
    asked = [levels.index(f["dimension"]) for f in filters + (head["filters"] if head else []) if f.get("op", "eq") == "eq" and f["dimension"] in levels]
    if area and max(asked, default=-1) < levels.index(area[0]):  # the figures are this person's place only, so that is the name they carry
        doc["place"] = area[1]
    aside = {}
    for part in ("value", "places"):
        if not head or not head[part]:
            continue
        aq = dict(head[part])
        ck = w.campaign_key(aq)
        aq["filters"] = [{**f, "dimension": ck} if ck and policy.matches(cfg["campaign_dimension"], f["dimension"]) else dict(f) for f in head["filters"]]
        if head["time"]:
            aq["time"] = head["time"]
        if ck and spec.get("campaign") and not any(policy.matches(cfg["campaign_dimension"], f["dimension"]) for f in aq["filters"]):
            aq["filters"].append({"dimension": ck, "op": "eq", "value": spec["campaign"]})
        x = {"id": f"_{part}", "title": "", "query": aq, "columns": [], "rows": [], "status": "ok", "show": "table"}
        try:
            extra = [m for m in rules.helpers(aq) if m not in aq["measures"]] if partner else []
            real = {**aq, "measures": [*aq["measures"], *extra]}
            x["columns"], x["rows"] = table(real, lens.ask(real, now_s)["data"], w)
            for col in x["columns"]:
                col["helper"] = col["key"] in extra
            aside[part] = x
        except Refused:
            pass
    few = any(s.get("small") for s in own)
    if partner:
        done = [s for s in todo if s["status"] == "ok"]
        hid, _ = small.protect([s for s in done if not s["query"].get("compute")] + [x for _, x in shadows] + [x for _, x in pins] + list(aside.values()), rules, data_time)
        few |= hid
        for s, x in shadows:
            if x["small"]:
                s.update(status="refused", rows=[], message="Too few to show: this section is worked out from counts under 10.")
    if totals_only:
        for x in todo + [x for _, x in pins] + list(aside.values()):
            for r in x["rows"]:
                for i, c in enumerate(x["columns"]):
                    if c["kind"] == "measure" and r[i] is None and c["key"] in w.measures:
                        r[i], x["small"] = small.HELD, True
    for sec, x in pins:
        if sec["status"] == "ok":
            add_band(x, w, cfg)
            maps.join(sec, x, w)
            sec["small"] = bool(x.get("small"))
            if (sec.get("band") or {}).get("derived") and not any(c["key"] in ("records", "facility_records") for c in x["columns"]):
                sec["band"]["activity"] = False
    if "places" in aside:
        add_band(aside["places"], w, cfg)
    for sec in todo + own:
        q = sec["query"]
        if sec["status"] == "ok":
            if not sec.get("pin"):
                add_band(sec, w, cfg)
            if q["kind"] == "points" and any(r[1] == maps.MIXED for r in sec["rows"]):
                n = sum(r[1] == maps.MIXED for r in sec["rows"])
                sec["message"] = f"{sec['message']} {n} {'place' if n == 1 else 'places'} had a different status in each cycle: keep one cycle to see it.".strip()
            if sec.get("every"):
                add_band(sec["every"], w, cfg)
            # Whether the rows on show are all there are, so that a count of them says something about the area.
            sec["whole"] = not (picked(q, w) or any(few_out(f) for f in q.get("filters") or []) or sec.get("maybe_more") or sec.get("cut"))
            pivot(sec, w)
            sec["takeaway"] = takeaway(sec, w)
            sec["quiet"] = [] if partner or sec.get("supplied") else quiet(sec, w)
            sec.pop("every", None)
            tidy(sec)
            band = sec.get("band") or {}
            # Worth telling someone who reads nothing else: a status count, a place, or a change over time. Not "Most visits: Absent".
            sec["finding"] = sec.get("days") == (doc.get("days") if dates.span else None) and bool(sec["takeaway"]) and not sec.get("supplied") and (bool(band) or q["kind"] == "series" or w.place(q.get("dimension") or "") or bool(sec.get("pin")))
            if sec.get("supplied"):
                continue
            if sec.get("small"):
                sec["message"] = (sec["message"] + " Small numbers are not shown.").strip()
        ms = [q.get("measure"), *(q.get("measures") or []), next((x["query"]["measure"] for s2, x in pins if s2 is sec), None)]
        for st in (q.get("compute") or {}).get("steps") or []:
            ms.append(st.get("to"))
        for m in ms:
            if m in w.measures:
                used.setdefault(m, []).append(sec["title"])
        m = w.measures.get(q.get("measure")) or {}
        sec["good"] = m.get("good") or "none"
        sec["nature"] = m.get("nature")
        sec["no_total"] = policy.matches(cfg["no_total_dimension"], q.get("dimension")) or (bool(sec.get("grid")) and policy.matches(cfg["no_total_hint"], m.get("hint")))
        for col in sec["columns"]:
            col["no_total"] = policy.matches(cfg["no_total_hint"], (w.measures.get(col["key"]) or {}).get("hint"))
            if col["kind"] == "dim":
                col["place"] = w.place(col["key"])
            elif col["key"] in w.measures:
                col["nature"] = w.measures[col["key"]].get("nature") if not col.get("computed") else None
    for m, where in used.items():
        x = w.measures[m]
        doc["definitions"].append({"key": m, "label": w.label(m), "plain": one_line(x.get("plain") or x.get("hint") or "", 400), "formula": only_with_target(m, one_line(x.get("formula") or "", 400), defs, cfg), "used": sorted(set(where))})
    doc["definitions"] += brought
    doc["answer"] = answer.write(doc, head, aside.get("value"), aside.get("places"), w, partner)
    if fmt in PAGES and not doc["parts_first"] and (gone := zeros(doc, w)):
        if doc["answer"] and doc["answer"]["status"]:
            doc["answer"]["detail"] = f"{doc['answer']['detail']} {gone}".strip()
        else:
            doc["notes"].append(("Zero", gone))
    doc["sections"] = dashboard.headings(doc["sections"])
    asked_ = [s for s in doc["sections"] if s["query"]]
    if asked_ and not any(s["status"] in ("ok", "text") for s in doc["sections"]) and any(s["status"] == "empty" for s in asked_):
        where = area[1] if area else doc["limits"]
        doc["parts_first"] = False
        doc["answer"] = {"line": f"{doc['campaign_name']}: no records" + (f" for {doc['days']}" if doc.get("days") and not dates.whole else "") + (f" in {area[1]}" if area else f" ({where})" if where else ""), "status": None, "title": "", "next": "", "places": [], "detail": (ends.strip() or "Nothing was recorded for these dates and filters.")}
    b = cfg["bands"]
    derived = [s for s in doc["sections"] if (s.get("band") or {}).get("derived")]
    if not derived and (doc["answer"] or {}).get("status") and aside.get("places", {}).get("band"):
        derived = [aside["places"]]
    if derived:
        lo, hi = b["low_below"], b["high_from"]
        rule = f"Low is under {lo:.0%}, Moderate is {lo:.0%} to under {hi:.0%}, High is {hi:.0%} or more. No target means no target was set, so coverage can't be worked out."
        if any(s["band"]["activity"] for s in derived):
            rule += f" Low activity is under {b['low_activity_under']} records and is shown instead of a coverage status."
        if any(r[s["band"]["col"]] == "NOT REPORTED" for s in derived for r in s["rows"]):
            rule += " Not reported means there were none."
        if any(r[s["band"]["col"]] == NONE_SENT for s in derived for r in s["rows"]):
            rule += " A place that sent no records has no coverage and no status: it says No records, never 0%. Its target still counts in the totals."
        doc["notes"].append(("Status", f"Status comes from {derived[0]['band']['from']}. " + rule))
    for s in doc["sections"]:
        ks = [c["key"] for c in s["columns"]]
        if s["status"] == "ok" and s["query"] and not s.get("grid") and all(k in ks for k in ("treated", "target", "target_achievement")):
            t, g, v = (ks.index(k) for k in ("treated", "target", "target_achievement"))
            if any(all(isinstance(r[i], (int, float)) for i in (t, g, v)) and r[g] and abs(r[t] / r[g] - r[v]) > 1e-6 for r in s["rows"]):
                doc["notes"].append((w.label("treated"), f"{w.label('treated')} counts every treatment, also in facilities with no target. {w.label('target_achievement')} counts only facilities with a target, so in some rows it is lower than {low(w.label('treated'))} divided by {low(w.label('target'))}."))
                break
    if partner:
        if undated:
            doc["notes"].append(("Dates", ranges.PARTNER_DATES))
        doc["notes"].append(("Partner version", "Parts kept for internal use, such as data quality, notes and written conclusions, are left out of this version. Partners get fewer parts than our own staff." if dropped or kept_back else "This is the partner version. The internal report can have more parts."))
        doc["notes"].append(("Small numbers", ("Counts of people, visits and events from 1 to 9 are shown as “Under 10”, and rates based on them, or on fewer than 10, as “Too few to show”. "
            "“Not shown” marks a larger number that would give a small one away, and totals are left out where they would. A count of 0 is shown as 0. Targets and stock are not affected.")
            + ("" if few else " Nothing in this file was that small.")))
    if blurred:
        doc["notes"].append(("Locations", "Pins stand at the average position of each place's records. No single home is shown, and homes with no place are counted in map squares, squares and places with fewer than five homes are left out, and other spots are rounded to about 1 km."))
    if own:
        names = " and ".join(sorted({s["supplied"] for s in own}))
        doc["notes"].append((f"Parts from {names}", ", ".join(s["title"] for s in own) + f". These figures came with the report from {names}. The reporting data service did not check them."))
        doc["source_words"] += f", except the parts marked “From {names}”"
    if hidden:
        doc["notes"].append(("Left out", "Columns marked sensitive in the catalogue are never put in files: " + ", ".join(w.label(k) for k in sorted(hidden)) + "."))
    if alone:
        doc["notes"].append(("Left out", "; ".join(alone) + ". Only one place is in this report, so there was nothing to compare."))
    if zone:
        doc["notes"].append(("Times", f"Clock times are in the campaign's time zone ({zone.split('/')[-1].replace('_', ' ')} time)."))
    if not doc["filters"]:
        doc["notes"].append(("Filters", (f"No report-wide filter was set, so figures cover {area[1]}, the only area this person may see" if area else "No report-wide filter was set, so figures cover every area in the data") + ", unless a section says otherwise."))
    doc["notes"].append(("Role", f"Made for the “{doc['reader']}” role. The data service gave only what {'partners' if partner else 'this person'} may see. " + (("A schedule made it, with the rights they have now." if lens.who.scheduled else "They were signed in.") if signed_in else "The sign-in is simulated in this demonstration: anyone could choose this person.")))
    if not doc["sections"]:
        doc["sections"].append({"id": "none", "title": "No parts for partners" if partner else "No parts to show", "note": "", "show": "text", "text": "Every part of this report is for internal use, so its partner version is empty. Its author can mark parts for partners." if partner else "No part of this report applies here. The notes say why.",
                                "status": "text", "message": "", "columns": [], "rows": [], "query": {}, "total": 0})
    return stored_as_printed(doc) if partner else doc


def band_of(v):
    """Which of the three coverage colours an exact share gets."""
    b = policy.bands()
    return None if not isinstance(v, (int, float)) else "bad" if v < b["low_below"] else "good" if v >= b["high_from"] else "warn"


def stored_as_printed(doc):
    """Partner versions: what a file stores is what it prints, so all formats agree. Done once, here, for every format: the cell behind 83.5%
    holds 0.835, and so do charts, hidden sheets, workbooks inside Word and PowerPoint, CSV and Superset."""
    for s in doc["sections"]:
        # One list per column, not a dict: the document goes to the drawing process as JSON, where a number as a key would turn into text.
        s["tones"] = [[band_of(r[i]) for r in s["rows"]] if c.get("format") == "percent" and c["kind"] == "measure" else None for i, c in enumerate(s["columns"])]
        for t in (s, s.get("grid")):
            if t:
                t["rows"] = [[printed(v, c.get("format", "number")) if c["kind"] == "measure" else v for v, c in zip(r, t["columns"])] for r in t["rows"]]
    return doc


def table_of(sec):
    """The columns and rows a reader sees: the grid when the answer is split, else the answer."""
    g = sec.get("grid")
    return (g["columns"], g["rows"]) if g else (sec["columns"], sec["rows"])


def totals(sec):
    """A total per column, only where adding up is right and nothing was cut. None otherwise."""
    cols, rows = table_of(sec)
    if sec["query"].get("kind") not in ("breakdown", "series") or sec.get("cut") or sec.get("maybe_more") or len(rows) < 2 or (sec["query"].get("by") and not sec.get("grid")) or sec["query"].get("compute"):
        return None
    if sec.get("grid") and sec["query"]["kind"] == "breakdown" and len(rows) >= int(sec["query"].get("limit", 12)):
        return None
    if sec.get("no_total"):
        return None
    out = [None] * len(cols)
    for i, c in enumerate(cols):
        ok = not c.get("no_total") and c["kind"] == "measure" and (c.get("nature") == "adds" or (c.get("series") and sec.get("nature") == "adds"))
        if ok and not any(isinstance(r[i], str) for r in rows):
            out[i] = sum(r[i] for r in rows if isinstance(r[i], (int, float)))
    if sum(bool(c.get("no_total")) for c in cols) > sum(v is not None for v in out):
        return None
    return out if any(v is not None for v in out) else None


def meta(doc):
    m = [("Campaign", doc["campaign"]), ("Data", doc["upto"][5].upper() + doc["upto"][6:]), ("Generated", doc["generated"]),
         ("Filters", "; ".join(doc["filters"]) or "None"), ("Version", "Partner" if doc["audience"] == "partner" else "Internal"), ("Role", f"{doc['reader'].capitalize()}{doc['how']}")]
    more = [("Last data", doc["fresh"][11:])] * bool(doc.get("fresh") and doc["fresh"] != doc["upto"]) + [("Area", doc["area"])] * bool(doc.get("area"))
    return m[:2] + more + m[2:]


def footline(doc):
    s = f"{doc['campaign']} · {doc['upto']}"
    return s


def gaps(sec):
    try:
        t = [datetime.fromisoformat(str(r[0])[:10]).toordinal() for r in sec["rows"]]
    except ValueError:
        return False
    step = {"day": 1, "week": 7, "month": 31, "quarter": 92, "year": 366}.get(sec["query"].get("grain", "day"))
    return bool(step) and any(b - a > step for a, b in zip(t, t[1:]))


def chartable(sec):
    """bar, columns, line, map or None: the drawing that suits this answer, whatever was asked for."""
    if sec["status"] != "ok":
        return None
    q, show = sec["query"], sec["show"]
    k = q.get("kind")
    if k == "points":
        return "map" if show in ("map", "bar", "line") else None
    vi = next((i for i, c in enumerate(sec["columns"]) if c["key"] == q.get("measure")), None)
    if vi is None or k in ("rows", "value"):
        return None
    if k == "series" and show in ("line", "bar", "map"):
        few = not sec.get("grid") and len(sec["rows"]) <= 31
        # A line across days with no data would draw activity that never happened.
        return "columns" if few and (show == "bar" or gaps(sec)) else "line"
    if k == "breakdown" and show in ("bar", "line", "map"):
        return "bar"
    return None


def chart_data(sec, max_groups=20):
    """Categories and series for a chart. Extra measures join only when they share the main one's unit."""
    cols, rows = table_of(sec)
    if sec.get("grid"):
        idx = list(range(1, len(cols)))[:6]
    else:
        vi = next(i for i, c in enumerate(cols) if c["key"] == sec["query"]["measure"])
        idx = [vi]
    shown = rows if sec["query"]["kind"] == "series" else rows[:max_groups]
    return {"cats": [cell(r[0], cols[0], short=True) for r in shown], "series": [(cols[i]["label"], [None if isinstance(r[i], str) else r[i] for r in shown]) for i in idx],
            "words": [[r[i] if isinstance(r[i], str) else "" for r in shown] for i in idx],
            "few": [str(r[sec["band"]["col"]]).upper() == "LOW ACTIVITY" for r in shown] if (sec.get("band") or {}).get("derived") and not sec.get("grid") else [False] * len(shown),
            "tones": sec["tones"][idx[0]][:len(shown)] if not sec.get("grid") and sec.get("tones") and sec["tones"][idx[0]] else [None if isinstance(r[idx[0]], str) else band_of(r[idx[0]]) for r in shown],
            "format": cols[idx[0]].get("format", "number"), "label": next(c["label"] for c in sec["columns"] if c["key"] == sec["query"]["measure"]),
            "left_out_groups": len(rows) - len(shown), "left_out_series": len(cols) - 1 - len(idx) if sec.get("grid") else 0,
            "coverage": policy.matches(policy.bands()["coverage_measure"], sec["query"]["measure"]) and cols[idx[0]].get("format") == "percent" and sec.get("good") != "down"}

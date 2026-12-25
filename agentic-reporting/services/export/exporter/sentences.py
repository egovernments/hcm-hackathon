"""The sentences a message says beside the file's own main sentence: the result in plain words, how the cycles went, and the result where the campaign
has started. The pages still say the same in ui/app/src/read/facts.mjs and started.mjs; tests/sentences.json holds both to one wording.
The first half only turns numbers into words. The second half asks for the numbers, always through the reader's own access to the data service, and
leaves a sentence out as soon as one figure behind it is refused, held back or missing. It never says that something is missing."""
import re

from . import policy
from .fmt import cell, number, one_line
from .lens import Denied, Refused, Unavailable
from .ranges import NONE, listed

# What each type of campaign counts, by its share of the target. A share that isn't here is never read as another campaign's.
AIMS = {"target_achievement": ("treated", "target", "treatments"), "net_coverage": ("nets_distributed", "target_nets", "nets")}
STARTED = "coverage_where_started"
LEFT = (("Postponed", "postponed"), ("Not started yet, as far as we can tell", "not started"), ("Starts later", "starting later"))
KNOWN_SILENT, UNKNOWN = "Started, no data synced yet", "No records, reason unknown"
WAITING = LEFT[1][0]
# What partners read in messages only, as today. False takes that sentence out everywhere.
PARTNER_LOOK = True  # which of their districts is furthest behind
PARTNER_TREND = True  # how the cycles went, from their own figures
SMALL = 5  # communities: under this many, no number of them is said
AROUND = ("campaign", "campaign_type", "country", "cycle", "campaign_day")


def pct(v):
    return number(v, "percent")


# ---- numbers into words

def reached(name, share, when="", done=None, target=None, many=False):
    counts = f": {number(done)} of {number(target)}" if done is not None and target is not None else ""
    return f"{name or 'The campaign'} reached {pct(share)} of {'their' if many else 'its'} target{when}{counts}."


def no_target(name, done, unit, when=""):
    return f"No target set for {name or 'this campaign'}{when}: {number(done)} {unit} given, and we can't say if that is enough."


def trend(cycles, clinics=(), unit="treatments", every=3):
    """cycles: [(number, share, target, records)] in order. clinics: [(name, target)] that sent nothing in the last one, after records in an earlier
    one. every: how many cycles the campaign has. None when it can't be said: a figure that was held back or is missing is never read as 0."""
    if len(cycles) < 2 or any(not isinstance(x, (int, float)) for c in cycles for x in c) or not any(r for *_, r in cycles):
        return None
    some, none = [c for c in cycles if c[1] > 0], [c for c in cycles if not c[1] > 0]
    if some and none:
        gone = f"no {'records' if not any(c[3] for c in none) else unit + ' recorded'} in cycle {' or '.join(str(c[0]) for c in none)}"
        a, z = some[0], some[-1]
        return f"It reached {pct(a[1])} in cycle {a[0]}; {gone}." if none[-1] is cycles[-1] or a is z else f"It had {pct(a[1])} in cycle {a[0]} and {pct(z[1])} in cycle {z[0]}; {gone}."
    (first, a, *_), (last, z, target, _) = cycles[0], cycles[-1]
    if abs(z - a) < .03:
        return f"It stayed about the same in {'all three cycles' if len(cycles) == 3 == every else 'both cycles' if len(cycles) == 2 else 'these cycles'}."
    left = target - sum(t for _, t in clinics)
    why = f", where {clinics[0][0] if len(clinics) == 1 else f'{len(clinics)} health facilities'} sent no records" if clinics and left > 0 and z * target / left - z >= .05 else ""
    return f"It {'fell' if z < a else 'rose'} from {pct(a)} in cycle {first} to {pct(z)} in cycle {last}{why}."


def started(overall, there, left, last=None):
    """The result where the campaign has started, when that explains the main figure. left: how many communities sent nothing in the last cycle, by
    the data's own word for why. last: the share where that cycle has started, None when it has started nowhere."""
    if not isinstance(overall, (int, float)) or not isinstance(there, (int, float)):
        return None
    out = [(left[k], w) for k, w in LEFT if left.get(k)]
    band = lambda v: 0 if v < policy.bands()["low_below"] else 2 if v >= policy.bands()["high_from"] else 1
    point = lambda v: int(v * 100 + .5)  # halves up, as the page compares them
    if not out or point(overall) == point(there) or there - overall < .05 and band(overall) == band(there):
        return None
    small = sum(left.values()) < SMALL or 0 < left.get(WAITING, 0) < SMALL
    if small and last is None and not left.get(KNOWN_SILENT) and not left.get(UNKNOWN):
        return None
    said = ", ".join(f"{n} {w}" if i else f"{n} {'community' if n == 1 else 'communities'} {w}" for i, (n, w) in enumerate(out))
    short = f"{pct(there)} where the campaign has started."
    return {"text": f"{short} {'That leaves out places that have not started.' if small else f'Left out: {said}.'}", "short": short}


def names(l):
    return " and ".join(", ".join(l).rsplit(", ", 1)) if len(l) < 5 else f"{', '.join(l[:3])} and {len(l) - 3} more"


def when_words(about, days):
    """(the days for the end of the sentence, whether they are days of their own). As messages have always said them."""
    if about.get("cycles"):
        return f" in {listed(about['cycles'])}", False
    if not about.get("from"):
        return "", False
    said = days_of(about)
    return (f" by {days[6:]}" if (days or "").startswith("up to ") else f" on {said}" if about["from"] == about["to"] else f" from {said}"), True


def days_of(about):
    from .ranges import days
    return days(about["from"], about["to"])


def figure(facts, where, when):
    """The result of a report that isn't about its target. facts: [(measure, label, number or None, text)], at most three, as its parts show them."""
    f = {k: (v, t) for k, _, v, t in facts if isinstance(v, (int, float))}
    many = lambda v, one, more=None: f"{number(v)} {one if v == 1 else more or one + 's'}"
    if "areas_flagged" in f:
        v = f["areas_flagged"][0]
        said = f"{many(v, 'area needs', 'areas need')} a look{where}" if v else f"No area stands out{where}"
    elif "households_missed" in f:
        said = f"{many(f['households_missed'][0], 'enrolled household')} still to visit{where}" + (f", {f['missed_rate'][1]} of those enrolled" if "missed_rate" in f else "")
    elif "tasks" in f:
        said = f"{many(f['tasks'][0], 'visit')} so far{where}" + (f", {f['success_rate'][1]} of them successful" if "success_rate" in f else "")
    else:
        (_, label, _, text), more = facts[0], facts[1:2]
        cap = lambda s: s[:1].upper() + s[1:]
        said = f"{cap(label)}{where}: {text}" + "".join(f". {cap(x[1])}: {x[3]}" for x in more)
    return said + (f",{when.removeprefix(' in').removeprefix(' from').removeprefix(' on')}" if when else "") + "."


# ---- what the report shows

def limits_of(doc, spec):
    """The filters behind the main sentence, or None when it is about more than places and days, such as girls only."""
    of = (doc.get("answer") or {}).get("of") or {}
    mine = of.get("filters") or []
    if not of:  # nothing to read, so what all its parts have in common
        parts = [s["query"].get("filters") or [] for s in doc["sections"] if s["query"]]
        mine = [f for f in parts[0] if all(f in p for p in parts)] if parts else []
    got = list({str(f): f for f in [*mine, *(spec.get("filters") or [])] if isinstance(f, dict)}.values())
    order = ["state", *policy.config()["place_order"]]
    ok = all(f.get("dimension") in AROUND or f.get("dimension") in order and f.get("op", "eq") in ("eq", "in") for f in got)
    return got if ok else None


def place(doc, filters):
    """(name, several places?) of what the main sentence is about; no name for the whole campaign."""
    order = ["state", *policy.config()["place_order"]]
    at = sorted((f for f in filters if f["dimension"] in order), key=lambda f: order.index(f["dimension"]))
    if at and isinstance(at[-1]["value"], list) and len(at[-1]["value"]) > 1:
        return names([one_line(x, 60) for x in at[-1]["value"]]), True
    if doc.get("place") or not at:
        return doc.get("place"), False
    v = at[-1]["value"]
    return one_line(v[0] if isinstance(v, list) and v else v, 60), False


def spot(doc, filters):
    """The same place where it isn't the subject, as messages write it: “Triavizu ward, Belepim”, “F1, Triavizu ward”."""
    name, many = place(doc, filters)
    at = {f["dimension"]: one_line(f["value"], 60) for f in filters if isinstance(f["value"], str)}
    if many or name not in (at.get("ward"), at.get("facility")):
        return name
    if name == at.get("facility"):
        return f"{name}, {at['ward']} ward" if "ward" in at else name
    return f"{name} ward, {at['lga']}" if "lga" in at else f"{name} ward"


def plain(doc, spec):
    """The main result as messages have always said it, or None when there is none."""
    filters, a = limits_of(doc, spec), doc.get("answer") or {}
    of, about = a.get("of") or {}, doc["about"]
    if filters is None or about.get("mixed"):
        return None
    name, many = place(doc, filters)
    when, own = when_words(about, of.get("days"))
    if aimless := doc.get("aimless"):
        return no_target(name, aimless[1], AIMS[aimless[0]][2], when) if aimless[0] in AIMS else None
    if of.get("measure") in AIMS and isinstance(of.get("value"), (int, float)) and of["text"][:1].isdigit():
        done, target = of.get("top"), of.get("bottom")
        shown = (own or many) and all(isinstance(x, (int, float)) and number(x) in a.get("detail", "") for x in (done, target))
        return reached(name, of["value"], when, *((done, target) if shown else ()), many=many)
    where = f" in {spot(doc, filters)}" if name else ""
    if "text" in of:
        same = {str(f) for f in filters}
        facts = [(of["measure"], of["label"], of["value"], of["text"])]
        for s in doc["sections"]:
            q = s.get("query") or {}
            if s["status"] == "ok" and q.get("kind") == "value" and s["rows"] and not q.get("time") and all(str(f) in same for f in q.get("filters") or []):
                i = next(i for i, c in enumerate(s["columns"]) if c["kind"] == "measure")
                facts += [(s["columns"][i]["key"], s["columns"][i]["label"], s["rows"][0][i], cell(s["rows"][0][i], s["columns"][i]))] if s["columns"][i]["key"] not in {x[0] for x in facts} else []
        return figure(facts[:3], where, when)
    have = {s["status"] for s in doc["sections"] if s["query"]}
    return f"Nothing recorded yet{where} for {doc['campaign_name']}{when}." if of or have and have <= {"empty"} else None


# ---- what has to be asked for

def more(doc, spec, lens):
    """Adds the trend and the result where the campaign has started. Only for a message: no file asks these questions."""
    doc["more"] = {"trend": None, "started": None, "look": ""}
    of, about, filters, partner = (doc.get("answer") or {}).get("of") or {}, doc["about"], limits_of(doc, spec), doc["audience"] == "partner"
    share = of.get("measure")
    if filters is None or share not in AIMS or not isinstance(of.get("value"), (int, float)) or about.get("mixed"):
        return
    ask = lambda q: lens.ask(q, doc["now"])["data"]
    if partner and PARTNER_LOOK:
        attempt(doc, "look", lambda: partner_look(ask, of, filters, about, doc))
    if about and not about.get("cycles") or place(doc, filters)[1]:
        return
    camp = next((f["value"] for f in filters if f["dimension"] == "campaign" and isinstance(f["value"], str)), None)
    all_ = [p["cycle"] for p in policy.catalogue().get("periods") or [] if p["campaign"] == camp and re.fullmatch(r"Cycle \d+", p["cycle"])]
    want = [c for c in all_ if c in about.get("cycles", all_)]
    if len(want) < 2 or len(want) != len(about.get("cycles", all_)):
        return
    base = [f for f in filters if f["dimension"] not in ("cycle", "campaign_day")]
    some = [{"dimension": "cycle", "op": "in", "value": want}] if len(want) < len(all_) else []
    last = {"dimension": "cycle", "op": "eq", "value": want[-1]}
    for name, make in (("trend", trend_of), ("started", started_of)):
        attempt(doc, name, lambda: make(ask, base, some, last, share, want, len(all_), partner, doc))


def attempt(doc, name, make):
    try:
        doc["more"][name] = make()
    except (Refused, Unavailable, Denied, KeyError, TypeError, StopIteration, OSError):
        pass  # this sentence is left out and nothing says so; the rest stays


def partner_look(ask, of, filters, about, doc):
    """The district of a partner's state that is furthest under the low line, as their messages have always said it. Nothing as soon as one district
    is held back, or a count is small: what is said about the others would point at it."""
    at = [f["dimension"] for f in filters if f["dimension"] in ("state", *policy.config()["place_order"])]
    if set(at) - {"state"} or not doc.get("place") and not at or place(doc, filters)[1]:
        return ""  # districts of exactly one state
    share = of["measure"]
    done, target, _ = AIMS[share]
    got = ask({"kind": "breakdown", "dimension": "lga", "measure": share, "measures": [done, target, "records"], "limit": 500, "filters": of["filters"], **({"time": of["time"]} if of.get("time") else {})})
    rows = [(r["group"], r["value"], r["values"][done], r["values"][target], r["values"]["records"]) for r in got["rows"]]
    return "" if got.get("truncated") else furthest(rows, about)


def furthest(rows, about):
    """rows: [(district, share, reached, target, records)] of all districts of one state."""
    few, low, held = policy.bands()["low_activity_under"], policy.bands()["low_below"], lambda r: not all(isinstance(x, (int, float)) for x in r[2:]) or not isinstance(r[1], (int, float)) and r[4] and r[3]
    if not rows or any(held(r) for r in rows):
        return ""
    behind = sorted((r for r in rows if r[4] >= few and r[3] and r[1] < low and (not about or r[2] >= few)), key=lambda r: r[2] - r[3])
    if not behind:  # nobody can say this of a district that sent nothing, or next to nothing
        return "" if about or any(r[4] < few or not r[3] for r in rows) else f"No district is under {number(low, 'percent').replace('.0%', '%')} of its target."
    name, value, d, t, _ = behind[0]
    if about and (t - d < few or abs(d / t - value) > 1e-6):
        return ""
    return f"Look first at {one_line(name, 60)}: {pct(value)} of its target{f' in these {these(about)}, {number(t - d)} still to reach' if about else ''}."


def these(about):
    return "cycles" if about.get("cycles") else "dates" if about else ""


def trend_of(ask, base, some, last, share, want, every, partner, doc):
    if partner and not PARTNER_TREND:
        return None
    done, target, unit = AIMS[share]
    rows = {r["group"]: r for r in ask({"kind": "breakdown", "dimension": "cycle", "measure": share, "measures": [done, target, "records"], "limit": 20, "filters": [*base, *some]})["rows"]}
    out, few = [], policy.bands()["low_activity_under"]
    for c in want:
        v, x = rows[c]["value"], rows[c]["values"]
        if partner and not all(isinstance(y, (int, float)) and y >= few for y in (v and x[done], x[target], x["records"])):
            return None
        if not x[target] or not isinstance(x[done], (int, float)):
            return None
        out.append((int(c.split()[-1]), v if isinstance(v, (int, float)) else 0 if x["records"] == 0 else None, x[target], x["records"]))
    clinics = []
    if not partner and all(s for _, s, *_ in out) and abs(out[-1][1] - out[0][1]) >= .03:
        try:
            got = ask({"kind": "breakdown", "dimension": "facility", "by": "cycle", "measure": target, "measures": [done, "records"], "limit": 500, "filters": [*base, *some]})["rows"]
            before = {r["group"] for r in got if r["series"] != want[-1] and r["values"][done]}
            clinics = [(one_line(r["group"], 80), r["value"]) for r in got if len(got) < 500 and r["series"] == want[-1] and r["value"] and not r["values"]["records"] and r["group"] in before]
        except Refused:
            return None  # the reason can't be read, and without it the change would read differently than on the page
    return trend(out, clinics, unit, every)


def started_of(ask, base, some, last, share, want, every, partner, doc):
    if partner or share != "target_achievement" or len(want) < every and int(want[-1].split()[-1]) != every:
        return None
    got = ask({"kind": "rows", "entity": "sync_cycles", "columns": ["facility", "place_state"], "limit": 1000, "filters": [*base, last, {"dimension": "place_state", "op": "neq", "value": "Started, with data"}]})
    rows = got.get("records") or []
    if not rows or got.get("truncated"):
        return None
    left = {}
    for r in rows:
        left[r["place_state"]] = left.get(r["place_state"], 0) + 1
    two = lambda more: (lambda r: (r["value"], r["values"][STARTED]))(ask({"kind": "value", "measure": share, "measures": [STARTED], "filters": [*base, *more]})["rows"][0])
    (overall, there), (_, only) = two(some), two([last])
    return started(overall, there, left, only if isinstance(only, (int, float)) else None)

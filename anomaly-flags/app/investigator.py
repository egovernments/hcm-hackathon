"""Rule-based investigator (Stage 2): turns an evidence pack into a structured, cautious investigation.

`investigate(pack)` always returns a result that passes `validate`. It never raises, needs no network and no API key,
and gives the same output for the same pack. If a template fails or its output does not validate, a safe fallback
result is returned instead (with `fallback_reason` set).

Every sentence is built from values in the pack's facts, and every hypothesis cites the fact IDs it rests on.
The validator is deliberately independent of the templates, so the same checks can be applied to LLM output later.
Static template text contains no digits: any number in the result must come from a cited fact.
"""
import json
import re

from . import evidence

SCHEMA_VERSION = 1
LIKELIHOODS = ("LOW", "MEDIUM", "HIGH")
CATEGORIES = ("benign", "data_quality", "concerning")
_RANK = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}

CAVEATS = [
    "This is a signal to check, not a finding about the worker.",
    "The explanations below are possibilities drawn from the listed evidence; none has been verified.",
    "Nothing here changes the flag's status or affects the worker automatically; the supervisor decides.",
]

# JSON Schema for the result. Reused later to constrain LLM output to the same shape.
RESULT_JSON_SCHEMA = {
    "type": "object",
    "required": ["schema_version", "source", "flag_id", "rule_id", "summary", "hypotheses", "next_checks", "missing_data", "caveats"],
    "properties": {
        "schema_version": {"type": "integer"},
        "source": {"enum": ["rules", "llm"]},
        "flag_id": {"type": "integer"}, "rule_id": {"type": "string"},
        "fallback_reason": {"type": ["string", "null"]},
        "summary": {"type": "object", "required": ["text", "cites"],
                    "properties": {"text": {"type": "string"}, "cites": {"type": "array", "items": {"type": "string"}}}},
        "hypotheses": {"type": "array", "items": {
            "type": "object",
            "required": ["id", "category", "label", "text", "likelihood", "supports", "contradicts"],
            "properties": {"id": {"type": "string"}, "category": {"enum": list(CATEGORIES)}, "label": {"type": "string"},
                           "text": {"type": "string"}, "likelihood": {"enum": list(LIKELIHOODS)},
                           "supports": {"type": "array", "items": {"type": "string"}},
                           "contradicts": {"type": "array", "items": {"type": "string"}}}}},
        "next_checks": {"type": "array", "items": {
            "type": "object", "required": ["id", "check", "how", "who", "related_hypotheses", "cites"],
            "properties": {"id": {"type": "string"}, "check": {"type": "string"}, "how": {"type": "string"}, "who": {"type": "string"},
                           "related_hypotheses": {"type": "array", "items": {"type": "string"}},
                           "cites": {"type": "array", "items": {"type": "string"}}}}},
        "missing_data": {"type": "array", "items": {"type": "object", "required": ["id", "text"]}},
        "caveats": {"type": "array", "items": {"type": "string"}},
    },
}

# ---------------------------------------------------------------- validator
_ACCUSATORY = re.compile(
    r"\b(fraud\w*|dishonest\w*|cheat\w*|steal\w*|stole\w*|theft|thie[fv]\w*|lied|lying|liar\w*|(lie|lies) about|fake[sd]?|faking|fabricat\w*|"
    r"falsif\w*|forge[dr]?|forgery|misconduct|corrupt\w*|guilty|embezzl\w*|bribe\w*|scam\w*|criminal\w*|deliberate(ly)?|"
    r"intentional(ly)?|on purpose|misrepresent\w*|inflat\w*|ghost|pocket(ed|ing)?|divert\w*|punish\w*|penalt\w*|penalis\w*|"
    r"penaliz\w*|disciplin\w*|terminat\w*|dismiss the worker|fire the|suspend the worker|blame\w*|culprit\w*)\b", re.I)
_CERTAINTY = re.compile(r"\b(proves?|proof|definitely|certainly|undoubtedly|obviously|clearly|without (a )?doubt|beyond doubt)\b", re.I)
_HEDGE = re.compile(r"\b(may|could|might|possibl[ey]|consistent with|requires? verification|appears?)\b", re.I)
_CONTACT = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+|\+\d[\d\s-]{7,}|\b\d{3,5}[- ]\d{3,5}[- ]\d{3,5}\b")
_CODE = re.compile(r"\b[A-Z]-\d[\d-]*\b")                 # W-07, B-00211, H-04-010, S-1
_REF = re.compile(r"\b[FMHC]\d+\b")                       # F3, M1, H2, C1
_TIME = re.compile(r"\b\d{1,2}:\d{2}\b")
_NUM = re.compile(r"\d+(?:\.\d+)?")
_ID_FORMS = {"fact": re.compile(r"^F\d+$"), "hyp": re.compile(r"^H\d+$"), "check": re.compile(r"^C\d+$"), "missing": re.compile(r"^M\d+$")}


def _tokens(text):
    """(times, numbers, codes) mentioned in a text. Identifiers like W-07 or F3 are not treated as numbers."""
    text = str(text)
    codes = set(_CODE.findall(text))
    t = _CODE.sub(" ", text)
    t = _REF.sub(" ", t)
    times = set(_TIME.findall(t))
    t = _TIME.sub(" ", t)
    nums = {float(x) for x in _NUM.findall(t)}
    return times, nums, codes


def _pool(pack, fact_ids=None):
    """Everything a claim may legitimately mention: the cited facts (or all facts) plus the flag and worker blocks."""
    parts = [json.dumps(pack.get("flag", {})), json.dumps(pack.get("worker", {}))]
    for f in pack.get("facts", []):
        if fact_ids is None or f["id"] in fact_ids:
            parts.append(f.get("statement", ""))
            parts.append(json.dumps(f.get("data", {})))
    return _tokens(" ".join(parts))


def _claim_errors(label, text, pack, fact_ids, hedged=False, certainty=False):
    errs = []
    if not isinstance(text, str) or not text.strip():
        return [f"{label}: text is empty"]
    if _ACCUSATORY.search(text):
        errs.append(f"{label}: accusatory or punitive wording")
    if _CONTACT.search(text):
        errs.append(f"{label}: contains what looks like contact details")
    if certainty and _CERTAINTY.search(text):
        errs.append(f"{label}: over-certain wording")
    if hedged and not _HEDGE.search(text):
        errs.append(f"{label}: must use cautious wording such as 'may', 'could' or 'requires verification'")
    if pack is not None:
        times, nums, codes = _tokens(text)
        p_times, p_nums, _ = _pool(pack, fact_ids)
        allcodes = " ".join(sorted(_tokens(json.dumps(pack))[2]))
        bad = sorted(times - p_times) + [str(int(n) if n == int(n) else n) for n in sorted(nums - p_nums)]
        if bad:
            errs.append(f"{label}: mentions values not found in the cited facts: {', '.join(bad)}")
        missing_codes = sorted(c for c in codes if c not in allcodes)
        if missing_codes:
            errs.append(f"{label}: mentions identifiers not in the evidence pack: {', '.join(missing_codes)}")
    return errs


def validate(result, pack, allowed_sources=("rules", "llm")):
    """Return a list of problems; an empty list means the result is valid. `pack` may be None when none exists."""
    errs = []
    if not isinstance(result, dict):
        return ["result is not an object"]
    for k in RESULT_JSON_SCHEMA["required"]:
        if k not in result:
            errs.append(f"missing required field '{k}'")
    if errs:
        return errs
    if result["schema_version"] != SCHEMA_VERSION:
        errs.append("unsupported schema_version")
    if result["source"] not in allowed_sources:
        errs.append(f"invalid source '{result['source']}'")
    fact_ids = {f["id"] for f in pack["facts"]} if pack else set()
    fallback = bool(result.get("fallback_reason"))

    def cites(label, ids, required):
        out = []
        if not isinstance(ids, list) or any(not isinstance(i, str) for i in ids):
            return [f"{label}: citations must be a list of fact IDs"]
        for i in ids:
            if not _ID_FORMS["fact"].match(i):
                out.append(f"{label}: '{i}' is not a fact ID")
            elif pack is None or i not in fact_ids:
                out.append(f"{label}: cites {i}, which is not in the evidence pack")
        if required and not ids:
            out.append(f"{label}: must cite at least one fact")
        return out

    s = result["summary"]
    if not isinstance(s, dict) or "text" not in s or "cites" not in s:
        errs.append("summary must contain 'text' and 'cites'")
    else:
        errs += cites("summary", s["cites"], required=not fallback)
        errs += _claim_errors("summary", s["text"], pack, set(s["cites"]) if isinstance(s["cites"], list) else set(), certainty=True)
        if isinstance(s["text"], str) and "signal to check" not in s["text"].lower():
            errs.append("summary: must describe the flag as a signal to check")

    hyps = result["hypotheses"]
    if not isinstance(hyps, list):
        errs.append("hypotheses must be a list")
        hyps = []
    if not hyps and not fallback:
        errs.append("at least one hypothesis is required unless this is a fallback result")
    hyp_ids = set()
    for h in hyps:
        if not isinstance(h, dict):
            errs.append("hypothesis is not an object")
            continue
        for k in ("id", "category", "label", "text", "likelihood", "supports", "contradicts"):
            if k not in h:
                errs.append(f"hypothesis missing '{k}'")
        if any(k not in h for k in ("id", "category", "label", "text", "likelihood", "supports", "contradicts")):
            continue
        lab = f"hypothesis {h['id']}"
        if not _ID_FORMS["hyp"].match(str(h["id"])) or h["id"] in hyp_ids:
            errs.append(f"{lab}: id must look like H1 and be unique")
        hyp_ids.add(h["id"])
        if h["likelihood"] not in LIKELIHOODS:
            errs.append(f"{lab}: invalid likelihood '{h['likelihood']}'")
        if h["category"] not in CATEGORIES:
            errs.append(f"{lab}: invalid category '{h['category']}'")
        if h["category"] == "concerning" and h["likelihood"] == "HIGH":
            errs.append(f"{lab}: a concerning explanation cannot be rated HIGH from automated analysis alone")
        errs += cites(lab + " supports", h["supports"], required=False) + cites(lab + " contradicts", h["contradicts"], required=False)
        if isinstance(h["supports"], list) and isinstance(h["contradicts"], list) and not (h["supports"] or h["contradicts"]):
            errs.append(f"{lab}: must cite at least one supporting or contradicting fact")
        cited = set(h["supports"]) | set(h["contradicts"]) if isinstance(h["supports"], list) and isinstance(h["contradicts"], list) else set()
        errs += _claim_errors(lab, h["text"], pack, cited, hedged=True, certainty=True)
        errs += _claim_errors(lab + " label", h["label"], pack, cited)

    checks = result["next_checks"]
    if not isinstance(checks, list) or (not checks and not fallback):
        errs.append("at least one recommended check is required")
        checks = checks if isinstance(checks, list) else []
    check_ids = set()
    for c in checks:
        if not isinstance(c, dict) or any(k not in c for k in ("id", "check", "how", "who", "related_hypotheses", "cites")):
            errs.append("next check is missing required fields")
            continue
        lab = f"check {c['id']}"
        if not _ID_FORMS["check"].match(str(c["id"])) or c["id"] in check_ids:
            errs.append(f"{lab}: id must look like C1 and be unique")
        check_ids.add(c["id"])
        errs += cites(lab, c["cites"], required=False)
        for r in c["related_hypotheses"] if isinstance(c["related_hypotheses"], list) else [None]:
            if r not in hyp_ids:
                errs.append(f"{lab}: refers to unknown hypothesis {r}")
        for field in ("check", "how", "who"):
            errs += _claim_errors(f"{lab} {field}", c[field], pack, None)

    miss = result["missing_data"]
    if not isinstance(miss, list):
        errs.append("missing_data must be a list")
    elif pack is not None:
        have = {m.get("id"): m.get("text") for m in miss if isinstance(m, dict)}
        for m in pack.get("missing_data", []):
            if have.get(m["id"]) != m["text"]:
                errs.append(f"missing_data must include {m['id']} from the evidence pack unchanged")

    cav = result["caveats"]
    if not isinstance(cav, list) or not all(isinstance(x, str) for x in cav):
        errs.append("caveats must be a list of strings")
    else:
        joined = " ".join(cav).lower()
        if "signal to check" not in joined or "not a finding" not in joined:
            errs.append("caveats must state that the flag is a signal to check, not a finding about the worker")
        if "supervisor decides" not in joined:
            errs.append("caveats must state that the supervisor decides and nothing is applied automatically")
        for c in cav:
            errs += _claim_errors("caveat", c, None, None)

    try:
        evidence.assert_clean(result)
    except ValueError as e:
        errs.append(str(e))
    return errs


# ---------------------------------------------------------------- templates
def _v(x):
    return str(int(x)) if isinstance(x, float) and x.is_integer() else str(x)


class Ctx:
    def __init__(self, pack):
        self.pack = pack
        self.by = {f["kind"]: f for f in pack["facts"]}
        self.hyps, self.checks = [], []

    def has(self, *kinds):
        return all(k in self.by for k in kinds)

    def d(self, kind, key, default=None):
        f = self.by.get(kind)
        return f["data"].get(key, default) if f else default

    def ids(self, kinds):
        return [self.by[k]["id"] for k in kinds if k in self.by]

    def hyp(self, key, category, label, text, likelihood, supports=(), contradicts=()):
        s, c = self.ids(supports), self.ids(contradicts)
        if not (s or c):
            return                       # a claim with no evidence behind it is not made at all
        self.hyps.append({"key": key, "category": category, "label": label, "text": text, "likelihood": likelihood,
                          "supports": s, "contradicts": c})

    def chk(self, check, how, related=(), cites=(), who="Supervisor"):
        self.checks.append({"check": check, "how": how, "who": who, "related": list(related), "cites": self.ids(cites)})


def t_down_sync(c):
    if not c.has("sync_gap"):
        return
    g = c.by["sync_gap"]["data"]
    w = c.by.get("work_during_gap", {}).get("data")
    others = c.d("peers_in_same_window", "teammates_also_offline", None)
    if w and not g["ongoing"] and w["arrived_after_resume"] > 0:
        rec = w["deliveries"] + w["gps_pings"]
        full = w["arrived_after_resume"] == rec and w["gps_pings"] > 0
        c.hyp("offline", "benign", "Device offline but still recording",
              f"The device may have been out of coverage or offline but still recording: {_v(w['deliveries'])} deliveries and "
              f"{_v(w['gps_pings'])} GPS pings are dated inside the gap ({g['gap_start']} to {g['resumed']}, {_v(g['gap_minutes'])} minutes), "
              f"and {_v(w['arrived_after_resume'])} records reached the server only after the sync resumed at {g['resumed']}.",
              "HIGH" if full else "MEDIUM", ["work_during_gap", "sync_gap", "movement_during_gap"])
    elif g["ongoing"]:
        c.hyp("offline", "data_quality", "Device offline or switched off",
              f"The device may be offline, out of battery or switched off: no sync has been recorded since {g['gap_start']} "
              f"({_v(g['gap_minutes'])} minutes, still ongoing, limit {_v(g['limit_minutes'])} minutes). Records may still arrive when it reconnects.",
              "MEDIUM", ["sync_gap", "work_during_gap"])
    if others is not None:
        n, tm = len(others), c.d("peers_in_same_window", "teammates", 0)
        if n:
            c.hyp("area", "benign", "Wider coverage problem",
                  f"A wider network or coverage problem may be involved: {_v(n)} of {_v(tm)} teammates also had no sync in the same window.",
                  "HIGH" if n * 2 >= tm else "MEDIUM", ["peers_in_same_window"])
        else:
            c.hyp("device", "data_quality", "Problem with this device only",
                  f"A problem specific to this device (for example battery, app or SIM) may explain the gap, since none of the {_v(tm)} teammates "
                  f"was offline in the same window.", "MEDIUM", ["peers_in_same_window"])
            c.hyp("area", "benign", "Wider coverage problem",
                  f"A wider network problem appears less likely: none of the {_v(tm)} teammates was offline in the same window.",
                  "LOW", [], ["peers_in_same_window"])
    if w and not g["ongoing"] and w["deliveries"] == 0 and w["gps_pings"] == 0:
        c.hyp("idle", "concerning", "No activity recorded during the gap",
              f"The worker may not have been working, or the device may have been switched off, during the gap: no deliveries or GPS pings "
              f"are dated inside it ({g['gap_start']} to {g['resumed']}). This requires verification.",
              "MEDIUM", ["work_during_gap", "sync_gap"])
    c.chk("Confirm with the worker why the device did not sync",
          "Call the worker and ask about coverage, battery or app problems at that time.", ["offline", "device", "idle"], ["sync_gap"])
    c.chk("Check the records that arrived after the sync resumed",
          "Compare the late-arriving deliveries with the household register or visit list for that period.", ["offline"], ["work_during_gap"])
    c.chk("Ask whether other workers in the same area lost coverage",
          "Check with teammates and the area supervisor whether there was a network outage.", ["area", "device"], ["peers_in_same_window"])


def t_geofence(c):
    if not c.has("out_of_area_summary"):
        return
    s = c.by["out_of_area_summary"]["data"]
    near = s["pattern"] == "near_boundary"
    cons = c.d("direction", "consistency", 0)
    compass = c.d("direction", "compass")
    in_list = c.d("assigned_households", "in_assigned_list")
    pings = c.d("gps_trail", "pings", 0)
    pout = c.d("gps_trail", "pings_outside_area", 0)
    if near and cons >= 0.8 and compass:
        c.hyp("border", "benign", "Community at the edge of the area",
              f"The deliveries may be in a community on the edge of the assigned area, or the area boundary may not match the communities "
              f"served: all {_v(s['count'])} are located to the {compass}, at most {_v(s['max_ratio_to_radius'])} times the area radius "
              f"(direction consistency {_v(cons)})" + (f", and {_v(in_list)} of the {_v(c.d('assigned_households', 'deliveries'))} households "
                                                        f"are in the assigned list." if in_list is not None else "."),
              "HIGH" if s["max_ratio_to_radius"] <= 1.5 and cons >= 0.9 else "MEDIUM",
              ["out_of_area_summary", "direction", "assigned_households"])
    elif not near:
        c.hyp("reassigned", "benign", "Different area covered",
              f"The worker may have covered a different area than assigned (for example a reassignment or helping a teammate): the deliveries are "
              f"up to {_v(s['max_ratio_to_radius'])} times the area radius from the centre ({_v(s['min_m'])}-{_v(s['max_m'])} m).",
              "MEDIUM", ["out_of_area_summary", "nearest_teammate_area", "gps_trail"])
    ntm = c.by.get("nearest_teammate_area")
    if ntm:
        d = ntm["data"]
        if d["inside_teammate_area"]:
            c.hyp("swap", "benign", "Inside a teammate's area",
                  f"The worker may have been covering for a teammate: the deliveries are inside {d['nearest_teammate']}'s area.",
                  "MEDIUM", ["nearest_teammate_area"])
        elif d["metres_outside_area"] <= s["radius_m"] * 0.25:
            c.hyp("swap", "benign", "Close to a teammate's area",
                  f"The deliveries may belong to the neighbouring area of {d['nearest_teammate']}, from which they are only "
                  f"{_v(d['metres_outside_area'])} m away.", "LOW", ["nearest_teammate_area"])
    if pings:
        if pout:
            c.hyp("gps", "data_quality", "GPS position error",
                  f"A GPS position error may be involved, but it is less likely to explain every point: {_v(pout)} of the {_v(pings)} GPS pings "
                  f"recorded around the same times are also outside the assigned area.", "LOW", [], ["gps_trail"])
        else:
            c.hyp("gps", "data_quality", "GPS position error",
                  f"A GPS position error may explain these locations: all {_v(pings)} GPS pings recorded around the same times are inside the "
                  f"assigned area.", "MEDIUM", ["gps_trail"])
    if not near:
        c.hyp("mismatch", "concerning", "Recorded locations may not match the visits",
              f"The recorded locations may not match where the visits took place; this requires verification, because the deliveries are up to "
              f"{_v(s['max_ratio_to_radius'])} times the area radius away and {_v(c.d('assigned_households', 'in_assigned_list', 0))} of the "
              f"households are in the assigned list.",
              "MEDIUM" if pings and not pout else "LOW", ["out_of_area_summary", "assigned_households"], ["gps_trail"] if pout else [])
    c.chk("Ask the worker where these visits took place and why",
          "Call the worker; ask whether the visits were planned, reassigned or in a community on the boundary.", ["border", "reassigned", "swap", "mismatch"], ["out_of_area_summary"])
    c.chk("Check the area assignment and microplan",
          "Look at the plan for the edge of the area and confirm whether these households were meant to be covered, and by whom.", ["border", "swap", "reassigned"], ["assigned_households"])
    c.chk("Check the households on the register",
          "Verify a sample of these households against the register or by phone to confirm the visits happened there.", ["mismatch", "gps"], ["out_of_area_summary"])


def t_odd_hours(c):
    if not c.has("off_hours_deliveries"):
        return
    o = c.by["off_hours_deliveries"]["data"]
    times = ", ".join(o["times"])
    gps0, syn0 = c.d("gps_corroboration", "pings_within_15min"), c.d("sync_corroboration", "syncs_within_60min")
    peers = c.d("peers_off_hours", "teammates_with_off_hours_deliveries")
    unco = gps0 == 0 and syn0 == 0
    arr = c.d("arrival_delay", "arrived_at", [])
    c.hyp("clock", "data_quality", "Phone clock or date setting",
          f"The phone's clock or date setting may have been wrong, so that the records carry the times {times} (window {o['window'][0]}-{o['window'][1]})"
          + (f"; the records reached the server at {', '.join(arr)}." if arr else "."),
          "MEDIUM" if unco else "LOW", ["off_hours_deliveries", "arrival_delay", "gps_corroboration", "sync_corroboration"])
    loc = c.by.get("off_hours_location")
    if loc:
        l = loc["data"]
        inside = l["max_m"] <= l["radius_m"]
        span = _v(l["min_m"]) if l["min_m"] == l["max_m"] else f"{_v(l['min_m'])}-{_v(l['max_m'])}"
        c.hyp("genuine", "benign", "Genuine work outside the usual hours",
              f"The worker may have worked outside the usual hours (for example an early or evening outreach): the deliveries are {span} m from the "
              f"area centre, " + ("inside" if inside else "outside") + f" the {_v(l['radius_m'])} m area radius.",
              "LOW" if unco else "MEDIUM", ["off_hours_location"], ["gps_corroboration", "sync_corroboration", "peers_off_hours"] if unco else [])
    if unco and peers == 0:
        c.hyp("entry", "concerning", "Entry time may not match visit time",
              f"The records may have been entered at times that do not match when the visits took place: no GPS ping was recorded within the "
              f"matching times, no sync was recorded near them, and {_v(peers)} of {_v(c.d('peers_off_hours', 'teammates'))} teammates recorded deliveries "
              f"outside the window. This requires verification.", "MEDIUM", ["gps_corroboration", "sync_corroboration", "peers_off_hours"])
    c.chk("Ask the worker about the timing of these records",
          "Call the worker; ask when the visits were made and whether any evening or early outreach was planned.", ["genuine", "entry"], ["off_hours_deliveries"])
    c.chk("Check the phone's date, time and time-zone settings",
          "Look at the device settings and the app's last sync time; compare the recorded times with the server arrival times.", ["clock"], ["arrival_delay"])
    c.chk("Confirm a sample of the households",
          "Contact a sample of these households to confirm when they were visited.", ["genuine", "entry"], ["off_hours_deliveries"])


def t_rate(c):
    if not c.has("burst_summary"):
        return
    b = c.by["burst_summary"]["data"]
    t = c.by.get("implied_travel", {}).get("data")
    arrived = c.d("burst_arrival", "arrived_at", [])
    hh = c.d("burst_targets", "households")
    if t:
        c.hyp("bulk", "data_quality", "Records entered together in bulk",
              f"The records may have been entered together in bulk rather than at each household: {_v(b['deliveries'])} deliveries are dated "
              f"{b['start']}-{b['end']} ({_v(b['duration_s'])} s) across {_v(hh)} households, and they reached the server at "
              f"{', '.join(arrived) if arrived else 'an unrecorded time'}.", "MEDIUM" if t["implied_speed_kmh"] > 100 else "LOW",
              ["burst_summary", "burst_targets", "implied_travel", "burst_arrival"])
        small = t["max_spread_m"] <= 100
        c.hyp("group", "benign", "Group dosing at one place",
              "Many children may have been dosed at one place (for example a school or gathering)" +
              (f", which fits the recorded points being within {_v(t['max_spread_m'])} m of their centre." if small else
               f", but the recorded points are up to {_v(t['max_spread_m'])} m from their centre, which makes this less likely."),
              "MEDIUM" if small else "LOW", ["implied_travel"] if small else [], [] if small else ["implied_travel"])
        if t["implied_speed_kmh"] > 50:
            c.hyp("times", "concerning", "Recorded times may not reflect the visits",
                  f"The recorded times may not reflect when each household was visited: visiting the recorded locations in order would need about "
                  f"{_v(t['implied_speed_kmh'])} km/h. This requires verification.", "MEDIUM", ["implied_travel", "burst_targets", "rate_baseline"])
    c.chk("Ask the worker how these records were entered",
          "Call the worker; ask whether the visits were made one by one or the records were entered afterwards.", ["bulk", "times", "group"], ["burst_summary"])
    c.chk("Verify a sample of the households in the burst",
          "Contact a sample of the households to confirm a visit and the time.", ["times", "bulk"], ["burst_targets"])
    c.chk("Check whether a group dosing session was planned",
          "Ask the area supervisor whether a school or community session was scheduled at that time.", ["group"], ["burst_summary"])


def t_load(c):
    if not c.has("load_ledger"):
        return
    l = c.by["load_ledger"]["data"]
    un = l["unaccounted"]
    pm = c.d("peer_ledgers", "peers_unaccounted_pct_max")
    ipp, ipm = c.d("issued_per_household", "worker"), c.d("issued_per_household", "peers_median")
    dup = c.d("overlap_and_record_types", "deliveries_to_beneficiaries_also_served_by_others", 0)
    base = (f"{_v(l['issued'])} units were issued, {_v(l['delivered'])} recorded as delivered and {_v(l['returned'])} returned")
    if un > 0:
        c.hyp("unrecorded", "benign", "Unrecorded transfer, wastage or damage",
              f"A stock transfer, wastage or damage may not have been recorded, so the units may be unrecorded rather than missing: {base}, leaving "
              f"{_v(un)} unaccounted for, and no transfer or wastage records exist in the data.",
              "MEDIUM", ["load_ledger", "overlap_and_record_types"], ["peer_ledgers"] if pm is not None and pm < l["tolerance_pct"] else [])
        if ipp is not None and ipm is not None and ipp > ipm * 1.2:
            c.hyp("overissue", "benign", "Larger load than teammates",
                  f"A larger load than needed may have been issued: {_v(ipp)} units per assigned household, against a teammate median of {_v(ipm)}.",
                  "MEDIUM", ["issued_per_household", "load_ledger"])
        c.hyp("unrecordeddel", "data_quality", "Deliveries made but not recorded",
              f"Some deliveries may have been made but not recorded or synced, which could account for the {_v(un)} units "
              f"({_v(l['unaccounted_pct'])}% of the load).", "LOW", ["load_ledger"])
        if l["unaccounted_pct"] > 25:
            c.hyp("custody", "concerning", "Units unaccounted for",
                  f"Some units may have left the worker's custody without being recorded: {_v(un)} units ({_v(l['unaccounted_pct'])}% of the load, "
                  f"tolerance {_v(l['tolerance_pct'])}%)" + (f", while teammates' unaccounted share is at most {_v(pm)}%." if pm is not None else ".") +
                  " This requires verification.", "MEDIUM", ["load_ledger", "peer_ledgers"])
    else:
        c.hyp("extra", "benign", "Stock received from another source",
              f"Additional stock may have been received from another source without being recorded: {base}, which is {_v(abs(un))} units more "
              f"than issued.", "MEDIUM", ["load_ledger", "overlap_and_record_types"])
        c.hyp("duprec", "data_quality", "Duplicated delivery records",
              f"Some delivery records may be duplicated: {_v(dup)} of the worker's deliveries are to beneficiaries also served by another worker.",
              "MEDIUM" if dup else "LOW", ["overlap_and_record_types"])
    c.chk("Recount the physical stock with the worker",
          "Count what the worker still holds and compare with the issue and return records.", ["unrecorded", "custody", "overissue", "extra"], ["load_ledger"])
    c.chk("Check transfer and wastage logs at the store",
          "Ask the store or warehouse whether any transfer, damage or loss was logged against this worker.", ["unrecorded", "extra"], ["overlap_and_record_types"])
    c.chk("Compare deliveries with the sync history",
          "Check that all of the worker's deliveries have reached the server and none are waiting on the device.", ["unrecordeddel"], ["load_ledger"])


def t_duplicate(c):
    if not c.has("duplicate_deliveries"):
        return
    dd = c.by["duplicate_deliveries"]["data"]
    if dd.get("cross_team_match"):
        return _t_duplicate_cross_team(c, dd)
    g = c.d("gap_and_distance", "minutes_apart")
    dist = c.d("gap_and_distance", "metres_apart")
    same_hh = c.d("gap_and_distance", "same_household")
    match = c.d("age_consistency", "ages_match")
    ages = c.d("age_consistency", "ages_months", [])
    who = " and ".join(sorted({x["worker"] for x in dd["deliveries"]}))
    n = len(dd["deliveries"])
    two = n == 2                       # with three or more, "two" and "both" would misstate the records
    mins = _v(c.d("dose_note", "minutes_apart", g))
    if match is False or same_hh is False:
        c.hyp("idclash", "data_quality", "Wrong or reused beneficiary ID",
              f"A wrong or reused beneficiary ID may have been entered for {'one record' if two else 'a record'}, so that "
              f"{'two ' if two else ''}different children share {dd['beneficiary']}: "
              + (f"the recorded ages are {' and '.join(_v(a) for a in ages)} months" if match is False else "the households differ")
              + ((f" and the deliveries are {_v(dist)} m apart in different households." if two else " and more than one household is recorded.")
                 if same_hh is False and dist is not None else "."),
              "HIGH" if match is False and same_hh is False else "MEDIUM", ["age_consistency", "gap_and_distance"])
    if same_hh:
        c.hyp("dupentry", "data_quality", "Same visit recorded twice" if two else "Same visit recorded more than once",
              f"The same visit may have been recorded {'twice' if two else 'more than once'}: "
              + (f"both deliveries are for the same household, {_v(g)} minutes apart." if two else
                 f"all {n} deliveries are for the same household, {_v(g)} minutes between the first and the last."),
              "MEDIUM", ["gap_and_distance", "duplicate_deliveries"])
    if dist is not None and same_hh is False:
        c.hyp("moved", "benign", "Child seen in two places" if two else "Child seen in more than one place",
              f"The child may have been present at {'two places' if two else 'more than one place'} on the same day "
              f"(for example travelling with family): "
              + (f"the deliveries are {_v(dist)} m apart and {_v(g)} minutes apart." if two else
                 f"more than one household is recorded across the {n} deliveries."),
              "LOW", ["gap_and_distance"], ["age_consistency"] if match is False else [])
    if match is True or same_hh:
        c.hyp("twodoses", "concerning", "Two doses in the same cycle" if two else "More than one dose in the same cycle",
              f"The child may have received {'two doses' if two else 'more than one dose'} in cycle {_v(dd['cycle'])}, "
              f"which needs verification because of the dose-safety implication: "
              + (f"two successful deliveries are recorded {mins} minutes apart." if two else
                 f"{n} successful deliveries are recorded, {mins} minutes between the first and the last."),
              "MEDIUM", ["dose_note", "gap_and_distance"] + (["age_consistency"] if match is True else []))
    c.chk(f"Look up {'both records' if two else 'every record'} for {dd['beneficiary']} in the register",
          f"Compare name, age and household on {'both records' if two else 'each record'} to see whether they describe "
          f"one child or {'two' if two else 'several'}.", ["idclash", "dupentry", "twodoses"], ["duplicate_deliveries"])
    c.chk(f"Confirm with the households whether the child was dosed {'twice' if two else 'more than once'}",
          f"Contact the households recorded by {who} and ask about the child and the doses received; follow the clinical safety "
          f"guidance if {'two doses were' if two else 'more than one dose was'} given.",
          ["twodoses", "moved"], ["dose_note"])
    c.chk("Correct the record if an ID was entered wrongly",
          f"If {'two' if two else 'different'} children share the ID, correct the wrong record through the normal data-correction process.",
          ["idclash"], ["age_consistency"])


def _t_duplicate_cross_team(c, dd):
    """The other record belongs to another team: nothing about it is known here, so nothing is compared with it."""
    c.hyp("idclash", "data_quality", "Wrong or reused beneficiary ID",
          f"A wrong or reused beneficiary ID may have been entered, so that different children share {dd['beneficiary']}; "
          "the record outside this team cannot be compared here.", "MEDIUM", ["duplicate_deliveries"])
    c.hyp("twodoses", "concerning", "More than one dose in the same cycle",
          f"The child may have received more than one dose in cycle {_v(dd['cycle'])}, which needs verification because of the "
          "dose-safety implication.", "MEDIUM", ["duplicate_deliveries"])
    c.chk(f"Check this team's record for {dd['beneficiary']} in the register",
          "Confirm the name, age and household recorded by this team.", ["idclash", "twodoses"], ["duplicate_deliveries"])
    c.chk("Ask the campaign manager to verify the match across teams",
          "The campaign manager can see both records; follow the clinical safety guidance if more than one dose was given.",
          ["twodoses", "idclash"], ["duplicate_deliveries"])


def t_coverage(c):
    if not c.has("coverage_at_checkpoint"):
        return
    k = c.by["coverage_at_checkpoint"]["data"]
    pk = c.by.get("peers_at_checkpoint", {}).get("data")
    un = c.by.get("unvisited_distribution", {}).get("data")
    late = c.d("late_arriving_data", "count", 0)
    gap = c.d("sync_before_checkpoint", "longest_gap_min", 0)
    lim = c.d("sync_before_checkpoint", "limit_min", 0)
    if pk:
        c.hyp("slow", "benign", "Slower progress than teammates",
              f"Visits may be progressing more slowly than teammates (for example longer travel between households or other tasks): "
              f"{_v(k['visited'])} of {_v(k['assigned'])} households ({_v(k['visited_pct'])}%) by {k['checkpoint']}, against {_v(pk['peers_min_pct'])}% to "
              f"{_v(pk['peers_max_pct'])}% for teammates.", "MEDIUM", ["coverage_at_checkpoint", "peers_at_checkpoint", "pace"])
    if c.has("visit_outcomes"):
        c.hyp("outcomes", "data_quality", "Visits without a recorded outcome",
              "Some households may have been visited but not recorded because refused, absent and closed-household outcomes are not captured in this data.",
              "MEDIUM", ["visit_outcomes", "coverage_at_checkpoint"])
    stale = late > 0 or (lim and gap * 2 >= lim)
    c.hyp("late", "data_quality", "Data not yet received",
          (f"Some data may not have reached the server yet: {_v(late)} deliveries dated before {k['checkpoint']} arrived late, and the longest period without a sync was {_v(gap)} minutes."
           if stale else
           f"Data that has not yet reached the server could be involved, but it is unlikely: {_v(late)} deliveries arrived late and the longest period "
           f"without a sync was {_v(gap)} minutes (limit {_v(lim)})."),
          "MEDIUM" if stale else "LOW", ["late_arriving_data", "sync_before_checkpoint"] if stale else [], [] if stale else ["late_arriving_data", "sync_before_checkpoint"])
    if un:
        if un["clustered"]:
            c.hyp("skipped", "concerning", "Part of the area may have been missed",
                  f"A part of the area may have been missed: the {_v(un['unvisited'])} unvisited households are concentrated to the "
                  f"{un['mean_bearing_compass']} of the area centre (concentration {_v(un['concentration'])}). This requires verification.",
                  "MEDIUM", ["unvisited_distribution", "coverage_at_checkpoint"])
        else:
            c.hyp("skipped", "concerning", "Part of the area may have been missed",
                  f"A part of the area may have been missed, but the {_v(un['unvisited'])} unvisited households are spread around the area "
                  f"(concentration {_v(un['concentration'])}), which does not point to one skipped section.", "LOW", [], ["unvisited_distribution"])
    c.chk("Ask the worker about progress and the plan for the rest of the day",
          "Call the worker for a status update and the expected finish time.", ["slow", "skipped"], ["coverage_at_checkpoint"])
    c.chk("Look at the unvisited households on the map",
          "Open the flag map and check which households have no delivery, and whether they can be reached.", ["skipped", "outcomes"], ["unvisited_distribution"])
    c.chk("Ask about refused, absent or closed households",
          "Ask the worker which households were visited but could not be dosed, and make sure those outcomes are recorded.", ["outcomes"], ["visit_outcomes"])
    c.chk("Consider extra support if the gap is real",
          "If the household list cannot be completed in time, discuss with the area supervisor whether a teammate can help.", ["slow"], ["peers_at_checkpoint"])


TEMPLATES = {
    "ODD_HOURS": t_odd_hours, "RATE": t_rate, "GEOFENCE": t_geofence, "LOAD_MISMATCH": t_load,
    "DUPLICATE_BENEFICIARY": t_duplicate, "DOWN_SYNC": t_down_sync, "COVERAGE_GAP": t_coverage,
}


# ---------------------------------------------------------------- assembly
def _assemble(c: Ctx):
    pack = c.pack
    order = sorted(range(len(c.hyps)), key=lambda i: (-_RANK[c.hyps[i]["likelihood"]], i))
    hyps, keymap = [], {}
    for n, i in enumerate(order, 1):
        h = dict(c.hyps[i])
        keymap[h.pop("key")] = f"H{n}"
        hyps.append({"id": f"H{n}", **h})
    others = c.by.get("other_flags_same_worker")
    if others and others["data"]["flags"]:
        c.chk("Review the worker's other flags today before deciding",
              "Open the other flags for this worker and see whether they point to the same cause.", [], ["other_flags_same_worker"])
    dis = c.by.get("prior_dismissals_same_rule")
    if dis and dis["data"]["dismissed"]:
        c.chk("Look at why earlier flags of this rule were dismissed",
              "Earlier flags of this rule in the team were dismissed with recorded reasons; check whether the same reason applies here.", [], ["prior_dismissals_same_rule"])
    checks = [{"id": f"C{n}", "check": k["check"], "how": k["how"], "who": k["who"],
               "related_hypotheses": sorted({keymap[r] for r in k["related"] if r in keymap}, key=lambda x: int(x[1:])), "cites": k["cites"]}
              for n, k in enumerate(c.checks, 1)]
    top = hyps[0]
    summary = {"text": f"Signal to check: {pack['flag']['title']}. The evidence is most consistent with '{top['label']}' "
                       f"({top['likelihood'].lower()} likelihood); other explanations are listed and each requires verification.",
               "cites": list(top["supports"] or top["contradicts"])}
    return {"schema_version": SCHEMA_VERSION, "source": "rules", "flag_id": pack["flag"]["id"], "rule_id": pack["flag"]["rule_id"],
            "fallback_reason": None, "summary": summary, "hypotheses": hyps, "next_checks": checks,
            "missing_data": [dict(m) for m in pack["missing_data"]], "caveats": list(CAVEATS)}


def safe_fallback(pack, reason):
    """A minimal, always-valid result used when a template or validation fails. Makes no factual claims."""
    ok = isinstance(pack, dict) and isinstance(pack.get("flag"), dict)
    title = pack["flag"].get("title", "a flag was raised") if ok else "a flag was raised"
    return {
        "schema_version": SCHEMA_VERSION, "source": "rules",
        "flag_id": pack["flag"].get("id", 0) if ok else 0, "rule_id": pack["flag"].get("rule_id", "") if ok else "",
        "fallback_reason": reason,
        "summary": {"text": f"Signal to check: {title}. An explanation could not be produced automatically, so please review the evidence directly "
                            f"and treat this as requiring verification.", "cites": []},
        "hypotheses": [],
        "next_checks": [{"id": "C1", "check": "Review the flag's evidence and the worker's recent activity",
                         "how": "Open the flag, look at the map, the recent deliveries and the other flags for this worker.",
                         "who": "Supervisor", "related_hypotheses": [], "cites": []},
                        {"id": "C2", "check": "Contact the worker for context",
                         "how": "Ask the worker to explain what the records show, without assuming the cause.", "who": "Supervisor",
                         "related_hypotheses": [], "cites": []}],
        "missing_data": [dict(m) for m in pack.get("missing_data", [])] if isinstance(pack, dict) and isinstance(pack.get("missing_data"), list) else [],
        "caveats": list(CAVEATS),
    }


def investigate(pack):
    """Deterministic investigation for an evidence pack. Always returns a valid result and never raises."""
    try:
        if not (isinstance(pack, dict) and isinstance(pack.get("facts"), list) and pack["facts"] and isinstance(pack.get("flag"), dict)
                and pack["flag"].get("rule_id") in TEMPLATES and isinstance(pack.get("missing_data"), list)):
            return safe_fallback(pack if isinstance(pack, dict) else None, "invalid_pack")
        c = Ctx(pack)
        TEMPLATES[pack["flag"]["rule_id"]](c)
        if not c.hyps:
            return safe_fallback(pack, "insufficient_evidence")
        result = _assemble(c)
        errs = validate(result, pack, allowed_sources=("rules",))
        if errs:
            return safe_fallback(pack, "validation_failed: " + "; ".join(errs[:3]))
        return result
    except Exception as e:  # a template bug must never break the caller
        return safe_fallback(pack if isinstance(pack, dict) else None, f"template_error: {type(e).__name__}")

"""The top of every report: the result against its target, and the three places to look at first. Rules and arithmetic only, no AI."""
import json

from . import policy
from .ranges import CUT, NONE, listed
from .silent import COUNTS, NONE_SENT, SILENT
from .small import UNDER
from .fmt import cell, number, one_line, parse_time, status_word


def ratio(k, defs, w, cfg):
    """The two counts a rate is made of, when it is one count over another. Known by the measure's key (config.json, checked against the figures
    in the tests), so another way of writing its formula changes nothing. Only a measure not listed there is read from its formula."""
    d = cfg["definitions"].get(k) or (defs.get(k) or {}).get("derived")
    p = [x.strip() for x in d.split("/")] if isinstance(d, str) else []
    return p if len(p) == 2 and all(x in w.measures for x in p) else None


def plan(spec, defs, w, cfg, partner, own, parts, dates):
    """What to ask: the first coverage figure the report itself uses, for the whole report's filters and for each place in it."""
    norm = lambda f: {"op": "eq", **f}
    text = lambda f: json.dumps(norm(f), sort_keys=True)
    report = [norm(f) for f in spec.get("filters") or []]
    # Filters every part shares, such as the area, belong to the report. A list of low facilities, say, has a figure of its own.
    lists = [{text(f) for f in s["query"].get("filters") or [] if isinstance(f, dict) and f.get("dimension") not in CUT} for s in parts]
    common = report + [f for f in (json.loads(t) for t in sorted(set.intersection(*lists) if lists else [])) if f not in report]
    whole = [s for s in parts if s["query"].get("kind") != "points" and all(norm(f) in common or f.get("dimension") in CUT for f in s["query"].get("filters") or [] if isinstance(f, dict))]
    qs = [s["query"] for s in whole]
    seen = [q.get("measure") for q in sorted(qs, key=lambda q: q.get("kind") != "value")] + [m for q in qs for m in q.get("measures") or [] if isinstance(m, str)]
    for k in seen:
        m = w.measures.get(k) or {}
        if m.get("format") != "percent" or m.get("good") == "down" or not policy.matches(policy.bands()["coverage_measure"], k) or policy.matches(cfg["past_measure"], k):  # last year's result is never the headline
            continue
        r = ratio(k, defs, w, cfg)
        if not r or (partner and any(w.internal(x) for x in (k, *r))):
            continue
        # Asked exactly as the part that shows it: same dates, same filters. So the summary and the part can't disagree.
        src = next(s for s in sorted(whole, key=lambda s: s["query"].get("kind") != "value") if k in [s["query"].get("measure"), *(s["query"].get("measures") or [])])
        shared = common + [norm(f) for f in src["query"].get("filters") or [] if f.get("dimension") in CUT and norm(f) not in common]
        fixed = {f["dimension"] for f in shared if f.get("op", "eq") == "eq"} | {own}
        order = [p for p in cfg["place_order"] if p in w.dims]
        deepest = max((order.index(p) for p in order if p in fixed), default=-1)
        place = next((p for p in order[deepest + 1:] if not (partner and w.internal(p))), None)
        rec = next((x for x, v in w.measures.items() if x in ("records", "facility_records") and v.get("entity") == m.get("entity") and x not in r), None)
        ms = [*r, *([rec] if rec else [])]
        gone = next((x for x, v in w.measures.items() if policy.matches(cfg["no_target_measure"], x) and v.get("entity") == m.get("entity") and v.get("format", "number") == "number" and not (partner and w.internal(x))), None)
        if gone:
            ms.append(gone)
        return {"measure": k, "filters": shared, "time": src["query"].get("time"), "days": listed(dates.only) if dates.only else said if dates.span and (said := dates.words(src, src["query"])) != NONE else None, "top": r[0], "bottom": r[1], "without": gone, "place": place,
                "value": {"kind": "value", "measure": k, "measures": ms},
                "places": {"kind": "breakdown", "dimension": place, "measure": k, "measures": ms, "limit": 500, "sort": "asc"} if place else None}
    return None


def article(s):
    """a target of 1,000, but target nets of 2,000"""
    return low(s) if s.endswith("s") or len(s.split()) > 1 else "a " + low(s)


def low(s):
    return s if s.split()[0].isupper() else s[0].lower() + s[1:]


def scope_of(doc, p):
    """What the headline is about: the campaign, the place and the dates."""
    where = [one_line(x, 60) for x in dict.fromkeys(str(f["value"]) for f in p["filters"] if f.get("op", "eq") == "eq" and isinstance(f["value"], str) and f["dimension"] not in ("campaign_day", *(["cycle"] if p["days"] else [])))]
    where = where + [doc["place"]] if doc.get("place") else where + [doc["several"]] if doc.get("several") else where
    camp = doc["campaign_name"]
    return ", ".join([camp, *[x for x in where if x != camp], *([p["days"]] if p["days"] else [])])


def source(q, days):
    """Which question the main sentence comes from, for the days it covers."""
    t = q.get("time")
    if isinstance(t, dict) and "from" in t:  # one spelling for one moment, with or without “.000”
        t = {k: parse_time(t[k]).strftime("%Y-%m-%dT%H:%M:%SZ") for k in ("from", "to")}
    return {"time": t, "filters": q.get("filters") or [], "days": days}


def still_to(k):
    """The reading page's words (`still` in ui/app/src/read/facts.mjs), by what the share counts."""
    return "still to treat" if k.startswith("treated") else "still to give out" if k.startswith("nets") else "still to reach"


def heading(thing, behind, got, shown, still, gap, high):
    """Why these places stand here, in the words of what is really in the list. gap: what each place still lacks. high: every one of them is High."""
    these = f"this {thing}" if len(shown) == 1 else f"these {len(shown)} {thing[:-1] + 'ies' if thing.endswith('y') else thing + 's'}"
    if not behind and all(gap(x) <= 0 for x in shown):
        return f"Every {thing} with a target {'is High' if high else 'has reached it'}:"
    if not behind:
        return f"Every {thing} with a target is High. The most {still}:" if high else f"Most {still}: {these}"
    silent = [x for x in shown if gap(x) is None]
    if len(silent) == len(shown):
        return f"No records yet: {these}"
    # A large place that is High can lack more than these. Then "the most" is only true of the others.
    least = min(gap(x) for x in shown if gap(x) is not None)
    more = any((gap(x) or 0) > least for x in got if x not in behind)
    return f"No records yet, or {'not High yet with ' if more else ''}the most {still}: {these}" if silent else f"{'Not High yet, with the most' if more else 'Most'} {still}: {these}"


def left_out(rows, shown, name, share, still, gap, few=()):
    """People expect the lowest shares in the list. When a place with a lower share than a listed one isn't there, this says why. Not for places with
    few records: their share says little yet. few: those places, so that “the lowest” is true of them too. When fewer than 10 are missing, the
    share isn't said either."""
    listed, rest = [x for x in shown if x in rows], [x for x in rows if x not in shown]
    if not listed or not rest or any(share(x) is None for x in rows):
        return ""
    x, high, words = min(rest, key=share), max(listed, key=share), lambda y: number(share(y), "percent")
    if share(x) >= share(high) or words(x) == words(high) or not 0 < gap(x) < min(gap(y) for y in shown if gap(y) is not None):
        return ""
    alone = share(x) < min(map(share, listed)) and sum(words(y) == words(x) for y in rows) == 1 and all(share(y) is None or share(y) > share(x) and words(y) != words(x) for y in few)
    said = f" {name(x)} has {'the lowest share' if alone else f'a lower share than {name(high)}'}, "
    return said + (f"{words(x)}, but fewer {still}: {number(gap(x))}." if gap(x) >= 10 else f"but fewer than 10 {still}.")


def write(doc, p, value, places, w, partner):
    """The words, from rows already checked for small numbers."""
    if p and value and value["status"] == "ok" and value["rows"]:
        ks = [c["key"] for c in value["columns"]]
        r = value["rows"][0]
        v, top, bottom = (r[ks.index(k)] for k in (p["measure"], p["top"], p["bottom"]))
        if v == SILENT and isinstance(bottom, (int, float)):
            scope = scope_of(doc, p)
            return {"line": f"{scope}: no records", "status": None, "title": "", "next": "", "places": [], "of": source(p, p["days"]),
                    "detail": f"{w.label(p['bottom'])}: {number(bottom)}. Nothing has arrived, so there is no {low(w.label(p['measure']))} to show. This is not 0%."}
        if isinstance(v, (int, float)) and isinstance(top, (int, float)) and isinstance(bottom, (int, float)):
            b = policy.bands()
            sent = next((r[ks.index(k)] for k in COUNTS if k in ks), None)
            few = sent == UNDER or isinstance(sent, (int, float)) and 0 < sent < b["low_activity_under"]
            st = "LOW ACTIVITY" if few else "LOW" if v < b["low_below"] else "HIGH" if v >= b["high_from"] else "MODERATE"
            scope = scope_of(doc, p)
            ans = {"line": f"{scope}: {low(w.label(p['measure']))} {number(v, 'percent')} ({status_word(st)})", "status": st,
                   "detail": f"{w.label(p['top'])}: {number(top)}, against {article(w.label(p['bottom']))} of {number(bottom)}. " + (f"{number(bottom - top)} short." if bottom > top else "The target was passed." if top > bottom else "Exactly on target."),
                   "places": [], "title": "", "next": "", "of": {**source(p, p["days"]), "measure": p["measure"], "label": w.label(p["measure"]), "value": v, "unit": "percent", "text": number(v, "percent"), "status": st, "top": top, "bottom": bottom}}
            if bottom and abs(top / bottom - v) > 1e-6:
                ans["detail"] = ""  # these are not the counts behind this rate, so they are not shown as if they were
            if p["without"]:
                n = r[ks.index(p["without"])]
                if n:
                    ans["detail"] += f" {w.label(p['without'])}: {number(n)}. These have no target to compare with."
            if doc.get("odd"):
                ans["detail"] += " Some parts of this report cover other dates; their titles say which."
            if places and places["status"] == "ok" and places.get("band"):
                kp = [c["key"] for c in places["columns"]]
                pi, ti, bi, si = kp.index(p["measure"]), kp.index(p["top"]), kp.index(p["bottom"]), places["band"]["col"]
                short = lambda x: x[bi] - x[ti] if isinstance(x[bi], (int, float)) and isinstance(x[ti], (int, float)) else 0
                # Places that sent no records first, then those with the most still to treat, as on the reading page.
                got = sorted((x for x in places["rows"] if x[si] in ("LOW", "MODERATE", "HIGH") or x[si] == "LOW ACTIVITY" and x[bi] and isinstance(x[pi], (int, float)) or x[si] == NONE_SENT and x[bi]), key=lambda x: (x[si] != NONE_SENT, -short(x), str(x[0])))
                still, gap = still_to(p["top"]), lambda x: None if x[si] == NONE_SENT else short(x)
                held = [x for x in got if gap(x) is not None and not all(isinstance(x[i], (int, float)) for i in (ti, bi))]  # “Fewer than 10” is not 0 missing
                lacking = [x for x in got if gap(x) is None or gap(x) > 0]
                behind = [x for x in lacking if x[si] != "HIGH"]
                thing = w.noun(places["columns"][0]["key"])
                shown = (behind or lacking or ([] if held else got))[:3]
                for x in shown:
                    n = short(x)
                    ans["places"].append({"name": cell(x[0], places["columns"][0]), "status": x[si], "value": SILENT if x[si] == NONE_SENT else number(x[pi] or 0, "percent"), "text": f"target of {number(x[bi])}" if x[si] == NONE_SENT else f"{number(n)} short of its target" if n > 0 else "passed its target" if n else "reached its target"})
                ans["of"]["first"] = shown and (places["columns"][0]["key"], shown[0][0]) or None  # by its key, not as written
                n = len(ans["places"])
                if n and len(places["rows"]) > 1:
                    if not behind and len(places["rows"]) >= 500:
                        ans["places"] = []; return ans  # not every place is here, so "every" can't be said
                    ans["title"] = heading(thing, behind, got, shown, still, gap, all(x[si] == "HIGH" for x in got))
                    if len(places["rows"]) >= 500 and gap(shown[0]) is not None:  # the 500 lowest shares are here, not every place
                        ans["title"] = f"Of the 500 places with the lowest share, the most {still}: {f'these {n}' if n > 1 else 'this one'}"
                    elif behind and not held and not partner and ans["detail"]:
                        ans["detail"] += left_out([x for x in got if x[si] in ("LOW", "MODERATE", "HIGH")], shown, lambda x: cell(x[0], places["columns"][0]), lambda x: x[pi] if isinstance(x[pi], (int, float)) else None, still, gap, [x for x in got if x[si] == "LOW ACTIVITY"])
                    if behind and not partner:
                        ans["next"] = "ask each place's supervisor whether every phone has synced. Visits still on a phone are missing from these figures."
                else:
                    ans["places"] = []
            return ans
        if not bottom and isinstance(top, (int, float)) and top:
            doc["aimless"] = (p["measure"], top)  # something was done, and nobody had set a target
    if doc.get("mixed"):
        return {"line": f"{doc['campaign_name']}: the parts of this report cover different dates", "status": None, "title": "", "next": "", "places": [],
                "detail": "There is no single result for all of it. Each part says which dates it covers."}
    # No coverage in this report: its own first figure, and up to three of its findings.
    one = next((s for s in doc["sections"] if s["status"] == "ok" and s["query"].get("kind") == "value" and s.get("takeaway")), None)
    finds = [s for s in doc["sections"] if s["status"] == "ok" and s.get("takeaway") and s.get("finding")][:3]
    if not one and not finds:
        return None
    of = None
    if one:
        i = next(i for i, c in enumerate(one["columns"]) if c["kind"] == "measure")
        # The place the report or this figure is filtered to; the smallest one is enough, as its name is unique within the larger.
        at = {f["dimension"]: f["value"] for f in one["query"].get("filters") or [] if f.get("op", "eq") == "eq" and isinstance(f.get("value"), str)}
        place = doc.get("place") or next((one_line(at[d], 60) for d in reversed(["state", *policy.config()["place_order"]]) if d in at), None)
        line = f"{', '.join(x for x in (doc['campaign_name'], place, one.get('days') or doc.get('days') or at.get('cycle')) if x and x not in one['title'])}: {low(one['title'])} {cell(one['rows'][0][i], one['columns'][i])}"
        c, v = one["columns"][i], one["rows"][0][i]
        of = {**source(one["query"], one.get("days")), "measure": c["key"], "label": c["label"], "value": v, "unit": c.get("format") or "number", "text": cell(v, c), "status": None}
    else:
        line = finds.pop(0)["takeaway"]
    return {"line": line, "of": of, "status": None, "detail": "", "title": "Worth a look" if finds else "", "next": "",
            "places": [{"name": s["takeaway"], "status": None, "value": "", "text": ""} for s in finds]}

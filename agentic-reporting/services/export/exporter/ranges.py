"""The shared date rules, from app/catalogue/ranges.mjs: dates are always from and to, both included, and each figure has a rule for what it does with them.
apply_range is a copy of applyRange there; tests/test_export.py runs both on every section of the catalogue and compares."""
import json, re
from datetime import date, timedelta

from . import fmt

NONE, OWN = "whole campaign", "own"
BY_REPLAY = {"day": "dates", "range": "dates", "to date": "to-end", "cycle": "cycle"}
CUT = ("cycle", "campaign_day")


def after(d, n=1):
    return (date.fromisoformat(d) + timedelta(days=n)).isoformat()


def time(a, b):
    return {"from": f"{a}T00:00:00Z", "to": f"{after(b)}T00:00:00Z"}


def period_of(periods, campaign, to):
    """The cycle that holds the end date, or the last one before it."""
    mine = [p for p in periods if p["campaign"] == campaign]
    return next((p for p in reversed(mine) if p["from"] <= to), mine[0] if mine else None)


def is_whole(periods, campaign, span):
    """Dates over every day of the campaign mean no dates: all cycles, and the few records dated outside its days."""
    mine = [p for p in periods if p["campaign"] == campaign]
    return bool(mine) and span[0] <= mine[0]["from"] and span[1] >= mine[-1]["to"]


def one_cycle(q):
    """Always one cycle: over several, a map would draw each place once per cycle, and communities would be counted once per cycle."""
    return q.get("kind") == "points" or q.get("measure") == "places" or "sync_status" in (q.get("dimension"), q.get("by"))


def apply_range(query, rule, span, periods, campaign):
    if not (query or {}).get("kind") or not rule or rule == "none":
        return query
    p = period_of(periods, campaign, span[1])
    if not p:
        return query
    a, b = span
    end = p["to"] if b > p["to"] else p["from"] if b < p["from"] else b
    if (rule == "dates" or rule == "cycle" and not one_cycle(query)) and is_whole(periods, campaign, span):
        return query
    if rule == "cycle":
        return {**query, "filters": [*(f for f in query.get("filters") or [] if f["dimension"] != "cycle"), {"dimension": "cycle", "op": "eq", "value": p["cycle"]}]}
    return {**query, "time": time(a, b) if rule == "dates" else time(p["from"], end) if rule == "to-end" else time(end, end)}


PARTNER_DATES = "Partners' figures are kept for each cycle, not each day. So this version covers the whole campaign, whatever dates were chosen for the report."


def for_partners(spec, cat, w, now):
    """(the report, whether its dates were changed). A partner's totals have no days: the report's own dates give way to the whole campaign, and the
    dates they put into its parts go too. What a part asks for by itself, such as one day, stays, and is refused by the data service."""
    old = Dates(spec, cat, w, now)
    if not old.set:
        return spec, False
    mine = [p for p in old.periods if p["campaign"] == old.campaign]
    out = []
    for s in spec["sections"]:
        q, rule = s.get("query"), None
        if isinstance(q, dict) and q.get("kind") and not s.get("ownDates"):
            rule = old.rule({**s, "query": q})
            put = {rule, "dates", "to-end"} - {"end-day", "none", "cycle"} if rule != "end-day" else set()
            theirs = [apply_range({"kind": q["kind"]}, x, old.span, old.periods, old.campaign).get("time") for x in put] + [time(*old.span)]
            if rule != "end-day" and q.get("time") and (s.get("covers") or q["time"] in theirs):
                q = {k: v for k, v in q.items() if k not in ("time", "compare")}
            if rule == "cycle" and s.get("dated") and not one_cycle(q):
                q = {**q, "filters": [f for f in q.get("filters") or [] if not (isinstance(f, dict) and f.get("dimension") == "cycle")]}
        out.append({**{k: v for k, v in s.items() if k != "covers"}, **({"query": q} if q is not None else {})})
    return {**{k: v for k, v in spec.items() if k != "dates"}, "sections": out, **({"dates": {"from": mine[0]["from"], "to": mine[-1]["to"]}} if mine else {})}, True


def days(a, b):
    return fmt.span(date.fromisoformat(a), date.fromisoformat(b))


def listed(names):
    return fmt.one_line(" and ".join(", ".join(names).rsplit(", ", 1)), 120)


def before(sections, dates):
    """A campaign's dates are those of its cycles, but households are registered earlier. The days on show before the first cycle, in words; "" when there are none."""
    first = min((p["from"] for p in dates.periods if p["campaign"] == dates.campaign), default="")
    early = [d for s in sections if s["status"] == "ok" and s["query"].get("kind") == "series" and s["query"].get("grain", "day") == "day"
             for r in s["rows"] if (d := str(r[0])[:10]) < first and r[1]]
    return f"Some figures here are from before the first cycle: {days(min(early), max(early))}" if early else ""


class Dates:
    """The dates of a report and of each of its parts."""

    def __init__(self, spec, cat, w, now):
        self.periods, self.campaign, self.w, self.now = cat.get("periods") or [], spec.get("campaign") or "", w, now
        self.measures = {m.get("key"): m.get("overRange") for m in cat.get("measures") or []}
        self.report_filters = [f for f in spec.get("filters") or [] if isinstance(f, dict)]
        self.span = self.chosen(spec.get("dates"))
        self.set = self.span is not None
        self.mixed, self.only, self.kinds = False, (), set()
        self.whole = self.set and is_whole(self.periods, self.campaign, self.span)

    def chosen(self, d):
        if not isinstance(d, dict):
            return None
        last = (self.now - timedelta(seconds=1)).date().isoformat()
        try:
            if isinstance(d.get("last"), int) and 0 < d["last"] < 4000:
                return after(last, 1 - d["last"]), last
            a, b = date.fromisoformat(d["from"][:10]).isoformat(), date.fromisoformat(d["to"][:10]).isoformat()
            return (a, b) if a <= b else None
        except (KeyError, TypeError, ValueError):
            return None

    def rule(self, s):
        q = s["query"]
        return s.get("overRange") or BY_REPLAY.get(s.get("replay")) or self.measures.get(q.get("measure") or s.get("mapMeasure")) or ("cycle" if q.get("kind") == "points" else "dates")

    def follow(self, s):
        """A part's question on the report's dates, when nobody put them there yet."""
        q = s["query"]
        if not self.set or s.get("ownDates") or q.get("time"):
            return q
        cut = {f.get("dimension") for f in q.get("filters") or [] if isinstance(f, dict)} & set(CUT)
        if cut and not (cut == {"cycle"} and s.get("overRange") == "cycle"):  # the cycle a catalogue part comes with is only where it starts
            return q
        e = q.get("entity") or (self.w.measures.get(q.get("measure")) or {}).get("entity")
        r = self.rule(s)
        if r in ("dates", "to-end", "end-day") and s.get("covers"):
            return q  # the app has looked at this one and says what it covers
        if r == "cycle" and "cycle" not in self.w.fields.get(e, ()):
            return q
        return apply_range(q, r, self.span, self.periods, self.campaign)

    def cycles(self, fs):
        """The cycles these filters leave: None for all of them, otherwise their names in order. A name the calendar doesn't know stays as it is."""
        known = [p["cycle"] for p in self.periods if p["campaign"] == self.campaign]
        left, told = known, False
        for f in fs:
            v = [str(x) for x in (f.get("value") if isinstance(f.get("value"), list) else [f.get("value")])]
            if f.get("dimension") == "cycle" and f.get("op", "eq") in ("eq", "in"):
                left, told = [x for x in (left if told or set(v) <= set(known) else v) if x in v], True
            elif f.get("dimension") == "cycle":  # "not", or a comparison nobody here can read: then nothing is left, which is said as days of its own
                left, told = [x for x in left if x not in v] if f["op"] in ("neq", "not_in") else [], True
        return None if not told or known and left == known else left

    def of(self, q):
        """What a question covers: (first day, last day), ("cycle", name), ("cycles", names), OWN for something else, or None for all dates."""
        fs = [f for f in [*(q.get("filters") or []), *self.report_filters] if isinstance(f, dict)]
        one = lambda k: next((f for f in fs if f.get("dimension") == k), None)
        d, c = one("campaign_day"), self.cycles(fs)
        got = None
        if d:
            n = lambda v: int(m[1]) if (m := re.fullmatch(r"(?i)day\s*0*(\d{1,3})", str(v))) else None
            v = d.get("value") if isinstance(d.get("value"), list) else [d.get("value")]
            ds = sorted({n(x) for x in v} - {None})
            names = c if c is not None else [p["cycle"] for p in self.periods if p["campaign"] == self.campaign]
            p = next((p for p in self.periods if p["campaign"] == self.campaign and len(names) == 1 and p["cycle"] == names[0]), None)
            if d.get("op", "eq") not in ("eq", "in", "between") or not p or not ds or (d.get("op") != "between" and ds != list(range(ds[0], ds[-1] + 1))):
                return OWN
            got = after(p["from"], ds[0] - 1), after(p["from"], ds[-1] - 1)
        elif q.get("time"):
            r = fmt.resolve_time(q["time"], self.now)
            if not r or r[0].hour or r[0].minute or (r[1].hour or r[1].minute):
                return OWN
            got = r[0].date().isoformat(), (r[1] - timedelta(seconds=1)).date().isoformat()
        elif c is not None:
            return OWN if not c else ("cycle", c[0]) if len(c) == 1 else ("cycles", tuple(c))
        return got

    def fits(self, s, got, span, loose):
        p = period_of(self.periods, self.campaign, span[1])
        if got is None:
            return self.whole or self.rule(s) in ("none", "cycle") or bool(s.get("covers"))
        if got == OWN:
            return False
        if got[0] == "cycle":
            return not p or got[1] == p["cycle"]
        if got[0] == "cycles":
            return False
        want = apply_range({"kind": "x"}, self.rule(s), span, self.periods, self.campaign).get("time")
        ok = [want] if want else []
        if loose and p:
            ok += [time(p["from"], min(max(span[1], p["from"]), p["to"])), time(*span)]
        return got == span or time(*got) in ok

    def settle(self, parts):
        """Finds the report's dates when they are only in its parts, and whether one set of dates is true for all of them."""
        have = [(s, self.of(s["query"])) for s in parts]
        self.kinds = kinds = {g for _, g in have}
        plain = lambda s: any(isinstance(f, dict) and f.get("dimension") == "cycle" and f.get("op", "eq") == "eq" for f in [*(s["query"].get("filters") or []), *self.report_filters])
        if len(kinds) == 1 and (g := next(iter(kinds))) and g[0] in ("cycle", "cycles") and (g[0] == "cycles" or not any(plain(s) for s in parts)):  # the whole report is about these cycles, whatever dates were set around them
            self.only, self.span, self.whole = g[1] if g[0] == "cycles" else (g[1],), None, False
            return
        if self.whole and len(kinds) > 1 and all(g and (g == OWN or g[0] in ("cycle", "cycles")) for g in kinds) and any(g[0] == "cycles" for g in kinds):  # no part covers the whole campaign, and no two the same
            self.mixed, self.span, self.whole = True, None, False
            return
        spans = sorted({g for _, g in have if isinstance(g, tuple) and g[0] not in ("cycle", "cycles")}, key=lambda g: (date.fromisoformat(g[1]) - date.fromisoformat(g[0]), g))
        if not self.set:
            if not spans:
                self.mixed = len(kinds) > 1 and any(g == OWN or g and g[0] == "cycles" for g in kinds)
                return
            self.span = next((x for loose in (False, True) for x in spans if all(self.fits(s, g, x, loose) for s, g in have)), None)
            self.mixed = self.span is None
        self.odd = [s for s, g in have if self.span and not self.fits(s, g, self.span, True)]

    def words(self, s, q):
        """In the shared title patterns: 3 to 5 July 2026; up to 5 July 2026; on 5 July 2026; Cycle 3, 27 to 31 August 2026; whole campaign."""
        got = self.of(q)
        if got is None:
            return NONE
        if got == OWN:
            return fmt.time_words(q["time"], self.now) if q.get("time") else "some days of the campaign"
        if got[0] == "cycle":
            p = next((p for p in self.periods if p["campaign"] == self.campaign and p["cycle"] == got[1]), None)
            return f"{fmt.one_line(got[1], 60)}, {days(p['from'], p['to'])}" if p else fmt.one_line(got[1], 60)
        if got[0] == "cycles":
            return listed(got[1])
        rule, p = self.rule(s), period_of(self.periods, self.campaign, got[1])
        if rule == "end-day" and got[0] == got[1]:
            return "on " + days(got[1], got[1])
        if p and got[0] == p["from"] and self.span and got != self.span and got[1] <= p["to"] or rule == "to-end" and p and got[0] == p["from"]:
            return "up to " + days(got[1], got[1])
        return days(*got)

    def main(self, q):
        """What the main sentence covers, as `of` says it. q: the question it comes from, or None: then what all parts have in common."""
        if self.mixed:
            return OWN
        if self.only:
            return ("cycle", self.only[0]) if len(self.only) == 1 else ("cycles", self.only)
        if self.whole or self.span:
            return None if self.whole else self.span
        return self.of(q) if q else next(iter(self.kinds)) if len(self.kinds) == 1 else None

    def about(self, q):
        """The same for the reading page: {"mixed": True} when no days can be named, {"cycles": [...], "from", "to"} for some
        cycles (the days between them may hold others), a first and a last day, or {} for the whole campaign."""
        got = self.main(q)
        if got == OWN:
            return {"mixed": True}
        if got and got[0] in ("cycle", "cycles"):
            names = [got[1]] if got[0] == "cycle" else list(got[1])
            mine = [p for p in self.periods if p["campaign"] == self.campaign and p["cycle"] in names]
            if len(mine) != len(names):
                return {"mixed": True}
            ends = {"from": min(p["from"] for p in mine), "to": max(p["to"] for p in mine)}
            return ends if len(names) == 1 else {"cycles": names, **ends}
        return {"from": got[0], "to": got[1]} if got else {}

    def short(self, q):
        """The same in a few words, for a subject line; the words of the main sentence where it has some."""
        if q and q.get("days"):
            return q["days"]
        got = self.main(q)
        if got == OWN:
            return "different dates" if self.mixed else "some days of the campaign"
        return NONE if got is None else listed(got[1]) if got[0] == "cycles" else fmt.one_line(got[1], 60) if got[0] == "cycle" else days(*got)

    def which(self):
        """The same dates as days of a cycle."""
        a, b = self.span
        hit = [p for p in self.periods if p["campaign"] == self.campaign and p["from"] <= b and p["to"] >= a]
        if len(hit) != 1 or a < hit[0]["from"] or b > hit[0]["to"]:
            return " and ".join(p["cycle"] for p in hit) if len(hit) < 4 else ""
        p = hit[0]
        n = lambda x: (date.fromisoformat(x) - date.fromisoformat(p["from"])).days + 1
        return p["cycle"] + (", every day of it" if (a, b) == (p["from"], p["to"]) else f", day {n(a)}" if a == b else f", days {n(a)} to {n(b)}")

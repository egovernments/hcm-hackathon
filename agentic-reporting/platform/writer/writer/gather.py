"""Step 2: ask only for approved measures, and turn every answer into facts with an address."""
import re
from datetime import date, timedelta

from .data import NOT_FOR_PARTNERS, PARTNER, RATIOS, SAME, WAS, Unavailable, Withheld, approved, periods
from .types import Brief, Column, DataProblem, DataTable, Fact, FactBook, Name, Row
from .words import RESULTS, clean, period_words, slug

SMC_MAIN = ["target_achievement", "target", "treated_in_coverage", "treated", "records", "not_treated", "refused", "absent"]
ITN_MAIN = ["net_coverage", "target_nets", "nets_in_coverage", "nets_distributed", "household_coverage", "target_households", "households_in_coverage", "people_coverage", "target_people", "people_in_coverage"]
REASONS = ["absent", "refused", "ineligible", "migrated", "house_closed", "referred", "failed", "no_stock", "died"]
RATE_COUNTS = {"missed_rate": ["households_missed", "households_enrolled"], "sync_rate": ["days_synced", "sync_days_due", "late_records"],
               "record_issue_rate": ["records_with_issue", "records", "missing_gps", "duplicates"], "full_course_rate": ["children_all_cycles", "children_enrolled", "children_never", "dropoff_1_to_3", "children_lost_1_to_3", "children_cycle_1"]}
UNPLACED = {"", "none", "unknown", "inconnu", "null", "n_a", "not_recorded"}
SMALL = 10          # below this a partner sees "fewer than 10", and an area has "low activity"


def during(a, b):
    """A range of days as a filter; add() turns it into the time of the question."""
    return {"dimension": "time", "op": "eq", "value": {"from": f"{a}T00:00:00Z", "to": f"{date.fromisoformat(b) + timedelta(days=1)}T00:00:00Z"}}


class Gather:
    def __init__(self, brief: Brief, source):
        self.b, self.src, self.ok = brief, source, approved()
        self.partner = brief.audience == "partner"
        self.limits = getattr(source, "limits", {})
        keys, self.splits = self.keys, _ = source.may_ask()
        self.cut = set(self.ok) - keys if keys is not None else set()        # approved, but not for this reader
        self.book = FactBook(campaign=clean(brief.campaign))
        self.book.chosen = "days" if brief.part else "cycle" if brief.cycle else None
        self.q = {}
        self.cycles = sorted(getattr(source, "cycles", None) or periods(brief.campaign), key=lambda p: p["from"])

    # -- asking -------------------------------------------------------------------------------------------------
    def filters(self, cycle=True, day=True, area=True):
        f = [{"dimension": "campaign", "op": "eq", "value": self.b.campaign}]
        if self.limits.get("state"):
            f.append({"dimension": "state", "op": "eq", "value": self.limits["state"]})
        if area and self.b.area:
            f.append({"dimension": "lga", "op": "eq", "value": self.b.area})
        if cycle and self.b.cycle:
            f.append({"dimension": "cycle", "op": "eq", "value": self.b.cycle})
        if day and self.b.day:
            f.append({"dimension": "campaign_day", "op": "eq", "value": self.b.day})
        if day and self.b.dates:
            f.append(during(*self.b.dates))
        return f

    def allowed(self, m):
        if m in WAS:                      # the partner rules' own name, offered only to partners
            return self.partner and (self.keys is None or m in self.keys)
        if m in self.cut:
            return False
        x = self.ok.get(m)
        if x is None:
            self.problem("not_approved", f"“{m}” is not an approved measure that runs today, so it was not asked for.")
            return False
        return bool(x.get("partnerSafe")) or not self.partner

    def add(self, key, measures, dimension=None, by=None, filters=None, kind=None, **k):
        if self.partner:
            measures = [PARTNER.get(m, m) for m in measures if m not in NOT_FOR_PARTNERS]
        ms = [m for m in dict.fromkeys(measures) if self.allowed(m)]
        if not ms:
            return
        if dimension and self.partner and dimension in ("facility", "ward", "community", "distributor", "team"):
            return      # partners stop at the district
        if self.splits is not None and any(d and d not in self.splits for d in (dimension, by, "campaign_day" if kind == "series" or self.b.part else None)):
            return      # this reader's figures are not split that way
        if dimension in ("distributor", "team"):
            raise ValueError("no question is ever asked per worker")
        q = {"kind": kind or ("breakdown" if dimension else "value"), "measure": ms[0], "filters": filters if filters is not None else self.filters()}
        if ms[1:]:
            q["measures"] = ms[1:12]
        if dimension:
            q |= {"dimension": dimension, "limit": 500, "sort": "asc", **({"by": by} if by else {})}
        # a range of days is asked for as time, and `to` is the day after the last one
        time = [f for f in q["filters"] if f["dimension"] == "time"]
        if time:
            q |= {"filters": [f for f in q["filters"] if f["dimension"] != "time"], "time": time[0]["value"]}
        self.q[key] = q | k

    # -- keeping ------------------------------------------------------------------------------------------------
    def problem(self, kind, detail, facts=(), blocks=False):
        p = DataProblem(kind=kind, detail=detail, facts=list(facts), blocks=blocks)
        if p not in self.book.problems:
            self.book.problems.append(p)

    def name(self, text, level, parent=None):
        t = clean(text, 80)
        nid = slug(t) if level not in ("facility", "ward") or not parent else f"{parent}-{slug(t)}"
        if level == "cycle":
            nid = slug(t)
        have = self.book.names.get(nid)
        if have is None:
            self.book.names[nid] = Name(id=nid, text=t, level=level, parent=parent, variants=[t])
        elif t not in have.variants:
            have.variants.append(t)
            have.text = max(have.variants, key=lambda v: (v[:1].isupper(), not v.isupper()))
        return nid

    def share(self, m):
        """The data service says beside each answer which measures are percentages."""
        if not hasattr(self, "shares"):
            self.shares = {x["key"] for a in self.ans.values() for x in (a.get("data") or {}).get("measures") or [] if x.get("format") == "percent"}
        return m in RATIOS or m.endswith("_rate") or m in self.shares

    def fact(self, m, value, *, level="campaign", place=None, cycle=None, day=None, source, records=None):
        c = self.ok.get(WAS.get(m, m), {})
        fid = ".".join(x for x in (SAME.get(m, m), place, cycle, day) if x)
        unit = "percent" if self.share(m) else "count"
        kind = None
        if m in ("target", "target_achievement", "target_gap"):
            kind = "day" if day else "cycle" if cycle else "campaign" if level == "campaign" else "area"
        f = Fact(id=fid, measure=SAME.get(m, m), label=c.get("label", m), formula=c.get("formula", ""), value=value, unit=unit, level=level, place=place,
                 cycle=cycle, day=day, target_kind=kind, source=source, partner_safe=m in WAS or bool(c.get("partnerSafe")), records=records)
        old = self.book.facts.get(fid)
        if old and old.value is not None and value is not None and abs(old.value - value) > 1e-6 * max(1, abs(old.value)):
            self.problem("contradiction", f"{f.label}{' in ' + self.book.names[place].text if place else ''} has two values in the data: {old.value:g} and {value:g}.", [fid], blocks=True)
            return fid
        if old is None:
            self.book.facts[fid] = f
        return fid

    def derive(self, fid, op, args, *, measure, label, unit, formula="", own=None, **k):
        """A number worked out from other facts, by a rule the checker can repeat. `own`: the same number as a measure of the data service. Where it gave one,
        that one is shown, and the sum is only the check."""
        from .checkers.recompute import compute
        vals = [self.book.facts.get(a) for a in args]
        if any(v is None or v.value is None for v in vals):
            return None
        v = compute(op, [x.value for x in vals])
        if v is None:
            return None
        source, given = {"op": op, "args": args}, self.book.facts.get(own) if own else None
        if given and given.value is not None and not given.hidden:
            theirs = max(0.0, given.value) if op == "gap" else given.value        # past its target nothing is left to reach
            if abs(theirs - v) > (0.0005 if unit != "count" else 0.5):
                self.problem("rate_mismatch", f"{label} is given as {theirs:g}, but the counts beside it make {v:g}.", args, blocks=True)
            v, source = theirs, source | {"given": given.source}
        self.book.facts[fid] = Fact(id=fid, measure=measure, label=label, formula=formula, value=v, unit=unit, source=source,
                                    partner_safe=all(x.partner_safe for x in vals), hidden=next((x.hidden for x in vals if x.hidden), None), **k)
        return fid

    def rows(self, key):
        a = self.ans.get(key)
        if not a:
            return []
        if not a.get("ok"):
            self.problem("refused", f"The data service would not answer “{key}”: {clean(a.get('error'), 200)}")
            return []
        return a["data"]["rows"]

    def measures(self, key):
        q = self.q[key]
        return [q["measure"], *q.get("measures", [])]

    def values(self, key, r):
        q = self.q[key]
        return {q["measure"]: r.get("value"), **{m: (r.get("values") or {}).get(m) for m in q.get("measures", [])}}

    def behind(self, v, count):
        """How many records stand behind a number. A partner's rows are ready-made totals, so counting rows says nothing."""
        if "records" in v and v["records"] is None and any(v.get(m) for m in ("target_achievement", "net_coverage")):       # kept back from this reader: the largest count they may see stands in
            return max((x for m, x in v.items() if x is not None and m not in RATIOS), default=None)
        return v["records"] or 0 if "records" in v else count if self.splits is None or "campaign_day" in self.splits else max((x for x in v.values() if x is not None), default=None)

    def scope(self):
        """The place, cycle and day that every number of this report shares."""
        area = self.name(self.b.area, "lga") if self.b.area else None
        self.book.root = area
        cyc = self.name(self.b.cycle, "cycle") if self.b.cycle else None
        day = self.name(self.b.day, "day") if self.b.day else None
        if self.b.dates:
            day = "these-days"
            self.book.names[day] = Name(id=day, text=period_words(self.b.dates, self.b.language), level="day")
        return {"level": "lga" if area else "campaign", "place": area, "cycle": cyc, "day": day}

    def asked(self, key):
        """The same, but only as narrow as this question was: a figure asked for the whole campaign never carries the name of a cycle or a day."""
        sc, q = self.scope(), self.q[key]
        about = {f["dimension"] for f in q["filters"]}
        return {**sc, "cycle": sc["cycle"] if "cycle" in about else None, "day": sc["day"] if "campaign_day" in about or q.get("time") else None}

    def single(self, key, **over):
        rs = self.rows(key)
        if not rs:
            return
        v, sc = self.no_aim(self.values(key, rs[0])), {**self.scope(), **over}
        for m, x in v.items():
            self.fact(m, x, source={"query": key, "row": None, "column": m}, records=self.behind(v, rs[0].get("count")), **sc)
        self.link(sc)

    @staticmethod
    def no_aim(v):
        """A target of 0 is no target: nothing is measured against it. And with no records there is no result, not a result of 0%."""
        silent = "records" in v and not v["records"] and not any(v.get(m) for m in ("treated", "nets_distributed", "target_achievement", "net_coverage"))      # a share without its counts: they are kept back from this reader, not missing
        zero = {g for g in ("target", "target_nets", "target_households", "target_people") if g in v and not v[g]}
        return {m: None if m in zero or m in RATIOS and (RATIOS[m][1] in zero or silent and RATIOS[m][1].startswith("target")) else x for m, x in v.items()}

    def link(self, sc):
        """Tie each percentage to the two counts it is made of."""
        tail = ".".join(x for x in (sc["place"], sc["cycle"], sc["day"]) if x)
        at = lambda m: ".".join(x for x in (SAME.get(m, m), tail) if x)
        for r, (n, d) in RATIOS.items():
            f = self.book.facts.get(at(r))
            if f and at(n) in self.book.facts and at(d) in self.book.facts:
                f.num, f.den = at(n), at(d)
                a, b = self.book.facts[f.num].value, self.book.facts[f.den].value
                if f.value is not None and b and abs(f.value - a / b) > 0.0005:
                    where = f" for {self.book.names[f.place].text}" if f.place else ""
                    self.problem("rate_mismatch", f"{f.label}{where} is given as {f.value:.1%}, but its own counts make {a / b:.1%}.", [f.id], blocks=True)

    def table(self, key, level, title="", by_level=None):
        """A breakdown as a table of facts. Spellings of one place are joined first; rows without a place are named as such."""
        ms, sc, seen, order = self.measures(key), self.asked(key), {}, []
        for r in self.rows(key):
            raw, group = r.get("group"), r.get("series")
            if level == "cycle_day":
                raw = str(raw)[:10]
            unplaced = slug(raw or "") in UNPLACED or raw in (None, "(none)")
            parent = None if by_level and slug(group or "") in UNPLACED else self.name(group, by_level) if by_level and group != "(none)" else (sc["place"] if level in ("facility", "ward") else None)
            if unplaced:
                if level not in ("lga", "ward", "facility") or key == "stock":
                    continue
                nid = "unplaced"
                self.book.names[nid] = Name(id=nid, text="Place not recorded", level="none")
            else:
                nid = self.name(raw, level, parent if by_level != "cycle" else sc["place"])
            cyc = parent if by_level == "cycle" else None
            k = (nid, cyc)
            seen.setdefault(k, []).append((clean(raw, 80), self.values(key, r), r.get("count"), group))
            order.append((k, parent)) if (k, parent) not in order else None
        if not order:
            return None
        rows = []
        for (nid, cyc), parent in order:
            got = seen[nid, cyc]
            v = got[0][1]
            src = lambda m: {"query": key, "row": [g[0] for g in got], "column": m, **({"series": list(dict.fromkeys(g[3] for g in got))} if by_level else {})}
            if len(got) > 1 and nid != "unplaced":
                names = " and ".join(f"“{g[0]}”" for g in got)
                self.problem("name_variants", f"{names} are one place written in different ways. Their numbers were added together before any percentage.")
                add = {m: None if self.share(m) else sum(g[1][m] or 0 for g in got) for m in ms if m not in RATIOS}
                top = lambda m: RATIOS[m][0] if RATIOS[m][0] in add else PARTNER.get(RATIOS[m][0])
                v = {m: (add[top(m)] / add[RATIOS[m][1]] if top(m) in add and add.get(RATIOS[m][1]) else None) if m in RATIOS else add[m] for m in ms}
            if nid == "unplaced" and len(got) > 1:
                v = {m: None if self.share(m) else sum(g[1][m] or 0 for g in got) for m in ms}
            if level in ("cycle", "cycle_day") and "records" in v and not v["records"] and not (v["records"] is None and any(v.get(m) for m in ("target_achievement", "net_coverage"))):
                continue                  # a day or cycle still to come has a target and no records: it is not a result of 0%
            sc2 = {"level": level, "place": nid, "cycle": cyc or sc["cycle"], "day": sc["day"]}
            if self.b.dates and (level == "cycle" or cyc):
                sc2["day"] = None                     # compared only when the range holds whole cycles
            if level == "cycle":
                sc2 = {**sc, "cycle": nid, "day": None if self.b.dates else sc["day"]}
            if level == "cycle_day":
                sc2 = {**sc, "day": nid}
            if nid == "unplaced":
                self.problem("place_missing", "Some records did not say where they were made. They count in the total but in no area.")
                v = {m: (None if self.share(m) or m == "target" else x) for m, x in v.items()}
            if level in ("lga", "ward", "facility") and nid != "unplaced" and "target" in v and not v["target"] and v.get("records", 1):
                self.problem("no_target", f"{self.book.names[nid].text} has no target, so it has no percentage and is not ranked.")
            v = self.no_aim(v)
            cells = {}
            for m in ms:
                cells[SAME.get(m, m)] = self.fact(m, v[m], source=src(m), records=self.behind(v, got[0][2]), **sc2)
            self.link(sc2)
            rows.append(Row(name=nid, group=parent, cells=cells))
        cols = [Column(key=SAME.get(m, m), label=self.ok[WAS.get(m, m)]["label"], unit="percent" if self.share(m) else "count", formula=self.ok[WAS.get(m, m)].get("formula", "")) for m in ms]
        t = DataTable(id=key, title=title, level=level, columns=cols, rows=rows, cycle=sc["cycle"])
        self.book.tables[key] = t
        return t

    # -- the plan -----------------------------------------------------------------------------------------------
    def plan(self, smc):
        b, main = self.b, SMC_MAIN if smc else ITN_MAIN + ["records", "refused"]
        three = ["target_achievement", "target", "treated_in_coverage", "records"] if smc else ["net_coverage", "target_nets", "nets_in_coverage", "records"]
        self.add("main", main[:12])
        self.add("beside", ["treated_without_target", "target_without_records"] if smc else ["nets_without_target", "target_nets_without_records"])
        self.add("reasons", ["not_treated", *REASONS])
        self.add("missed", ["missed_rate", *RATE_COUNTS["missed_rate"]], filters=self.filters(cycle=False, day=False))
        self.add("sync", ["sync_rate", *RATE_COUNTS["sync_rate"]])
        self.add("workers", ["distributors_never_synced", "distributors", "distributors_low_sync"], filters=self.held())
        self.add("quality", ["record_issue_rate", *RATE_COUNTS["record_issue_rate"]])
        self.add("days", three, kind="series", dimension=None, grain="day")
        # cycles are compared only when all of their days are in the range
        whole = smc and not b.cycle and (not b.dates or any(p["from"] == b.dates[0] for p in self.cycles) and any(p["to"] == b.dates[1] for p in self.cycles))
        if whole:
            self.add("cycles", [*three, "target_without_records"], "cycle", filters=self.filters(day=bool(b.dates)))
            self.add("children", ["full_course_rate", *RATE_COUNTS["full_course_rate"]], filters=self.filters(cycle=False, day=False))
        if not b.area:
            self.add("areas", main[:12], "lga")
            self.add("everywhere", [main[1], "records"], "lga", filters=self.filters(cycle=False, day=False))
            self.add("missed_areas", ["missed_rate", *RATE_COUNTS["missed_rate"]], "lga", filters=self.filters(cycle=False, day=False))
            self.add("sync_areas", ["sync_rate", "days_synced", "sync_days_due"], "lga")
            self.add("quality_areas", ["record_issue_rate", "records_with_issue", "records"], "lga")
            if whole:
                self.add("area_cycles", [*three, "target_without_records"], "lga", by="cycle", filters=self.filters(day=bool(b.dates)))
                self.add("children_areas", ["full_course_rate", "children_all_cycles", "children_enrolled", "dropoff_1_to_3", "children_lost_1_to_3", "children_cycle_1"], "lga", filters=self.filters(cycle=False, day=False))
        fac = ["target_achievement", "target", "treated_in_coverage", "treated", "records", "not_treated", "refused", "absent", "house_closed"] if smc else ["net_coverage", "target_nets", "nets_in_coverage", "nets_distributed", "household_coverage", "target_households", "households_in_coverage", "records", "not_treated", "refused", "absent", "house_closed"]
        self.add("wards", ["records", "not_treated", "refused", "absent"], "ward", by="lga")
        self.add("facilities", fac, "facility", by="lga")
        self.add("stock", ["stock_out_days"], "facility", by="lga")
        self.add("balances", ["balance_received", "balance_used", "balance_returned", "balance_lost", "stock_not_adding_up"], "stock_level", filters=self.held())
        if b.area:
            self.add("sync_facilities", ["sync_rate", "days_synced", "sync_days_due"], "facility", by="lga")
            if whole:
                self.add("facility_cycles", three, "facility", by="cycle")
            if not self.limits:         # a limited reader's "whole campaign" would be their own place
                self.add("campaign_main", main[:1], filters=self.filters(area=False))
        self.own(smc, whole and not b.dates)
        p = self.one_cycle()
        if b.day or b.dates and p:
            f = self.filters(day=False)
            self.add("whole", [main[1]], filters=f)
            until = f + [{"dimension": "campaign_day", "op": "lte", "value": b.day} if b.day else during(p["from"], b.dates[1])]
            self.add("so_far", [main[2]], filters=until)
            if not self.partner:
                self.add("own_so_far", ["coverage_of_whole_target_so_far" if smc else "net_coverage_of_whole_target_so_far"], filters=until)

    def own(self, smc, cycles):
        """Measures a sentence needs beside the tables, so that nobody works them out here. Partners' rows don't have them."""
        if self.partner:
            return
        gap, refused = ["target_gap"] if smc else [], ["refusal_rate"]
        self.add("own_main", [*gap, *refused, *(["achievement_change"] if cycles else [])])
        if not self.b.area:
            self.add("own_areas", [*gap, *refused], "lga")
            if cycles:
                self.add("own_changes", ["achievement_change"], "lga")
        self.add("own_wards", refused, "ward", by="lga")
        self.add("own_facilities", [*gap, *refused], "facility", by="lga")

    def one_cycle(self):
        """The cycle that holds the whole range, if there is one."""
        return next((p for p in self.cycles if self.b.dates and p["from"] <= self.b.dates[0] and self.b.dates[1] <= p["to"]), None)

    def end_cycle(self):
        """What is known only for a whole cycle is shown for the cycle that holds the last day, as in the app (ranges.mjs, "cycle")."""
        got = [p for p in self.cycles if self.b.dates and p["from"] <= self.b.dates[1]]
        return got[-1]["cycle"] if got and not self.b.cycle and len(self.cycles) > 1 else None

    def held(self):
        c = self.end_cycle()
        return self.filters(day=False) + ([{"dimension": "cycle", "op": "eq", "value": c}] if c else [])

    def sections(self):
        """What the dashboard showed, asked again."""
        for s in (self.b.source or {}).get("sections", []):
            k, lv = s["id"], s["level"]
            if lv == "value":
                self.add(k, s["need"])
            elif lv == "day":
                self.add(k, s["need"], kind="series", grain="day")
            elif not (lv == "lga" and self.b.area) and not (lv == "cycle" and self.b.cycle):
                self.add(k, s["need"], lv, **({"by": "lga"} if lv in ("facility", "ward") else {}))

    def run(self) -> FactBook:
        b, book = self.b, self.book
        if self.limits.get("state") and not b.area:
            st = clean(self.limits["state"], 80)
            book.within = self.name(st, "state")
            book.campaign += f" ({st})" if b.language == "fr" else f" in {st}"
        typ = self.src.ask({"t": {"kind": "breakdown", "dimension": "campaign", "measure": "target", "measures": ["target_nets", "records"], "limit": 20, "filters": self.filters(cycle=False, day=False, area=False)}})["t"]
        if not typ.get("ok"):
            raise Unavailable(f"the data service would not answer for this campaign ({clean(typ.get('error'), 120)})")
        rows = typ["data"]["rows"]
        if not rows:
            if self.partner:
                raise Withheld()
            return self.nothing()
        smc = not (rows[0].get("values") or {}).get("target_nets")
        book.campaign_type = "SMC" if smc else "ITN"
        book.over = bool(b.dates and self.cycles and b.dates[1] >= self.cycles[-1]["to"])
        self.plan(smc)
        self.sections()
        self.ans = self.src.ask(self.q)
        book.queries = self.q
        self.single("main")
        main = book.facts.get(self.at("target_achievement" if smc else "net_coverage"))
        recs = book.facts.get(self.at("records"))
        done = book.facts.get(self.at("treated" if smc else "nets_distributed"))
        if "main" in self.q and not self.rows("main") and not self.ans["main"].get("ok"):
            raise Unavailable("the data service would not answer the main question")
        if not any(f and f.value for f in (recs, done, main)):
            if self.partner and not (recs and recs.value == 0):
                raise Withheld()       # kept back, which is not the same as no records
            return self.nothing()
        if main is None or main.value is None:
            self.problem("no_target", "No target was set, so no result can be given as a share of one.")
        for k in ("beside", "reasons", "sync", "quality"):
            self.single(k) if k in self.q else None
        for k in ("missed", "children"):
            self.single(k, cycle=None, day=None)
        c = self.end_cycle()
        self.single("workers", day=None, **({"cycle": self.name(c, "cycle")} if c else {}))
        if "campaign_main" in self.q:
            self.single("campaign_main", level="campaign", place=None)
        self.table("cycles", "cycle") if "cycles" in self.q else None
        for k in ("areas", "missed_areas", "sync_areas", "quality_areas", "children_areas"):
            if k in self.q:
                self.table(k, "lga")
        for k, lv, by in (("area_cycles", "lga", "cycle"), ("wards", "ward", "lga"), ("facilities", "facility", "lga"), ("stock", "facility", "lga"), ("sync_facilities", "facility", "lga"), ("facility_cycles", "facility", "cycle")):
            if k in self.q:
                self.table(k, lv, by_level=by)
        if "balances" in self.q:
            self.table("balances", "stock_level")
            if b.dates and "balances" in book.tables and (c := c or b.cycle):
                book.tables["balances"].cycle = self.name(c, "cycle")
        for s in (b.source or {}).get("sections", []):
            if s["id"] in self.q:
                lv = s["level"]
                self.single(s["id"]) if lv == "value" else self.table(s["id"], {"day": "cycle_day"}.get(lv, lv), by_level="lga" if lv in ("facility", "ward") else None)
        for k, lv in (("own_main", None), ("own_areas", "lga"), ("own_changes", "lga"), ("own_wards", "ward"), ("own_facilities", "facility")):
            if k in self.q:
                self.table(k, lv, by_level="lga" if lv in ("ward", "facility") else None) if lv else self.single(k)
                book.tables.pop(k, None)      # facts for the sentences, not a table of the report
        days = self.table("days", "cycle_day") if "days" in self.q else None
        if days and days.rows:
            book.period = [days.rows[0].name.replace("_", "-"), days.rows[-1].name.replace("_", "-")]
            book.data_up_to = book.period[1]
        elif self.partner:      # no days for a partner: the figures cover the whole cycle or campaign, so its first and last day are named
            ps = [p for p in self.cycles if b.cycle in (None, p["cycle"])]
            book.period = [ps[0]["from"], ps[-1]["to"]] if ps else []
        if b.day or b.dates:
            sc = self.scope()
            self.day_targets(sc)
        self.totals(smc)
        self.silent_districts()
        if self.partner:
            for f in book.facts.values():
                if f.value is None and not (f.measure in RESULTS and self.nought(f)):
                    f.hidden = "held"
            hide_small(book)
        return book

    def at(self, m):
        sc = self.scope()
        return ".".join(x for x in (m, sc["place"], sc["cycle"], sc["day"]) if x)

    def day_targets(self, sc):
        """The day's target and the whole target are two numbers. Both are kept, each under its own name."""
        w, s = self.rows("whole"), self.rows("so_far")
        if not w or not s or not w[0]["value"] or s[0]["value"] is None:
            return
        tail = ".".join(x for x in (sc["place"], sc["cycle"]) if x)
        n = lambda m: ".".join(x for x in (m, tail) if x)
        base = {"level": sc["level"], "place": sc["place"], "cycle": sc["cycle"], "partner_safe": True}
        add = lambda i, m, v, k, src: self.book.facts.__setitem__(i, Fact(id=i, measure=m, label=k[0], formula=k[1], value=v, unit="count", target_kind=k[2], source=src, **base))
        add(n("whole_target"), "whole_target", w[0]["value"], ("Whole campaign's target", "target for all days", "campaign"), {"query": "whole", "row": None, "column": self.q["whole"]["measure"]})
        add(n("treated_so_far"), "treated_so_far", s[0]["value"], ("Treated so far", "treated from the first day to this day", None), {"query": "so_far", "row": None, "column": self.q["so_far"]["measure"]})
        got = self.rows("own_so_far") if "own_so_far" in self.q else []
        if got and got[0]["value"] is not None:
            self.book.facts[n("own_so_far")] = Fact(id=n("own_so_far"), measure="coverage_of_whole_target_so_far", label="Coverage of the whole campaign's target so far", value=got[0]["value"], unit="percent", source={"query": "own_so_far", "row": None, "column": self.q["own_so_far"]["measure"]}, **base)
        self.derive(n("whole_coverage"), "ratio", [n("treated_so_far"), n("whole_target")], own=n("own_so_far"), measure="whole_coverage", label="Coverage of the whole campaign's target so far",
                    unit="percent", formula="treated from the first day to this day ÷ target for all days", target_kind="campaign", level=sc["level"], place=sc["place"], cycle=sc["cycle"], num=n("treated_so_far"), den=n("whole_target"))

    def nothing(self):
        """No records for the chosen time: there will be no document. All that is known is when the last records are from."""
        book, q = self.book, {"last": {"kind": "series", "measure": "records", "grain": "day", "filters": self.filters(cycle=False, day=False)},
                              "last_any": {"kind": "series", "measure": "records", "grain": "day", "filters": self.filters(cycle=False, day=False, area=False)}}
        if self.b.dates:
            book.asked_for = self.b.dates[1]
        if self.b.day and self.b.cycle:
            q["cycle"] = {"kind": "series", "measure": "records", "grain": "day", "filters": self.filters(day=False, area=False)}
        got = self.src.ask(q)
        first = min((str(r["group"])[:10] for r in ((got.get("cycle") or {}).get("data") or {}).get("rows", []) if r.get("value")), default="") or next((p["from"] for p in periods(self.b.campaign) if p["cycle"] == self.b.cycle), "")
        n = re.fullmatch(r"Day (\d+)", self.b.day or "")
        if first and n:
            book.asked_for = (date.fromisoformat(first) + timedelta(days=int(n[1]) - 1)).isoformat()      # Day 03 is two days after the cycle's first day
        day = lambda k: max((str(r["group"])[:10] for r in (got[k].get("data") or {}).get("rows", []) if r.get("value")), default="") if got[k].get("ok") else None
        here, book.queries = day("last"), {}
        book.facts, book.tables, book.problems = {}, {}, []
        book.data_up_to = here or day("last_any") or ""
        # which of the four is true: the last day here, the last day elsewhere in the campaign, nothing at all, or not for this reader to know
        self.problem("no_data", "here" if here else "elsewhere" if book.data_up_to else "never" if here is not None else "unknown", blocks=True)
        return book

    def nought(self, f):
        """The records of this fact's place were counted, and there are none."""
        n = self.book.facts.get("records" + f.id[len(f.measure):])
        return n is not None and n.value == 0

    def silent_districts(self):
        """Districts of this campaign with no record in the chosen time. They are named as such and take no part in any comparison."""
        t, rows = self.book.tables.get("areas"), self.rows("everywhere") if "everywhere" in self.q else []
        if not t:
            return
        heard = lambda r: any(self.book.facts[i].value for c, i in r.cells.items() if i and c in ("records", "treated", "nets_distributed", "target_achievement", "net_coverage"))
        if self.partner:        # an empty answer is a figure kept back: only a count that is really 0 means no records
            told = heard
            heard = lambda r: told(r) or not any(i and c == "records" and self.book.facts[i].value == 0 for c, i in r.cells.items())
            rows = []
        here = {r.name for r in t.rows if heard(r)}
        for r in t.rows:
            if r.name not in here:
                for i in r.cells.values():
                    self.book.facts.pop(i, None)
        silent = [r.name for r in t.rows if r.name not in here and r.name != "unplaced"]
        t.rows = [r for r in t.rows if r.name in here]
        for r in rows:
            if slug(r["group"] or "") not in UNPLACED and any(self.values("everywhere", r).values()):
                n = self.name(r["group"], "lga")
                if n not in here and n not in silent:
                    silent.append(n)
        self.book.absent = sorted(silent, key=lambda n: self.book.names[n].text)
        if silent:
            self.book.tables["everywhere"] = DataTable(id="everywhere", level="lga", columns=[], rows=[Row(name=n, cells={}) for n in sorted({*here, *silent} - {"unplaced"})])
            self.problem("not_reported", f"No records yet from {', '.join(self.book.names[n].text for n in self.book.absent)}.")

    def totals(self, smc):
        """The areas must add up to the total. If they don't, that is said, and nothing is written about areas until a person looks."""
        t = self.book.tables.get("areas")
        if not t:
            return
        for c in (["target", "treated_in_coverage"] if smc else ["target_nets", "nets_in_coverage"]):
            total = self.book.facts.get(self.at(c))
            if self.partner and any(r.cells.get(c) and self.book.facts[r.cells[c]].value is None for r in t.rows):
                continue        # a part is kept back, so nothing can be added up
            parts = [self.book.facts[r.cells[c]].value or 0 for r in t.rows if r.cells.get(c)]
            if total and total.value is not None and abs(sum(parts) - total.value) > max(1, 0.001 * total.value):
                self.problem("contradiction", f"{total.label}: the areas add up to {sum(parts):,.0f}, but the total says {total.value:,.0f}.", [total.id], blocks=True)


def hide_small(book: FactBook):
    """Partner files: counts of people from 1 to 9 read "fewer than 10", and rates on them are not shown.
    If one hidden count could be worked out from a total, the next smallest in that column is held back too."""
    people = lambda f: f.unit == "count" and not re.match(r"target|balance_|stock_|whole_target", f.measure)
    small = lambda f: people(f) and f.value is not None and 0 < f.value < SMALL
    for f in book.facts.values():
        if small(f):
            f.hidden = "under10"
    for t in book.tables.values():
        for c in t.columns:
            cells = [book.facts[r.cells[c.key]] for r in t.rows if r.cells.get(c.key) in book.facts]
            hid = [f for f in cells if f.hidden]
            if len(hid) == 1 and people(hid[0]):
                rest = sorted((f for f in cells if not f.hidden and f.value), key=lambda f: f.value)
                if rest:
                    rest[0].hidden = "held"
        # visits = treated + not treated + ...: one hidden part of a row can be worked out from the rest
        for r in t.rows:
            got = {k: book.facts[v] for k, v in r.cells.items() if v in book.facts}
            if {"records", "treated", "not_treated"} <= set(got) and got["not_treated"].hidden:
                got["records"].hidden = got["records"].hidden or "held"
    for f in book.facts.values():
        if f.hidden:
            continue
        parts = [book.facts[x] for x in (f.num, f.den) if x]
        if parts and any(p.hidden == "under10" for p in parts) or (f.unit == "percent" and parts and (parts[1].value or 0) < SMALL):
            f.hidden = "few"
        elif parts and parts[0].hidden and not parts[1].hidden:
            f.hidden = "held"


def gather(brief: Brief, source) -> FactBook:
    return Gather(brief, source).run()

"""Step 3: what matters. Fixed rules and plain statistics. A model never decides what is important."""
from statistics import median

from .bands import HIGH, LOW, band
from .checkers.recompute import count_rows
from .types import Brief, Fact, FactBook, Finding, Name
from .words import show, slug, silent

POINTS, SE, ENOUGH = 0.10, 3, 30     # docs/data/DEFINITIONS.md: "Area needs a look"


def worse(a, n, p, m):
    """Worse than the rest by 3 standard errors and 10 points, with 30 or more records on each side."""
    if min(n, m) < ENOUGH:
        return False
    q = (a * n + p * m) / (n + m)
    se = (q * (1 - q) * (1 / n + 1 / m)) ** 0.5
    return se > 0 and abs(a - p) >= SE * se and abs(a - p) >= POINTS


class Find:
    def __init__(self, brief: Brief, book: FactBook):
        self.b, self.k, self.out = brief, book, []
        self.F = book.facts
        self.smc = book.campaign_type == "SMC"
        self.main, self.goal, self.done = ("target_achievement", "target", "treated_in_coverage") if self.smc else ("net_coverage", "target_nets", "nets_in_coverage")
        self.total = "treated" if self.smc else "nets_distributed"
        from .gather import Gather
        g = Gather.__new__(Gather); g.b, g.book = brief, book
        self.sc, self.g = {**Gather.scope(g)}, g

    def at(self, m, **o):
        s = {**self.sc, **o}
        return ".".join(x for x in (m, s["place"], s["cycle"], s["day"]) if x)

    def ok(self, *ids):
        return all(i in self.F and self.F[i].value is not None and not self.F[i].hidden for i in ids)

    def add(self, id, kind, tone, weight, rule, action=None, evidence=None, **slots):
        self.out.append(Finding(id=id, kind=kind, tone=tone, weight=weight, rule=rule, action=action, evidence=evidence,
                                facts=[v for v in slots.values() if v in self.F], slots={k: f"{{{{{'fact' if v in self.F else 'name'}:{v}}}}}" for k, v in slots.items()}))

    def count(self, fid, table, label, *, where=None, formula=""):
        t = self.k.tables[table]
        n = len(count_rows(self.k, t, where))
        self.F[fid] = Fact(id=fid, measure=fid, label=label, formula=formula, value=n, unit="count", source={"op": "count_rows", "table": table, "where": where, "args": []}, partner_safe=True)
        return fid

    def derive(self, fid, op, args, measure, label, unit="percent", **k):
        return self.g_derive(fid, op, args, measure=measure, label=label, unit=unit, **k)

    def g_derive(self, *a, **k):
        from .gather import Gather
        return Gather.derive(self.g, *a, **k)

    def ranked(self, table, col, low_first=True, min_records=10):
        t = self.k.tables.get(table)
        if not t:
            return []
        got = [(self.F[r.cells[col]], r) for r in t.rows if r.name != "unplaced" and r.cells.get(col)]
        got = [(f, r) for f, r in got if f.value is not None and not f.hidden and (f.records or 0) >= min_records]
        return sorted(got, key=lambda x: (x[0].value if low_first else -x[0].value, x[1].name))

    # -- the rules ----------------------------------------------------------------------------------------------
    def run(self):
        blocked = [p for p in self.k.problems if p.blocks]
        for i, p in enumerate(self.k.problems):
            if p.kind != "refused":
                self.out.append(Finding(id=f"data-{p.kind}-{i}", kind=f"data_{p.kind}", tone="bad" if p.blocks else "warn", weight=95 if p.blocks else 30, rule=p.detail, facts=[f for f in p.facts if f in self.F]))
        if any(p.kind == "no_data" for p in blocked):
            return self.out
        given = self.F.get(self.at(self.total)) or self.F.get(self.at(self.done))
        if given is None or given.value or given.hidden or self.ok(self.at(self.main)) and self.F[self.at(self.main)].value:      # a share with its counts kept back is a result
            campaign_only = () if self.b.part else (self.missed, self.children)      # these are only known for the whole campaign: not a result of one day
            results = (self.overall, self.beside, self.day, self.areas, self.trend, self.last_day, self.facilities, *campaign_only, self.over, self.people)
        else:
            results = (self.none_given,)      # visits, and nothing given: there is no result to rank or compare
        for rule in (self.constants, *results, self.partial, self.reasons, self.refusals, self.sync, self.quality, self.stock):
            rule()
        for f in self.out:
            f.pinned, f.dropped = f.id in self.b.pins, f.id in self.b.drops
        self.out.sort(key=lambda f: (-f.pinned, -f.weight, f.id))
        return self.out

    def constants(self):
        for i, v, l in (("line_low", LOW, "Limit of a low result"), ("line_high", HIGH, "Start of a high result")):
            self.F[i] = Fact(id=i, measure=i, label=l, value=v, unit="percent", source={"op": "const"}, partner_safe=True)
        self.k.names["campaign"] = Name(id="campaign", text=self.k.campaign, level="campaign", parent=self.k.within)

    def overall(self):
        m, g, d = self.at(self.main), self.at(self.goal), self.at(self.done)
        if not self.ok(m, g):
            d = self.at(self.total)
            if self.ok(d):
                self.add("overall", "no_target", "warn", 100, "There is no target, so only the count can be given.", action="set_target", done=d)
            return
        v = self.F[m].value
        place = {"place": self.sc["place"]} if self.sc["place"] else {}
        kind = "reached" if v >= 1 else band(v)
        slots = dict(cov=m, goal=g, **({"done": d} if self.ok(d) else {}), **place)
        if v < 1:
            self.derive(self.at("short"), "short_of_full", [m], "short", "Points short of the target", "points", level=self.sc["level"], place=self.sc["place"], cycle=self.sc["cycle"], day=self.sc["day"])
            self.derive(self.at("target_gap"), "gap", [g, d], "target_gap", "Still to reach", "count", own=self.at("target_gap"), level=self.sc["level"], place=self.sc["place"], cycle=self.sc["cycle"], day=self.sc["day"], formula="target − done")
            slots |= dict(short=self.at("short"), **({"gap": self.at("target_gap")} if self.ok(self.at("target_gap")) else {}))
        if self.sc["place"] and self.ok(self.main):
            slots["all"] = self.main
        self.add("overall", f"overall_{kind}" + ("_day" if self.sc["day"] else ""), {"reached": "good", "high": "good", "moderate": "warn", "low": "bad"}[kind], 100,
                 "The result against the target always comes first.", evidence="cycles" if "cycles" in self.k.tables else None, **slots)

    def none_given(self):
        r, g = self.at("records"), self.at(self.goal)
        if self.ok(r) and self.F[r].value:
            self.add("overall", "none_given", "warn", 100, "There are visits and nothing was given. Nobody can say from here whether that is true or was not recorded, so it is a question, not a result.", action="ask_none",
                     records=r, **({"goal": g} if self.ok(g) else {}), **({"place": self.sc["place"]} if self.sc["place"] else {}))

    def beside(self):
        """What a percentage leaves out, and the places in it that sent nothing. The data's own rule: always say them beside it."""
        x, n = (self.at(m) for m in (("treated_without_target", "target_without_records") if self.smc else ("nets_without_target", "target_nets_without_records")))
        m, g, d = self.at(self.main), self.at(self.goal), self.at(self.done)
        if not self.ok(m, g, d):
            return
        if self.ok(x) and self.F[x].value:
            self.add("outside", "outside_target", "info", 61, "What was given where no target is set is in no percentage, so it is said beside it.", extra=x, cov=m)
        if self.ok(n) and 0 < self.F[n].value < self.F[g].value:
            k = dict(level=self.sc["level"], place=self.sc["place"], cycle=self.sc["cycle"], day=self.sc["day"])
            b = self.derive(self.at("target_heard"), "minus", [g, n], "target_heard", "Target in places with records", "count", target_kind=self.F[g].target_kind, **k)
            c = self.derive(self.at("cov_heard"), "ratio", [d, b], "cov_heard", "Result counting only places with records", formula="the same share, leaving out places with no records", target_kind=self.F[m].target_kind, num=d, den=b, **k)
            if show(self.F[c], self.k) != show(self.F[m], self.k):
                self.add("heard", "places_heard", "info", 63, "The result with and without the places that sent no records are two different numbers, so both are given.", none=n, covheard=c)

    def partial(self):
        gone = self.k.absent
        if not gone or "areas" not in self.k.tables:
            return
        n, i = self.count("n_areas_all", "everywhere", "Districts in this campaign"), self.count("n_areas_heard", "areas", "Districts with records")
        m = {"silent": self.derive("n_areas_silent", "minus", [n, i], "n_areas_silent", "Districts with no records yet", "count")}
        self.add("partial", "partial_" + {1: "one", 2: "two", 3: "three"}.get(len(gone), "many"), "warn", 98, "Some districts have sent no records for this time. They are named, not ranked, and nothing is said about why.",
                 action="ask_silent", evidence="areas", n=n, inn=i, **m, **{f"p{j}": p for j, p in enumerate(gone[:3], 1)})
        ov = next((f for f in self.out if f.id == "overall" and "cov" in f.slots), None)
        if ov:                      # no "low result" for a total that some districts are not in yet
            ov.kind, ov.tone = "overall_part", "warn"
            ov.slots |= {"n": f"{{{{fact:{n}}}}}", "inn": f"{{{{fact:{i}}}}}"}
            ov.facts += [n, i]

    def reasons(self):
        got = sorted(((self.F[self.at(m)].value, m) for m in ("absent", "refused", "ineligible", "migrated", "house_closed", "referred", "failed", "no_stock") if self.ok(self.at(m))), reverse=True)
        if len(got) > 1 and got[0][0] > got[1][0] and self.ok(self.at("not_treated")):
            self.add("reasons", "top_reason", "info", 47, "Of the visits that did not end in treatment, the most common reason is named.", evidence=None, top=self.at(got[0][1]), total=self.at("not_treated"))

    def day(self):
        w = self.at("whole_coverage", day=None)
        if self.ok(w):
            cyc = self.b.cycle and slug(self.b.cycle)
            self.add("whole", "whole_so_far_cycle" if cyc else "whole_so_far", "info", 99, "For some days only, the share of the whole campaign's target is a different number, so both are given.", cov=w, goal=self.at("whole_target", day=None), **({"cyc": cyc} if cyc else {}))

    def areas(self):
        r = self.ranked("areas", self.main)
        t = self.k.tables.get("areas")
        if not t:
            return
        n = self.count("n_areas", "areas", "Districts")
        self.count("n_areas_low", "areas", "Districts under 70% of target", where={"column": self.main, "under": LOW})
        high = self.count("n_areas_high", "areas", "Districts at 95% of target or more", where={"column": self.main, "from": HIGH})
        if len(r) < 2:
            return
        (a, ra), (b, rb), (top, rt) = r[0], r[1], r[-1]
        for _, x in r:          # for the table of districts
            g, d = x.cells.get(self.goal), x.cells.get(self.done)
            if g and d and (gid := self.derive(f"target_gap.{x.name}", "gap", [g, d], "target_gap", "Still to reach", "count", own=f"target_gap.{x.name}", level="lga", place=x.name)) and self.F[gid].value < 0:
                del self.F[gid]         # over its target: nothing is left to reach
        mid = median(f.value for f, _ in r)
        goal, done = (lambda row, c: row.cells.get(c))(ra, self.goal), ra.cells.get(self.done)
        gap_all = self.at("target_gap")
        tied = show(a, self.k) == show(b, self.k)
        if mid - a.value >= POINTS and a.value < HIGH and not tied:
            s = dict(place=ra.name, cov=a.id, n=n) | ({} if len(r) > 2 and show(r[2][0], self.k) == show(b, self.k) else dict(next=rb.name, nextcov=b.id))      # two districts can't both come next
            g = self.derive(f"target_gap.{ra.name}", "gap", [goal, done], "target_gap", "Still to reach", "count", own=f"target_gap.{ra.name}", level="lga", place=ra.name) if goal and done else None
            if g and self.ok(g, gap_all) and self.F[gap_all].value > 0 and len(r) > 2:
                share = self.derive(f"gap_share.{ra.name}", "ratio", [g, gap_all], "gap_share", "Share of everything still to reach", level="lga", place=ra.name)
                if self.F[share].value <= 1 and all((self.F[x.cells[self.done]].value or 0) <= (self.F[x.cells[self.goal]].value or 0) * 1.05 for _, x in r):
                    s |= dict(gap=g, gapshare=share)
            sa, sy = f"sync_rate.{ra.name}", self.at("sync_rate")
            if self.ok(sa, sy):
                s |= dict(areasync=sa, sync=sy)
            self.add("lagging", "lagging_area", "bad" if a.value < LOW else "warn", 92, f"The lowest district is {show(a, self.k)}, at least 10 points under the middle district.", action="visit_area", evidence="areas", **s)
            if self.ok(self.at(self.main), self.at(self.goal), self.at(self.done)) and goal and done:
                w = self.derive("cov_without", "ratio_without", [self.at(self.done), self.at(self.goal), done, goal], "cov_without", "Result without the lowest district", formula="the same share, leaving out one district")
                if w:
                    self.add("without", "without_lowest", "info", 60, "Shows whether one district explains the whole shortfall.", place=ra.name, cov=self.at(self.main), wo=w)
        elif not tied and (top.value - a.value) < POINTS:
            self.add("spread", "areas_close", "info", 55, "Every district is within 10 points of the others, so none stands out.", evidence="areas", place=ra.name, cov=a.id, top=rt.name, topcov=top.id, n=n)
        elif not tied:
            self.add("spread", "areas_range", "info", 55, "No single district is far below the middle one.", evidence="areas", place=ra.name, cov=a.id, top=rt.name, topcov=top.id, n=n)
        if self.F[high].value and self.F[high].value < self.F[n].value:
            self.add("high", "areas_high", "good", 40, "Districts at 95% or more are counted.", n=n, high=high, line="line_high")
        elif self.F[high].value:
            self.add("high", "areas_all_high", "good", 58, "Every district is at 95% or more.", n=n, high=high, line="line_high")

    def trend(self):
        t = self.k.tables.get("cycles")
        if not t or len(t.rows) < 2:
            return
        rows = sorted((r for r in t.rows if r.name != "unplaced"), key=lambda r: r.name)
        a, z = self.F[rows[0].cells[self.main]], self.F[rows[-1].cells[self.main]]
        if not self.ok(a.id, z.id):
            return
        d = self.derive(self.at("cycle_change"), "change", [a.id, z.id], "cycle_change", "Change from first to last cycle", "points", own=self.at("achievement_change"), level=self.sc["level"], place=self.sc["place"])
        ch = z.value - a.value
        s = dict(first=a.id, last=z.id, c1=rows[0].name, c2=rows[-1].name, change=d)
        if self.sc["place"]:
            s["place"] = self.sc["place"]
        if ch <= -0.03:
            self.add("trend", "cycles_fell", "bad" if ch <= -POINTS else "warn", 84, "The result fell by 3 points or more from the first cycle to the last.", evidence="cycles", action="ask_fall", **s, **self.missing_records(self.sc["place"], rows[-1].name))
            ac = self.k.tables.get("area_cycles")
            if ac:
                ch2 = []
                for r in {r.name: r for r in ac.rows}.values():
                    x, y = (f"{self.main}.{r.name}.{c}" for c in (rows[0].name, rows[-1].name))
                    if self.ok(x, y) and (self.F[x].records or 0) >= ENOUGH:
                        ch2.append((self.F[y].value - self.F[x].value, r.name, x, y))
                ch2.sort()
                if len(ch2) > 2 and ch2[0][0] <= -POINTS and ch2[0][0] < 2 * ch2[1][0] + 1e-9:
                    _, p, x, y = ch2[0]
                    dd = self.derive(f"cycle_change.{p}", "change", [x, y], "cycle_change", "Change from first to last cycle", "points", own=f"achievement_change.{p}", level="lga", place=p)
                    self.add("trend-area", "area_fell_most", "bad", 80, "One district fell at least 10 points, and at least twice as much as any other.", evidence="area_cycles", place=p, first=x, last=y, c1=rows[0].name, c2=rows[-1].name, change=dd, **self.missing_records(p, rows[-1].name))
        elif ch >= 0.03:
            self.add("trend", "cycles_rose", "good", 70, "The result rose by 3 points or more from the first cycle to the last.", evidence="cycles", **s)
        else:
            self.add("trend", "cycles_steady", "info", 45, "The first and last cycles are within 3 points of each other.", evidence="cycles", **s)

    def missing_records(self, place, c):
        """A fall into a cycle where some places have no visit records is partly missing records. Slots that say so beside it, or none."""
        tail = ".".join(x for x in (place, c) if x)
        n, g, d = (f"{m}.{tail}" for m in ("target_without_records", self.goal, self.done))
        if not self.ok(n, g, d) or not 0 < self.F[n].value < self.F[g].value:
            return {}
        k = dict(level="lga" if place else "campaign", place=place, cycle=c, target_kind=self.F[g].target_kind)
        b = self.derive(f"target_heard.{tail}", "minus", [g, n], "target_heard", "Target in places with records", "count", **k)
        h = self.derive(f"cov_heard.{tail}", "ratio", [d, b], "cov_heard", "Result counting only places with records", formula="the same share, leaving out places with no records", num=d, den=b, **k)
        if show(self.F[h], self.k) == show(self.F[f"{self.main}.{tail}"], self.k):
            return {}
        names = [r.name for r in getattr(self.k.tables.get("facility_cycles"), "rows", []) if r.group == c and silent(self.F[r.cells[self.main]], self.k) and self.F[r.cells[self.goal]].value] if place and place == self.k.root else []
        return {"heard": h, **({"quiet": names[0], "aim": n} if len(names) == 1 else {"none": n})}

    def last_day(self):
        t = self.k.tables.get("days")
        if not t or self.sc["day"] or len(t.rows) < 3:
            return
        rows = sorted(t.rows, key=lambda r: r.name)
        # the last run of days with no gap: one cycle of SMC, or the whole of a bed-net campaign
        from datetime import date
        d = lambda r: date.fromisoformat(r.name.replace("_", "-"))
        run = [rows[-1]]
        for r in reversed(rows[:-1]):
            if (d(run[0]) - d(r)).days > 1:
                break
            run.insert(0, r)
        a, z = self.F[run[0].cells[self.main]], self.F[run[-1].cells[self.main]]
        if len(run) >= 3 and self.ok(a.id, z.id) and a.value - z.value >= 0.05:
            ch = self.derive(self.at("day_change"), "change", [a.id, z.id], "day_change", "Change from the first to the last day", "points", level=self.sc["level"], place=self.sc["place"])
            self.add("last-days", "days_fell", "warn", 62, "In the last run of days, the last day was 5 points or more under the first.", evidence="days", first=a.id, last=z.id, change=ch, d1=self.k.names[run[0].name].id, d2=self.k.names[run[-1].name].id)

    def facilities(self):
        r = self.ranked("facilities", self.main, min_records=0)
        if len(r) < 2:
            return
        # every low one is counted, but a visit is never asked for over a target of a few children
        worth = [x for f, x in r if f.value < LOW and ((f.records or 0) >= 10 or (self.F[x.cells[self.goal]].value or 0 if x.cells.get(self.goal) else 0) >= 10)]
        first = {"first": worth[0].name} if worth else {}
        n = self.count("n_facilities", "facilities", "Health facilities")
        known = self.count("n_facilities_known", "facilities", "Health facilities with a target and records", where={"column": self.main})
        some = "_some" if self.F[known].value < self.F[n].value else ""      # one without a target or without records has no share, so it can't be among them
        n = known if some else n
        low = self.count("n_facilities_low", "facilities", "Health facilities under 70% of target", where={"column": self.main, "under": LOW})
        if self.F[low].value and worth:
            s = dict(low=low, n=n, line="line_low", **first)
            if not self.sc["place"]:
                by = {}
                for _, x in r:
                    if self.F[x.cells[self.main]].value < LOW:
                        by[x.group] = by.get(x.group, 0) + 1
                top = max(by, key=by.get)
                if by[top] >= 3 and by[top] >= 0.5 * self.F[low].value:
                    s |= dict(place=top, inplace=self.count(f"n_facilities_low_{top}", "facilities", f"Of these, in {self.k.names[top].text}", where={"column": self.main, "under": LOW, "group": top}))
            self.add("facilities-low", "facilities_low" + some, "bad", 74, "Facilities under 70% are counted, and the district that holds most of them is named.", evidence="facilities", action="visit_facilities", **s)
        elif self.sc["place"] and not self.F[low].value:
            self.add("facilities-low", "facilities_none_low" + some, "good", 52, "No facility is under 70%.", evidence="facilities", low=low, n=n, line="line_low")
        if self.sc["place"] and self.ok(self.at("target_gap")):
            gaps = []
            for f, x in r:
                g, d = x.cells.get(self.goal), x.cells.get(self.done)
                gid = self.derive(f"target_gap.{x.name}", "gap", [g, d], "target_gap", "Still to reach", "count", own=f"target_gap.{x.name}", level="facility", place=x.name)
                if gid:
                    gaps.append((self.F[gid].value, x.name, gid, f.id))
            gaps.sort(key=lambda g: (-g[0], g[1]))
            if len(gaps) > 3 and gaps[0][0] > 0 and gaps[0][0] != gaps[1][0]:
                self.add("facility-gap", "facility_most_missed", "warn", 78, "The facility with the most still to reach comes first, because a visit there can gain most.", evidence="facilities", action="visit_facilities", district=self.sc["place"], place=gaps[0][1], gap=gaps[0][2], cov=gaps[0][3], total=self.at("target_gap"))
                quiet = [(r.group, r.cells[self.goal]) for r in getattr(self.k.tables.get("facility_cycles"), "rows", []) if r.name == gaps[0][1] and (f := self.F.get(r.cells.get(self.main) or "")) and silent(f, self.k)]
                if quiet:           # part of what is "still to reach" there may only be missing records
                    self.add("facility-quiet", "facility_quiet", "warn", 77, "The facility named first has no visit records for a whole cycle, so its gap may partly be missing records.", evidence="facilities", place=gaps[0][1], cyc=max(quiet)[0], aim=max(quiet)[1])

    def refusals(self):
        for table, level in (("areas", "lga"), ("wards", "ward"), ("facilities", "facility")):
            t = self.k.tables.get(table)
            if not t or not any(c.key == "refused" for c in t.columns):
                continue
            rows = [(self.F[r.cells["refused"]], self.F[r.cells["records"]], r) for r in t.rows if r.name != "unplaced" and r.cells.get("refused") and r.cells.get("records")]
            rows = [(a, b, r) for a, b, r in rows if self.ok(a.id, b.id) and b.value >= ENOUGH]
            tot_a, tot_b = sum(a.value for a, *_ in rows), sum(b.value for _, b, _ in rows)
            hits = []
            for a, b, r in rows:
                ra, rb = tot_a - a.value, tot_b - b.value
                if rb and (worse(a.value / b.value, b.value, ra / rb, rb) and a.value / b.value > ra / rb or level == "lga" and a.value / b.value >= 3 * ra / rb and a.value - b.value * ra / rb > 100):
                    hits.append((a.value / b.value, a, b, r))
            if not hits:
                continue
            _, a, b, r = max(hits, key=lambda h: h[0])
            rate = self.derive(f"refused_rate.{r.name}", "ratio", [a.id, b.id], "refused_rate", "Refused visits", own=f"refusal_rate.{r.name}", formula="visits refused ÷ all visits", level=level, place=r.name)
            allr = self.at("refused_rate")
            if allr not in self.F and self.ok(self.at("refused"), self.at("records")):
                self.derive(allr, "ratio", [self.at("refused"), self.at("records")], "refused_rate", "Refused visits", own=self.at("refusal_rate"), formula="visits refused ÷ all visits", level=self.sc["level"], place=self.sc["place"])
            if level != "lga" and "refusals" in {f.id for f in self.out}:
                f = next(f for f in self.out if f.id == "refusals")
                parent = self.k.names[self.g_place(f)]
                if r.group == parent.id and "ward" not in f.slots:
                    pa = self.F[self.at("refused", place=parent.id)]
                    if a.value >= 0.5 * pa.value:
                        f.kind = "refusals_ward"
                        f.slots |= {"ward": f"{{{{name:{r.name}}}}}", "wardrefused": f"{{{{fact:{a.id}}}}}", "arearefused": f"{{{{fact:{pa.id}}}}}"}
                        f.facts += [a.id, pa.id]
                continue
            self.add("refusals", "refusals", "warn", 76, "Refusals here are far above the rest: 3 standard errors and 10 points, or three times the rate of the other districts.", action="talk_refusals", evidence=table, place=r.name, rate=rate, refused=a.id, visits=b.id, allrate=allr)

    def g_place(self, f):
        return f.slots["place"].split(":")[1].rstrip("}")

    def missed(self):
        m, whole = self.at("missed_rate", cycle=None, day=None), "_whole" if self.b.cycle else ""       # known for the whole campaign only, so one cycle's report says so
        if self.b.part or not self.ok(m):               # and it says nothing about some days
            return
        r = self.ranked("missed_areas", "missed_rate", low_first=False, min_records=ENOUGH)
        s = dict(rate=m, missed=self.at("households_missed", cycle=None, day=None), enrolled=self.at("households_enrolled", cycle=None, day=None))
        if not self.ok(*s.values()) or not self.F[s["missed"]].value:
            return
        if r:
            top, row = r[0]
            n, a = self.F[row.cells["households_enrolled"]].value, self.F[row.cells["households_missed"]].value
            N, A = self.F[s["enrolled"]].value - n, self.F[s["missed"]].value - a
            if N > 0 and worse(top.value, n, A / N, N):
                self.add("missed", "missed_area" + whole, "bad", 82, "Households never visited are far more common here than elsewhere: 3 standard errors and 10 points.", action="revisit_households", evidence="missed_areas", place=row.name, arearate=top.id, areamissed=row.cells["households_missed"], areaenrolled=row.cells["households_enrolled"], **s)
                return
        self.add("missed", "missed_all" + whole, "info", 48, "Households with no visit in any cycle are always reported.", evidence="missed_areas" if r else None, **s)

    def children(self):
        c = lambda m: self.at(m, cycle=None, day=None)
        if not self.b.part and len(getattr(self.k.tables.get("cycles"), "rows", [])) > 1 and self.ok(c("full_course_rate"), c("children_all_cycles"), c("children_enrolled"), c("children_never")):
            v = self.F[c("full_course_rate")].value
            self.add("full-course", "full_course", "warn" if v < HIGH else "good", 72, "Protection depends on every cycle, so children treated each time are counted, not doses.", action="plan_return" if v < 0.9 else None, evidence="children_areas" if "children_areas" in self.k.tables else None,
                     rate=c("full_course_rate"), all=c("children_all_cycles"), enrolled=c("children_enrolled"), **({"never": c("children_never")} if self.F[c("children_never")].value else {}))

    def over(self):
        for table in ("areas", "facilities"):
            t = self.k.tables.get(table)
            if not t:
                continue
            over = [(f, r) for f, r in self.ranked(table, self.main, low_first=False) if f.value > (1.0 if table == "areas" else 1.05) and show(f, self.k) != "100%"]
            if over:
                f, r = over[0]
                n = self.count(f"n_over_{table}", table, "Places above their target", where={"column": self.main, "over": 1.0 if table == "areas" else 1.05})
                self.add(f"over-{table}", "over_target" if self.F[n].value > 1 else "over_target_one", "warn", 58 if table == "areas" else 42, "Above 100% usually means the target is too low or records are doubled. It is not counted as success.", action="check_target", evidence=table, place=r.name, cov=f.id, n=n, goal=r.cells[self.goal], done=r.cells[self.done])

    def sync(self):
        m = self.at("sync_rate")
        if not self.ok(m):
            return
        s = dict(rate=m)
        nv = self.at("distributors_never_synced", day=None)
        if self.b.dates and nv not in self.F:      # known for a whole cycle: the one that holds the last day
            nv = next((i for i, f in self.F.items() if f.measure == "distributors_never_synced" and f.place == self.sc["place"]), nv)
        kind = "sync"
        if self.ok(nv) and self.F[nv].value:
            s |= dict(never=nv)
            kind = "sync_never"
            if self.b.dates and self.F[nv].cycle:
                kind = "sync_never_cycle"
                s |= dict(cyc=self.F[nv].cycle)
        elif self.F[m].value >= 0.9995:
            return      # every phone synced: nothing to warn about
        self.add("sync", kind, "warn" if self.F[m].value < HIGH else "info", 50 if self.F[m].value < HIGH else 25, "Visits still on a phone are missing from every number, so this is always said.", action="sync_now" if self.F[m].value < 0.8 else "sync_first", evidence="sync_areas" if "sync_areas" in self.k.tables else None, **s)

    def quality(self):
        m = self.at("record_issue_rate")
        if self.ok(m, self.at("records_with_issue"), self.at("missing_gps")) and self.F[self.at("records_with_issue")].value:
            self.add("quality", "quality" if self.F[self.at("missing_gps")].value else "quality_plain", "warn" if self.F[m].value > 0.05 else "info", 35, "The share of records with a problem says how far the numbers can be trusted.", evidence="quality_areas" if "quality_areas" in self.k.tables else None, rate=m, bad=self.at("records_with_issue"), **({"gps": self.at("missing_gps")} if self.F[self.at("missing_gps")].value else {"records": self.at("records")}))

    def stock(self):
        t = self.k.tables.get("stock")
        if not t:
            return
        out = sorted(((self.F[r.cells["stock_out_days"]].value or 0, r) for r in t.rows if r.name != "unplaced"), key=lambda x: (-x[0], x[1].name))
        if out and out[0][0] > 0:
            n = self.count("n_out_of_stock", "stock", "Facilities that ran out", where={"column": "stock_out_days", "from": 1})
            tie = len(out) > 1 and out[1][0] == out[0][0]
            r = out[0][1]
            self.add("stock-out", "stock_out_one" if self.F[n].value == 1 else "stock_out", "warn", 57, "Any facility that ended a day with no stock is named.", action="move_stock", evidence="stock", place=r.name, days=r.cells["stock_out_days"], n=n, **({"area": r.group} if r.group else {})) if not tie or self.F[n].value == 1 else self.add("stock-out", "stock_out_many", "warn", 57, "Facilities that ended a day with no stock are counted.", action="move_stock", evidence="stock", n=n)

    def people(self):
        """Bed nets: nets can all be handed out and people still be missed."""
        p, n = self.at("people_coverage"), self.at("net_coverage")
        if not self.smc and self.ok(p, n) and self.F[n].value - self.F[p].value >= POINTS:
            self.add("people", "nets_not_people", "warn", 86, "Nets given out and people covered differ by 10 points or more.", action="ask_people", nets=n, people=p, **({"covered": self.at("people_in_coverage"), "goal": self.at("target_people")} if self.ok(self.at("people_in_coverage"), self.at("target_people")) else {}))
        h = self.at("household_coverage")
        if not self.smc and self.ok(h, self.at("target_households"), self.at("households_in_coverage")):
            self.add("households", "households_visited", "info", 64, "Households visited, against the plan.", cov=h, goal=self.at("target_households"), done=self.at("households_in_coverage"))


def find(brief: Brief, book: FactBook) -> list[Finding]:
    out = Find(brief, book).run()
    by = {f.id: f for f in out}
    if "overall" in by and by["overall"].tone == "bad" and by["overall"].kind != "no_target" and "lagging" not in by and not book.root:
        if "spread" in by:
            by["overall"].slots["low"] = by["spread"].slots["place"]
        by["overall"].action = "ask_low"          # low everywhere: no one district to send help to, but not "nothing to decide"
    return out

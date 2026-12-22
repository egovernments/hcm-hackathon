"""Step 4: which parts, in which order, holding which findings. Each design has its own purpose, so each has its own outline.
Charts and tables are built here from facts, so they can't disagree with the text."""
import re

from .checkers.lexicon import LOW_IS_GOOD
from .phrases import book_of, label
from .types import Block, Brief, Draft, FactBook, Finding, Sentence
from .words import day_words, show, silent

SERIOUS = ("bad", "warn")
NOT_ACTIONS = {"sync_first"}


def status(f):
    if f is None or f.value is None:
        return "no_target"
    if (f.records or 0) < 10:
        return "low_activity"
    return "low" if f.value < 0.7 else "moderate" if f.value < 0.95 else "high"


CYCLE = re.compile(r"cycle_?\d$")


def in_order(ms):
    """Cycle 1, 2, 3 read from left to right, whichever one the dashboard named first."""
    c = iter(sorted(m for m in ms if CYCLE.search(m)))
    return [next(c) if CYCLE.search(m) else m for m in ms]


class Outline:
    def __init__(self, brief: Brief, book: FactBook, findings: list[Finding]):
        self.b, self.k, self.F, self.lang = brief, book, book.facts, brief.language
        self.U = book_of(self.lang)["ui"]
        self.found = [f for f in findings if not f.dropped]
        self.by = {f.id: f for f in self.found}
        self.smc = book.campaign_type == "SMC"
        self.main, self.goal, self.done = ("target_achievement", "target", "treated_in_coverage") if self.smc else ("net_coverage", "target_nets", "nets_in_coverage")
        self.partner = brief.audience == "partner"

    # -- pieces -------------------------------------------------------------------------------------------------
    def have(self, *ids):
        """The findings of this list that exist, with any a person pinned."""
        return [i for i in ids if i.split(":")[0] in self.by]

    def note(self, key, **k):
        self.seq = getattr(self, "seq", 0) + 1
        return Sentence(id=f"note-{key}-{self.seq}", text=book_of(self.lang)["notes"][key].format(**k), kind="note")

    def text(self, id, *plan, notes=(), kind="text", heading=None, **k):
        return Block(id=id, kind=kind, plan=self.have(*plan), sentences=[self.note(n) for n in notes], note=heading or "", **k)

    def cell(self, fid, col=None):
        f = self.F.get(fid or "")
        c = {"text": show(f, self.k, self.lang) if f else "–", "fact": f.id if f else None}
        return c

    def name(self, i):
        n = self.k.names[i]
        if i == "unplaced" and self.lang == "fr":
            return "Lieu non renseigné"
        return day_words(n.text, self.lang, year=False) if n.level == "cycle_day" else n.text

    def order(self, t, col, low_first=True):
        v = lambda r: (self.F[r.cells[col]].value if r.cells.get(col) else None)
        return sorted(t.rows, key=lambda r: (v(r) is None or r.name == "unplaced", (v(r) or 0) * (1 if low_first else -1), r.name))

    def sorted_rows(self, t, cols):
        """Worst first: the lowest result, or the highest count of something bad."""
        by = self.main if any(c.key == self.main for c in t.columns) else cols[0].key
        return self.order(t, by, not LOW_IS_GOOD.search(by))

    def rank_chart(self, table, id, title, limit=None, mark=()):
        """Bars against a target line, lowest first, each with its number and a status shape."""
        t = self.k.tables.get(table)
        if not t:
            return None
        rows = [r for r in self.order(t, self.main) if r.name != "unplaced" and r.cells.get(self.main) and self.F[r.cells[self.main]].value is not None and not self.F[r.cells[self.main]].hidden]
        if len(rows) < 2:
            return None
        cut = rows[:limit] if limit else rows
        fid = next((i for i in ("lagging", "spread") if i in self.by), None)
        return Block(id=id, kind="chart", note=title, finding=None if table == "facilities" else fid, chart={"type": "rank", "target": 1.0, "target_label": self.U["target_line"], "rows": [
            {"name": self.name(r.name), "value": self.F[r.cells[self.main]].value, "shown": show(self.F[r.cells[self.main]], self.k, self.lang), "status": status(self.F[r.cells[self.main]]), "mark": r.name in mark, "fact": r.cells[self.main]} for r in cut]})

    def silent_cycles(self):
        """The cycles in which some place with a target has no records."""
        t = self.k.tables.get("cycles")
        n = lambda r: self.F.get(r.cells.get("target_without_records") or "")
        return sorted(r.name for r in t.rows if r.name != "unplaced" and n(r) and n(r).value) if t else []

    def lost_track(self):
        """Children of a place with no records in a cycle count as not treated in it, so what is said about the same children over the cycles needs a caution."""
        return ["silent_cycle"] if self.silent_cycles() else []

    def cycles_note(self):
        if (f := self.by.get("trend")) and "heard" in f.slots and (c := self.silent_cycles()):
            return self.U["cycles"] + ". " + self.U["silent_in"].format(c=", ".join(self.name(x) for x in c))
        return self.U["cycles"]

    def cycle_chart(self, id="chart-cycles"):
        t = self.k.tables.get("cycles")
        if not t or len(t.rows) < 2:
            return None
        rows = sorted((r for r in t.rows if r.name != "unplaced"), key=lambda r: r.name)
        if any(self.F[r.cells[self.main]].value is None for r in rows):
            return None
        return Block(id=id, kind="chart", note=self.cycles_note(), finding="trend" if "trend" in self.by else None, chart={"type": "cols", "target": 1.0, "target_label": self.U["target_line"], "rows": [
            {"name": self.name(r.name), "value": self.F[r.cells[self.main]].value, "shown": show(self.F[r.cells[self.main]], self.k, self.lang), "status": status(self.F[r.cells[self.main]]), "fact": r.cells[self.main]} for r in rows]})

    def day_chart(self):
        t = self.k.tables.get("days")
        if not t or len(t.rows) < 4 or self.b.day:
            return None
        rows = [r for r in sorted(t.rows, key=lambda r: r.name) if self.F[r.cells[self.main]].value is not None]
        if len(rows) < 4:
            return None
        from datetime import date
        d0 = date.fromisoformat(rows[0].name.replace("_", "-"))
        pts, prev, run = [], None, 0
        for r in rows:
            d = date.fromisoformat(r.name.replace("_", "-"))
            run += 1 if prev and (d - prev).days > 1 else 0
            f = self.F[r.cells[self.main]]
            pts.append({"x": len(pts) + run * 0.9, "run": run, "name": self.name(r.name), "value": f.value, "shown": show(f, self.k, self.lang), "fact": f.id})
            prev = d
        return Block(id="chart-days", kind="chart", note=self.U["days"], optional=True, finding="last-days" if "last-days" in self.by else None, chart={"type": "line", "target": 1.0, "target_label": self.U["target_line"], "rows": pts})

    def why_chart(self):
        from .gather import REASONS
        tail = [x for x in (self.by.get("overall") and self.by["overall"].slots.get("place", "")[7:-2], self.b.cycle and self.slug(self.b.cycle), self.b.dates and "these-days" or self.b.day and self.slug(self.b.day)) if x]
        got = [self.F.get(".".join([m, *tail])) for m in REASONS if m != "died"]
        got = sorted((f for f in got if f and f.value and not f.hidden), key=lambda f: -f.value)
        if len(got) < 2:
            return None
        return Block(id="chart-why", kind="chart", note=self.U["why" if self.smc else "why_nets"], finding="reasons" if "reasons" in self.by else None, chart={"type": "bars", "rows": [{"name": label(f.label, self.lang), "value": f.value, "shown": show(f, self.k, self.lang), "fact": f.id} for f in got[:7]]})

    @staticmethod
    def slug(x):
        from .words import slug
        return slug(x)

    def area_table(self, limit=None):
        t = self.k.tables.get("areas")
        if not t:
            return None
        U = self.U
        cols = [{"label": U["district"]}, {"label": self.target_word(), "num": 1}, {"label": U["status"]}]
        keys = [self.main]
        if self.smc and "area_cycles" in self.k.tables:
            cyc = sorted({r.group for r in self.k.tables["area_cycles"].rows if r.group})
            cyc = cyc if len(cyc) > 1 else []
            cols = [{"label": U["district"]}] + [{"label": self.name(c), "num": 1} for c in cyc] + [{"label": self.target_word(), "num": 1}, {"label": U["status"]}]
        else:
            cyc = []
        extra = [("missed_rate", U["never"])] + ([("full_course_rate", U["every"])] if self.smc and not self.b.cycle and "full-course" in self.by else [])
        if not self.smc:
            extra = [("household_coverage", label("Households visited, of target", self.lang)), ("people_coverage", label("People covered, share of target", self.lang).split(",")[0])] + extra
        extra = [e for e in extra if any(f"{e[0]}.{r.name}" in self.F for r in t.rows)] if not (self.b.part or self.b.cycle) else []       # both are known for the whole campaign only
        cols += [{"label": l, "num": 1} for _, l in extra]
        counts = []
        if not cyc and not extra:       # the chart above already shows each share, so the table gives the numbers behind it
            c = {x.key: x.label for x in t.columns}
            has = lambda ids: any((f := self.F.get(i or "")) and f.value is not None for i in ids)
            counts = [(k, l) for k, l in ((self.goal, label(c.get(self.goal, ""), self.lang)), (self.done, U["treated" if self.smc else "given_nets"]), ("target_gap", U["still" if self.smc else "still_nets"])) if has(r.cells.get(k) or f"{k}.{r.name}" for r in t.rows)]
            cols[1:1] = [{"label": l, "num": 1} for _, l in counts]
        rows = []
        for r in self.order(t, self.main)[:limit]:
            f = self.F.get(r.cells.get(self.main) or "")
            st = "none" if r.name == "unplaced" or f and silent(f, self.k) else status(f)       # "No records" stands in the result's own column
            rows.append({"cells": [{"text": self.name(r.name)}] + [self.cell(r.cells.get(k) or f"{k}.{r.name}") for k, _ in counts] + [self.cell(f"{self.main}.{r.name}.{c}") for c in cyc] + [self.cell(r.cells.get(self.main)), {"text": U.get(st, "–" if r.name == "unplaced" else ""), "status": st}] + [self.cell(f"{m}.{r.name}") for m, _ in extra], "mark": False})
        for p in self.k.absent if limit is None else []:
            rows.append({"cells": [{"text": self.name(p)}] + [{"text": "–"} for _ in counts] + [{"text": U["no_records"]} for _ in cyc] + [{"text": U["no_records"]}, {"text": "", "status": "none"}] + [{"text": "–"} for _ in extra], "mark": False})
        return Block(id="table-areas", kind="table", note=U["districts"], table={"columns": cols, "rows": rows})

    def full_table(self, key, id, title, first, level="lga", cols=None):
        t = self.k.tables.get(key)
        if not t:
            return None
        cs = sorted((c for c in t.columns if not cols or c.key in cols), key=lambda c: cols.index(c.key) if cols else 0)[:8]
        cs = [c for c in cs if any(self.F[r.cells[c.key]].value is not None for r in t.rows if r.cells.get(c.key))]
        return Block(id=id, kind="table", note=title, optional=False, table={"columns": [{"label": first}] + [{"label": self.U["treated" if self.smc else "given_nets"] if level == "facility" and c.key == self.done else label(c.label, self.lang), "num": 1} for c in cs],
                     "rows": [{"cells": [{"text": self.name(r.name)}] + [self.cell(r.cells.get(c.key)) for c in cs]} for r in self.sorted_rows(t, [c for c in t.columns if c in cs])]})

    def supplies(self):
        t = self.k.tables.get("balances")
        if not t or self.partner:
            return None
        keys = [("balance_received", "received"), ("balance_used", "used"), ("balance_returned", "returned"), ("balance_lost", "lost_s")]
        rows = [r for r in sorted(t.rows, key=lambda r: r.name)]
        en = {"LGA store": "District store", "Distributor": "Distributors"}
        fr = {"State warehouse": "Entrepôt de l'État", "LGA store": "Dépôt du district", "Health facility": "Établissement de santé", "Distributor": "Distributeurs"}
        nm = lambda r: (lambda s: fr.get(s, s) if self.lang == "fr" else en.get(s, s))(self.name(r.name).split(" ", 1)[-1])
        return Block(id="table-supplies", kind="table", note=self.U["supplies"] + (f", {self.name(t.cycle) if t.cycle else self.U["whole_time"]}" if self.b.part or self.k.chosen else ""), optional=True, table={"columns": [{"label": self.U["level"]}] + [{"label": self.U[l], "num": 1} for _, l in keys], "rows": [{"cells": [{"text": nm(r)}] + [{"text": "–"} if (f := self.F.get(r.cells.get(k) or "")) and f.value == 0 else self.cell(r.cells.get(k)) for k, _ in keys]} for r in rows]})

    def actions(self, voice, limit):
        """What to do, taken only from findings that call for something."""
        first = {"visit_facilities": 0} if self.b.design == "district-action" else {}      # a district's first question is where to go
        acts = [f for f in sorted(self.found, key=lambda f: first.get(f.action, 1)) if f.action and f.action not in NOT_ACTIONS and book_of(self.lang)["actions"][f.action].get(voice)]
        seen = set()
        acts = [f for f in acts if not (f.action in seen or seen.add(f.action))]      # one line per thing to do, even when two findings call for it
        return Block(id="actions", kind="actions", note=self.U["decisions" if voice == "minister" else "next"], plan=[f.id for f in acts[:limit]], sentences=[] if acts else [Sentence(id="note-none", text=self.U["no_action"], kind="note")])

    # -- the four designs -----------------------------------------------------------------------------------------
    def build(self) -> Draft:
        blocked = [p for p in self.k.problems if p.blocks]
        kinds = {p.kind for p in blocked}
        if "no_data" in kinds:
            raise ValueError("With no records there is no document to plan.")
        if blocked:
            return self.draft([Block(id="stop", kind="text", sentences=[self.note("blocked")]), Block(id="problems", kind="list", items=[{"text": p.detail} for p in blocked])], "blocked")
        if "overall" in self.by and self.by["overall"].kind == "none_given":
            return self.none_given()
        return {"minister-brief": self.minister, "district-action": self.district, "campaign-review": self.review, "dashboard": self.dashboard}[self.b.design]()

    def draft(self, blocks, title_kind=None):
        blocks = [b for b in blocks if b and (b.kind not in ("text", "list") or b.plan or b.sentences or b.items)]
        blocks = [b for b, after in zip(blocks, [*blocks[1:], None]) if b.kind != "heading" or after and after.kind != "heading"]      # no heading over nothing
        p = ", ".join(x for x in (self.k.names["campaign"].text if "campaign" in self.k.names else self.k.campaign, self.b.cycle, self.b.day) if x)
        return Draft(design=self.b.design, language=self.lang, title=Sentence(id="title", text=title_kind or "", kind="title"), subtitle=p, blocks=blocks)

    def none_given(self):
        """Visits and nothing given: what is known, one question to ask, and no chart of zeros."""
        voice = "minister" if self.b.design == "minister-brief" else "review"
        return self.draft([self.text("story" if voice == "minister" else "summary" if self.b.design != "district-action" else "lead", "overall", "partial", "reasons", "refusals:0", heading=self.U["summary"] if self.b.design == "campaign-review" else None), self.why_chart() if voice != "minister" else None, self.actions(voice, 3),
                           self.text("careful", "sync:0", notes=["cause"], heading=self.U["careful"]), self.text("method", notes=["smc" if self.smc else "itn"], heading=self.U["method"], kind="method")])

    def minister(self):
        lag = self.by.get("lagging")
        mark = {lag.slots["place"][7:-2]} if lag else set()
        story = self.have("overall:0", "partial", *(["heard"] if "partial" in self.by else []), "whole", "people:0", "lagging:0", "trend", "missed:0", "refusals:0", "spread", "full-course:0")
        pinned = [f.id for f in self.found if f.pinned and f.id not in {s.split(":")[0] for s in story}]
        n = {"short": 3, "standard": 4, "full": 5}[self.b.length]
        chart = self.rank_chart("areas", "chart-areas", self.U["districts"], mark=mark) or self.rank_chart("facilities", "chart-areas", self.U["allfac"], limit=12)
        side = self.cycle_chart() if self.smc else None
        told = story[:1] + pinned + story[1:max(1, n - len(pinned))]
        return self.draft([Block(id="story", kind="text", plan=told), chart, side, self.actions("minister", 3),
                           self.text("careful", *([] if "partial" in self.by else ["heard"]), "outside", "sync:0", notes=[*(self.lost_track() if "full-course:0" in told else []), "cause"], heading=self.U["careful"]), self.text("method", notes=["smc" if self.smc else "itn", *(["smc_target"] if self.smc and not self.b.cycle else [])], kind="method")])

    def district(self):
        U, t = self.U, self.k.tables.get("facilities")
        blocks = [self.text("lead", "overall", "heard", "outside", "whole", "facility-gap", "facility-quiet", "facilities-low:0", "over-facilities")]
        if t:
            rows = []
            for r in t.rows:
                g = self.F.get(f"target_gap.{r.name}")
                if r.name != "unplaced" and g and g.value:
                    rows.append((g.value, r))
            rows.sort(key=lambda x: (-x[0], x[1].name))
            keep = {"short": 6, "standard": 8, "full": 12}[self.b.length]
            has_sync = "sync_facilities" in self.k.tables
            top = Block(id="table-first", kind="table", note=U["first"], table={"style": "worklist", "columns": [{"label": U["facility"]}, {"label": U["still" if self.smc else "still_nets"], "num": 1}, {"label": self.target_word(), "num": 1}, {"label": U["refused"], "num": 1}, {"label": U["absent"], "num": 1}] + ([{"label": U["synced"], "num": 1}] if has_sync else []) + [{"label": U["who"], "blank": 1}, {"label": U["when"], "blank": 1}],
                        "rows": [{"cells": [{"text": self.name(r.name)}, self.cell(f"target_gap.{r.name}"), {**self.cell(r.cells[self.main]), "status": "none" if silent(self.F[r.cells[self.main]], self.k) else status(self.F[r.cells[self.main]])}, self.cell(r.cells.get("refused")), self.cell(r.cells.get("absent"))] + ([self.cell(f"sync_rate.{r.name}")] if has_sync else []) + [{"text": ""}, {"text": ""}]} for _, r in rows[:keep]]},
                        sentences=[self.note("sort", unit=book_of(self.lang)["nouns"][self.nk()]["unit"], todo=book_of(self.lang)["nouns"][self.nk()].get("todo", ""))])
            blocks.append(top if rows else None)
        blocks += [self.actions("review", 4), Block(id="notes", kind="notes", note=U["notes"]), self.cycle_chart(), self.why_chart(), self.text("behind", "trend", "refusals", "missed", "full-course", "stock-out", "sync", heading=U["also"], notes=[*(self.lost_track() if "full-course" in self.by else []), "cause"])]
        if t:
            cols = [self.main, self.goal, self.done, "refused", "absent", "house_closed"]
            blocks.append(self.full_table("facilities", "table-all", U["allfac"], U["facility"], "facility", cols=cols))
        blocks.append(self.text("method", notes=["smc" if self.smc else "itn", "sync", *(["smc_target"] if self.smc and not self.b.cycle else [])], heading=U["method"], kind="method"))
        return self.draft(blocks)

    def target_word(self):
        return self.U["of_target"] if self.smc else label("Net coverage", self.lang)

    def nk(self):
        return "ITN" if not self.smc else "SMC1" if self.b.cycle or self.b.day else "SMC"

    def review(self):
        U, short = self.U, self.b.length == "short"
        lag = self.by.get("lagging")
        mark = {lag.slots["place"][7:-2]} if lag else set()
        H = lambda id, t: Block(id=f"h-{id}", kind="heading", note=t)
        top = self.have("overall", "partial", *(["heard"] if "partial" in self.by else []), "whole", "people", "lagging:0", *(["trend"] if (t := self.by.get("trend")) and t.kind != "cycles_steady" else []), "missed:0", "refusals:0", "full-course:0", "over-areas", "spread")
        pinned = [f.id for f in self.found if f.pinned and f.id not in {s.split(":")[0] for s in top}]
        plan = top[:1] + pinned + top[1:6]
        rest = lambda *ids: [i if i not in plan and f"{i}:0" not in plan else f"{i}:1+" for i in ids if i not in plan]      # a sentence stands once: here or in the summary
        bl = [Block(id="summary", kind="text", note=U["summary"], plan=plan),
              H("result", U["result"]), self.text("result", *rest("whole", "heard", "outside", "households", "last-days", *(["trend"] if (t := self.by.get("trend")) and t.kind == "cycles_steady" else []))), self.cycle_chart(), None if short else self.day_chart(),
              H("where", U["where"] if "lagging" in self.by or self.by.get("overall") and self.by["overall"].tone in ("bad", "warn") else U["by_place"]), self.text("where", *rest("lagging", "without", "trend-area", "spread", "high", "facilities-low", "over-areas", "over-facilities")),
              self.rank_chart("areas", "chart-areas", U["districts"], mark=mark), None if short else self.area_table(),
              H("whom", U["whom"]), self.text("whom", *rest("missed", "refusals")), self.why_chart()]
        if "full-course" in self.by:
            bl += [H("again", U["again"]), self.text("again", *rest("full-course"), notes=self.lost_track())]
            t = self.k.tables.get("children_areas")
            if t and not short:
                bl.append(self.full_table("children_areas", "table-children", U["lowest_first"], U["district"], cols=["full_course_rate", "children_all_cycles", "children_enrolled", "dropoff_1_to_3"]))
        bl += [] if self.partner else [H("trust", U["trust"]), self.text("trust", "stock-out", "sync", "quality", notes=["sync"]), None if short else self.supplies()]
        bl += [H("next", U["next"]), self.actions("review", 7), H("unknowns", U["unknowns"]),
               Block(id="unknowns", kind="list", sentences=[self.note(x) for x in ("cause", "unknown_microplan", "unknown_issue")]),
               H("method", U["method"]), Block(id="method", kind="method", sentences=[self.note(x) for x in (["smc", "smc_target"] if self.smc and not self.b.cycle else ["smc"] if self.smc else ["itn"]) + (["partner"] if self.partner else [])])]
        if self.b.length == "full":
            bl += [H("tables", U["tables"]), self.full_table("areas", "table-full", U["districts"], U["district"], cols=[self.main, self.goal, self.done, "records", "refused", "absent", "household_coverage"])]
        return self.draft([b for b in bl if not (b and b.kind == "list" and False)])


    def dashboard(self):
        """The answer first, then what the dashboard showed, in its own order, then what did not come across."""
        from .dashboard import WHY
        U, src = self.U, self.b.source or {"sections": [], "lost": [], "name": ""}
        lag = self.by.get("lagging")
        mark = {lag.slots["place"][7:-2]} if lag else set()
        H = lambda id, t: Block(id=f"h-{id}", kind="heading", note=t)
        top = self.have("overall", "partial", "people", "lagging:0", "trend", "missed:0", "refusals:0", "spread")
        pinned = [f.id for f in self.found if f.pinned and f.id not in {s.split(":")[0] for s in top}]
        bl = [Block(id="summary", kind="text", plan=top[:1] + pinned + top[1:4] + self.have("heard", "outside"))]
        lost, tail, seen, kept = list(src["lost"]), ".".join(x for x in (self.k.root, self.b.cycle and self.slug(self.b.cycle), self.b.dates and "these-days" or self.b.day and self.slug(self.b.day)) if x), set(), 0
        vals = [s for s in src["sections"] if s["level"] == "value"]
        got = [(s, f) for s in vals for m in s["measures"][:1] if (f := self.F.get(".".join(x for x in ({"itn_households_visited": "households_visited"}.get(m, m), tail) if x))) is not None]
        kept += len(got)
        got = [g for g in got if not (g[1].id in seen or seen.add(g[1].id))]
        if got:
            bl += [H("numbers", U["in_brief"]), Block(id="table-numbers", kind="table", note="", table={"columns": [{"label": U["measure"]}, {"label": U["value"], "num": 1}, {"label": U["counted"]}, {"label": U["quoted"]}],
                   "rows": [{"cells": [{"text": label(f.label, self.lang)}, self.cell(f.id), {"text": f.formula if self.lang == "en" else "–"}, {"text": f"“{s['title']}”" + ("*" if s["claims"] else "")}]} for s, f in got]})]
            if any(s["claims"] for s, _ in got):
                bl.append(Block(id="star", kind="text", sentences=[Sentence(id="note-star", text="* " + U["unchecked"], kind="note")]))
        for s in src["sections"]:
            if s["level"] == "value":
                continue
            t = self.k.tables.get(s["id"])
            keys = [{"itn_households_visited": "households_visited"}.get(m, m) for m in in_order(s["measures"])]
            if not t or not t.rows:
                lost.append({"title": s["title"], "why": "no_split", "m": s["level"]})
                continue
            m = {"itn_households_visited": "households_visited"}.get(s["measures"][0], s["measures"][0])
            col = next((c for c in t.columns if c.key == m), None)
            head = f"{re.sub(r", cycle [0-9]+$", "", label(col.label, self.lang)) if sum(bool(CYCLE.search(x)) for x in keys) > 1 else label(col.label, self.lang)}, {U['by'][s['level']]}" if col else ""
            rows = [r for r in self.order(t, m) if r.name != "unplaced" and r.cells.get(m) and self.F[r.cells[m]].value is not None and not self.F[r.cells[m]].hidden]
            cell = lambda r: self.F[r.cells[m]]
            pt = lambda r: {"name": self.name(r.name), "value": cell(r).value, "shown": show(cell(r), self.k, self.lang), "fact": r.cells[m]}
            made = None
            if len(rows) > 1 and s["level"] in ("lga", "cycle") and m == self.main and s["level"] == "lga":
                made = Block(id=f"chart-{s['id']}", kind="chart", note=head, finding=next((i for i in ("lagging", "spread") if i in self.by), None), chart={"type": "rank", "target": 1.0, "target_label": U["target_line"], "rows": [pt(r) | {"status": status(cell(r)), "mark": r.name in mark} for r in rows]})
            elif len(rows) > 1 and s["level"] == "cycle" and m == self.main:
                made = Block(id=f"chart-{s['id']}", kind="chart", note=head, finding="trend" if "trend" in self.by else None, chart={"type": "cols", "target": 1.0, "target_label": U["target_line"], "rows": [pt(r) | {"status": status(cell(r))} for r in sorted(rows, key=lambda r: r.name)]})
            elif s["level"] == "day" and m == self.main and (d := self.day_chart()):
                made = d.model_copy(update={"id": f"chart-{s['id']}", "note": head})
            elif 1 < len(rows) <= 16 and len(keys) == 1 and s["level"] in ("lga", "cycle", "day") and all(cell(r).value > 0 for r in rows):
                made = Block(id=f"chart-{s['id']}", kind="chart", note="", chart={"type": "bars", "rows": [pt(r) for r in (reversed(rows) if s["level"] == "lga" else sorted(rows, key=lambda r: r.name))]})
            if made is None:
                made = self.full_table(s["id"], f"table-{s['id']}", "", U["day"] if s["level"] == "day" else U["cycle"] if s["level"] == "cycle" else U[{"lga": "district"}.get(s["level"], s["level"])], cols=keys)
                if len(made.table["rows"]) > 15:
                    made.table["rows"] = made.table["rows"][:15]
                    made.note = U["top_rows"].format(n=15)
            if s["level"] == "day" and made.kind == "table":
                made.table["rows"] = [r for _, r in sorted(zip(self.sorted_rows(t, [c for c in t.columns if c.key in keys]), made.table["rows"]), key=lambda x: x[0].name)]
            if s["missing"]:
                lost.append({"title": s["title"], "why": "column", "m": ", ".join(s["missing"])})
            made.source_title, made.source_note = s["title"], U["unchecked"] if s["claims"] else ""
            bl += [H(s["id"], head), made]
            if s["level"] != "facility" and any(k.startswith(("full_course", "dropoff", "children_lost", "children_all")) for k in keys):
                bl.append(self.text(f"care-{s['id']}", notes=self.lost_track()))
            kept += 1
        bl += [H("next", U["next"]), self.actions("review", 5)]
        if lost:
            W = WHY[self.lang]
            bl += [H("lost", U["lost"]), Block(id="table-lost", kind="table", note="", table={"columns": [{"label": U["part"]}, {"label": U["why_lost"]}], "rows": [{"cells": [{"text": f"“{x['title']}”" if x["title"] else U["no_title"]}, {"text": W[x["why"]].format(m=x["m"] or "?")}]} for x in lost]})]
        bl += [H("method", U["method"]), Block(id="method", kind="method", sentences=[self.note(x) for x in ["dashboard", *(["smc", "smc_target"] if self.smc and not self.b.cycle else ["smc"] if self.smc else ["itn"]), "cause", *(["partner"] if self.partner else ["sync"])]])]
        d = self.draft([b for b in bl if b])
        d.origin = U["from_dash"].format(name=src["name"], kept=kept, lost=len(lost))
        return d


def outline(brief: Brief, book: FactBook, findings: list[Finding]) -> Draft:
    return Outline(brief, book, findings).build()

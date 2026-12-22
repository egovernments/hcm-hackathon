"""Step 5: words. The rules fill sentence patterns with references. A model may then reword them; it can't add a number,
because it only ever sees and returns references, and a rewording that fails the checks is thrown away."""
import string

from .phrases import book_of, day_book, days_book
from .types import Block, Brief, Draft, FactBook, Finding, Sentence
from .words import refs


class Blank(dict):
    def __missing__(self, k):
        raise KeyError(k)


class Rules:
    def __init__(self, brief: Brief, book: FactBook, findings: list[Finding]):
        self.b, self.k = brief, book
        self.W = (days_book if brief.dates else day_book if brief.day else book_of)(brief.language)
        self.by = {f.id: f for f in findings}
        smc = book.campaign_type == "SMC"
        n = self.W["nouns"]["ITN" if not smc else "SMC1" if brief.cycle or brief.day else "SMC"]
        ov = self.by.get("overall")
        place = ov.slots.get("place") if ov else None
        cyc = next((f"{{{{name:{x.id}}}}}" for x in book.names.values() if x.level == "cycle" and brief.cycle and x.text == brief.cycle), None)
        where = self.W["in_cycle"].format(cycle=cyc) if cyc and not brief.part else ""
        inside = f"{{{{name:{book.within}}}}}" if book.within else None
        self.base = {"done_n": n["done"], "goal_n": n["goal"], "unit": n["unit"], "verb": n["verb"], "zero": n["zero"], "campaign": "{{name:campaign}}", "Subj0": (place or "{{name:campaign}}"), "Subj": (place or inside or self.W["campaign"]), "Subj2": place or inside or self.W["campaign"], "whole": place or inside or (self.W["everywhere"] if brief.cycle else self.W["campaign"].lower()), "in_place": (f" ({inside})" if brief.language == "fr" else f" in {inside}") if inside else "", "tail": where, "given": n["given"], "todo": n.get("todo", ""),
                     "its": self.W["its_day" if brief.part else "its"], "their": self.W["its_day" if brief.part else "their"],
                     "of_goal": (("de " + self.W["its_day"] if brief.part else "des " + n["goal"]) if brief.language == "fr" else (self.W["its_day"] if brief.part else n["goal"]))}

    def lines(self, f: Finding):
        """The sentences for one finding. A sentence whose numbers are missing is left out, not guessed."""
        key = f.kind
        if key not in self.W:
            key = "overall_day" if key.endswith("_day") else "overall_reached" if key == "overall_reached" else "overall" if key.startswith("overall") else key
        if key in ("overall", "overall_day", "overall_reached", "overall_part") and "done" not in f.slots:
            key += "_bare"          # this reader may see the share and the target, not the count behind it
        out = []
        extra = self.words(f)
        for i, t in enumerate(self.W.get(key, [])):
            need = {x[1] for x in string.Formatter().parse(t) if x[1]}
            slots = {**self.base, **f.slots, **extra}
            if need <= set(slots):
                out.append(Sentence(id=f"{f.id}-{i}", text=t.format_map(Blank(slots)), kind="claim", finding=f.id))
        return out

    def some(self):
        """The districts with no records, by name: "Brindle and Dunmore"."""
        f = self.by.get("partial")
        ps = [f.slots[k] for k in ("p1", "p2", "p3") if k in f.slots] if f else []
        a = "et" if self.b.language == "fr" else "and"
        return {"some": ps[0] if len(ps) == 1 else f"{', '.join(ps[:-1])} {a} {ps[-1]}"} if ps else {}

    def words(self, f):
        """Words that depend on a value: the band, and the name of a reason. The checker works both out again."""
        out = {}
        if f.id == "overall" and "cov" in f.slots:
            v = self.k.facts[f.slots["cov"][7:-2]].value
            out["band"] = self.W["bands"][0 if v < 0.7 else 1 if v < 0.95 else 2]
        for slot, k in (("days", "day_n"), ("never", "case_n"), ("never", "phone_n")):
            if slot in f.slots and k in self.W["ones"]:
                out[k] = self.W["ones"][k][self.k.facts[f.slots[slot][7:-2]].value != 1]
        if f.id == "reasons":
            out["reason"] = self.W["reasons"][f.slots["top"][7:-2].split(".")[0]]
        return out

    def heading(self, b):
        """A chart's heading is its message. With no finding behind it, it keeps the plain name of what it shows."""
        fid = b.finding
        f = self.by.get(fid or "")
        t = f and self.W["charts"].get({"trend": f.kind.replace("cycles_", "trend_")}.get(fid, fid))
        if not t or f.dropped:
            return None
        try:
            return Sentence(id=f"{b.id}-title", text=t.format_map(Blank({**self.base, **f.slots, **self.words(f)})), kind="claim", finding=fid)
        except KeyError:
            return None

    def reason(self, f):
        """The evidence for an action, in one line. Falls back on the finding's own first sentence."""
        try:
            return self.W["because"][f.action + ("_whole" if f.kind.endswith("_whole") else "_quiet" if f.id == "trend" and "heard" in f.slots else "")].format_map(Blank({**self.base, **f.slots, **self.words(f)}))
        except KeyError:
            return self.lines(f)[0].text

    def title(self, d: Draft):
        T, ov, lag, pe = self.W["titles"], self.by.get("overall"), self.by.get("lagging"), self.by.get("people")
        kind = d.title.text
        if kind == "blocked":
            t = T[kind]
        elif ov and ov.kind in ("none_given", "overall_part"):
            t = T[ov.kind]
        elif ov is None or "cov" not in ov.slots:
            t, kind = T["no_target"], "no_target"
        elif ov.kind.endswith("_day"):
            t = T["overall_day_area" if "place" in ov.slots else "overall_day"]
        elif "place" in ov.slots:
            t = T["area_gap"] if d.design == "district-action" and "gap" in ov.slots else T["area"]
        elif pe:
            t = T["people"]
        elif lag:
            t = T["overall_lagging"]
        else:
            t = T["overall"]
        slots = {**self.base, **(pe.slots if pe else {}), **(ov.slots if ov else {})}
        if lag and "place" not in (ov.slots if ov else {}):
            slots |= {"place": lag.slots["place"], "lagcov": lag.slots["cov"]}
        return Sentence(id="title", text=t.format_map(Blank(slots)), kind="note" if kind == "blocked" else "title", finding="overall" if ov else None)

    def write(self, d: Draft) -> Draft:
        d.title, voice = self.title(d), "minister" if d.design == "minister-brief" else "review"
        for b in d.blocks:
            if b.kind == "chart":
                b.title = self.heading(b)
                continue
            if b.kind == "actions":
                for fid in b.plan:
                    f = self.by[fid]
                    a = self.W["actions"][f.action]
                    what = None
                    for v in (*(["minister_day" if voice == "minister" else "day"] if self.b.day or self.b.dates and not self.k.over else []), *(["district" if fid == "facility-gap" else "district_low"] if d.design == "district-action" else []), voice, *(["plain"] if voice == "review" else [])):
                        try:
                            what = a[v].format_map(Blank({**self.base, **f.slots, **self.some()}))
                            break
                        except KeyError:
                            continue
                    if what is None:
                        continue
                    b.items.append({"what": Sentence(id=f"do-{fid}", text=what, kind="advice", finding=fid).model_dump(), "who": a.get("minister_who" if voice == "minister" else "district_who" if d.design == "district-action" else "who") or a["who"],
                                    "because": Sentence(id=f"why-{fid}", text=self.reason(f), kind="claim", finding=fid).model_dump()})
                continue
            got = []
            for p in b.plan:
                fid, _, only = p.partition(":")
                ls = self.lines(self.by[fid])
                got += ls[int(only[:-1]):] if only.endswith("+") else ls[: int(only) + 1] if only else ls
            for s in got:
                s.id = f"{b.id}-{s.id}"
                s.rules_text = s.text
            b.sentences = got + b.sentences
            if b.id == "method" or not any(p.startswith("over-") for p in b.plan):
                continue
            b.sentences.append(Sentence(id=f"{b.id}-note-over", text=self.W["notes"]["over"], kind="note"))
        blocks = [b for b in d.blocks if b.kind != "text" or b.sentences]
        d.blocks = [b for b, after in zip(blocks, [*blocks[1:], None]) if b.kind != "heading" or after and after.kind != "heading"]
        return d


def write(brief: Brief, book: FactBook, findings: list[Finding], draft: Draft, model=None) -> tuple[Draft, dict]:
    d = Rules(brief, book, findings).write(draft)
    if model is None:
        return d, {"writer": "rules"}
    from .reword import reword
    return reword(brief, book, findings, d, model)

"""One sentence against the facts. The rules are numbered as in claims/src/claims/claims.ts."""
import re
from decimal import Decimal

from ..types import Fact, FactBook, Failure, Sentence
from ..words import REF, clean, refs, show, slug
from . import lexicon as L
from .recompute import count_rows

REASON_WORDS = {"absent": "absent", "refused": "refus", "ineligible": "eligib|éligib", "migrated": "moved|partie", "house_closed": "closed|fermée", "referred": "referr|référ", "failed": "vomit|vomi", "no_stock": "stock"}
NUMERIC = re.compile(r"\d")
OPINION = {"en": re.compile(r"\b(well|excellent\w*|great|outstanding|impressive\w*|disappoint\w*|remarkabl\w*|alarming\w*|success(?:ful\w*)?|failure|disastrous|terrible|poor(?:ly)?|bad(?:ly)?)\b", re.I),
           "fr": re.compile(r"\b(excellent\w*|remarquabl\w*|alarmant\w*|désastreu\w*|succès|réussi\w*|échec|mauvais\w*)\b", re.I)}


SILENT = {"en": re.compile(r"\b(?:no|any) records yet\b|\bnot (?:yet )?(?:reported|sent)\b|\bnothing yet\b", re.I), "fr": re.compile(r"\baucun enregistrement\b|\brien (?:reçu|envoyé)\b", re.I)}
UNNAMED = {"en": re.compile(r"\b(?:the|this|that|its?|our) (?:\w+[- ]){0,2}?(?:worst|weakest|lowest|poorest|slowest|affected|worst-performing|lagging|struggling|same|priority)(?: \w+)? (?:districts?|areas?|wards?|facilit\w+|places?|lgas?|regions?)\b", re.I),
           "fr": re.compile(r"\b(?:le|la|les|ce|cette|du|des|au|aux) (?:district|zone|quartier|établissement|lieu|région)s? (?:le|la|les) (?:plus|moins) \w+|\b(?:pire|dernier)s? (?:district|zone|établissement|lieu)s?\b|\b(?:district|zone|établissement|lieu)s? (?:touché|concerné|prioritaire|en retard)\w*", re.I)}


class Look:
    """A sentence read once: where each reference, name and word stands."""

    def __init__(self, s: Sentence, book: FactBook, lang):
        self.s, self.book, self.lang, self.t = s, book, lang, s.text
        self.facts = [(m.start(), m.end(), book.facts[m[2]]) for m in REF.finditer(s.text) if m[1] == "fact" and m[2] in book.facts]
        self.names = [(m.start(), m.end(), book.names[m[2]]) for m in REF.finditer(s.text) if m[1] == "name" and m[2] in book.names]
        self.places = [n for n in self.names if n[2].level in ("lga", "ward", "facility", "stock_level")]
        self.times = [n for n in self.names if n[2].level in ("cycle", "day", "cycle_day")]
        self.bare = REF.sub(lambda m: " " * len(m[0]), s.text)      # same length, references blanked

    def said(self, table):
        """Every use of a kind of word that is not denied ("did not exceed")."""
        return [m for m in table[self.lang].finditer(self.bare) if not L.NOT[self.lang].search(self.bare[max(0, m.start() - 34):m.start()])]

    def near(self, pos, want=lambda f: True):
        got = sorted((min(abs(a - pos), abs(b - pos)), a, f) for a, b, f in self.facts if want(f)) if False else sorted(((min(abs(a - pos), abs(b - pos)), a, f) for a, b, f in self.facts if want(f)), key=lambda x: x[:2])
        return got[0][2] if got else None


def check_sentence(s: Sentence, book: FactBook, lang="en", *, about: set | None = None, partner=False) -> list[Failure]:
    out = []

    def bad(check, why, suggestion="", severity="fail", untrue=False):
        out.append(Failure(check=check, where=s.id, text=s.text, why=why, suggestion=suggestion, severity=severity, untrue=untrue))

    if "{{" in REF.sub("", s.text) or "}}" in REF.sub("", s.text):
        bad("4 traceable", "A reference is written wrongly.")
        return out
    for kind, have in (("fact", book.facts), ("name", book.names)):
        for r in refs(s.text, kind):
            if r not in have:
                bad("4 traceable", f"“{r}” is not in the facts of this report.", untrue=True)
    if out:
        return out
    k = Look(s, book, lang)
    P = [f for *_, f in k.facts]
    claim = s.kind in ("claim", "title")
    covers = lambda f: f.unit == "percent" and f.measure in ("target_achievement", "net_coverage", "household_coverage", "people_coverage", "population_coverage", "whole_coverage")

    # 4: no number, digit or number word outside a reference
    for m in re.finditer(r"\d[\d,.\u202f\u00a0 ]*%?", k.bare):
        bad("4 traceable", f"“{m[0].strip()}” is typed in, so nobody can say where it came from.", "Choose the figure from the list of facts.")
    for m in L.NUMBER_WORDS[lang].finditer(k.bare):
        bad("4 traceable", f"“{m[0]}” is a number in words with no fact behind it.")
    for m in L.VAGUE[lang].finditer(k.bare):
        bad("4 traceable", f"“{m[0]}” claims an amount without giving it.")
    if claim and not P:
        bad("needs a fact", "This sentence says something about the campaign, but no figure stands behind it.", "Add a figure, or make it advice.")
    if not P:
        for m in L.JUDGE[lang].finditer(k.bare) if claim else ():
            bad("needs a fact", f"“{m[0]}” is a judgement with no figure behind it.")
            break
        for name, t in (("above target", L.EXCEED), ("target met", L.MET), ("below target", L.SHORT), ("a rise", L.RISE), ("a fall", L.FALL), ("better", L.BETTER), ("worse", L.WORSE), ("lowest", L.LOWEST), ("highest", L.HIGHEST), ("worst", L.WORST), ("best", L.BEST)):
            hit = k.said(t)
            if hit and (s.kind != "advice" or name not in ("a rise", "a fall", "better", "worse")):
                bad("needs a fact", f"“{hit[0][0]}” claims {name}, but there is no figure in the sentence.")
    if claim:
        for m in OPINION[lang].finditer(k.bare):
            bad("no opinions", f"“{m[0]}” is an opinion. Give the figure and let the reader judge.")

    # Is each number what the sentence says it is, and about the place it names?
    for a, b, f in k.facts:
        rule = L.ABOUT.get(f.measure)
        if rule and f.source.get("op") != "count_rows" and not rule[lang].search(k.bare):
            bad("3 right name", f"{show(f, book, lang)} is “{f.label}”, but the sentence does not say so.")
        if f.value is None and not f.hidden:
            bad("4 traceable", f"“{f.label}” has no value here.", untrue=True)
        if f.hidden and s.kind == "title":
            bad("partner", f"“{f.label}” is hidden for partners, so it can't be in the title.", untrue=True)
        if partner and not f.partner_safe:
            bad("partner", f"“{f.label}” is not for partners.", "Use the share of the target instead, or leave the number out.", untrue=True)
        before = [n for n in k.places if n[1] <= a]
        if f.place and k.places and f.level not in ("campaign",):
            near = owner(k, a, b, before)
            if near != f.place and book.names[near].parent != f.place and f.place in {n[2].id for n in k.places} | {near} and near != f.place:
                bad("3 right place", f"{show(f, book, lang)} belongs to {book.names[f.place].text}, not {book.names[near].text}.", untrue=True)
            elif near != f.place and book.names[near].parent != f.place and (book.names.get(f.place) and book.names[f.place].parent != near):
                bad("3 right place", f"{show(f, book, lang)} belongs to {book.names[f.place].text}, which the sentence does not name.", untrue=True)
        if not f.place and before and f.source.get("op") not in ("count_rows", "ratio", "gap", "minus", "ratio_without", "sum") and not L.CAMPAIGN_WORDS[lang].search(k.bare[before[-1][1]:]) and not (book.within and "{{name:" + book.within + "}}" in s.text[before[-1][1]:]):
            bad("3 right place", f"{show(f, book, lang)} is for the whole report, not for {before[-1][2].text}.", untrue=True)
    cyc = [f.cycle for f in P if f.cycle]
    named = [n[2].id for n in k.times if n[2].level == "cycle"]
    if named and len(set(cyc)) > 1:
        order = lambda x: list(dict.fromkeys(x))
        seen = [c for c in order(cyc) if c in named]
        if seen != [c for c in order(named) if c in seen]:
            bad("7 compare", "The figures and the cycles are not in the same order, so a reader would swap them.", untrue=True)
    elif named and cyc and not set(cyc) & set(named):
        bad("7 compare", f"The figure is for {book.names[cyc[0]].text}, not {book.names[named[0]].text}.", untrue=True)

    # 1: met, surpassed, fell short
    share = lambda f: covers(f)
    counted = lambda f, k2: f.source.get("op") == "count_rows" and (f.source.get("where") or {}).get(k2) is not None
    for t, ok, word in ((L.EXCEED, lambda v: v > 1, "above"), (L.MET, lambda v: v >= 1, "at or above"), (L.SHORT, lambda v: v < 1, "below")):
        for m in k.said(t):
            f = k.near(m.start(), lambda f: share(f) or counted(f, "over") or counted(f, "from") or counted(f, "under"))
            if f is None:
                if P:
                    bad("1 target", f"“{m[0]}” needs the share of the target in the same sentence.")
                continue
            if share(f) and (f.value is None or f.hidden or not ok(f.value)):
                bad("1 target", f"“{m[0]}” is not true: {show(f, book, lang)} is not {word} the target. The target is 100%.", untrue=True)
    # 2, 3: which target
    day, whole = list(L.DAY_TARGET[lang].finditer(k.bare)), list(L.WHOLE_TARGET[lang].finditer(k.bare))
    aims = [(a, b, f) for a, b, f in k.facts if f.target_kind]
    for a, b, f in aims:
        words = sorted([(m.start() - b if m.start() >= b else (a - m.end()) + 25, "day" if m in day else "whole", m[0]) for m in day + whole])
        near = words[0] if words else None
        if f.target_kind == "day" and (near is None or near[1] != "day"):
            bad("2 which target", f"{show(f, book, lang)} is measured against one day's target" + (f", not “{near[2]}”." if near else ". Say so."), "Say “the day's target”, or “the target for these days”.", untrue=bool(near))
        if f.target_kind in ("campaign", "cycle", "area") and near and near[1] == "day":
            bad("2 which target", f"{show(f, book, lang)} is not measured against one day's target.", untrue=True)
        if f.target_kind == "cycle" and near and near[1] == "whole" and named:
            bad("2 which target", f"{show(f, book, lang)} is measured against one cycle's target, not “{near[2]}”.", untrue=True)
    for m in L.COVERAGE[lang].finditer(k.bare):
        q = (m[1] or "").lower() if lang == "en" else ""
        if q not in L.COVERAGE_OK[lang]:
            bad("3 right name", "“Coverage” alone can mean several things. Say of what.", "“of its target”, “net coverage”, “people covered”.")

    for a, b, f in k.facts:
        top = {"treated": "treated_in_coverage", "nets_distributed": "nets_in_coverage"}.get(f.measure)
        share_of = next((p for _, _, p in k.facts if top and p.num in book.facts and book.facts[p.num].measure == top and (p.place, p.cycle, p.day) == (f.place, f.cycle, f.day)), None)
        if share_of and book.facts[share_of.num].value != f.value:
            bad("3 right name", f"{show(f, book, lang)} counts places with no target too, so {show(share_of, book, lang)} is not its share. Use {show(book.facts[share_of.num], book, lang)}.", untrue=True)
    if s.kind != "note" and (m := SILENT[lang].search(k.bare)):
        for _, _, n in k.names:
            if n.level == "lga" and n.id not in book.absent:
                bad("3 right place", f"{n.text} has sent records, so “{m[0]}” is not true of it.", untrue=True)
    if s.kind == "advice" and (m := UNNAMED[lang].search(k.bare)) and not k.places:
        bad("8 named place", f"“{m[0]}” is a place without a name. Name it, or leave the action out.")

    # 7: direction and comparison
    pairs = []
    for a, b, f in k.facts:
        if f.unit == "points" and f.source.get("op") == "change":
            pairs.append((a, *[book.facts[x] for x in f.source["args"]]))
    for i, (a, _, f) in enumerate(k.facts):
        for a2, _, g in k.facts[i + 1:]:
            if f.measure == g.measure and f.place == g.place and f.id != g.id and (f.cycle, f.day) != (g.cycle, g.day):
                first, last = sorted((f, g), key=lambda x: (x.cycle or "", x.day or ""))
                pairs.append(((a + a2) // 2, first, last))
    for t, want, by_meaning in ((L.RISE, 1, False), (L.FALL, -1, False), (L.BETTER, 1, True), (L.WORSE, -1, True)):
        for m in k.said(t):
            if s.kind == "advice" and not P:
                continue
            if not pairs:
                if P:
                    bad("7 compare", f"“{m[0]}” compares two times, but only one is in the sentence.")
                continue
            _, f, g = min(pairs, key=lambda p: abs(p[0] - m.start()))
            if f.value is None or g.value is None:
                continue
            went = (g.value > f.value) - (g.value < f.value)
            if show(f, book, lang) == show(g, book, lang):
                went = 0
            if by_meaning and L.LOW_IS_GOOD.search(f.measure):
                went = -went
            if went != want:
                bad("7 compare", f"“{m[0]}” is not true: it went from {show(f, book, lang)} to {show(g, book, lang)}.", untrue=True)
    if (m := L.PAST[lang].search(k.bare)) and not pairs:
        bad("7 compare", f"There is no earlier report to compare with, so “{m[0]}” can't be checked.")

    # 8: best and worst
    second = [m.span() for m in L.SECOND[lang].finditer(k.bare)]
    inside = lambda m: any(a <= m.start() < b for a, b in second)
    asks = [(m, "low" if re.search(r"low|faible|bas", m[0], re.I) else "high", 2) for m in L.SECOND[lang].finditer(k.bare)]
    asks += [(m, "low", 1) for m in k.said(L.LOWEST) if not inside(m) and "at least" not in k.bare[max(0, m.start() - 3):m.end()]] + [(m, "high", 1) for m in k.said(L.HIGHEST) if not inside(m)]
    asks += [(m, "next", 2) for m in L.NEXT[lang].finditer(k.bare)] + [(m, "bad", 1) for m in k.said(L.WORST)] + [(m, "good", 1) for m in k.said(L.BEST)]
    for m, way, rank in asks:
        if not P:
            continue
        # a superlative describes the figure just before it; "the next lowest, X, reached Y" the one after
        ranked = lambda f: (f.place and f.level in ("lga", "ward", "facility", "stock_level")) or f.day or f.cycle
        back = [f for a, b, f in k.facts if b <= m.start() and ranked(f)]
        fwd = [f for a, b, f in k.facts if a >= m.end() and ranked(f)]
        f = (fwd[0] if rank == 2 and fwd else back[-1] if back else fwd[0] if fwd else None)
        if f is None:
            bad("8 best and worst", f"“{m[0]}” needs the figure it is about.")
            continue
        sib = siblings(book, f)
        if len(sib) < 2:
            bad("8 best and worst", f"There is nothing to rank {show(f, book, lang)} against.")
            continue
        low = way == "low" or (way == "bad") != bool(L.LOW_IS_GOOD.search(f.measure)) and way in ("bad", "good")
        if way == "good":
            low = bool(L.LOW_IS_GOOD.search(f.measure))
        if way == "bad":
            low = not L.LOW_IS_GOOD.search(f.measure)
        line = sorted({x.value for x in sib}, reverse=not low)
        if way == "next" and len(line) > 1 and f.value == sorted(line)[1]:
            low, line = True, sorted(line)
        if f.value not in line or line.index(f.value) + 1 != rank:
            top = next(x for x in sib if x.value == line[min(rank, len(line)) - 1])
            who = book.names.get(top.place or top.cycle or top.day)
            bad("8 best and worst", f"“{m[0]}” is not true of {show(f, book, lang)}. It is {who.text if who else top.id}, with {show(top, book, lang)}.", untrue=True)
        else:
            ties = [x for x in sib if x.value == f.value and x.id != f.id]
            if ties and not any(n[2].id == (x.place or x.cycle) for x in ties for n in k.names):
                bad("8 best and worst", f"{len(ties) + 1} places share {show(f, book, lang)}. Name them all.")

    if m := L.COMMONEST[lang].search(k.bare):
        f = next((f for *_, f in k.facts if f.measure in REASON_WORDS), None)
        rest = [x for x in book.facts.values() if x.measure in REASON_WORDS and f and (x.place, x.cycle, x.day) == (f.place, f.cycle, f.day) and x.value is not None and not x.hidden]
        if f is None or any(x.value >= f.value and x is not f for x in rest):
            bad("8 best and worst", f"“{m[0]}” is not true of this reason.", untrue=True)
        elif not re.search(REASON_WORDS[f.measure], k.bare, re.I):
            bad("3 right name", f"{show(f, book, lang)} is “{f.label}”, but the sentence names another reason.", untrue=True)

    for t, sign in ((L.FELL_MOST, -1), (L.ROSE_MOST, 1)):
        for m in k.said(t):
            if not pairs or not k.places:
                bad("8 best and worst", f"“{m[0]}” needs both figures and the place.")
                continue
            _, f, g = min(pairs, key=lambda p: abs(p[0] - m.start()))
            others = {}
            for x in book.facts.values():
                if x.measure == f.measure and x.level == f.level and x.place not in (None, "unplaced") and x.value is not None and not x.hidden and x.cycle in (f.cycle, g.cycle) and x.day == f.day:
                    others.setdefault(x.place, {})[x.cycle] = x.value
            ch = {p: v[g.cycle] - v[f.cycle] for p, v in others.items() if len(v) == 2}
            if not ch or max(ch, key=lambda p: sign * ch[p]) != f.place:
                bad("8 best and worst", f"“{m[0]}” is not true of {book.names[f.place].text if f.place else 'this figure'}.", untrue=True)

    # 9, 10: names
    for n in book.names.values():
        if n.level in ("lga", "ward", "facility") and len(n.text) > 2:
            for m in re.finditer(rf"(?<![\w]){re.escape(n.text)}(?![\w])", k.bare, re.I):
                if m[0] != n.text:
                    bad("9 one name", f"This place is written “{n.text}” in this report.")
    if m := L.UNKNOWN[lang].search(k.bare):
        bad("10 unknown", f"“{m[0]}” is not a place: some records did not say where they were made.")
    # 11: low, moderate, high
    for m in L.BAND[lang].finditer(k.bare):
        f = k.near(m.start(), covers)
        if f is None or f.value is None:
            bad("11 bands", f"“{m[0]}” needs the share of the target beside it.")
            continue
        band = 0 if f.value < 0.7 else 1 if f.value < 0.95 else 2
        said = {"low": 0, "faible": 0, "moderate": 1, "moyen": 1, "high": 2, "élevé": 2}[(m[1] or m[2]).lower()]
        if said != band:
            bad("11 bands", f"{show(f, book, lang)} is {['low', 'moderate', 'high'][band]}: low is under 70%, high starts at 95%.", untrue=True)
    # all / no districts
    if claim:
        for m in L.ALL[lang].finditer(k.t):
            f = k.near(m.start(), lambda f: f.source.get("op") == "count_rows")
            none = re.match(r"no|aucun", m[0], re.I)
            t = book.tables.get(f.source["table"]) if f else None
            total = len(count_rows(book, t, None)) if t else None
            if f is None or (f.value != 0 if none else f.value != total):
                bad("4 traceable", f"“{REF.sub('…', m[0])}” is not backed by a count of all of them.")
    # 13, 14, 6
    if (m := L.CAUSE[lang].search(k.bare)) and not L.MAYBE[lang].search(k.bare):
        bad("13 causes", f"“{m[0]}” gives a cause. The data shows what happened, not why.", "Say what to check instead.")
    if (hit := k.said(L.DONE)) and s.kind != "advice":
        bad("14 not connected", f"“{hit[0][0]}”: nothing in the data says whether a problem was dealt with.")
    if (m := L.SYNCED[lang].search(k.bare)) and any(f.day and f.unit == "count" for f in P) and not L.CUTOFF[lang].search(k.bare):
        bad("6 sync time", "Say by when: 17:00 and the end of the day give two different counts.")
    # people
    if m := L.ACCUSE[lang].search(k.bare):
        bad("people", f"“{m[0]}” accuses someone. The data shows what was recorded, not what a person meant to do.", "Write what the records show and that it is worth checking, for example: “Some records in this district are worth checking.”", untrue=True)
    if (m := L.WORKER.search(k.bare)) and (partner or not L.WORTH[lang].search(k.bare)):
        bad("people", "This points at one worker.", "Write about the district or the health facility instead, for example: “Records from this facility are worth checking.”", untrue=True)
    if about is not None and s.kind == "advice":
        for *_, n in k.places:
            if n.id not in about:
                bad("3 right place", f"The advice names {n.text}, but the finding is not about that place.")
    return out


def owner(k, a, b, before):
    """The place a figure is about: "51% of its target in X" binds forward, "X in Y" is X, otherwise the last place named."""
    for n0, _, n in k.places:
        if n0 >= b and re.fullmatch(r"\s*(?:\)|of|de|des|du|la|its|their|the|planned|targeted|\w*(?:target|cible|nets|treatments|children|registered|households|traitements|moustiquaires|enfants|prévu|ciblé)\w*|visits|were|viennent|\s)*\s(?:in the ward of|du quartier de|in|at|à)\s", k.t[b:n0]):
            return n.id
        if n0 >= b:
            break
    if not before:
        return k.places[0][2].id
    if len(before) > 1 and before[-2][2].parent == before[-1][2].id and len(k.t[before[-2][1]:before[-1][0]]) < 8:
        return before[-2][2].id
    return before[-1][2].id


def siblings(book, f: Fact):
    """The other places (or cycles, or days) this figure may be ranked among: same measure, same level, fair percentages only."""
    fair = lambda x: x.value is not None and not x.hidden and x.place != "unplaced" and not (x.unit == "percent" and (x.records or 0) < 10)
    for t in book.tables.values():
        for c in t.columns:
            ids = [r.cells.get(c.key) for r in t.rows]
            if f.id in ids:
                got = [book.facts[i] for i in ids if i]
                got = [x for x in got if fair(x)]
                if t.level in ("lga", "facility", "ward") and f.cycle:
                    got = [x for x in got if x.cycle == f.cycle]
                return got
    if f.place and f.unit in ("count", "percent") and "op" in f.source:
        up = lambda x: book.names[x.place].parent if x.place in book.names else None
        return [x for x in book.facts.values() if x.measure == f.measure and x.level == f.level and x.place and (x.cycle, x.day) == (f.cycle, f.day) and up(x) == up(f) and fair(x)]
    return []


# -- text typed by a person: put references where a number can only be one thing -----------------------------------
TYPED = re.compile(r"\d{1,3}(?:[,\u202f\u00a0 ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?")


def link(text, book: FactBook, lang="en"):
    """Returns the text with references, and the numbers that could not be tied to one figure."""
    left = []
    for n in sorted(book.names.values(), key=lambda n: -len(n.text)):
        if len(n.text) > 2 and n.level != "none":
            text = re.sub(rf"(?<![\w:.\-]){re.escape(n.text)}(?![\w\-}}])", lambda m: f"{{{{name:{n.id}}}}}", text)
    shown = {}
    for f in book.facts.values():
        if f.value is not None and not f.hidden:
            shown.setdefault(show(f, book, lang).replace("\u202f", " "), []).append(f)

    def one(m):
        if any(a <= m.start() < b for a, b in spans):
            return m[0]
        pc = re.match(r"\s?%", text[m.end():])
        points = re.match(r"\s?(?:percentage )?point", text[m.end():])
        key = m[0].replace("\u202f", " ").replace("\u00a0", " ") + ((" %" if lang == "fr" else "%") if pc else "")
        c = [f for f in shown.get(key, []) if (f.unit == "points") == bool(points)]
        a = max((text.rfind(x, 0, m.start()) for x in ".;!?\n"), default=-1) + 1
        ends = [i for i in (text.find(x, m.end()) for x in (". ", ";", "!", "?", "\n")) if i > 0]
        sent = text[a: min(ends, default=len(text))]
        near = text[max(a, m.start() - 60): m.end() + 60]
        names = set(refs(sent, "name"))
        def score(f):
            rule = L.ABOUT.get(f.measure)
            kind = {"day": L.DAY_TARGET, "campaign": L.WHOLE_TARGET}.get(f.target_kind)
            return (4 if f.place in names else 0 if f.place else (1 if names & {n for n in names if book.names[n].level != "cycle"} else 3)) + (2 if rule and rule[lang].search(near) else 0) + (2 if kind and kind[lang].search(near) else 0) + (1 if f.cycle in names else 0) - (1 if f.cycle and not names else 0)
        c.sort(key=score, reverse=True)
        if not c or (len(c) > 1 and score(c[0]) == score(c[1]) and c[0].measure != c[1].measure):
            left.append(m[0])
            return m[0]
        found.append((m.start(), m.end() + (len(pc[0]) if pc else 0), c[0].id))
        return m[0]

    spans, found = [x.span() for x in REF.finditer(text)], []
    TYPED.sub(one, text)
    for a, b, i in reversed(found):
        text = text[:a] + f"{{{{fact:{i}}}}}" + text[b:]
    return text, left

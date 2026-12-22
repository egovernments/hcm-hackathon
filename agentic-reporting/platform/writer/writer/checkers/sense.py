"""Does the sentence make sense beside its own figures? Every rule here comes from a page that passed all fourteen data checks and
still read wrongly: each number was right, and the words around it didn't fit. The same rules read every writer's text."""
import re

from ..types import Draft, FactBook, Failure
from ..words import REF, fill, refs, show
from .lexicon import LOW_IS_GOOD

rx = lambda en, fr: {"en": re.compile(en, re.I), "fr": re.compile(fr, re.I)}
DOUBT = rx(r"\b(may|might|could) be (missing|incomplete|too low|higher|larger)|\bincomplete\b|\bnot all\b", r"peu(?:ven)?t (?:donc )?(manquer|être (?:plus|incompl))|incompl")
ONLY = rx(r"\b(only|just|barely|merely|as few as|as low as)\b", r"\b(seulement|à peine|ne \w+(?: \w+)? que)\b")
MOVED = rx(r"\b(fell|rose|dropped|climbed|declined|increased|improved|lost|gained)\b", r"\b(reculé|progressé|augmenté|baissé|perdu|gagné)\b")
RANGE = rx(r"\b(range|from \S+ .{0,60}\bto\b)", r"\b(vont de|de \S+ .{0,60}\bà\b)")
LEAVES = rx(r"\b(leaves|still to|not given|shortfall|gap|below plan|missed|never visited|never treated|refused|have a problem|ran out)\b", r"\b(manque|reste|écart|jamais|refus|problème|rupture)\w*")
NOTHING = rx(r"^nothing in these figures calls for", r"^rien dans ces chiffres")
SHORT_HEAD = rx(r"^where it fell short", r"^où la cible n'est pas atteinte")
ONE = rx(r"(?<![\d.,])1(?:\.0)?\s(points|districts|households|children|visits|treatments|facilities|health facilities|days|cases|records)\b", r"(?<![\d,.\u202f])1(?:,0)?\s(points|districts|ménages|enfants|visites|traitements|établissements|jours|cas)\b")
FULL = 0.9995
SMALL = 10


def fail(kind, s, why, sev="fail"):
    return Failure(check=f"15 sense: {kind}", where=s.id, text=s.text, why=why, severity=sev)


def sentence(s, book: FactBook, lang):
    if s.kind == "note" and not refs(s.text):
        return []
    out = []
    fs = [book.facts[i] for i in refs(s.text) if i in book.facts and book.facts[i].value is not None and not book.facts[i].hidden]
    bare = REF.sub("#", s.text)
    good = [f for f in fs if not LOW_IS_GOOD.search(f.measure)]
    for part in re.split(r"(?<=[.!?;])\s+", s.text):
        pf = [f for f in fs if f"fact:{f.id}}}" in part]
        words = REF.sub("#", part)
        rates = [f for f in pf if f.unit == "percent" and not LOW_IS_GOOD.search(f.measure)]
        # a doubt or an "only" beside a figure that is already full
        if DOUBT[lang].search(words) and rates and all(f.value >= FULL for f in rates):
            out.append(fail("reason", s, f"The figure is {show(rates[0], book, lang)}, so it gives no reason to think that anything is missing."))
        if ONLY[lang].search(words) and rates and min(f.value for f in rates) >= 0.95:
            out.append(fail("reason", s, f"{show(min(rates, key=lambda f: f.value), book, lang)} is a high result, so “only” does not fit it."))
        # nothing told as if it were something
        if LEAVES[lang].search(words) and (z := next((f for f in pf if f.unit in ("count", "points") and f.value == 0), None)):
            out.append(fail("nothing", s, f"{z.label} is 0. A shortfall of nothing is not worth a sentence."))
        # two figures that look the same can't show a move or a range
        same = [(a, b) for i, a in enumerate(rates) for b in rates[i + 1:] if a.measure == b.measure and (a.place, a.cycle, a.day) != (b.place, b.cycle, b.day) and show(a, book, lang) == show(b, book, lang)]
        if same and (MOVED[lang].search(words) or RANGE[lang].search(words)):
            out.append(fail("no change", s, f"Both figures print as {show(same[0][0], book, lang)}, so the reader sees no difference."))
        # a share of very few
        for f in rates:
            d = book.facts.get(f.den or "")
            if d and d.value is not None and 0 < d.value < SMALL and s.kind != "title":
                out.append(fail("very few", s, f"{show(f, book, lang)} is a share of {show(d, book, lang)}. Give the counts, not a percentage.", "warn"))
                break
    if m := ONE[lang].search(fill(s.text, book, lang)):
        out.append(fail("grammar", s, f"“{m[0]}” should be singular."))
    return out


def document(d: Draft, book: FactBook, findings, sents):
    """What only shows when the parts are read together."""
    out, lang = [], d.language
    ov = next((f for f in findings if f.id == "overall"), None)
    calls = [f for f in findings if not f.dropped and (f.tone == "bad" or f.kind == "no_target")]
    for s in sents:
        if NOTHING[lang].search(s.text) and calls:
            out.append(fail("nothing to do", s, f"It says nothing needs a decision, but this does: {calls[0].rule}"))
    for b in d.blocks:
        if b.note and SHORT_HEAD[lang].search(b.note) and ov and ov.tone == "good" and not any(f.id == "lagging" for f in findings):
            out.append(Failure(check="15 sense: heading", where=b.id, text=b.note, why="The result is high and no place is far behind, so nothing “fell short”."))
        for it in b.items:
            why = it.get("because")
            fs = [book.facts[i] for i in refs(why["text"]) if i in book.facts] if isinstance(why, dict) else []
            rates = [f for f in fs if f.unit == "percent" and f.value is not None and not LOW_IS_GOOD.search(f.measure)]
            if rates and len(rates) == len(fs) and all(0.95 <= f.value <= 1 for f in rates):
                out.append(Failure(check="15 sense: action", where=why["id"], text=why["text"], why=f"The reason given is {show(rates[0], book, lang)}, which is a high result. It does not call for this."))
    # the same thing told again, outside the summary that opens a longer report
    seen = {}
    for b in d.blocks:
        if b.id in ("summary", "story", "lead", "actions"):
            continue
        for s in b.sentences:
            if refs(s.text) and s.text in seen:
                out.append(fail("repeat", s, "The same sentence stands in two parts.", "warn"))
            seen[s.text] = s.id
    return out

"""A sentence a person wrote is theirs. It is stopped only when a figure in it contradicts the data, or this reader may not have what it says.
Everything else that nobody could confirm gets the mark "Not checked", on the page and in the document."""
import re

from ..types import Failure, FactBook, Sentence
from ..words import refs, show
from . import lexicon as L
from .sentences import REF, TYPED

# What the app's checker says when a figure is wrong, not merely unknown to it
WRONG = {"place", "measure", "period", "target", "direction", "rank", "band", "contradicts"}


def untrue(f: Failure) -> bool:
    kind = f.check.removeprefix("second reader: ")
    if kind != f.check:
        return kind in WRONG or kind == "number" and ("This report shows" in f.why or "The closest is" in f.why)
    return f.untrue or f.check in ("one id", "partner")


def contradictions(s: Sentence, book: FactBook, lang="en", partner=False) -> list[Failure]:
    """Typed numbers that could not be tied to a figure, held against the figures the sentence is about."""
    names, had, have = set(refs(s.text, "name")), refs(s.rules_text or ""), set(refs(s.text))
    bare, out = REF.sub(" ", s.text), []
    places = {n for n in names if n in book.names and book.names[n].level in ("lga", "ward", "facility", "state")}
    cycles = {n for n in names if n in book.names and book.names[n].level == "cycle"}
    about = lambda f: f.measure in L.ABOUT and L.ABOUT[f.measure][lang].search(bare)
    was = [book.facts[i] for i in had if i in book.facts and i not in have and about(book.facts[i])]
    for m in TYPED.finditer(bare):
        if re.match(r"\s?(?:percentage )?point", bare[m.end():]):
            continue
        pc = bool(re.match(r"\s?%| per ?cent| pour cent", bare[m.end():]))
        plain = lambda t: re.sub(r"[\s\u202f\u00a0%]", "", t)
        same = lambda f: plain(show(f, book, lang)) == plain(m[0])
        if partner and any((f.hidden or not f.partner_safe) and f.value is not None and plain(show(f.model_copy(update={"hidden": None}), book, lang)) == plain(m[0]) and about(f) for f in book.facts.values()):
            out.append(Failure(check="partner", where=s.id, text=s.text, why=f"“{m[0]}” is a figure a partner may not have.", suggestion="Use the share of the target instead, or leave the number out.", untrue=True))
            continue
        # a share: every share of that kind for the place and time named. A count: only the one that stood here before
        near = [f for f in book.facts.values() if pc and f.unit == "percent" and f.source.get("op") != "const" and about(f) and (f.place in places if places else f.place in (None, book.root)) and (not cycles or f.cycle in cycles)]
        c = [f for f in [*was, *near] if f.value is not None and not f.hidden and (f.unit == "percent") == pc and f.unit in ("percent", "count")]
        if c and not any(same(f) for f in c):
            out.append(Failure(check="contradicts", where=s.id, text=s.text, why=f"The sentence says {m[0]}{'%' if pc else ''}, but {c[0].label[:1].lower() + c[0].label[1:]} is {show(c[0], book, lang)}.", untrue=True))
    return out


def judge(sents, failures, book, lang="en", partner=False):
    """(failures, ids nobody could confirm). For a person's sentence, a doubt becomes a remark and a mark."""
    mine, marked = {s.id: s for s in sents if s.by == "person"}, set()
    for f in failures:
        if f.where in mine and f.severity == "fail" and not untrue(f):
            f.severity = "warn"
            marked.add(f.where)
    for s in mine.values():
        if s.id in marked:
            failures += contradictions(s, book, lang, partner)
    # a stopped sentence shows why it was stopped, not every smaller doubt beside it
    stopped = {f.where for f in failures if f.severity == "fail"} & set(mine)
    failures = [f for f in failures if f.where not in stopped or f.severity == "fail"]
    return failures, sorted(marked - stopped)

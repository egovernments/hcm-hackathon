"""The whole check. Same checks for rules, a model and a person."""
import re

from ..types import CheckReport, Draft, FactBook, Failure, Finding, Sentence
from ..words import fill, refs, show
from .claims import second_reader
from .own import judge
from .patterns import reviewed
from .recompute import recheck
from .when import check_when
from . import sense
from .sentences import check_sentence, link


def sentences_of(d: Draft):
    yield d.title
    for b in d.blocks:
        if b.title:
            yield b.title
        yield from b.sentences
        for it in b.items:
            for v in it.values():
                if isinstance(v, dict) and "text" in v and "id" in v:
                    yield Sentence(**v)


def check(draft: Draft, book: FactBook, findings: list[Finding] = (), *, audience="internal", source=None, second=True) -> CheckReport:
    out, unsure, partner = [], [], audience == "partner"
    by = {f.id: f for f in findings}
    sents = [s for s in sentences_of(draft)]
    ids = set()
    for s in sents:
        if s.id in ids:
            out.append(Failure(check="one id", where=s.id, why="Two sentences share an id."))
        ids.add(s.id)
        if s.kind == "note" and s.by == "rules" and not refs(s.text):
            continue                      # fixed explanations that hold no data: written by hand in phrases.py, tested there
        about = None
        if s.finding in by:
            about = {book.facts[x].place for x in by[s.finding].facts if x in book.facts} | {book.names[book.facts[x].place].parent for x in by[s.finding].facts if x in book.facts and book.facts[x].place in book.names} | set(refs(" ".join(by[s.finding].slots.values()), "name"))
        out += check_sentence(s, book, draft.language, about=about, partner=partner)
        out += sense.sentence(s, book, draft.language)
    out += sense.document(draft, book, findings, sents)
    out += check_when(draft, sents, book)
    # 5: one figure, one value: the same thing under two ids must read the same
    seen = {}
    for f in book.facts.values():
        if "op" in f.source or f.value is None:
            continue
        k = (f.measure, f.place, f.cycle, f.day)
        if k in seen and show(seen[k], book) != show(f, book):
            out.append(Failure(check="5 one value", where=f.id, why=f"{f.label} is {show(seen[k], book)} in one place and {show(f, book)} in another."))
        seen.setdefault(k, f)
    # 12: tables are sound
    for t in book.tables.values():
        keys = [c.key for c in t.columns]
        if len(set(keys)) != len(keys):
            out.append(Failure(check="12 tables", where=t.id, why="The same column is in the table twice."))
        for r in t.rows:
            if set(r.cells) - set(keys):
                out.append(Failure(check="12 tables", where=t.id, why="A row has a number with no heading over it."))
    for b in draft.blocks:
        if b.table:
            n = len(b.table["columns"])
            if any(len(r["cells"]) != n for r in b.table["rows"]):
                out.append(Failure(check="12 tables", where=b.id, why="A row has more or fewer numbers than there are headings."))
            for r in b.table["rows"]:
                for c in r["cells"]:
                    f = book.facts.get(c.get("fact") or "")
                    if partner and f and not f.partner_safe:
                        out.append(Failure(check="partner", where=b.id, why=f"“{f.label}” is not for partners."))
    for p in book.problems:
        if p.blocks:
            out.append(Failure(check="data", where=",".join(p.facts), why=p.detail, suggestion="Someone must look at the data. The report can't be approved until this is explained."))
    f2, n = recheck(book, source)
    out += f2
    # nothing important may be left out in silence
    used = {s.finding for s in sents} | {b.finding for b in draft.blocks}
    for f in findings:
        if f.dropped and f.tone == "bad":
            out.append(Failure(check="left out", severity="warn", where=f.id, why=f"A person left out a serious finding: {f.rule}"))
        elif f.tone == "bad" and f.id not in used:
            out.append(Failure(check="left out", severity="warn", where=f.id, why=f"A serious finding is not in the text: {f.rule}"))
    ran = False
    if second and draft.language == "en":
        try:
            words = {s.id: fill(s.text, book) for s in sents if s.kind != "note" and all(r in book.facts for r in refs(s.text)) and all(r in book.names for r in refs(s.text, "name"))}
            f3, ran = second_reader(words, book)
            # Every issue stops. "Unchecked" stops too, unless the sentence is word for word a pattern from phrases.py
            # with only references filled in: those were reviewed by people and are tied by their references.
            text = {s.id: s.text for s in sents}
            for x in f3:
                if x.check.endswith("unchecked") and reviewed(text[x.where], draft.language):
                    unsure.append(x.where)
                else:
                    out.append(x)
            if not ran:
                out.append(Failure(check="second reader", why="The app's own checker (ui/app/src/claims/claims.ts) could not run, so the text was read once instead of twice."))
        except KeyError:
            pass
    out, marked = judge(sents, out, book, draft.language, partner)
    # "Confirmed" is said only of a sentence that uses the figures, that both readers tied to them, and that nothing was held against
    use = {s.id for s in sents if refs(s.text) or refs(s.text, "name")}
    sure = use - set(unsure) - set(marked) - {f.where for f in out} if ran else set()
    given = sum(f.source.get("op") != "const" for f in book.facts.values())
    return CheckReport(ok=not any(f.severity == "fail" for f in out), failures=out, not_checked=marked, to_read=[s.id for s in sents if s.id in (use - sure) | set(marked)], unsure=sorted(set(unsure)),
                       checked={"sentences": len(sents), "facts": len(book.facts), "asked_again": n, "all_again": int(source is not None and n == given), "second_reader": int(ran), "using": len(use), "confirmed": len(sure)})


def check_plain(text: str, book: FactBook, lang="en", *, audience="internal", kind="claim") -> tuple[CheckReport, str]:
    """Text typed by anyone, with the numbers written out. Each number is tied to a figure first, then every rule runs."""
    out, linked = [], []
    for i, part in enumerate(p for p in re.split(r"(?<=[.!?])\s+(?=[A-ZÀ-Ý])", text.strip()) if p):
        t, left = link(part, book, lang)
        linked.append(t)
        k = kind if refs(t) or left else ("claim" if kind == "claim" else kind)
        s = Sentence(id=f"text-{i + 1}", text=t, kind=k, by="person")
        out += check_sentence(s, book, lang, partner=audience == "partner") + sense.sentence(s, book, lang)
    ran = False
    if lang == "en":
        f, ran = second_reader({"text": text}, book)
        out += f
    return CheckReport(ok=not any(f.severity == "fail" for f in out), failures=out, checked={"sentences": len(linked), "second_reader": int(ran)}), " ".join(linked)

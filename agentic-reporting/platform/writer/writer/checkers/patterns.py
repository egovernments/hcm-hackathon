"""Is a sentence word for word one of the reviewed patterns in phrases.py? Asked of the text itself: who claims to have written it doesn't count."""
import re, string
from functools import lru_cache

from ..phrases import book_of, day_book, days_book

OWN = set()      # whole sentences of a report written by hand, with only references filled in, each compared with the data by a person or their agent
ANY = r"\{\{(?:fact|name):[A-Za-z0-9_.\-]+\}\}"


@lru_cache(4)
def patterns(lang):
    return [p for W in (book_of(lang), day_book(lang), days_book(lang)) for p in made(W, lang)]


def made(W, lang):
    words = {}
    for n in W["nouns"].values():
        for k, v in (("done_n", n["done"]), ("goal_n", n["goal"]), ("unit", n["unit"]), ("verb", n["verb"]), ("given", n["given"]), ("todo", n.get("todo", "")), ("zero", n["zero"])):
            words.setdefault(k, set()).add(v)
    words["of_goal"] = {(f"des {g}" if lang == "fr" else g) for g in words["goal_n"]} | {"de " + W["its_day"] if lang == "fr" else W["its_day"]}
    words |= {"its": {W["its"], W["its_day"]}, "their": {W["their"], W["its_day"]}, "Subj": {W["campaign"]}, "Subj2": {W["campaign"]}, "whole": {W["campaign"].lower(), W["everywhere"]}, "band": set(W["bands"]), "reason": set(W["reasons"].values())}
    words |= {k: set(v) for k, v in W["ones"].items()}
    fixed = [v for k, vs in W.items() if isinstance(vs, list) for v in vs] + list(W["titles"].values()) + list(W["because"].values()) + list(W["charts"].values()) + [v for a in W["actions"].values() for k, v in a.items() if "who" not in k]
    out = []
    for t in fixed:
        rx = ""
        for lit, slot, *_ in string.Formatter().parse(t):
            rx += re.escape(lit)
            if slot == "some":
                rx += rf"{ANY}(?:, {ANY})*(?: (?:and|et) {ANY})?"
            elif slot:
                if slot == "tail":
                    rx += rf"(?: (?:in|au) {ANY})?"
                    continue
                if slot == "in_place":
                    rx += rf"(?: in {ANY}| \({ANY}\))?"
                    continue
                rx += "(?:" + "|".join([ANY] * (slot in ("Subj", "Subj2", "whole") or slot not in words) + [re.escape(w) for w in sorted(words.get(slot, ()))]) + ")"
        out.append(re.compile(rx))
    return out


def reviewed(text, lang):
    return text in OWN or any(p.fullmatch(text) for p in patterns(lang))

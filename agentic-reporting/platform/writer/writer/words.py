"""How numbers, dates and names are printed. One place, so one figure looks the same everywhere."""
import re, unicodedata
from decimal import ROUND_HALF_UP, Decimal

from .data import DEFINITIONS
from .types import Fact, FactBook

NNBSP = "\u202f"
REF = re.compile(r"\{\{(fact|name):([A-Za-z0-9_.\-]+)\}\}")
CONTROL = re.compile("[\x00-\x08\x0b-\x1f\x7f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff\ud800-\udfff]")
MONTHS = {"en": "January February March April May June July August September October November December".split(),
          "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split()}
SILENT = {"en": "No records", "fr": "Aucune donnée"}
RESULTS = ("target_achievement", "net_coverage", "household_coverage", "people_coverage")
ACROSS = re.compile(r"dropoff_\d_to_\d|full_course_rate|children_lost_(after_\d|\d_to_\d)")       # compare cycles: 8535 leaves them empty when a cycle compared has no records
ACROSS_TARGET = re.compile(r"achievement_(cycle_\d|change)")                                         # the same, but also empty without a target
HIDDEN = {"en": {"under10": "fewer than 10", "few": "too few to show", "held": "not shown"},
          "fr": {"under10": "moins de 10", "few": "trop peu pour être montré", "held": "non montré"}}


def clean(s, limit=160):
    """Text from data made safe to print: one line, bounded, no control or direction marks, no reference syntax."""
    s = unicodedata.normalize("NFC", "" if s is None else str(s))
    s = CONTROL.sub("", re.sub(r"[\r\n\t]+", " ", s)).replace("{{", "{ {").replace("}}", "} }")
    s = re.sub(r"\s+", " ", s).strip()
    return s if len(s) <= limit else s[: limit - 1].rstrip() + "…"


def slug(s):
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_") or "x"


def rounded(v, places):
    return Decimal(repr(float(v))).quantize(Decimal(1).scaleb(-places), ROUND_HALF_UP)


def percent(share, form=DEFINITIONS["formats"]["percent"]):
    """0.8519 as 85.2, as everywhere: the pack's number of decimals, halves up, and a share under a limit never rounds up to it (69.96% is 69.9)."""
    v, step = Decimal(f"{share:.12f}") * 100, Decimal(1).scaleb(-form["decimals"])
    r = v.quantize(step, ROUND_HALF_UP)
    for limit in form["limits"]:
        line = Decimal(str(limit)) * 100
        if v < line <= r:
            r = (line - step).quantize(step)
    return r


def shown_number(f: Fact, book: FactBook):
    """The rounded number exactly as printed, so differences agree with what a reader can work out."""
    if f.unit == "percent":
        return rounded(f.value * 100, 0) if f.source.get("op") == "const" else percent(f.value)
    if f.unit == "points":
        if len(f.source["args"]) == 1:
            return abs(100 - shown_number(book.facts[f.source["args"][0]], book))
        a, b = (book.facts[x] for x in f.source["args"])
        return abs(shown_number(a, book) - shown_number(b, book))
    return rounded(f.value, 0)


def group(d: Decimal, lang):
    s = f"{d:,}"
    if lang == "fr":
        s = s.replace(",", NNBSP).replace(".", ",")
    return s


def silent(f: Fact, book: FactBook):
    """A result that is empty because its place has no visit records. Empty for another reason, such as no target, stays a dash."""
    if f.value is None and f.place and f.level in ("lga", "ward", "facility") and book.chosen is None:
        if ACROSS.fullmatch(f.measure):
            return True
        if ACROSS_TARGET.fullmatch(f.measure):
            t = book.facts.get("target" + f.id[len(f.measure):])
            return bool(t and t.value)
    r = book.facts.get("records" + f.id[len(f.measure):]) if f.measure in RESULTS and f.value is None and f.place else None
    return r is not None and not r.hidden and not r.value and not r.records


def show(f: Fact, book: FactBook, lang="en"):
    if f.hidden:
        return HIDDEN[lang][f.hidden]
    if f.value is None:
        return SILENT[lang] if silent(f, book) else "–"
    n = shown_number(f, book)
    if f.unit == "percent":
        return group(n, lang) + (NNBSP + "%" if lang == "fr" else "%")
    return group(n, lang)


def fill(text, book: FactBook, lang="en"):
    """References become words. The only place a number enters a sentence."""
    def one(m):
        kind, key = m[1], m[2]
        if kind == "name":
            n = book.names[key]
            return day_words(n.text, lang, year=False) if n.level == "cycle_day" else n.text
        return show(book.facts[key], book, lang)
    return REF.sub(one, text)


def refs(text, kind="fact"):
    return [m[2] for m in REF.finditer(text) if m[1] == kind]


def day_words(iso, lang="en", year=True):
    y, m, d = (int(x) for x in str(iso)[:10].split("-"))
    first = "1er" if lang == "fr" and d == 1 else str(d)
    return f"{first} {MONTHS[lang][m - 1]}" + (f" {y}" if year else "")


def period_words(period, lang="en"):
    if len(period) < 2:
        return ""
    a, b = period
    if a[:10] == b[:10]:
        return day_words(a, lang)
    if lang == "fr":
        return f"du {day_words(a, lang, a[:4] != b[:4])} au {day_words(b, lang)}"
    return f"{day_words(a, lang, a[:4] != b[:4])} to {day_words(b, lang)}"

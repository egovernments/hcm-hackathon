"""Numbers, dates and words as people read them. Every format uses these, so files agree."""
import math, re, unicodedata
import threading
from datetime import datetime, timezone, timedelta
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

LONG = "January February March April May June July August September October November December".split()
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
BAD_XML = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")
BIDI = re.compile("[\u202a-\u202e\u2066-\u2069]")


def clean(s, limit=20000):
    """User text made safe to put in any file: no control or direction-override characters, bounded."""
    s = "" if s is None else unicodedata.normalize("NFC", str(s))
    return BIDI.sub("", BAD_XML.sub("", s.replace("\r\n", "\n").replace("\r", "\n")))[:limit]


def one_line(s, limit=200):
    return re.sub(r"\s+", " ", clean(s, limit * 4)).strip()[:limit]


def parse_time(s):
    d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)


_zone = threading.local()


def use_zone(name):
    """Clock times in this file are in the campaign's time zone."""
    _zone.now = name


def zone():
    return getattr(_zone, "now", None)


def local(d):
    """A moment in the campaign's time zone. A time without a zone is left as it came."""
    return d.astimezone(ZoneInfo(zone() or "UTC")) if d.tzinfo else d


def clock(d):
    return f"{d.hour % 12 or 12}:{d:%M} {'am' if d.hour < 12 else 'pm'}"


def when(d):
    a = local(d)
    return f"{a.day} {LONG[a.month-1]} {a.year}, {clock(a)}" + ("" if zone() or not d.tzinfo else " UTC")


def span(a, b):
    """Both ends counted: 3 to 5 July 2026."""
    if a == b:
        return f"{a.day} {LONG[a.month-1]} {a.year}"
    return f"{a.day}{'' if (a.month, a.year) == (b.month, b.year) else ' ' + LONG[a.month-1]}{'' if a.year == b.year else ' ' + str(a.year)} to {b.day} {LONG[b.month-1]} {b.year}"


def rich(text):
    """The marks people type in text parts: ** for bold, lines starting "- " for a list. Gives [(is a list item, [(words, bold)])]."""
    out, open_ = [], False
    for line in str(text or "").split("\n"):
        s = line.strip()
        if not s:
            open_ = False
            continue
        m = re.match(r"(?:[-*•]|\d{1,2}[.)])\s+(?=\S)", s)
        item = bool(m) and not m[0][0].isdigit()
        head = re.match(r"#{1,6}\s+(?=\S)", s)
        s = s[m.end():] if item else s[head.end():] if head else s
        bits = [(b.replace("**", ""), i % 2 == 1 or bool(head)) for i, b in enumerate(re.split(r"\*\*(?=\S)(.+?)(?<=\S)\*\*", s))]
        bits = [b for b in bits if b[0]]
        if open_ and not (item or head or m):
            out[-1][1].append((" ", False)); out[-1][1].extend(bits)
        elif bits:
            out.append((item, bits))
        open_ = not head
    return out


def plain(text):
    """The same text with no marks, for places that can't show bold."""
    return "\n".join(("• " if item else "") + "".join(t for t, _ in bits) for item, bits in rich(text))


def upto(d):
    """The last moment the data covers, as people say it: midnight belongs to the day before."""
    if d.hour == d.minute == d.second == 0:
        d -= timedelta(seconds=1)
        return f"Data up to {d.day} {LONG[d.month-1]} {d.year}"
    return "Data up to " + when(d)


def at(v, grain="day"):
    """A point on a time axis inside a sentence. A week is named by its first day, and says so."""
    s = bucket(v, grain)
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return s
    if grain == "week":
        return f"in the week of {d.day} {LONG[d.month-1]}"
    if grain == "day":
        return f"on {d.day} {LONG[d.month-1]}"
    return f"{'at' if grain == 'hour' else 'in'} {s}"


def day(d):
    return f"{d.day} {MONTHS[d.month-1]} {d.year}"


def bucket(v, grain="day", short=False):
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return str(v)
    if grain == "hour":
        d = local(d)
        return f"{d.day} {MONTHS[d.month-1]}, {clock(d)}"
    if grain == "month":
        return f"{MONTHS[d.month-1]} {d.year}"
    if grain == "quarter":
        return f"Q{(d.month-1)//3+1} {d.year}"
    if grain == "year":
        return str(d.year)
    s = f"{d.day} {MONTHS[d.month-1]}"
    return s if short else f"{s} {d.year}"


# The same names as in the app (ui/app/src/frame/words.mjs), for codes that are one word.
CODES = {"FEVER": "Fever", "SICK": "Sick child", "MALNOURISHED": "Malnourished", "VOMITING": "Vomiting", "DIARRHOEA": "Diarrhoea", "DROWSINESS": "Drowsiness"}


def label_value(v):
    """ADMINISTRATION_SUCCESS reads as "Administration success"; codes such as NG_ST_LGA1 stay as they are."""
    if v is None or v in ("", "(none)"):
        return "(not recorded)"
    s = CODES.get(str(v), str(v))
    if re.fullmatch(r"[A-Z]{3,}(_[A-Z]{2,})+", s):
        return s.replace("_", " ").capitalize()
    return s


def status_word(v):
    """Status words as the app writes them, whether the data or this service worked them out: Low, No target."""
    s = label_value(v)
    return s.capitalize() if s.upper() in ("LOW", "MODERATE", "HIGH", "NO TARGET", "LOW ACTIVITY", "NOT REPORTED", "NO RECORDS", "NOT SHOWN") else s


def status_cell(v):
    """In a status column. A place that sent no records has no status: its share says so."""
    return "–" if v == "NO RECORDS" else status_word(v)


def verdict(p):
    """The parts of a place in the summary: its share, its status when it has one, and what is still to do."""
    return [x for x in (p["value"], "" if p["status"] == "NO RECORDS" else status_word(p["status"]), p["text"]) if x]


LIMITS = (70, 95, 100)  # formats.percent in app/catalogue/definitions.json


def tenths(v, limits=True):
    """A share as the percentage people read: one decimal, halves up. One that is under a limit never rounds up to it: 94.96% is 94.9%.
    A difference between two shares has no limits."""
    exact = Decimal(f"{v:.12f}") * 100
    p = exact.quantize(Decimal("0.1"), ROUND_HALF_UP) + 0  # + 0: no "-0.0"
    return next((Decimal(x) - Decimal("0.1") for x in LIMITS if limits and exact < x <= p), p)


def held(v, col):
    """The value for a cell or chart that a program rounds by itself: the exact one, unless that would show a limit the share is still under."""
    if col.get("format") != "percent" or col.get("key") == "change" or isinstance(v, bool) or not isinstance(v, (int, float)):
        return v
    p = tenths(v)
    return v if p == tenths(v, False) else float(p / 100)


def number(v, kind="number", signed=False):
    if v is None or v == "":
        return "–"
    if isinstance(v, str):
        return v
    sign = "+" if signed and v > 0 else ""
    if kind == "percent":
        return f"{sign}{tenths(v, not signed):,}%"
    if kind == "duration":
        return f"{sign}{v:,.1f}"
    if float(v).is_integer():
        return f"{sign}{int(v):,}"
    if abs(v) >= 100:
        return f"{sign}{v:,.0f}"
    return f"{sign}{v:,.1f}" if abs(v) >= 10 else f"{sign}{v:,.2f}"


def printed(v, kind="number", signed=False):
    """The number that `number` prints, as a number: 0.8353607 is printed 83.5%, so 0.835."""
    if not isinstance(v, float) or not math.isfinite(v):
        return v
    if kind == "percent":
        return float(tenths(v, not signed) / 100)
    if kind == "geo":
        return round(v, 2)  # about 1 km
    return v if v.is_integer() else float(number(v, kind).replace(",", ""))


def cell(v, col, short=False):
    k = col["kind"]
    if k == "time":
        return bucket(v, col.get("grain", "day"), short)
    if k == "dim":
        return status_cell(v) if col.get("status") else label_value(v)
    return number(v, col.get("format", "number"), col["key"] == "change")


def scale_format(d):
    """How Word, PowerPoint and Excel write the marks of a chart's scale. They pick the steps themselves, so a scale up to 5% needs a decimal: with
    “0%” its marks read 0%, 1%, 1%, 2%."""
    if d["format"] != "percent":
        return "#,##0"
    top = 1 if d["coverage"] else max((abs(v) for _, vs in d["series"] for v in vs if isinstance(v, (int, float))), default=1)
    return "0.00%" if top <= .01 else "0.0%" if top <= .1 else "0%"


def resolve_time(t, now):
    """A time range as (from, to) for words and for Superset. None when it can't be said exactly."""
    if not isinstance(t, dict):
        return None
    if "from" in t:
        return parse_time(t["from"]), parse_time(t["to"])
    if "last" in t:
        m = re.fullmatch(r"(\d{1,4})([hdwmy])", str(t["last"]))
        if m:
            n = int(m[1])
            return now - timedelta(hours=n * {"h": 1, "d": 24, "w": 168, "m": 720, "y": 8760}[m[2]]), now
    if "period" in t:
        p, off, cnt = t["period"], int(t.get("offset", 0)), int(t.get("count", 1))
        base = now.replace(hour=0, minute=0, second=0, microsecond=0)
        if p in ("day", "week"):
            step = 1 if p == "day" else 7
            if p == "week":
                base -= timedelta(days=base.weekday())
            end = base + timedelta(days=step * (off + 1))
            return end - timedelta(days=step * cnt), min(end, now)
        months = {"month": 1, "quarter": 3, "year": 12}.get(p)
        if months:
            i = (base.year * 12 + base.month - 1) // months * months + months * (off + 1)
            at = lambda k: base.replace(year=k // 12, month=k % 12 + 1, day=1)
            return at(i - months * cnt), min(at(i), now)
    return None


def time_words(t, now):
    r = resolve_time(t, now)
    if not r:
        return "all dates"
    a, b = r
    # A range ending at midnight ends on the day before.
    last = b - timedelta(seconds=1)
    if (b - a) < timedelta(days=1):
        return f"{when(a)} to {when(b)}"
    return day(a) if a.date() == last.date() else f"{day(a)} to {day(last)}"

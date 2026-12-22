"""Charts and maps drawn as vectors on a reportlab canvas. The same drawing, rasterised, serves Word, Excel and the phone image."""
import gzip, io, json, math, threading
from functools import lru_cache

from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

from . import policy
from .fmt import label_value, number, status_word
from .model import chart_data, chartable, low, tone

NAVY, BLUE, PALE, INK, MUTED, GRID, AXIS = "#0B4B66", "#0B4B66", "#FAFAFA", "#363636", "#505A5F", "#DDE2E5", "#B9C1C9"
# The "digit" theme of ui/shared/tokens.json, so files and the app look alike. A test compares the two.
SERIES = ["#048BD0", "#B88A00", "#A83A78", "#6F8F1A", "#8E29BF", "#0B9A8A"]
TONE = {"bad": ("#7D0F30", "#FBE6EC"), "warn": ("#5C4700", "#FFF8D6"), "good": ("#0B4A7C", "#DFEEFA"), "none": ("#414A50", "#FFFFFF"), "few": ("#55307E", "#F0E8F9"), "silent": ("#FFFFFF", "#3A444B")}
TONE_FILL = {"bad": "#8F1238", "warn": "#AD8A00", "good": "#12639F", "none": "#66717A", "few": "#7A4BB0", "silent": "#3A444B"}
# Tone as a letter colour on white, where the status has a dark ground of its own.
ON_WHITE = {**{k: v[0] for k, v in TONE.items()}, "silent": "#3A444B"}


def fonts():
    if "NS" in pdfmetrics.getRegisteredFontNames():
        return
    d = policy.ROOT / "fonts"
    for n, f in (("NS", "Roboto-Regular"), ("NSB", "Roboto-Bold"), ("NSI", "Roboto-Italic"), ("DV", "DejaVuSans"), ("DVB", "DejaVuSans-Bold")):
        pdfmetrics.registerFont(TTFont(n, str(d / f"{f}.ttf")))
    pdfmetrics.registerFontFamily("NS", normal="NS", bold="NSB", italic="NSI", boldItalic="NSB")


def runs(s, font):
    """Splits text where the main font has no letter for it, so no box is printed for one the second font has."""
    alt = "DVB" if font == "NSB" else "DV"
    main, other = pdfmetrics.getFont(font).face.charToGlyph, pdfmetrics.getFont(alt).face.charToGlyph
    out = []
    for ch in s:
        f = font if ord(ch) in main or ord(ch) not in other else alt
        if out and out[-1][0] == f:
            out[-1][1] += ch
        else:
            out.append([f, ch])
    return out


def width(s, font, size):
    return sum(pdfmetrics.stringWidth(t, f, size) for f, t in runs(s, font))


def text(c, x, y, s, size=8, font="NS", color=INK, align="left"):
    s = str(s)
    c.setFillColor(HexColor(color))
    if align != "left":
        w = width(s, font, size)
        x -= w if align == "right" else w / 2
    for f, t in runs(s, font):
        c.setFont(f, size)
        c.drawString(x, y, t)
        x += pdfmetrics.stringWidth(t, f, size)


def fit(s, font, size, w):
    s = str(s)
    if width(s, font, size) <= w:
        return s
    while s and width(s + "…", font, size) > w:
        s = s[:-1]
    return s.rstrip() + "…"


def nice(lo, hi, n=4):
    """Round axis steps."""
    if hi <= lo:
        hi = lo + 1
    raw = (hi - lo) / n
    p = 10 ** math.floor(math.log10(raw))
    step = next(m * p for m in (1, 2, 2.5, 5, 10) if m * p >= raw * 0.999)
    a = math.floor(lo / step) * step
    out = [a]
    while out[-1] < hi - step * 1e-6:
        out.append(out[-1] + step)
    return out


def tick(v, f):
    if f == "percent":
        return f"{v*100:.0f}%" if abs(v * 100 - round(v * 100)) < 1e-6 else f"{v*100:.1f}%"
    return number(round(v, 6), "number") if v != 0 else "0"


def status_tone(v):
    """The colours of a status cell. A place with no records has no status, so its cell stays plain."""
    return "none" if v == "NO RECORDS" else tone(v) or "none"


def bar_fill(d, i):
    """A coverage bar in the colour of its place's status."""
    return TONE_FILL["few"] if d["few"][i] else band_fill(d["series"][0][1][i])


def band_fill(v):
    b = policy.bands()
    return TONE_FILL["none" if v is None else "bad" if v < b["low_below"] else "good" if v >= b["high_from"] else "warn"]


def legend(c, x, y, w, names):
    """One row, or more when they don't fit. Returns the height used."""
    cx, rows = x, 1
    for i, n in enumerate(names):
        n = fit(n, "NS", 8, w / 2)
        need = 12 + width(n, "NS", 8) + 14
        if cx + need > x + w and cx > x:
            cx, rows = x, rows + 1
        yy = y - rows * 12
        c.setFillColor(HexColor(SERIES[i]))
        c.roundRect(cx, yy, 8, 8, 1.5, stroke=0, fill=1)
        text(c, cx + 12, yy + 0.8, n, 8, color=MUTED)
        cx += need
    return rows * 12 + 6


def height(sec, w):
    k = chartable(sec)
    if k == "map":
        return min(330, w * 0.66)
    if k in ("line", "columns"):
        return 190
    if k == "bar":
        d = chart_data(sec)
        return 26 + len(d["cats"]) * (17 if len(d["cats"]) > 6 else 21) + (18 if len(d["series"]) > 1 else 0)
    return 0


def draw(c, x, y, w, h, sec):
    """Draws the section's chart with its bottom-left corner at x, y."""
    fonts()
    k = chartable(sec)
    if k == "map":
        return draw_map(c, x, y, w, h, sec)
    d = chart_data(sec)
    if k == "bar":
        return draw_bars(c, x, y, w, h, d)
    return draw_time(c, x, y, w, h, d, k)


def draw_bars(c, x, y, w, h, d):
    top = y + h
    multi = len(d["series"]) > 1
    if multi:
        top -= legend(c, x, top, w, [s[0] for s in d["series"]])
    n = len(d["cats"])
    lw = min(w * 0.36, max(width(t, "NS", 8) for t in d["cats"]) + 10)
    stack = multi and d["format"] != "percent" and all((v or 0) >= 0 for _, vs in d["series"] for v in vs)
    sums = [sum((vs[i] or 0) for _, vs in d["series"]) if stack or not multi else max((vs[i] or 0) for _, vs in d["series"]) for i in range(n)]
    lo = min(0, *(v or 0 for _, vs in d["series"] for v in vs), 0)
    ticks = nice(lo, max(max(sums), 0) or 1)
    if d["coverage"] and not multi and ticks[-1] < 1:
        ticks = nice(0, 1)
    gx, gw = x + lw, w - lw - 46
    X = lambda v: gx + (v - ticks[0]) / (ticks[-1] - ticks[0]) * gw
    base = y + 14
    for t in ticks:
        c.setStrokeColor(HexColor(GRID if t else AXIS)); c.setLineWidth(0.5)
        c.line(X(t), base, X(t), top)
        text(c, X(t), y + 3, tick(t, d["format"]), 7, color=MUTED, align="center")
    if d["coverage"] and not multi:
        thresholds(c, lambda v: X(v), base, top, vertical=True)
    step = (top - base) / n
    bh = min(13, step * 0.68)
    for i, cat in enumerate(d["cats"]):
        cy = top - step * (i + 0.5)
        text(c, gx - 6, cy - 2.8, fit(cat, "NS", 8, lw - 8), 8, align="right")
        if stack:
            at = 0
            for si, (_, vs) in enumerate(d["series"]):
                v = vs[i] or 0
                if v:
                    a, b = X(at), X(at + v)
                    c.setFillColor(HexColor(SERIES[si])); c.rect(a + (0.6 if at else 0), cy - bh / 2, max(0.4, b - a - (0.6 if at else 0)), bh, stroke=0, fill=1)
                    at += v
            held = [ws[i] for ws in d["words"] if ws[i]]
            text(c, X(at) + 4, cy - 2.8, held[0] if held and not at else "some not shown" if held else number(sums[i], d["format"]), 7 if held else 8, "NSI" if held else "NSB", MUTED if held else INK)
            continue
        m = len(d["series"])
        for si, (_, vs) in enumerate(d["series"]):
            v = vs[i]
            sh = bh / m
            yy = cy + bh / 2 - sh * (si + 1)
            if v is None:
                text(c, X(0) + 4, yy + sh / 2 - 2.8, d["words"][si][i] or "no figure", 7, "NSI", MUTED)
                continue
            a, b = sorted((X(0), X(v)))
            c.setFillColor(HexColor(bar_fill(d, i) if d["coverage"] and not multi else SERIES[si]))
            c.rect(a, yy, max(0.6, b - a), sh * (0.9 if multi else 1), stroke=0, fill=1)
            s = number(v, d["format"]) + (", low activity" if d["few"][i] and not multi else "")
            if d["coverage"]:  # keeps the figure readable where a status line crosses it
                c.setFillColor(HexColor("#FFFFFF")); c.rect(b + 2, yy + sh / 2 - 4.5, width(s, "NSB", 8) + 4, 9, stroke=0, fill=1)
            text(c, b + 4, yy + sh / 2 - 2.8, s, 8 if m < 3 else 6, "NSB")


def thresholds(c, at, a, b, vertical):
    bands = policy.bands()
    for v, name, col in ((bands["low_below"], "Low below", TONE_FILL["warn"]), (bands["high_from"], "High from", TONE_FILL["good"])):
        c.setStrokeColor(HexColor(col)); c.setLineWidth(0.9); c.setDash(3, 2)
        p = at(v)
        if vertical:
            c.line(p, a, p, b)
        else:
            c.line(a, p, b, p)
            text(c, b + 4, p - 2.5, f"{name} {v:.0%}", 7, color=TONE["warn" if col == TONE_FILL["warn"] else "good"][0])
        c.setDash()


def draw_time(c, x, y, w, h, d, kind):
    top = y + h - 4
    multi = len(d["series"]) > 1
    if multi:
        top -= legend(c, x, top + 2, w, [s[0] for s in d["series"]])
    top -= 6
    vals = [v for _, vs in d["series"] for v in vs if v is not None] or [0]
    ticks = nice(min(0, min(vals)), max(vals) or 1)
    if d["coverage"]:
        ticks = nice(0, max(1, max(vals)))
    lw = max(width(tick(t, d["format"]), "NS", 7) for t in ticks) + 6
    gx, gw, base = x + lw, w - lw - (62 if d["coverage"] else 4 if kind == "columns" else 34), y + 16
    Y = lambda v: base + (v - ticks[0]) / (ticks[-1] - ticks[0]) * (top - base)
    for t in ticks:
        c.setStrokeColor(HexColor(GRID if t else AXIS)); c.setLineWidth(0.5)
        c.line(gx, Y(t), gx + gw, Y(t))
        text(c, gx - 5, Y(t) - 2.5, tick(t, d["format"]), 7, color=MUTED, align="right")
    n = len(d["cats"])
    slot = gw / n if kind == "columns" else gw / max(1, n - 1)
    X = (lambda i: gx + slot * (i + 0.5)) if kind == "columns" else (lambda i: gx + (slot * i if n > 1 else gw / 2))
    lab = max(width(t, "NS", 7) for t in d["cats"]) + 8
    every = max(1, math.ceil(lab / slot)) if slot else 1
    for i in range(0, n, every):
        # The last label must not run into the one before it.
        text(c, X(i), y + 4, d["cats"][i], 7, color=MUTED, align="center")
    if kind == "columns":
        bw = min(34, slot * 0.7)
        vs = d["series"][0][1]
        for i, v in enumerate(vs):
            if v is None:
                if d["words"][0][i]:
                    text(c, X(i), Y(0) + 3, fit(d["words"][0][i], "NSI", 6, slot), 6, "NSI", MUTED, align="center")
                continue
            c.setFillColor(HexColor(band_fill(v) if d["coverage"] else SERIES[0]))
            a, b = sorted((Y(0), Y(v)))
            c.rect(X(i) - bw / 2, a, bw, max(0.6, b - a), stroke=0, fill=1)
            s = number(v, d["format"])
            if width(s, "NSB", 7) < slot + 1:
                text(c, X(i), b + 3, s, 7, "NSB", align="center")
    else:
        for si, (name, vs) in enumerate(d["series"]):
            c.setStrokeColor(HexColor(SERIES[si])); c.setLineWidth(1.6); c.setLineJoin(1); c.setLineCap(1)
            p, pen = c.beginPath(), False
            for i, v in enumerate(vs):
                if v is None:
                    pen = False
                    continue
                (p.lineTo if pen else p.moveTo)(X(i), Y(v)); pen = True
            c.drawPath(p, stroke=1, fill=0)
            last = max((i for i, v in enumerate(vs) if v is not None), default=None)
            if last is None:
                continue
            marks = range(n) if n <= 14 and not multi else [last]
            for i in marks:
                if vs[i] is None:
                    continue
                c.setFillColor(HexColor("#FFFFFF")); c.circle(X(i), Y(vs[i]), 3, stroke=0, fill=1)
                c.setFillColor(HexColor(SERIES[si])); c.circle(X(i), Y(vs[i]), 2.1, stroke=0, fill=1)
            if not multi:
                text(c, X(last) + 5, Y(vs[last]) - 2.8, number(vs[last], d["format"]), 8, "NSB")
                hi = max((i for i, v in enumerate(vs) if v is not None), key=lambda i: vs[i])
                if hi != last and abs(X(hi) - X(last)) > 30:
                    text(c, X(hi), Y(vs[hi]) + 5, number(vs[hi], d["format"]), 8, "NSB", align="center")
    if d["coverage"]:
        thresholds(c, Y, gx, gx + gw, vertical=False)


@lru_cache(1)
def outlines():
    try:
        return json.loads(gzip.open(policy.ROOT / "geo/africa.json.gz", "rt").read())
    except Exception:
        return {"countries": [], "admin1": []}


SIGNS = ("low", "half", "bar", "mixed", "dot", "square")
STEPS = ["#9CC4D4", "#5B9BB3", "#1F6F8F", "#0B4B66"]  # one hue, light to dark


def pin_marks(sec):
    """(kind of mark for a row, legend entries). A mark is a colour and a sign, so it reads without colour too."""
    cols, rows, q = sec["columns"], sec["rows"], sec["query"]
    ks = [c["key"] for c in cols]
    pin = sec.get("pin")
    if sec.get("squares"):
        n = [r[2] for r in rows]
        return (lambda r: (SERIES[0], "square")), [(f"{min(n):,} to {max(n):,} positions: a bigger circle holds more", SERIES[0], "square")] if n else []
    ti = pin["tone"] if pin else (ks.index(q["color"]) if q.get("label") and q.get("color") in ks[1:] else None)
    if ti is not None:
        count = {}
        for r in rows:
            count[r[ti]] = count.get(r[ti], 0) + 1
        real = [k for k in count if k is not None]
        if all(tone(k) for k in real):
            sign = {"bad": "low", "warn": "half", "good": "dot", "none": "bar", "few": "bar", "silent": "bar"}
            mark = {k: (TONE_FILL[tone(k) or "none"], "low" if str(k).upper() == "LOW" else "bar" if str(k).upper() in ("LOW ACTIVITY", "NO TARGET", "NOT REPORTED", "NO RECORDS", "NOT SHOWN") else "mixed" if str(k).upper().startswith("DIFFERENT") else sign[tone(k) or "none"]) for k in count}
            words = [w for w in (sec.get("band") or {}).get("words", []) if w in count] or list(count)
            order = sorted(count, key=lambda k: words.index(k) if k in words else 99)
            return (lambda r: mark[r[ti]]), [(f"{status_word(k)} ({count[k]})" if tone(k) != "none" or not str(k).upper().startswith("DIFF") else f"{label_value(k)} ({count[k]})", *mark[k]) for k in order]
        order = sorted(count, key=lambda k: (-count[k], str(k)))
        mark = {k: (SERIES[i], str(i + 1)) if i < 6 else ("#7B858C", "dot") for i, k in enumerate(order)}
        return (lambda r: mark[r[ti]]), [(f"{label_value(k)} ({count[k]})", *mark[k]) for k in order[:6]] + ([(f"{len(order) - 6} others", "#7B858C", "dot")] if len(order) > 6 else [])
    if pin:
        vi = pin["value"]
        vs = [r[vi] for r in rows if isinstance(r[vi], (int, float))]
        lo, hi = (min(vs), max(vs)) if vs else (0, 0)
        f = cols[vi].get("format", "number")
        part = lambda v: min(3, int((v - lo) / ((hi - lo) or 1) * 4))
        used = sorted({part(v) for v in vs})
        leg = [(f"{number(min(v for v in vs if part(v) == i), f)} to {number(max(v for v in vs if part(v) == i), f)}", STEPS[i], str(i + 1)) for i in used]
        none = [w for w in dict.fromkeys(r[vi] if isinstance(r[vi], str) else "No figure" for r in rows if not isinstance(r[vi], (int, float)))]
        leg += [(w, "#7B858C", "bar") for w in none]
        return (lambda r: (STEPS[part(r[vi])], str(part(r[vi]) + 1)) if isinstance(r[vi], (int, float)) else ("#7B858C", "bar")), leg
    return (lambda r: (SERIES[0], "dot")), []


def sign(c, x, y, r, what):
    """The white sign in a pin's head: the same ones Studio uses."""
    c.setFillColor(HexColor("#FFFFFF")); c.setStrokeColor(HexColor("#FFFFFF"))
    if what == "square":
        return
    if what == "low":
        p = c.beginPath(); p.moveTo(x - r * .6, y + r * .4); p.lineTo(x + r * .6, y + r * .4); p.lineTo(x, y - r * .55); p.close(); c.drawPath(p, stroke=0, fill=1)
    elif what == "half":
        c.setLineWidth(r * .22); c.circle(x, y, r * .5, stroke=1, fill=0); c.wedge(x - r * .5, y - r * .5, x + r * .5, y + r * .5, -90, 180, stroke=0, fill=1)
    elif what == "bar":
        c.rect(x - r * .55, y - r * .16, r * 1.1, r * .32, stroke=0, fill=1)
    elif what == "mixed":
        for dx in (-.42, 0, .42):
            c.circle(x + dx * r, y, r * .15, stroke=0, fill=1)
    elif what == "dot":
        c.circle(x, y, r * .42, stroke=0, fill=1)
    else:
        text(c, x, y - r * .48, what, r * 1.35, "NSB", "#FFFFFF" if what in "34" else INK, align="center")


def draw_map(c, x, y, w, h, sec):
    keys = [k["key"] for k in sec["columns"]]
    la, lo = keys.index("lat"), keys.index("lon")
    pts = [r for r in sec["rows"] if isinstance(r[la], (int, float)) and isinstance(r[lo], (int, float)) and abs(r[la]) <= 85 and abs(r[lo]) <= 180]
    mark, names = pin_marks(sec)
    named = sec["columns"][0]["kind"] == "dim"
    leg = 0
    cx, rowsn = x, 1
    for n, col, what in names:
        n = fit(n, "NS", 8, w / 3)
        need = width(n, "NS", 8) + 26
        if cx + need > x + w and cx > x:
            cx, rowsn = x, rowsn + 1
        yy = y + h - rowsn * 12
        c.setFillColor(HexColor(col)); c.circle(cx + 4, yy + 3.5, 4.4, stroke=0, fill=1); sign(c, cx + 4, yy + 3.5, 4.4, what)
        text(c, cx + 12, yy + 0.8, n, 8, color=MUTED)
        cx += need
    if names:
        leg = rowsn * 12 + 5
    mh, my = h - leg - 14, y + 14
    lats, lons = [r[la] for r in pts] or [0], [r[lo] for r in pts] or [0]
    mid = (min(lats) + max(lats)) / 2
    k = math.cos(math.radians(mid))
    span_x, span_y = max((max(lons) - min(lons)) * k, 0.08) * 1.12, max(max(lats) - min(lats), 0.05) * 1.12
    head = 24 if len(pts) <= 150 else 0  # a pin stands above its place
    s = min((w - 20) / span_x, (mh - head) / span_y)
    cx0, cy0 = (min(lons) + max(lons)) / 2, mid
    X = lambda v: x + w / 2 + (v - cx0) * k * s
    Y = lambda v: my + (mh - head) / 2 + (v - cy0) * s
    c.saveState()
    p = c.beginPath(); p.roundRect(x, my, w, mh, 4); c.clipPath(p, stroke=0, fill=0)
    few = len(pts) <= 150
    R = 4.6 if len(pts) > 60 else 5.6
    order = sorted(pts, key=lambda r: -r[2] if sec.get("squares") else -r[la])

    def ink():
        c.setFillColor(HexColor("#DCE9F2")); c.rect(x, my, w, mh, stroke=0, fill=1)
        hw, hh = w / 2 / (k * s), mh / 2 / s
        def shapes(group, fill, line, lwid):
            for f in outlines()[group]:
                for ring in f["r"]:
                    if max(a for a, _ in ring) < cx0 - hw or min(a for a, _ in ring) > cx0 + hw or max(b for _, b in ring) < cy0 - hh or min(b for _, b in ring) > cy0 + hh:
                        continue
                    p = c.beginPath(); p.moveTo(X(ring[0][0]), Y(ring[0][1]))
                    for a, b in ring[1:]:
                        p.lineTo(X(a), Y(b))
                    p.close()
                    if fill:
                        c.setFillColor(HexColor(fill))
                    c.setStrokeColor(HexColor(line)); c.setLineWidth(lwid); c.setLineJoin(1)
                    c.drawPath(p, stroke=1, fill=1 if fill else 0)
        shapes("countries", "#F6F4EE", "#8E99A4", 0.8)
        shapes("admin1", None, "#CFD3D3", 0.4)
        shapes("countries", None, "#8E99A4", 0.8)
        c.setStrokeColor(HexColor("#FFFFFF"))
        for r in order:
            col, _ = mark(r)
            px, py = X(r[lo]), Y(r[la])
            c.setFillColor(HexColor(col))
            if sec.get("squares"):
                c.setStrokeColor(HexColor("#FFFFFF")); c.setLineWidth(0.4); c.circle(px, py, 1.2 + 3.8 * math.sqrt(r[2] / max(o[2] for o in pts)), stroke=1, fill=1)
            elif few:
                p = c.beginPath(); p.moveTo(px, py); p.curveTo(px - 1.2, py + 4.5, px - R, py + R * 1.4, px - R, py + R * 2.2)
                p.arcTo(px - R, py + R * 1.2, px + R, py + R * 3.2, 180, -180); p.curveTo(px + R, py + R * 1.4, px + 1.2, py + 4.5, px, py); p.close()
                c.setStrokeColor(HexColor("#FFFFFF")); c.setLineWidth(0.6); c.drawPath(p, stroke=1, fill=1)
                if mark(r)[1] in SIGNS:
                    sign(c, px, py + R * 2.2, R, mark(r)[1])
            else:
                c.setStrokeColor(HexColor("#FFFFFF")); c.setLineWidth(0.2); c.circle(px, py, 1.7 if len(pts) < 800 else 1.25, stroke=1, fill=1)

    # Nothing above is text, so a second pass over the document can replay the same strokes.
    key = [x, y, w, h]
    if sec.get("_ink") and sec["_ink"][0] == key:
        c._code.extend(sec["_ink"][1])
    else:
        at = len(c._code)
        ink()
        sec["_ink"] = (key, c._code[at:])
    if few:  # numbers in pins are text, so they are written on every pass
        for r in order:
            if mark(r)[1] not in SIGNS:
                sign(c, X(r[lo]), Y(r[la]) + R * 2.2, R, mark(r)[1])
    band = (sec.get("band") or {}).get("col")
    called = order if len(pts) <= 25 else [r for r in order if band is not None and tone(r[band]) == "bad"][:14]
    if named:
        boxes = []
        for r in called:
            t = fit(label_value(r[0]), "NSB", 7, 110)
            tw = width(t, "NSB", 7); px, py = X(r[lo]) + (R + 2), Y(r[la]) + (R * 1.7 if few else -2)
            if px + tw > x + w:
                px -= tw + 2 * R + 4
            pins = [(X(o[lo]) - R, Y(o[la]) + 2, X(o[lo]) + R, Y(o[la]) + R * 3.2) for o in pts if o is not r] if few else []
            if any(px < b[2] and px + tw > b[0] and py < b[3] and py + 8 > b[1] for b in boxes + pins):
                continue  # a name never covers another name or pin; the table has them all
            boxes.append((px, py, px + tw, py + 8))
            c.setFillColor(HexColor("#FFFFFF")); c.setFillAlpha(0.8); c.rect(px - 1.5, py - 1.8, tw + 3, 9, stroke=0, fill=1); c.setFillAlpha(1)
            text(c, px, py, t, 7, "NSB")
    km = 111.32 * w * 0.2 / s
    p10 = 10 ** math.floor(math.log10(km)); step = next(m * p10 for m in (5, 2, 1) if m * p10 <= km)
    L = step / 111.32 * s
    c.setStrokeColor(HexColor(INK)); c.setLineWidth(1.2); c.line(x + 10, my + 10, x + 10 + L, my + 10)
    text(c, x + 10, my + 13, f"{step:g} km", 7)
    c.restoreState()
    c.setStrokeColor(HexColor(AXIS)); c.setLineWidth(0.5); c.roundRect(x, my, w, mh, 4, stroke=1, fill=0)
    said = [(f"One pin for each {low(sec['columns'][0]['label'])}, at the average position of its records. " if named else "Homes are counted in squares; squares with fewer than five are left out. " if sec.get("squares") else f"{len(pts):,} spots, rounded to about 1 km. ") + "Outlines: Natural Earth; not a statement on borders.", "Homes are counted in squares of five or more. Outlines: Natural Earth." if sec.get("squares") else "Pins are averages for each place. Outlines: Natural Earth."]
    text(c, x + w, y + 4, next((t for t in said if width(t, "NS", 6.5) <= w), said[-1]), 6.5, color=MUTED, align="right")


def png(sec, w=480, dpi=200):
    """The drawing as a picture, for formats with no chart of that kind."""
    return raster(w, height(sec, w), lambda c, W, H: draw(c, 0, 0, W, H, sec), dpi)


PDFIUM = threading.Lock()  # PDFium draws one page at a time in a process


def raster(w, h, paint, dpi=200):
    import pypdfium2
    from reportlab.pdfgen.canvas import Canvas
    fonts()
    b = io.BytesIO()
    c = Canvas(b, pagesize=(w, h)); paint(c, w, h); c.showPage(); c.save()
    out = io.BytesIO()
    with PDFIUM:
        d = pypdfium2.PdfDocument(b.getvalue())
        try: d[0].render(scale=dpi / 72).to_pil().save(out, "PNG", dpi=(dpi, dpi))
        finally: d.close()
    return out.getvalue()

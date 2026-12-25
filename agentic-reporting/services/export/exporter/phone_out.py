"""One tall picture that can be read on a phone without zooming."""
from . import charts
from .charts import INK, MUTED, NAVY, PALE, ON_WHITE, TONE, TONE_FILL, fit, text, width
from .fmt import cell, plain, status_word, verdict
from .model import below, chartable, tone
from .pdf import tile
from reportlab.lib.colors import HexColor

W, M = 360, 16


def wrap(s, font, size, w, most=4):
    out, line = [], ""
    for word in s.split():
        if width((line + " " + word).strip(), font, size) > w and line:
            out.append(line); line = word
        else:
            line = (line + " " + word).strip()
    out.append(line)
    if len(out) > most:
        out = out[:most - 1] + [" ".join(out[most - 1:])]
    return [fit(l, font, size, w) for l in out]


def render(doc):
    charts.fonts()
    ones = [s for s in doc["sections"] if s["status"] == "ok" and s["query"].get("kind") == "value"][:6]
    blocks = [s for s in doc["sections"] if s["status"] == "ok" and chartable(s) and chartable(s) != "map"]
    banded = [s for s in doc["sections"] if s["status"] == "ok" and s.get("band") and s.get("whole", True) and not s.get("grid") and chartable(s) != "map" and len({r[s["band"]["col"]] for r in s["rows"]}) > 1]
    a = doc.get("answer")
    # A phone picture has room for the state of things and two charts.
    line = next((s for s in blocks if chartable(s) in ("line", "columns")), None)
    bar = next((s for s in blocks if chartable(s) == "bar"), None)
    band = banded[0] if banded else None
    where = next((s for s in doc["sections"] if chartable(s) == "map"), None)

    def paint(c, w, h, dry=False):
        y = h
        def T(x, yy, *a, **k):
            if not dry:
                text(c, x, yy, *a, **k)
        def R(x, yy, ww, hh, col, r=0):
            if not dry:
                c.setFillColor(HexColor(col)); c.roundRect(x, yy, ww, hh, r, stroke=0, fill=1)
        R(0, 0, w, h, "#FFFFFF")
        tl = wrap(doc["title"], "NSB", 19, w - 2 * M, 3)
        sub = wrap(doc["subtitle"], "NS", 11, w - 2 * M, 2) if doc["subtitle"] else []
        dl = [l for x in doc["under"] for l in wrap(x, "NS", 10, w - 2 * M, 3)]
        hh = 48 + 24 * len(tl) + 15 * len(sub) + 14 * len(dl)
        R(0, y - hh, w, hh, NAVY)
        yy = y - 24
        T(M, yy, fit(doc["campaign"], "NSB", 11, w - 2 * M), 11, "NSB", "#D3E6EE"); yy -= 26
        for l in tl:
            T(M, yy, l, 19, "NSB", "#FFFFFF"); yy -= 24
        yy += 4
        for l in sub:
            T(M, yy, l, 11, "NS", "#FFFFFF"); yy -= 15
        for i, l in enumerate(dl):
            T(M, y - hh + 10 + 14 * (len(dl) - 1 - i), l, 10, "NS", "#D3E6EE")
        y -= hh
        if doc["synthetic"]:
            R(0, y - 22, w, 22, "#FFF9F0"); T(M, y - 15, f"{doc['made_up']}, not real results", 10.5, "NSB", "#9E5F00"); y -= 22
        def summary():
            nonlocal y
            if a:
                y -= 10
                for l in wrap(a["line"] + ".", "NSB", 16, w - 2 * M, 5):
                    y -= 21; T(M, y, l, 16, "NSB", NAVY)
                if a["detail"]:
                    y -= 4
                    for l in wrap(a["detail"], "NS", 11, w - 2 * M, 12):
                        y -= 15; T(M, y, l, 11)
                if a["places"]:
                    for i, l in enumerate(wrap(a["title"], "NSB", 12.5, w - 2 * M, 3)):
                        y -= 16 if i else 24; T(M, y, l, 12.5, "NSB")
                    y -= 4
                    for i, p in enumerate(a["places"], 1):
                        if not p["status"]:
                            for l in wrap(f"{i}. {p['name']}.", "NS", 11, w - 2 * M, 3):
                                y -= 15; T(M, y, l, 11)
                            y -= 3
                            continue
                        fg, bg = TONE[tone(p["status"])]
                        y -= 42; R(M, y, w - 2 * M, 37, bg, 4); R(M, y, 4, 37, TONE_FILL[tone(p["status"])])
                        v = "  ".join(verdict(p)[:-1])
                        T(w - M - 8, y + 21, v, 11.5, "NSB", fg, align="right")
                        T(M + 12, y + 21, fit(p["name"], "NSB", 11.5, w - 2 * M - 30 - width(v, "NSB", 11.5)), 11.5, "NSB")
                        T(M + 12, y + 7, p["text"], 10, "NS", MUTED)
                if a["next"]:
                    y -= 6
                    for l in wrap("Next: " + a["next"], "NS", 10.5, w - 2 * M, 5):
                        y -= 14; T(M, y, l, 10.5)
                y -= 8
        if not doc.get("parts_first"):
            summary()
        y -= 12
        cw = (w - 2 * M - 10) / 2
        order = [id(x) for x in doc["sections"]]
        put = lambda x: order.index(id(x))
        late = doc.get("parts_first") and ones and any(x and put(x) < put(ones[0]) for x in (band, where, line, bar))

        def tiles():
            nonlocal y
            for i, s in enumerate(ones):
                if i % 2 == 0:
                    y -= 84
                full = i == len(ones) - 1 and len(ones) % 2 == 1
                if not dry:
                    tile(c, M + (i % 2) * (cw + 10), y, w - 2 * M if full else cw, 76, s, 1.3)
            y -= 14 if ones else 0
        if not late:
            tiles()

        def head(s, t=None):
            nonlocal y
            for l in wrap(t or s["title"], "NSB", 13, w - 2 * M, 2):
                y -= 16; T(M, y, l, 13, "NSB", NAVY)
            y -= 6
        if band:
            head(band, band.get("takeaway"))
            bi = band["band"]["col"]; n = {}
            for r in band["rows"]:
                n[r[bi]] = n.get(r[bi], 0) + 1
            words = [x for x in band["band"]["words"] if n.get(x)]
            tot = sum(n.values()); x = M
            y -= 16
            for word in words:
                ww = (w - 2 * M) * n[word] / tot
                R(x, y, max(1.5, ww - 1.5), 14, TONE_FILL[tone(word) or "none"], 1); x += ww
            for word in words:
                y -= 17; R(M, y, 9, 9, TONE_FILL[tone(word) or "none"], 2); T(M + 15, y + .5, f"{n[word]} {status_word(word)}", 11, "NSB", ON_WHITE[tone(word) or "none"])
            worst = [r for r in band["rows"] if tone(r[bi]) == "bad"]
            cols = band["columns"]
            if worst and not (a and a["places"]):
                y -= 20; T(M, y, "Look here first", 11, "NSB", INK)
                place = next((i for i, cc in enumerate(cols) if cc.get("place") and "campaign" not in cc["key"]), 0)
                mi = next((i for i, cc in enumerate(cols) if cc["kind"] == "measure" and (cc["label"] == band["band"].get("from") or cc["key"] == band["query"].get("measure"))), None)
                seen = []
                for r in worst:
                    key = cell(r[place], cols[place])
                    if key in [x for x, _ in seen]:
                        continue
                    other = next((cell(r[i], cc) for i, cc in enumerate(cols) if i not in (place, bi) and cc["kind"] == "dim" and "campaign" not in cc["key"]), "")
                    seen.append((key, cell(r[mi], cols[mi]) if mi is not None else other))
                for nm, v in seen[:6]:
                    y -= 19; R(M, y - 5, w - 2 * M, 18, "#FBE6EC", 3)
                    v = fit(v, "NSB", 10.5, (w - 2 * M) * .5)
                    T(w - M - 7, y, v, 10.5, "NSB", TONE["bad"][0], align="right")
                    T(M + 7, y, fit(nm, "NS", 10.5, w - 2 * M - 24 - width(v, "NSB", 10.5)), 10.5)
                if len(seen) > 6:
                    y -= 17; T(M, y, f"and {len(seen)-6} more in the full report", 10, color=MUTED)
            y -= 14
        for s in sorted((x for x in (where, line, bar) if x), key=put) if doc.get("parts_first") else (where, line, bar):
            if not s:
                continue
            head(s, s.get("takeaway") or s["title"])
            if s is bar:
                cut = {**s, "rows": s["rows"][:6]}
                if s.get("grid"):
                    cut["grid"] = {**s["grid"], "rows": s["grid"]["rows"][:6]}
            else:
                cut = s
            k = 1.28  # drawn small and scaled up, so its letters reach reading size on a phone
            hh = charts.height(cut, (w - 2 * M) / k) * (1 if s is bar else 1.25 if s is where else .78)
            y -= hh * k
            left = len((s.get("grid") or s)["rows"]) - 6
            if not dry:
                c.saveState(); c.translate(M, y); c.scale(k, k); charts.draw(c, 0, 0, (w - 2 * M) / k, hh, cut); c.restoreState()
            if s is bar and left > 0:
                y -= 14; T(M, y, f"First 6 of {left + 6}; the rest are in the full report", 10, color=MUTED)
            if s is bar:
                for l in wrap(below(s, cut["rows"]), "NS", 10, w - 2 * M, 4) if below(s, cut["rows"]) else []:
                    y -= 14; T(M, y, l, 10, color=MUTED)
            y -= 14
        if late:
            tiles()
        if doc.get("parts_first") and a:
            summary()
        if not (ones or band or line or bar):
            for s in [x for x in doc["sections"] if not x.get("heading")][:3]:
                head(s)
                for l in wrap(s["message"] or plain(s["text"]) or s.get("takeaway") or "See the full report.", "NS", 11, w - 2 * M, 5):
                    y -= 15; T(M, y, l, 11)
                y -= 10
        foot = [f"Filters: {'; '.join(doc['filters']) or 'none'}", f"{'Partner' if doc['audience']=='partner' else 'Internal'} version · {doc['reader'].capitalize()} role{doc['how']}", f"Generated {doc['generated']}"]
        fl = [l for f in foot for l in wrap(f, "NS", 9, w - 2 * M, 2)]
        fh = 13 * len(fl) + 14
        R(0, y - fh, w, fh, PALE)
        for l in fl:
            y -= 13; T(M, y - 3, l, 9, color=MUTED)
        return y - 14 - 0

    need = 5000 - paint(None, W, 5000, dry=True)
    return charts.raster(W, need, lambda c, w, h: paint(c, w, h), 216), "png"

"""A short briefing: one message per slide, native charts."""
import io

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

from . import charts, columns, native
from .charts import BLUE, INK, MUTED, NAVY, PALE, TONE, TONE_FILL, ON_WHITE, status_tone
from .fmt import cell, plain, rich, status_word
from .model import asked, below, chartable, footline, table_of, tone
from .layout import groups, kpi

RGB = lambda h: RGBColor.from_string(h.lstrip("#"))
I = Inches


def box(sl, x, y, w, h, s, size=14, color=INK, bold=False, align=None, anchor=None):
    tb = sl.shapes.add_textbox(I(x), I(y), I(w), I(h)); tf = tb.text_frame; tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    if anchor:
        tf.vertical_anchor = anchor
    for i, line in enumerate(str(s).split("\n")):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        r = p.add_run(); r.text = line; r.font.size, r.font.bold, r.font.name, r.font.color.rgb = Pt(size), bold, "Calibri", RGB(color)
        if align:
            p.alignment = align
    return tb


def rect(sl, x, y, w, h, fill, line=None):
    s = sl.shapes.add_shape(MSO_SHAPE.RECTANGLE, I(x), I(y), I(w), I(h)); s.fill.solid(); s.fill.fore_color.rgb = RGB(fill)
    s.shadow.inherit = False
    if line:
        s.line.color.rgb = RGB(line); s.line.width = Pt(.75)
    else:
        s.line.fill.background()
    return s


def render(doc):
    charts.fonts()
    prs = Presentation()
    prs.slide_width, prs.slide_height = I(13.333), I(7.5)
    cp = prs.core_properties
    cp.title, cp.subject, cp.author, cp.comments = doc["title"], footline(doc)[:250], "Campaign reporting (export service)", (doc["synthetic"] or "") + f" Generated {doc['generated']}."
    layout = prs.slide_layouts[5]  # title only: real titles, so outline view and screen readers work

    def slide(message, small, notes=""):
        sl = prs.slides.add_slide(layout)
        rect(sl, 0, 0, 0.18, 7.5, NAVY)
        t = sl.shapes.title
        t.left, t.top, t.width, t.height = I(0.6), I(0.62), I(12.1), I(0.95)
        t.text_frame.word_wrap = True; t.text_frame.vertical_anchor = MSO_ANCHOR.TOP
        t.text_frame.margin_left = t.text_frame.margin_top = 0
        t.text_frame.text = message
        p = t.text_frame.paragraphs[0]; p.alignment = PP_ALIGN.LEFT
        p.runs[0].font.size, p.runs[0].font.bold, p.runs[0].font.name, p.runs[0].font.color.rgb = Pt(28 if len(message) < 62 else 23), True, "Calibri", RGB(NAVY)
        box(sl, 0.6, 0.3, 9.5, 0.3, small, 13, MUTED)
        if doc["synthetic"]:
            box(sl, 10.4, 0.3, 2.3, 0.3, doc["made_up"], 11, "#9E5F00", True, PP_ALIGN.RIGHT)
        box(sl, 0.6, 7.05, 10.8, 0.25, f"{doc['title']} · {footline(doc)}", 10, MUTED)
        box(sl, 11.7, 7.05, 1.0, 0.25, str(len(prs.slides)), 10, MUTED, True, PP_ALIGN.RIGHT)
        if notes:
            sl.notes_slide.notes_text_frame.text = notes
        return sl

    sl = prs.slides.add_slide(layout)
    rect(sl, 0, 0, 13.333, 7.5, NAVY)
    rect(sl, 0.9, 2.35, 0.09, 1.75, "#C84C0E")
    box(sl, 1.25, 1.75, 11, 0.4, doc["campaign"], 18, "#D3E6EE", True)
    t = sl.shapes.title; t.left, t.top, t.width, t.height = I(1.25), I(2.3), I(11), I(1.3)
    sl.shapes._spTree.remove(t._element); sl.shapes._spTree.append(t._element)
    t.text_frame.text = doc["title"]; t.text_frame.word_wrap = True; t.text_frame.vertical_anchor = MSO_ANCHOR.MIDDLE; t.text_frame.margin_left = 0
    p = t.text_frame.paragraphs[0]; p.alignment = PP_ALIGN.LEFT; f = p.runs[0].font; f.size, f.bold, f.name, f.color.rgb = Pt(40 if len(doc["title"]) < 48 else 28), True, "Calibri", RGB("#FFFFFF")
    box(sl, 1.25, 3.7, 11, 0.5, doc["subtitle"], 18, "#FFFFFF")
    box(sl, 1.25, 5.0, 11, 1.4, "  ·  ".join(doc["under"]) + f"\nGenerated {doc['generated']}  ·  {'Partner' if doc['audience']=='partner' else 'Internal'} version  ·  {doc['reader'].capitalize()} role{doc['how']}\nFilters: {'; '.join(doc['filters']) or 'none'}", 14, "#D3E6EE")
    if doc["synthetic"]:
        r = rect(sl, 0, 6.85, 13.333, 0.65, "#FFF9F0")
        box(sl, 1.25, 7.02, 11, 0.35, doc["synthetic"], 14, "#9E5F00", True)

    a = doc.get("answer")

    def summary():
        if a:
            sl = slide(a["line"], doc["campaign"], "\n".join(x for x in (a["detail"], a["next"]) if x))
            if a["detail"]:
                box(sl, 0.6, 1.65, 12.1, .6, a["detail"], next(z for z in (18, 14, 11) if z == 11 or len(a["detail"]) * z < 5000), INK)  # two to four lines, above the heading
            if a["places"]:
                box(sl, 0.6, 2.55, 12.1, .4, a["title"], 18, NAVY, True)
                for i, p in enumerate(a["places"]):
                    y = 3.1 + i * 1.0
                    rect(sl, 0.6, y, 12.1, .85, "#FAFAFA", "#D6D5D4")
                    if p["status"]:
                        rect(sl, 0.6, y, .12, .85, TONE_FILL[tone(p["status"])])
                        box(sl, 0.95, y + .2, 4.6, .45, p["name"], 20, INK, True)
                        gone = p["status"] == "NO RECORDS"
                        box(sl, 5.6, y + .2, 3.4 if gone else 1.6, .45, p["value"], 20, INK, True)
                        gone or box(sl, 7.2, y + .2, 1.9, .45, status_word(p["status"]), 18, ON_WHITE[tone(p["status"])], True)
                        box(sl, 9.1, y + .2, 3.5, .45, p["text"], 16, INK)
                    else:
                        box(sl, 0.95, y + .22, 11.5, .45, p["name"], 18, INK)
            if a["next"]:
                box(sl, 0.6, 6.25, 12.1, .6, "Next: " + a["next"], 16, INK)

    if not doc.get("parts_first"):
        summary()
    missing = []
    for kind, g in groups(doc):
        if kind == "tiles":
            for k in range(0, len(g), 6):
                part = g[k:k + 6]
                ok = [s for s in part if s["status"] == "ok"]
                bad = [s for s in ok if kpi(s)[3] == "bad"]
                msg = f"{bad[0]['title']}: {kpi(bad[0])[0]}, {kpi(bad[0])[2].lstrip('▲▼ ')}" if bad else (f"{ok[0]['title']}: {kpi(ok[0])[0]}" if ok else "Headline figures")
                sl = slide(msg, "Headline figures", "\n".join(f"{s['title']}: {s['note']} {s.get('words', '')}".replace("  ", " ") for s in part))
                per = min(3, len(part)) if len(part) != 4 else 2
                rows = -(-len(part) // per)
                w = (12.1 - .3 * (per - 1)) / per; h = min(2.9 if rows == 1 else 2.4, 5.0 / rows - .2)
                for i, s in enumerate(part):
                    x, y = 0.6 + i % per * (w + .3), 1.85 + i // per * (h + .25)
                    v, lab, ch, tn = kpi(s)
                    rect(sl, x, y, w, h, "#FAFAFA", "#D6D5D4")
                    box(sl, x + .25, y + .18, w - .5, .4, s["title"], 16, MUTED)
                    box(sl, x + .25, y + .65, w - .5, .9, v, 44 if len(v) < 10 else 30, NAVY, True)
                    box(sl, x + .25, y + h - .5, w - .5, .4, ch if s["status"] == "ok" else lab[:110], 13 if ch else 11, TONE[tn][0] if tn else MUTED, bool(tn))
            continue
        s = g
        if s.get("heading"):
            slide(s["title"], doc["campaign"], "")
            continue
        notes = "\n\n".join(x for x in (s["note"], s["message"], s.get("words", "")) if x)
        if s["status"] in ("empty", "refused", "error"):
            missing.append(s)
            continue
        if s["text"]:
            whole = plain(s["text"])
            sl = slide(s["title"], doc["campaign"], whole if len(whole) >= 900 else notes)
            tf = box(sl, 0.6, 1.8, 11.8, 5, "", 20).text_frame
            left = 880
            for item, bits in rich(s["text"]):
                if left <= 0:
                    break
                p = tf.add_paragraph(); p.space_after = Pt(6)
                for w, bold in [("•  ", False)] * item + bits:
                    r = p.add_run(); r.text = w if len(w) <= left or len(whole) < 900 else w[:max(1, left)].rsplit(" ", 1)[0] + " …"
                    r.font.size, r.font.bold, r.font.name, r.font.color.rgb = Pt(20 if len(whole) < 500 else 16), bold, "Calibri", RGB(INK)
                    left -= len(w) if len(whole) >= 900 else 0
            tf._txBody.remove(tf.paragraphs[0]._p)
            if s["status"] == "text":
                continue
        sl = slide(s.get("takeaway") or s["title"], s["title"], notes)
        ck = chartable(s)
        if ck == "map":
            h = charts.height(s, 560)
            wi = min(12.1, 5.2 * 560 / h)
            sl.shapes.add_picture(io.BytesIO(charts.png(s, 560, 170)), I(0.6 + (12.1 - wi) / 2), I(1.7), width=I(wi)).name = "Map"
        elif ck:
            d, cd = native.data(s, 12)
            band = s.get("band") if not s.get("grid") and s.get("whole", True) else None
            w = 8.9 if band else 12.1
            gf = sl.shapes.add_chart(native.kind_of(s, d), I(0.5), I(1.65), I(w), I(5.2), cd)
            native.style(gf.chart, s, d, 14)
            if band:
                tally(sl, s, 9.8, 1.9)
            left = d["left_out_groups"]
            under = [f"First {len(d['cats'])} of {len(d['cats'])+left} shown"] * bool(left) + [x for x in [below(s, s["rows"][:12])] if x]
            if under:
                box(sl, 0.6, 6.78, 11, .25, ". ".join(under), 11, MUTED)
        else:
            cols, rows = table_of(s)
            band = None if s.get("grid") else (s.get("band") or {}).get("col")
            if band is not None:
                # Worst first: a slide holds ten rows, so they should be the ten that need a decision.
                rank = {"bad": 0, "few": 0, "silent": 1, "warn": 2, "none": 3, "good": 4}
                rows = sorted(rows, key=lambda r: rank[tone(r[band]) or "none"])
            keep = list(range(len(cols)))
            if len(keep) > 8:
                keep = [i for i in keep if i == 0 or i == band or cols[i]["key"] == s["query"].get("measure")]
                keep = sorted(keep + [i for i in range(len(cols)) if i not in keep and cols[i]["key"] != "_n"][:8 - len(keep)])
            top = rows[:10]
            tb = sl.shapes.add_table(len(top) + 1, len(keep), I(0.6), I(1.75), I(12.1), I(0.42 * (len(top) + 1))).table
            for z in (13, 12, 11, 10, 9):  # smaller type before a number breaks across two lines
                need = [max([charts.width(max(cols[i]["label"].split() or [""], key=len), "NSB", z)] + [min(230, charts.width(cell(r[i], cols[i]), "NS", z)) for r in top]) + 22 for i in keep]
                least = [columns.longest([cell(r[i], cols[i]) for r in top], "NSB" if i == band else "NS", z, cols[i]["kind"] == "measure") + 18 for i in keep]
                if all(12.1 * 72 * x / sum(need) >= y for x, y in zip(need, least)):
                    break
            for j, x in enumerate(need):
                tb.columns[j].width = int(I(12.1) * x / sum(need))
            for ri in range(len(top) + 1):
                tb.rows[ri].height = I(.42)
                for j, i in enumerate(keep):
                    c = tb.cell(ri, j); c.margin_top = c.margin_bottom = I(.04); c.vertical_anchor = MSO_ANCHOR.MIDDLE
                    s_ = cols[i]["label"] if ri == 0 else cell(top[ri - 1][i], cols[i])
                    p = c.text_frame.paragraphs[0]; r = p.add_run(); r.text = s_[:140]; r.font.size, r.font.name = Pt(z), "Calibri"
                    p.alignment = PP_ALIGN.RIGHT if cols[i]["kind"] == "measure" else PP_ALIGN.LEFT
                    c.fill.solid(); c.fill.fore_color.rgb = RGB(BLUE if ri == 0 else PALE if ri % 2 == 0 else "#FFFFFF")
                    r.font.bold, r.font.color.rgb = ri == 0, RGB("#FFFFFF" if ri == 0 else INK)
                    if ri and i == band:
                        fg, bg = TONE[status_tone(top[ri - 1][i])]
                        r.font.bold, r.font.color.rgb, c.fill.fore_color.rgb = True, RGB(fg), RGB(bg)
            more = []
            if len(rows) > len(top):
                more.append(f"{'Worst' if band is not None else 'First'} {len(top)} of {len(rows):,} rows; the Excel file has them all")
            if len(keep) < len(cols):
                more.append(f"{len(cols)-len(keep)} columns left out to fit")
            under = below(s, top)
            if more or under:
                box(sl, 0.6, 6.72, 12, .3, ". ".join([*more, *([under] if under else [])]) + ("" if under else "."), 12, MUTED)
    if missing:
        one = len(missing) == 1
        calm = all(s.get("none") for s in missing)
        sl = slide(f"{len(missing)} {'list is' if one else 'lists are'} empty" if calm else f"{len(missing)} {'section has' if one else 'sections have'} no figures", "Nothing to follow up here" if calm else "Not shown in this briefing", "\n\n".join(f"{s['title']}: {s['message']}" for s in missing))
        for i, s in enumerate(missing[:6]):
            box(sl, 0.6, 1.8 + i * .85, 3.6, .7, s["title"], 16, NAVY, True)
            why = {"empty": s["message"], "refused": "The data service would not answer this question. The reason is in the speaker notes.", "error": "It could not be read. Try the export again."}[s["status"]]
            box(sl, 4.4, 1.8 + i * .85, 8.2, .7, why, 16, MUTED)
    if doc.get("parts_first"):
        summary()
    sl = slide("How the numbers were worked out", "For questions", "\n".join(f"{k}: {v}" for k, v, _ in asked(doc)))
    lines = [f"{d['label']}:  {d['formula'] or d['plain'] or 'not written down yet'}" for d in doc["definitions"]]
    size = 15 if len(lines) <= 9 else 12
    half = -(-len(lines) // 2) if len(lines) > 9 else len(lines)
    box(sl, 0.6, 1.7, 12 if half == len(lines) else 5.9, 4, "\n".join(lines[:half]), size)
    if half < len(lines):
        box(sl, 6.8, 1.7, 5.9, 4, "\n".join(lines[half:]), size)
    note = next((v for k, v in doc["notes"] if k == "Status"), "")
    box(sl, 0.6, 6.0, 12, .9, (note + "\n" if note else "") + f"Every figure was read from {doc['source_words']}. The questions behind each slide are in the speaker notes.", 11, MUTED)
    b = io.BytesIO(); prs.save(b)
    return b.getvalue(), "pptx"


def tally(sl, s, x, y):
    """How many rows have each status: the count beside the chart."""
    i = s["band"]["col"]
    n = {}
    for r in s["rows"]:
        n[r[i]] = n.get(r[i], 0) + 1
    for k, w in enumerate(w for w in s["band"]["words"] if n.get(w)):
        rect(sl, x, y + k * .85, .12, .65, TONE_FILL[tone(w) or "none"])
        box(sl, x + .28, y + k * .85 - .03, 1, .6, str(n[w]), 28, NAVY, True)
        box(sl, x + 1.15, y + k * .85 + .14, 1.9, .5, status_word(w), 14, ON_WHITE[tone(w) or "none"], True)

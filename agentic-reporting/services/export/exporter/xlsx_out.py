"""A working Excel file: one sheet per section, one per status, native charts, definitions and raw data."""
import io, re
from datetime import datetime

import xlsxwriter
from xlsxwriter.utility import xl_col_to_name

from . import charts, nothing
from .axis import office_step
from .charts import BLUE, NAVY, PALE, SERIES, TONE, bar_fill, TONE_FILL
from .fmt import cell, held, local, number, plain, scale_format, status_cell, status_word, verdict
from .model import below, chart_data, chartable, footline, meta, table_of, tone, totals

NUM = {"number": "#,##0", "percent": "0.0%", "duration": "#,##0.0", "geo": "0.00000"}


def num_format(col, values):
    f = col.get("format", "number")
    if f == "number" and any(isinstance(v, float) and not v.is_integer() and abs(v) < 100 for v in values):
        return "#,##0.00"
    return ('+0.0%;-0.0%;0.0%' if col["key"] == "change" else NUM.get(f, "#,##0"))


class Names:
    def __init__(self):
        self.used = {"history"}

    def get(self, want):
        base = re.sub(r"\s+", " ", re.sub(r"[\[\]:*?/\\\x00-\x1f]", " ", want)).strip(" '") or "Sheet"
        if len(base) > 31:  # Excel's limit; stop at a whole word where one is near
            cut = base[:32].rsplit(" ", 1)[0]
            base = (cut if len(cut) > 14 else base[:31]).strip(" ',")
        n, i = base, 2
        while n.lower() in self.used:
            tail = f" ({i})"
            n, i = base[:31 - len(tail)] + tail, i + 1
        self.used.add(n.lower())
        return n


def render(doc):
    b = io.BytesIO()
    wb = xlsxwriter.Workbook(b, {"in_memory": True, "strings_to_formulas": False, "strings_to_urls": False, "strings_to_numbers": False, "nan_inf_to_errors": True})
    wb.set_properties({"title": doc["title"], "subject": footline(doc), "author": "Campaign reporting (export service)", "comments": f"{doc['synthetic'] or ''} Generated {doc['generated']}. Role: {doc['reader']}. Filters: {'; '.join(doc['filters']) or 'none'}"[:250]})
    cache = {}

    def F(**k):
        key = tuple(sorted(k.items()))
        if key not in cache:
            cache[key] = wb.add_format({"font_name": "Calibri", "font_size": 10, "valign": "vcenter", **k})
        return cache[key]

    title_f = F(bold=True, font_color="white", bg_color=NAVY, font_size=11, text_wrap=True)
    head_l, head_r = (F(bold=True, font_color="white", bg_color=BLUE, text_wrap=True, border=1, border_color="#D6D5D4", align=a) for a in ("left", "right"))
    head_in = F(bold=True, font_color="white", bg_color=BLUE, text_wrap=True, border=1, border_color="#D6D5D4", align="left", indent=1)
    names = Names()
    for reserved in ("Summary", "Definitions", "Data"):
        names.used.add(reserved.lower())
    summary = wb.add_worksheet("Summary")
    index = []
    primary = max((s for s in doc["sections"] if s["status"] == "ok" and s.get("band") and not s.get("grid")), key=lambda s: len(s["rows"]), default=None)

    def page(ws, landscape=True):
        ws.set_paper(9)
        if landscape:
            ws.set_landscape()
        ws.fit_to_pages(1, 0)
        ws.set_margins(0.4, 0.4, 0.5, 0.6)
        amp = lambda s: s.replace("&", "&&")
        ws.set_footer(f"&L&8{amp(footline(doc))[:150]}&R&8Page &P of &N")
        if doc["synthetic"]:
            ws.set_header("&R&8" + doc["made_up"])

    def sheet(name, sec, rows, note, tab=None, with_total=True, tones=None):
        """Title row, header row, data from row 3: as in today's performance workbook."""
        cols = table_of(sec)[0]
        ws = wb.add_worksheet(name)
        page(ws)
        ws.hide_gridlines(2)
        ws.repeat_rows(0, 1)
        if tab:
            ws.set_tab_color(tab)
        n = len(cols) + 1
        line = "  |  ".join([sec["title"], doc["campaign"], *doc["under"]]) + (f"  |  {doc['made_up']}" if doc["synthetic"] else "") + (f"\n{note}" if note else "")
        # The title runs over at least eight columns, so a narrow table's title can be read.
        span = max(n, 8)
        ws.merge_range(0, 0, 0, span - 1, "", title_f)
        ws.write_string(0, 0, line, title_f)
        ws.write_string(1, 0, "#", head_l)
        for i, c in enumerate(cols):
            ws.write_string(1, i + 1, c["label"], head_r if c["kind"] == "measure" else head_in if i else head_l)
        fm = [num_format(c, [r[i] for r in rows]) if c["kind"] == "measure" else None for i, c in enumerate(cols)]
        widths = []
        for i, c in enumerate(cols):
            longest = max([len(cell(r[i], c)) for r in rows[:2000]] + [0])
            word = max(len(x) for x in (c["label"] or " ").split() or [" "])
            widths.append(min(60, max(8 if c["kind"] == "measure" else 11, longest + 2, word + 4, min(len(c["label"]) * 0.62, 20))))
        width_all = 5 + sum(widths) + 9 * max(0, 8 - n)
        lines = sum(-(-len(x) // max(1, int(width_all * 0.95))) for x in line.split("\n"))
        ws.set_row(0, 8 + 15 * lines)
        ws.set_row(1, 15 * max(-(-int(len(c["label"]) * 1.15) // max(1, int(w - 1))) for c, w in zip(cols, widths)) + 6)
        ws.set_column(0, 0, 5)
        for i, w in enumerate(widths):
            ws.set_column(i + 1, i + 1, w)
        band = None if sec.get("grid") else (sec.get("band") or {}).get("col")
        main = next((i for i, c in enumerate(cols) if c["label"] == sec["band"]["from"]), None) if band is not None and sec["band"]["derived"] else None
        for ri, r in enumerate(rows):
            bg = {"bg_color": PALE} if ri % 2 else {}
            ws.write_number(ri + 2, 0, ri + 1, F(font_color="#505A5F", align="center", bottom=1, bottom_color="#DDE2E5", **bg))
            for i, (v, c) in enumerate(zip(r, cols)):
                x = {"bottom": 1, "bottom_color": "#DDE2E5", **bg}
                if c["kind"] == "measure":
                    if isinstance(v, (int, float)):
                        # A partner version is rounded, so its colour comes with the row; elsewhere a rule in the sheet sets it.
                        ws.write_number(ri + 2, i + 1, held(v, c), F(num_format=fm[i], **x, **({"font_color": TONE[tones[ri]][0], "bold": True} if tones and i == main and tones[ri] else {})))
                    else:
                        ws.write_string(ri + 2, i + 1, "–" if v is None else str(v), F(align="right", **x))
                elif c["kind"] == "time" and v:
                    try:
                        ws.write_datetime(ri + 2, i + 1, (local(datetime.fromisoformat(str(v).replace("Z", "+00:00"))) if c.get("grain") == "hour" else datetime.fromisoformat(str(v).replace("Z", "+00:00"))).replace(tzinfo=None), F(num_format="d mmm yyyy, h:mm am/pm" if c.get("grain") == "hour" else "mmm yyyy" if c.get("grain") == "month" else "d mmm yyyy", align="left", **x))
                    except ValueError:
                        ws.write_string(ri + 2, i + 1, cell(v, c), F(**x))
                elif i == band:
                    ws.write_string(ri + 2, i + 1, status_cell(v), F(bold=True, indent=1, **x))
                else:
                    ws.write_string(ri + 2, i + 1, cell(v, c)[:32000], F(indent=1 if i else 0, **x))
        last = max(len(rows) + 1, 2)
        if not rows:
            ws.write_string(2, 1, "None in this report", F(italic=True, font_color="#505A5F"))
        if tab is None and below(sec):
            ws.write_string(last + 2, 1, below(sec), F(font_color="#505A5F"))
        ws.autofilter(1, 0, last, len(cols))
        fixed = next((i for i, c in enumerate(cols) if c["kind"] == "measure"), 1)
        ws.freeze_panes(2, 1 + min(max(fixed, 1), 4))
        if band is not None and rows:
            for word in sorted({status_word(r[band]) for r in rows}):  # always in one order, so the same report gives the same file
                fg, bg = TONE[tone(word) or "none"]
                ws.conditional_format(2, band + 1, last, band + 1, {"type": "cell", "criteria": "==", "value": '"' + word.replace('"', '""') + '"', "format": wb.add_format({"font_color": fg, "bg_color": bg, "bold": True})})
            if sec["band"]["derived"]:
                b_ = doc["bands"]
                ci = next(i for i, c in enumerate(cols) if c["label"] == sec["band"]["from"])
                cc = xl_col_to_name(ci + 1)
                for t, rule in () if tones else (("bad", f"{cc}3<{b_['low_below']}"), ("good", f"{cc}3>={b_['high_from']}"), ("warn", f"{cc}3>={b_['low_below']}")):
                    ws.conditional_format(2, ci + 1, last, ci + 1, {"type": "formula", "criteria": f"=AND(ISNUMBER({cc}3),{rule})", "format": wb.add_format({"font_color": TONE[t][0], "bold": True}), "stop_if_true": True})
        tot = totals(sec) if with_total and rows else None
        if tot:
            r = len(rows) + 2
            tf = dict(bold=True, top=2, top_color=NAVY)
            ws.write_blank(r, 0, None, F(**tf))
            for i, c in enumerate(cols):
                if tot[i] is not None:
                    L = xl_col_to_name(i + 1)
                    ws.write_formula(r, i + 1, f"=SUBTOTAL(109,{L}3:{L}{r})", F(num_format=fm[i], **tf), tot[i])
                else:
                    ws.write_string(r, i + 1, "Total" if i == 0 else "", F(**tf))
        return ws, len(cols) + 1

    for sec in doc["sections"]:
        q = sec["query"]
        if sec["status"] != "ok" or q.get("kind") == "value":
            index.append((sec, None))
            continue
        cols, rows = table_of(sec)
        name = names.get(sec["title"])
        note = " ".join(x for x in ((sec.get("takeaway") or "") + ("." if sec.get("takeaway") else ""), sec["note"], sec["message"]) if x)
        own = next((t for t, c in zip(sec["tones"], cols) if c["label"] == sec["band"]["from"]), None) if sec.get("tones") and sec.get("band") and sec["band"]["derived"] and not sec.get("grid") else None
        ws, right = sheet(name, sec, rows, note, tones=own)
        index.append((sec, name))
        ck = chartable(sec)
        at = max(right + 1, 2)
        if ck == "map":
            ws.insert_image(1, at, "map.png", {"image_data": io.BytesIO(charts.png(sec, 520, 144)), "x_scale": 0.9, "y_scale": 0.9, "object_position": 2, "description": f"Map: {sec['title']}"})
        elif ck:
            d = chart_data(sec)
            n = len(d["cats"])
            bar = ck == "bar"
            multi = len(d["series"]) > 1
            stack = bar and multi and d["format"] != "percent"
            ch = wb.add_chart({"type": "bar" if bar else "column" if ck == "columns" else "line", **({"subtype": "stacked"} if stack else {})})
            vi = [i for i, c in enumerate(cols) if c.get("series")][:len(d["series"])] or [next(i for i, c in enumerate(cols) if c["key"] == q["measure"])]
            for si, i in enumerate(vi):
                o = {"name": [name, 1, i + 1], "categories": [name, 2, 1, n + 1, 1], "values": [name, 2, i + 1, n + 1, i + 1]}
                if ck == "line" and any(d["words"][si]):
                    # Excel draws a word as 0, which would be a fall that never happened. The line reads a hidden copy with a gap there.
                    far = len(cols) + 30 + si
                    for ri, v in enumerate(d["series"][si][1]):
                        if v is not None:
                            ws.write_number(ri + 2, far, v)
                    ws.set_column(far, far, None, None, {"hidden": True})
                    o["values"] = [name, 2, far, n + 1, far]
                    ch.show_hidden_data(); ch.show_blanks_as("gap")
                if ck == "line":
                    o["line"] = {"color": SERIES[si], "width": 2}
                    if n <= 31 and not multi:
                        o["marker"] = {"type": "circle", "size": 5, "fill": {"color": SERIES[si]}, "border": {"color": "white"}}
                else:
                    o["fill"] = {"color": SERIES[si]}
                    o["gap"] = 45
                    if stack:
                        o["overlap"] = 100
                    if d["coverage"] and not multi:
                        o["points"] = [{"fill": {"color": bar_fill(d, j)}} for j in range(n)]
                if not multi and (ck != "line" or n <= 14):
                    o["data_labels"] = {"value": True, "num_format": num_format(cols[i], d["series"][0][1]), "font": {"size": 9, "bold": True}, **({"position": "above"} if ck == "line" else {"position": "outside_end"}), **({"custom": [{"value": x} if x else {"value": number(v, d["format"]) + ", low activity"} if f else {} for x, v, f in zip(d["words"][0], d["series"][0][1], d["few"])]} if any(d["words"][0]) or any(d["few"]) else {})}
                ch.add_series(o)
            ch.set_title({"name": sec["title"] + (f" (first {n})" if d["left_out_groups"] else ""), "name_font": {"size": 12, "color": NAVY}, "overlay": False})
            ch.set_legend({"position": "top"} if multi else {"none": True})
            axis = {"major_gridlines": {"visible": True, "line": {"color": "#DDE2E5"}}, "num_format": scale_format(d), "line": {"none": True}, "num_font": {"color": "#505A5F"}, **({"major_unit": step} if (step := office_step(d, stack)) else {})}
            cat = {"line": {"color": "#B9C1C9"}, "num_font": {"size": 9}, **({"reverse": True} if bar else {})}
            if q["kind"] == "series":
                g = q.get("grain", "day")
                cat.update({"num_format": "mmm yyyy" if g in ("month", "quarter") else "yyyy" if g == "year" else "d mmm", **({"text_axis": True, "interval_unit": max(1, -(-n // 12))})})
            if d["coverage"]:
                axis.update(min=0, **({"max": 1} if max(v or 0 for v in d["series"][0][1]) <= 1 else {}))
            if bar:
                axis["label_position"] = "high"
            # XlsxWriter names the axes of a bar chart by where they are drawn, so the categories are Y there.
            ch.set_x_axis(axis if bar else cat); ch.set_y_axis(cat if bar else axis)
            ch.set_size({"width": 640, "height": max(300, 110 + n * 22) if bar else 340})
            ws.insert_chart(1, at, ch, {"object_position": 2, "description": f"Chart: {sec['title']}"})
        if sec is primary:
            bi = sec["band"]["col"]
            for word in sec["band"]["words"]:
                hit = [r for r in rows if str(r[bi]).upper() == word.upper()]
                nm = names.get(status_word(word))
                sheet(nm, sec, hit, f"{status_word(word)}: {len(hit)} of {len(rows)}" if sec.get("whole", True) else f"{status_word(word)}: {len(hit)} in this list", TONE_FILL[tone(word) or "none"], tones=[t for r, t in zip(rows, own) if str(r[bi]).upper() == word.upper()] if own else None)
                index.append((None, nm, len(hit), status_word(word)))

    # Summary
    ws = summary
    page(ws, False)
    ws.hide_gridlines(2)
    ws.set_column(0, 0, 34); ws.set_column(1, 1, 22); ws.set_column(2, 2, 24); ws.set_column(3, 3, 52)
    ws.merge_range(0, 0, 0, 3, "", F(bold=True, font_size=16, font_color="white", bg_color=NAVY)); ws.write_string(0, 0, doc["title"], F(bold=True, font_size=16, font_color="white", bg_color=NAVY)); ws.set_row(0, 30)
    r = 1
    if doc["subtitle"]:
        ws.merge_range(r, 0, r, 3, "", F()); ws.write_string(r, 0, doc["subtitle"], F(font_color="#505A5F")); r += 1
    if doc["synthetic"]:
        ws.merge_range(r, 0, r, 3, "", F()); ws.write_string(r, 0, doc["synthetic"], F(bold=True, font_color="#9E5F00", bg_color="#FFF9F0")); r += 1
    for t in doc["under"]:
        ws.merge_range(r, 0, r, 3, "", F(bold=True, text_wrap=True)); ws.write_string(r, 0, t, F(bold=True, text_wrap=True)); ws.set_row(r, 15 * -(-len(t) // 110) + 2); r += 1
    a = doc.get("answer")

    def answer(r):
        if a:
            lines = [(a["line"] + ".", dict(bold=True, font_size=13, font_color=NAVY), 85), (a["detail"], {}, 130), (a["title"], dict(bold=True), 120)]
            lines += [(f"{i}.  {p['name']}" + (f": {', '.join(verdict(p))}" if p["status"] else ""), dict(indent=1), 120) for i, p in enumerate(a["places"], 1)] + [("Next: " + a["next"] if a["next"] else "", {}, 125)]
            for t, k, per in lines:
                if t:
                    f = F(text_wrap=True, **k)
                    ws.merge_range(r, 0, r, 3, "", f); ws.write_string(r, 0, t, f); ws.set_row(r, (18 if k.get("font_size") else 14) * -(-len(t) // per) + 4); r += 1
            r += 1
        return r

    if not doc.get("parts_first"):
        r = answer(r)
    for k, v in meta(doc):
        ws.write_string(r, 0, k, F(bold=True, font_color="white", bg_color=BLUE)); ws.merge_range(r, 1, r, 3, "", F(text_wrap=True, bg_color=PALE)); ws.write_string(r, 1, v, F(text_wrap=True, bg_color=PALE))
        ws.set_row(r, 15 * max(1, -(-len(v) // 90)) + 2); r += 1
    r += 1
    ones = [s for s, *_ in index if s and s["query"].get("kind") == "value"]
    if ones:
        for i, h in enumerate(("Figure", "Value", "Change from the period before", "What it means")):
            ws.write_string(r, i, h, head_r if i == 1 else head_l)
        r += 1
        for s in ones:
            if s["status"] != "ok":
                ws.write_string(r, 0, s["title"], F(bold=True)); ws.write_string(r, 1, "–", F(align="right")); ws.write_string(r, 3, s["message"][:500], F(italic=True, text_wrap=True)); r += 1
                continue
            row, cols = s["rows"][0], s["columns"]
            ch = next((j for j, c in enumerate(cols) if c["key"] == "change"), None)
            main = [i for i, c in enumerate(cols) if c["kind"] == "measure" and c["key"] not in ("_n", "previous", "change")]
            for i in main:
                c, v = cols[i], row[i]
                ws.write_string(r, 0, s["title"] if len(main) == 1 else f"{s['title']}: {c['label']}", F(bold=True, bottom=1, bottom_color="#DDE2E5", text_wrap=True))
                f = F(bold=True, font_size=12, num_format=num_format(c, [v]), bottom=1, bottom_color="#DDE2E5", align="right")
                ws.write_number(r, 1, held(v, c), f) if isinstance(v, (int, float)) else ws.write_string(r, 1, v or "–", f)
                g = F(num_format='▲ 0.0%;▼ 0.0%;"No change"', bottom=1, bottom_color="#DDE2E5", align="left", indent=1)
                if i == main[0] and ch is not None and row[ch] is not None:
                    ws.write_number(r, 2, row[ch], g)
                else:
                    ws.write_string(r, 2, "", g)
                d = next((d for d in doc["definitions"] if d["key"] == c["key"]), {})
                t = d.get("plain") or c["label"]
                t = f"{t}{'' if t.endswith('.') else '.'} {s['note']}" if s["note"] and i == main[0] else t  # what the figure leaves out
                ws.write_string(r, 3, t, F(text_wrap=True, bottom=1, bottom_color="#DDE2E5")); ws.set_row(r, 15 * max(1, -(-len(t) // 52)) + 4); r += 1
        r += 1
    for i, h in enumerate(("Sheet", "Rows", "Status", "What it shows")):
        ws.write_string(r, i, h, head_r if i == 1 else head_l)
    r += 1
    link = F(font_color=BLUE, underline=1)
    for item in index:
        s, nm = item[0], item[1]
        if s and s["query"].get("kind") == "value":
            continue
        if nm:
            ws.write_url(r, 0, f"internal:'{nm.replace(chr(39), chr(39)*2)}'!A1", link if s else F(font_color=BLUE, underline=1, indent=2), nm)
            ws.write_number(r, 1, len(table_of(s)[1]) if s else item[2], F(num_format="#,##0"))
            if s:
                ws.write_string(r, 3, s.get("takeaway") or s["note"][:300], F(text_wrap=True))
            else:
                fg, bg = TONE[tone(item[3]) or "none"]
                ws.write_string(r, 2, item[3], F(bold=True, font_color=fg, bg_color=bg))
        elif s["status"] != "text":
            ws.write_string(r, 0, s["title"], F(bold=True)); ws.write_string(r, 2, nothing.head(s)[0], F(bold=True, **({} if s.get("none") else {"font_color": "#9E5F00"})))
            ws.write_string(r, 3, nothing.head(s)[1][:600], F(text_wrap=True)); ws.set_row(r, 15 * max(1, -(-len(s["message"][:600]) // 55)) + 2)
        else:
            continue
        r += 1
    ws.write_url(r, 0, "internal:'Definitions'!A1", link, "Definitions"); ws.write_string(r, 3, "What each number means and how it was worked out", F()); r += 1
    ws.write_url(r, 0, "internal:'Data'!A1", link, "Data"); ws.write_string(r, 3, "Every figure as this file prints it: for pivot tables" if doc["audience"] == "partner" else "Every figure as the data service sent it, not rounded: for pivot tables", F()); r += 2
    for s in doc["sections"]:
        if s["text"]:
            ws.write_string(r, 0, s["title"], F(bold=True, font_size=12, font_color=NAVY)); r += 1
            for t in [plain(s["text"])]:
                ws.merge_range(r, 0, r, 3, "", F(text_wrap=True, valign="top")); ws.write_string(r, 0, t[:32000], F(text_wrap=True, valign="top"))
                ws.set_row(r, min(400, 14 * sum(max(1, -(-len(x) // 125)) for x in t.split("\n")) + 4)); r += 1

    if doc.get("parts_first") and a:
        ws.write_string(r + 1, 0, "Summary", F(bold=True, font_size=12, font_color=NAVY)); answer(r + 2)

    # Definitions
    ws = wb.add_worksheet("Definitions"); page(ws); ws.hide_gridlines(2)
    heads = [("Measure", 30), ("What it means", 50), ("How it is worked out", 46), ("Used in", 40), ("Name in the data", 24)]
    ws.merge_range(0, 0, 0, 4, "", title_f); ws.write_string(0, 0, f"How the numbers were worked out  |  {doc['title']}  |  {doc['upto']}", title_f); ws.set_row(0, 24)
    wrap = F(text_wrap=True, valign="top", bottom=1, bottom_color="#DDE2E5")
    def grid(r, heads, rows):
        for i, h in enumerate(heads):
            ws.write_string(r, i, h, head_l)
        for row in rows:
            r += 1
            for i, v in enumerate(row):
                ws.write_string(r, i, v[:32000], F(text_wrap=True, valign="top", bold=True, bottom=1, bottom_color="#DDE2E5") if i == 0 else wrap)
            ws.set_row(r, min(400, 14 * max(-(-len(v) // max(1, [30, 50, 46, 40, 24][i])) + v.count("\n") for i, v in enumerate(row)) + 6))
        return r
    for i, (_, w) in enumerate(heads):
        ws.set_column(i, i, w)
    ws.freeze_panes(2, 1)
    r = grid(1, [h for h, _ in heads], [(d["label"], d["plain"] or "No description yet", d["formula"] or "Not written down yet", ", ".join(d["used"]), d["key"]) for d in doc["definitions"]])
    r = grid(r + 2, ("Note", "Detail"), doc["notes"])
    sql = any(s.get("sql") for s in doc["sections"])
    grid(r + 2, ("Section", "What it asked", "In the data service's words", *(["Database query (SQL)"] if sql else [])), [(s["title"], s["words"], s.get("describes") or "", *([s.get("sql") or ""] if sql else [])) for s in doc["sections"] if s.get("words")])

    # Data
    ws = wb.add_worksheet("Data"); page(ws)
    heads = [("Section", 28), ("Row", 28), ("Split by", 26), ("Also", 26), ("Measure", 32), ("Value", 16), ("Name in the data", 24), ("Unit", 12)]
    ws.merge_range(0, 0, 0, 7, "", title_f); ws.write_string(0, 0, ("Every figure as this file prints it" if doc["audience"] == "partner" else "Every figure as the data service sent it") + f"  |  {doc['campaign']}  |  {doc['upto']}" + (f"  |  {doc['made_up']}" if doc["synthetic"] else ""), title_f); ws.set_row(0, 24)
    for i, (h, w) in enumerate(heads):
        ws.write_string(1, i, h, head_l); ws.set_column(i, i, w)
    r, stop = 2, 200000
    base, num = F(), F(num_format="General")
    for s in doc["sections"]:
        if s["status"] != "ok":
            continue
        di = [i for i, c in enumerate(s["columns"]) if c["kind"] != "measure"]
        ms = [(i, c) for i, c in enumerate(s["columns"]) if c["kind"] == "measure"]
        for row in s["rows"]:
            ds = [str(row[i]) if row[i] is not None else "" for i in di]
            ds = ds[:2] + ["; ".join(ds[2:])] if len(ds) > 2 else ds + [""] * (3 - len(ds))
            for i, c in ms or [(None, {"label": "(listed)", "key": "", "format": ""})]:
                if r >= stop:
                    break
                for k, v in enumerate((s["title"], *ds, c["label"])):
                    ws.write_string(r, k, v[:32000], base)
                v = row[i] if i is not None else None
                if isinstance(v, (int, float)):
                    ws.write_number(r, 5, v, num)
                elif isinstance(v, str):
                    ws.write_string(r, 5, v, base)
                ws.write_string(r, 6, c["key"], base); ws.write_string(r, 7, {"percent": "share (0-1)", "duration": "minutes", "geo": "degrees"}.get(c.get("format"), "count" if c["key"] else ""), base)
                r += 1
    ws.autofilter(1, 0, max(r - 1, 2), 7); ws.freeze_panes(2, 0)
    if r >= stop:
        ws.write_string(r, 0, f"Stopped at {stop:,} rows; narrow the report to get the rest.", base)
    wb.close()
    return b.getvalue(), "xlsx"

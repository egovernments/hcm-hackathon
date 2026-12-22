"""A paper checklist for mop-up: one block per area that needs a visit, with its figures and boxes to tick."""
import io

from reportlab.lib.colors import HexColor, white
from reportlab.platypus import KeepTogether, Paragraph, Spacer, Table, TableStyle

from . import charts, policy
from .charts import BLUE, MUTED, NAVY, PALE, TONE
from .fmt import cell
from .model import below, tone
from .pdf import M, Cover, Doc, P, esc, styles

from reportlab.lib.pagesizes import A4
TASKS = ["Went back to the households or places missed", "Spoke to those who refused, and wrote down why", "Checked the stock left with the team", "Phones synced before leaving"]


def shy(s):
    return f'<font size="7.5" color="{MUTED}">{esc(s)}</font>'


def strong(s, t=None):
    return f'<font name="NSB" color="{TONE[t][0] if t else "#363636"}">{esc(s, "NSB")}</font>'


def areas(doc):
    """Places in the report, worst first. Every table that names one place per row adds its figures to that place."""
    out, more = {}, 0
    for s in doc["sections"]:
        if s["status"] != "ok" or s["query"].get("kind") not in ("breakdown", "rows"):
            continue
        cols = s["columns"]
        # The most local place a row names is the one a team can walk to.
        pi = [i for i, c in enumerate(cols) if c["kind"] == "dim" and c.get("place") and "campaign" not in c["key"]]
        if not pi:
            continue
        p = pi[-1] if s["query"]["kind"] == "rows" else pi[0]
        band = (s.get("band") or {}).get("col")
        for r in s["rows"]:
            if r[p] in (None, "", "(none)", "No area recorded"):
                continue
            a = out.setdefault((cols[p]["label"], str(r[p])), {"facts": [], "tone": None, "above": []})
            for i in pi:
                if i != p and r[i]:
                    a["above"].append(f"{cols[i]['label']}: {cell(r[i], cols[i])}") if f"{cols[i]['label']}: {cell(r[i], cols[i])}" not in a["above"] else None
            if band is not None:
                t = tone(r[band])
                rank = ["bad", "warn", "few", "silent", "none", "good", None]
                if rank.index(t) < rank.index(a["tone"]):
                    a["tone"] = t
                if t == "good" and s["query"]["kind"] == "rows":
                    continue  # a check that passed is not a job
            if s.get("grid"):
                b = next(i for i, c in enumerate(cols) if c["key"] == s["query"]["by"])
                v = next(i for i, c in enumerate(cols) if c["key"] == s["query"]["measure"])
                a["facts"].append(f'{shy(cell(r[b], cols[b]))} {strong(cell(r[v], cols[v]))}')
                continue
            parts = [f'{shy(c["label"])} {strong(cell(v, c), tone(v) if i == band else None)}' for i, (v, c) in enumerate(zip(r, cols)) if i not in pi and c["key"] != "_n" and c.get("format") != "geo" and "campaign" not in c["key"] and v is not None]
            # Measures of a place read as one row; each row of a list is its own line.
            line = " &nbsp;&nbsp; ".join(parts[:6])
            if line and line not in a["facts"]:
                a["facts"].append(line)
    if any(a["tone"] for a in out.values()):
        need = {k: a for k, a in out.items() if a["tone"] in ("bad", "warn", "few", "silent", "none")}
        if need:
            out = need
        rank = {"bad": 0, "warn": 1, "few": 2, "silent": 2, "none": 3, "good": 4, None: 5}
        out = dict(sorted(out.items(), key=lambda kv: rank[kv[1]["tone"]]))
    return out


def render(doc):
    charts.fonts()
    st = styles()
    W = A4[0] - 2 * M
    found = areas(doc)
    most = 60
    body = [Cover({**doc, "title": "Mop-up checklist", "subtitle": "From: " + doc["title"]}, W), Spacer(1, 10)]
    if not found:
        body.append(Paragraph("This report names no areas, so there is nothing to list. Add a table by area, facility or community and export again.", st["body"]))
    else:
        n = min(len(found), most)
        body.append(Paragraph(f"{n} {'place' if n==1 else 'places'} to visit, worst first" + (f". {len(found)-most} more are in the Excel file" if len(found) > most else "") + ". Tick each box when it is done. Write codes, not people's names.", st["body"]))
        body.append(Spacer(1, 8))
    for i, ((kind, name), a) in enumerate(list(found.items())[:most], 1):
        head = Paragraph(f'<font name="NSB" size="12" color="#FFFFFF">{i}.  {esc(name, "NSB")}</font><br/><font size="8" color="#DDE2E5">{esc(kind)}{esc("  ·  " + "  ·  ".join(a["above"][:3]) if a["above"] else "")}</font>', P("bh", leading=14))
        fp = Paragraph("<br/>".join(a["facts"][:6]) or "No figures", P("ff", fontSize=9, leading=14))
        box = lambda: Table([[""]], colWidths=[11], rowHeights=[11], style=[("BOX", (0, 0), (-1, -1), 1, HexColor(NAVY))])
        tasks = Table([[box(), Paragraph(t, st["body"]), Paragraph("How many?  ____________", P("hm", fontSize=8.5, textColor=HexColor(MUTED)))] for t in TASKS], colWidths=[20, W - 20 - 135 - 20, 135],
                      style=[("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 1.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5)])
        sign = Paragraph("Date  ______________ &nbsp;&nbsp;&nbsp; Team code  ______________ &nbsp;&nbsp;&nbsp; Still to do  ______________________________________", P("sg", fontSize=8.5, leading=18, textColor=HexColor(MUTED)))
        t = Table([[head], [fp], [tasks], [sign]], colWidths=[W])
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (0, 0), HexColor(BLUE)), ("BACKGROUND", (0, 1), (0, 1), HexColor(PALE)), ("BOX", (0, 0), (-1, -1), 0.8, HexColor(BLUE)), ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10), ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
        body += [KeepTogether([t]), Spacer(1, 7)]
    for l in dict.fromkeys(below(x) for x in doc["sections"] if x["status"] == "ok" and below(x)):
        body.append(Paragraph(esc(l), st["body"]))  # a short list doesn't hold them, and they need a visit too
    b = io.BytesIO()
    Doc(b, {**doc, "title": "Mop-up checklist: " + doc["title"]}).multiBuild(body, maxPasses=4)
    return b.getvalue(), "pdf"

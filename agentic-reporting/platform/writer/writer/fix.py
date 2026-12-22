"""Step 9: put the layout right. Only the layout: density, page breaks, optional parts. Words and numbers are never touched here."""
from .layout import compile_pdf, finished
from .look import look

STEPS = 7


def holes(info):
    """How much of the pages before the last one is left empty, beyond a normal margin."""
    return sum(max(0, 0.86 - x) for x in info["fill"][:-1])


def cost(bad, info):
    return (0.5 if info["pages"] == 1 and info["fill"][0] < 0.8 else 0) - 0.1 * info["fill"][0] + 0.5 * holes(info) + sum(10 if f.severity == "fail" else 1 for f in bad) + 0.3 * info["pages"]


def lay_out(brief, book, draft, *, approved=None, version=1, checked=None):
    """Draw, look, change one thing, draw again. Returns the best try and the story of all of them."""
    tune, d, tries, best = {"scale": 1.0, "chart": 1.0, "breaks": []}, draft, [], None
    if brief.design == "minister-brief":
        tune |= {"scale": 1.06, "chart": 1.12}
    seen = set()
    for _ in range(STEPS):
        doc = finished(brief, book, d, tune=tune, approved=approved, version=version, checked=checked)
        pdf, marks = compile_pdf(doc)
        bad, ims, info = look(pdf, doc, marks)
        t = {"tune": {**tune, "breaks": list(tune["breaks"])}, "problems": [f.model_dump() for f in bad], **info, "changed": ""}
        tries.append(t)
        c = cost(bad, info)
        if best is None or c < best[0]:
            best = (c, pdf, ims, bad, info, len(tries) - 1, d)
        if not bad and brief.design == "minister-brief" and info["fill"][0] < 0.8 and tune["chart"] < 1.4 and len(tries) < 3:
            tune = {**tune, "scale": 1.09, "chart": round(tune["chart"] + 0.35, 2)}      # a short brief: use the page, so it reads from arm's length
            t["changed"] = "Used the empty part of the page for larger text and charts."
            continue
        if not bad and brief.design in ("campaign-review", "dashboard") and holes(info) > 0.02 and tune["chart"] > 0.75 and len(tries) < 4:
            tune = {**tune, "chart": round(tune["chart"] - 0.13, 2)}
            t["changed"] = "Made the charts a little lower, because a page was left partly empty."
            continue
        if not bad:
            break
        seen.add(str(tune) + str(len(d.blocks)))
        fixes = [f.suggestion for f in sorted(bad, key=lambda f: f.severity != "fail") if f.suggestion]
        done = None
        if fixes and fixes[0] == "tighten" and bad[0].check == "empty page" and info["pages"] > 1 and sum("smaller" in x["changed"] for x in tries) == 2 and not any("a fuller" in x["changed"] for x in tries):
            before = [m["id"] for m in marks if m["kind"] == "heading" and m["page"] == info["pages"] - 1]
            go = before[-min(2, len(before) - 1)] if len(before) > 1 else None
            if go:         # squeezing doesn't get rid of the last page, so give it something to carry
                tune = {"scale": 1.0, "chart": 1.0, "breaks": [go]}
                t["changed"] = f"Moved “{go}” over, for a fuller last page."
                continue
        for f in fixes:
            new = {**tune, "breaks": list(tune["breaks"])}
            if f.startswith("break:") and f[6:] not in new["breaks"]:
                new["breaks"].append(f[6:])
                done = f"Moved “{f[6:]}” to a new page."
            elif f == "tighten" and new["scale"] > 0.9:
                new["scale"], new["chart"] = round(new["scale"] - 0.03, 2), round(max(0.72, new["chart"] - 0.09), 2)
                done = f"Made the text a little smaller ({new['scale']:.0%}) and the charts lower."
            elif f == "loosen" and new["scale"] < 1.09:
                new["scale"] = round(new["scale"] + 0.03, 2)
                done = "Gave the text more room."
            if done and str(new) + str(len(d.blocks)) not in seen:
                tune = new
                break
            done = None
        if done is None:
            opt = [b for b in d.blocks if b.optional]
            if not opt or not fixes:
                break
            gone = opt[-1]
            d = d.model_copy(update={"blocks": [b for b in d.blocks if b.id != gone.id]})
            done = f"Left out “{gone.note}”, which is optional."
        t["changed"] = done
    _, pdf, ims, bad, info, i, d = best
    return {"pdf": pdf, "images": ims, "problems": bad, "info": info, "tries": tries, "used": i, "draft": d}

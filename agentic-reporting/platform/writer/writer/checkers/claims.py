"""A second reader: the checker the app uses for text typed by people, ui/shared/claims/claims.ts, run with Node. Its tests lie beside it.
It sees only the finished English words and the figures, so a mistake in our references can't hide from it."""
import hashlib, json, os, re, shutil, subprocess
from pathlib import Path

from ..data import RATIOS
from ..types import FactBook, Failure
from ..words import show
from .lexicon import LOW_IS_GOOD

CLAIMS = Path(os.environ.get("WRITER_CLAIMS", Path(__file__).resolve().parents[4] / "ui/shared/claims/claims.ts"))
NODE = os.environ.get("WRITER_NODE") or shutil.which("node") or "node"
SCRIPT = "import(process.argv[1]).then(async m=>{let s='';for await(const c of process.stdin)s+=c;const {texts,facts}=JSON.parse(s);console.log(JSON.stringify(texts.map(t=>{const r=m.check(t,facts);return {issues:r.issues.map(i=>({kind:i.kind,said:i.said,why:i.why})),sentences:(r.sentences||[]).map(v=>({result:v.result,loose:v.loose,said:t.slice(v.start,v.end)}))}})))})"
TARGET = ("target_achievement", "whole_coverage", "net_coverage", "household_coverage", "people_coverage", "cov_heard")

# What a figure is, in more of the words people use for it. The app's checker ties a word to a figure only when the number beside it is that figure.
FULLER = {"missed_rate": "Registered households never visited, share", "households_missed": "Registered households never visited", "households_enrolled": "Registered households, enrolled", "full_course_rate": "Enrolled children treated in every cycle, whole course, share",
          "children_all_cycles": "Enrolled children treated in every cycle", "children_never": "Enrolled children never treated", "target_gap": "Still to reach, still to give, still to treat, planned treatments or nets not given, shortfall", "gap_share": "Share of the whole shortfall, of everything still to reach",
          "sync_rate": "Sync rate, phones synced by the end of the day, share of working days", "distributors_never_synced": "Phones never synced in a whole cycle", "stock_out_days": "Days out of stock, without stock", "n_out_of_stock": "Health facilities that ran out of stock",
          "n_facilities_low": "Health facilities under 70% of target", "refused_rate": "Refused visits, refusals, share", "refused": "Refused visits, refusals", "not_treated": "Not treated, visits without treatment",
          "records_with_issue": "Visit records with a problem", "record_issue_rate": "Visit records with a problem, share", "missing_gps": "Records with a missing location", "net_coverage": "Net coverage, planned nets given out", "nets_distributed": "Nets given out", "nets_in_coverage": "Nets given out", "treated_in_coverage": "Treated", "treated_without_target": "Treated where no target is set", "nets_without_target": "Nets given out where no target is set", "target_without_records": "Planned treatments, target, in places with no records", "target_nets_without_records": "Planned nets, target, in places with no records", "cov_heard": "Result counting only places with records, of target", "n_areas_heard": "Districts with records", "n_areas_all": "Districts", "people_coverage": "People covered, share of target population",
          "cov_without": "Result of the other districts together, without the lowest"}


def figures(book: FactBook):
    figs, by = [], {}
    # the time the whole document is about: the first total is always for it
    main = next((f for f in book.facts.values() if f.measure in ("target_achievement", "net_coverage") and f.place in (None, book.root)), None)
    own = (main.cycle, main.day) if main else (None, None)
    for f in book.facts.values():
        if f.value is None or f.hidden or f.unit == "points":
            continue
        name = lambda i: book.names[i].text if i and i in book.names else None
        label = {"day": "Coverage of the target" if f.day == "these-days" else "Coverage of the day's target"}.get(f.target_kind, f.label) if f.measure == "target_achievement" else ("Target" if f.day == "these-days" else "Day's target") if f.measure == "target" and f.target_kind == "day" else ("Target" if f.day == "these-days" else "Day's target") + " in places with no records" if f.day and f.measure in ("target_without_records", "target_nets_without_records") else FULLER.get(f.measure, FULLER.get("n_facilities_low") if f.measure.startswith("n_facilities_low_") else f.label)
        g = {"part": f.id, "partTitle": f.label, "measure": f.measure + (":day" if f.day else ""), "label": label, "value": f.value, "percent": f.unit == "percent", "shown": show(f, book), "place": (book.campaign if book.root and not f.place else "") if f.place in (None, book.root) else name(f.place) if f.place != "unplaced" else "",
             "kind": {"lga": "District", "ward": "Ward", "facility": "Health facility"}.get(f.level, "") if f.place not in (None, book.root) else "", "within": (name(book.names[f.place].parent) or "") if f.place in book.names else "", "ofTarget": f.measure in TARGET, "headline": f.place in (None, book.root) and (f.cycle, f.day) in (own, (None, None)) and "op" not in f.source}
        if (f.cycle or f.day) and f.target_kind != "campaign":
            g["period"] = "these days" if f.day == "these-days" else name(f.day) or name(f.cycle) or f.day or f.cycle
        elif f.cycle and f.measure in ("whole_target", "whole_coverage"):     # "the whole target for Cycle 3" is that cycle's, not the campaign's
            g["period"], g["label"] = name(f.cycle) or f.cycle, "Target for the whole cycle" if f.measure == "whole_target" else "Coverage of the target for the whole cycle so far"
        figs.append(g)
        by[f.id] = g
    trends, spreads = [], []
    for t in book.tables.values():
        for c in [c for c in t.columns if c.key in RATIOS]:
            got = [book.facts[r.cells[c.key]] for r in t.rows if r.cells.get(c.key) in by and r.name != "unplaced"]
            low = bool(LOW_IS_GOOD.search(c.key))
            if t.level == "cycle" and len(got) > 1 and c.key in RATIOS:
                trends.append({"part": t.id, "partTitle": "", "measure": c.key, "label": c.label, "from": by[got[0].id], "to": by[got[-1].id], "lowIsGood": low})
            if t.level in ("lga",) and t.id in ("areas", "missed_areas", "sync_areas") and len(got) > 1:
                got = sorted((g for g in got if (g.records or 0) >= 10), key=lambda f: f.value)
                if len(got) > 1:
                    spreads.append({"measure": got[0].measure + (":day" if got[0].day else ""), "part": by[got[0].id]["part"], "label": c.label, "by": "District", "low": by[got[0].id], "high": by[got[-1].id], "adds": c.unit == "count", "lowIsGood": low})
    return {"area": [book.names[book.root].text] if book.root in book.names else [], "figures": figs, "trends": trends, "spreads": spreads, "lines": [0.7, 0.95]}


def soft_start(t, names):
    """An ordinary first word ("Across", "Another") has a capital only because it comes first. Without it, the reader doesn't take it for a place."""
    w = t.split(" ", 1)[0].strip(",")
    return t if not w[:1].isupper() or w.isupper() or any(n.startswith(w) for n in names) else t[0].lower() + t[1:]


def stand_ins(names):
    """A place whose name holds another place's name ("Amberley North" beside "Amberley") gets a stand-in, because the app's checker reads the shorter one inside it."""
    long = [n for n in names if any(o != n and re.search(rf"\b{re.escape(o)}\b", n) for o in names)]
    # unlike each other, because the app's checker takes near-alike names for one place spelled two ways
    word = lambda n: "Q" + "".join(chr(97 + int(c, 16) + 5) for c in hashlib.sha256(n.encode()).hexdigest()[:9])
    return {n: word(n) for n in sorted(dict.fromkeys(long), key=len, reverse=True)}


def not_ready() -> str:
    """Why the second reader can't work here, in a few words, or nothing. It is really loaded once, so a file that the checker itself needs is noticed too."""
    if not CLAIMS.exists():
        return "ui/shared/claims/claims.ts is missing"
    try:
        r = subprocess.run([NODE, "--input-type=module", "-e", SCRIPT, str(CLAIMS)], input='{"texts": ["All is well."], "facts": {"figures": [], "trends": [], "spreads": [], "lines": [0.7, 0.95]}}', capture_output=True, text=True, timeout=60)
    except subprocess.TimeoutExpired:
        return "it did not answer within a minute"
    except OSError:
        return "Node is missing"
    if r.returncode == 0:
        return ""
    gone = re.search(r"Cannot find module '[^']*?((?:app|ui)/[^']+)'", r.stderr)
    return f"{gone[1]} is missing" if gone else "the checker did not load"


def second_reader(texts: dict[str, str], book: FactBook) -> tuple[list[Failure], bool]:
    """English only. Returns the failures and whether it could run at all."""
    if not CLAIMS.exists() or not texts:
        return [], False
    names = [n.text for n in book.names.values()]
    swap = stand_ins([n.text for n in book.names.values() if n.level in ("lga", "ward", "facility")])
    facts = figures(book)
    for g in facts["figures"]:
        g["place"], g["within"] = swap.get(g["place"], g["place"]), swap.get(g["within"], g["within"])
    inside = book.names[book.within].text if book.within in book.names else None
    def away(t):
        if book.campaign and t.startswith(book.campaign):     # the "nets" in "Bed nets 2026" are a name, not a measure
            t = "The campaign" + t[len(book.campaign):]
        if inside:          # every total is this state's, so naming it adds nothing the other checker has to know
            t = re.sub(rf"^{re.escape(inside)}\b", "The campaign", t.replace(f" in {inside}", "")).replace(inside, "the campaign")
        for a, b in swap.items():
            t = re.sub(rf"\b{re.escape(a)}\b", b, t)
        return t
    def back(t):
        for a, b in swap.items():
            t = t.replace(b, a)
        return t
    got = None
    for wait in (20, 60):        # a busy machine gets a second, longer try; after that the text has been read once only, and the document waits
        try:
            r = subprocess.run([NODE, "--input-type=module", "-e", SCRIPT, str(CLAIMS)], input=json.dumps({"texts": [soft_start(away(t), [*names, *swap.values()]) for t in texts.values()], "facts": facts}), capture_output=True, text=True, timeout=wait)
            got = json.loads(r.stdout)
            break
        except subprocess.TimeoutExpired:
            continue
        except (OSError, ValueError):
            break
    if got is None:
        return [], False
    out = []
    for k, r in zip(texts, got):
        out += [Failure(check=f"second reader: {i['kind']}", where=k, text=texts[k], why=back(i["why"])) for i in r["issues"]]
        for v in r["sentences"]:
            # an empty list of issues is not a pass: a sentence nobody could tie to a figure stops too
            if v["result"] == "unchecked":
                out.append(Failure(check="second reader: unchecked", where=k, text=texts[k], why="Nobody could tie this to a figure" + (": " + ", ".join(f"“{w}”" for w in v["loose"][:5]) if v["loose"] else "") + "."))
            elif v["result"] == "contradicts" and not r["issues"]:
                out.append(Failure(check="second reader: contradicts", where=k, text=texts[k], why=f"“{v['said']}” does not agree with the figures."))
    return out, True

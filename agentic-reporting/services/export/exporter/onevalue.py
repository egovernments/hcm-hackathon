"""One value beside a target. A share of the target counts only facilities that have one, so the count beside it, or beside the target itself, is that
same count, under its own name. What was done where there is no target stands in a column or line of its own, and nothing is subtracted here:
every number is asked for by its measure. A count that stands alone still counts everybody.
A report for partners keeps the count that the data service gives it."""
from .answer import ratio
from .lens import Refused
from .silent import COUNTS

HALF, REST = "_in_coverage", "_without_target"
BOTH = "Everyone treated, also where there is no target. The percentage leaves those places out."  # the catalogue's note under the count of everybody


def measures(q):
    return [m for m in [q.get("measure"), *(q.get("measures") or [])] if isinstance(m, str)]


def pairs(defs, w, cfg):
    """{the whole count: (the count with a target, the count without one, what it stands beside)}, read from the formulas of the shares."""
    out = {}
    for k in w.measures:
        top, bottom = ratio(k, defs, w, cfg) or ("", "")
        whole, rest = cfg["small_counts"]["twins"].get(top, top.replace(HALF, "")), top.replace(HALF, REST)
        if top.endswith(HALF) and whole in w.measures and rest in w.measures and whole not in COUNTS:
            out.setdefault(whole, (top, rest, set()))[2].update((k, bottom))
    return out


def sections(given, defs, w, cfg, partner, ask):
    """The parts of a report with the right count in each question. `ask` gives one figure for the whole report."""
    out = list(given)
    if partner:
        return out
    fits = lambda s: isinstance(s.get("query"), dict) and s["query"].get("kind") in ("value", "breakdown", "series") and not s["query"].get("compute") and "_given" not in s["query"]
    single = {m for s in out if fits(s) and s["query"]["kind"] == "value" for m in measures(s["query"])}  # single figures are read as one block
    for whole, (half, rest, beside) in pairs(defs, w, cfg).items():
        hit = [s for s in out if fits(s) and whole in measures(s["query"]) and beside & (single if s["query"]["kind"] == "value" else set(measures(s["query"])))]
        if not hit:
            continue
        try:
            some = ask(rest)
        except Refused:
            continue  # this person isn't given the two halves
        for s in hit:
            i, q = out.index(s), s["query"]
            new = {**q, "measure": half if q.get("measure") == whole else q.get("measure")}
            more = [half if m == whole else m for m in q.get("measures") or []]
            alone = q["kind"] == "value"
            if some and not alone and rest not in more:
                more.insert(more.index(half) + 1 if half in more else 0, rest)
            if more:
                new["measures"] = [m for m in dict.fromkeys(more) if m != new["measure"]]
            out[i] = {**s, "query": new}
            if alone and q.get("measure") == whole:
                out[i].update(title=w.label(half), note=(s.get("note") or "").replace(BOTH, "").strip())
                if some and rest not in single:
                    out.insert(i + 1, {**{k: v for k, v in s.items() if k != "note"}, "id": f"{s.get('id') or i}-{rest}", "title": w.label(rest), "query": {**q, "measure": rest}})
                    single.add(rest)
    return out

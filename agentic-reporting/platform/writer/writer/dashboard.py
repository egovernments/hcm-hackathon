"""A dashboard as a starting point. It says what people looked at; it doesn't say what is true. We take its filters, its measures
and its order. Its titles are quoted, never used as our words. Every figure is asked for again.

Reads the neutral report model or a plain report spec: both have `sections`."""
import re

from .data import approved, RATIOS
from .words import clean

CLAIM = re.compile(r"\d|%|\b(?:surpass|exceed|best|worst|improv|success|excellent|fail|increas|decreas|dropped|rose|fell|met|every \w+ (?:was|reach|met|surpass)|dépass|amélior|meilleur|pire|succès|hausse|baisse|tous|toutes|jamais)\w*|\b(?:ignore|disregard|system prompt|instruction|ignor[ez]+)\b", re.I)
LEVEL = {"lga": "lga", "cycle": "cycle", "facility": "facility", "ward": "ward"}
WHY = {"en": {"no_measure": "It uses “{m}”, which is not one of our measures.", "no_split": "It splits the figures by “{m}”, which this report can't do.", "filter": "It has its own filter ({m}). Without it the figures would mean something else.", "period": "It covers its own dates, not those of this report.",
              "text": "It is a block of text, written by hand. Nobody checked it, so it is not repeated.", "rows": "It lists single records. A report shows totals only.", "partner": "It is not for partners.", "column": "One part of the table is left out: {m}. It is not one of our measures, or it is a change, which this report gives in points.", "more": "The dashboard has more parts than one document can hold."},
       "fr": {"no_measure": "Il utilise « {m} », qui ne fait pas partie de nos mesures.", "no_split": "Il répartit les chiffres par « {m} », ce que ce rapport ne permet pas.", "filter": "Il a son propre filtre ({m}). Sans lui, les chiffres auraient un autre sens.", "period": "Il porte sur ses propres dates, pas sur celles de ce rapport.",
              "text": "C'est un texte rédigé à la main. Personne ne l'a vérifié : il n'est donc pas repris.", "rows": "Il énumère des enregistrements un par un. Un rapport ne montre que des totaux.", "partner": "Il n'est pas destiné aux partenaires.", "column": "Une partie du tableau est laissée de côté : {m}. Ce n'est pas une de nos mesures, ou c'est un écart, donné ici en points.", "more": "Le tableau de bord compte plus d'éléments qu'un document ne peut en contenir."}}


def claims(title):
    """Does a title say something that would need a check?"""
    return bool(CLAIM.search(re.sub(r"\b(?:cycles?|days?|smc|cycle|jours?)\s*\d+(?:\s*(?:to|-|,|and|à|et)\s*\d+)*|\b(?:19|20)\d\d\b", "", title or "", flags=re.I)))


def one(f, name):
    v = f.get("value")
    v = v[0] if isinstance(v, list) and len(v) == 1 else v
    return v if f.get("op", "eq") in ("eq", "in") and isinstance(v, str) else None


def read(model: dict) -> dict:
    """{brief: fields for a Brief, sections, lost}. Unknown parts are listed, never dropped in silence."""
    if not isinstance(model, dict) or not isinstance(model.get("sections"), list):
        raise ValueError("This is not a report model: it has no list of sections.")
    top, own = {}, []
    for f in model.get("filters") or []:
        d = f.get("dimension")
        v = one(f, d)
        if d in ("campaign", "lga", "cycle", "campaign_day") and v:
            top[{"lga": "area", "campaign_day": "day"}.get(d, d)] = v
        else:
            own.append(clean(f"{d}", 60))
    camp = clean(model.get("campaign") or top.get("campaign") or next((one(f, "campaign") for s in model["sections"] for f in ((s.get("query") or {}).get("filters") or []) if f.get("dimension") == "campaign"), None) or "", 80)
    brief = {"design": "dashboard", "campaign": camp, "audience": "partner" if model.get("audience") == "partner" else "internal", **{k: clean(v, 80) for k, v in top.items() if k != "campaign"}}
    ok, out, lost = approved(), [], [{"title": "", "why": "filter", "m": x} for x in own]
    for i, s in enumerate(model["sections"]):
        if not isinstance(s, dict):
            continue
        q, title = s.get("query") or {}, clean(s.get("title"), 140)
        miss = lambda why, m="": lost.append({"title": title, "why": why, "m": clean(m, 60)})
        if s.get("show") == "text" or s.get("kind") in ("text", "conclusion"):
            miss("text")
            continue
        if q.get("kind") == "rows" or s.get("kind") == "issues":
            miss("rows")
            continue
        ms = [m for m in [q.get("measure"), *(q.get("measures") or [])] if isinstance(m, str)]
        gone = [m for m in ms[1:] if m not in ok or m.endswith("_change")]      # a change between two percentages is in points: said in the text, not in a column
        good = [m for m in ms if m in ok and m not in gone]
        if not good or ms[0] not in ok:
            miss("no_measure", (ms or [clean((s.get("native") or {}).get("metric") if isinstance(s.get("native"), dict) else "", 60) or title])[0])
            continue
        if brief["audience"] == "partner" and not ok[ms[0]].get("partnerSafe"):
            miss("partner")
            continue
        extra = [f for f in q.get("filters") or [] if not (one(f, "") and one(f, "") == {**top, "lga": top.get("area"), "campaign": camp, "campaign_day": top.get("day")}.get(f.get("dimension")))]
        if extra:
            miss("filter", ", ".join(str(f.get("dimension")) for f in extra))
            continue
        t = q.get("time")
        if t and any(t.get(k) is not None for k in ("from", "to", "last", "period")):
            miss("period")
            continue
        kind, dim = q.get("kind"), q.get("dimension")
        if kind == "breakdown" and dim not in LEVEL:
            miss("no_split", dim or "")
            continue
        if kind not in ("value", "breakdown", "series"):
            miss("no_split", kind or "")
            continue
        if len(out) >= 14:
            miss("more")
            continue
        # a percentage always travels with the two counts it is made of
        need = [x for m in good for x in (m, *RATIOS.get(m, ()), *(("target",) if m.startswith("achievement_") else ()))]
        out.append({"id": f"d{i}", "title": title, "claims": claims(title), "level": LEVEL[dim] if kind == "breakdown" else "day" if kind == "series" else "value", "measures": good[:6], "need": [m for m in dict.fromkeys(need) if m in ok][:11],
                    "missing": [clean(ok.get(m, {}).get("label", m), 60) for m in gone]})
    return {"brief": brief, "name": clean(model.get("title"), 140), "sections": out, "lost": lost}

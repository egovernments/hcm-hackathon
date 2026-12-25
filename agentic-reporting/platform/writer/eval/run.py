"""Runs the evaluation set and scores each document with docs/DESIGN.md's ten checks.
  .venv/bin/python eval/run.py                         rules only, no cost
  ANTHROPIC_API_KEY=... .venv/bin/python eval/run.py --model claude-sonnet-5-6 --only one-weak-district,falling
Keeps eval/results-<writer>.json and, for the pages, runs/."""
import argparse, json, os, re, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
os.environ.setdefault("WRITER_RUNS", str(HERE / "runs"))
os.environ.setdefault("WRITER_KEEP", "120")       # its own folder only
sys.path[:0] = [str(HERE), str(HERE.parent)]
from cases import cases
from writer import provider
from writer.checkers.run import sentences_of
from writer.data import LensSource
from writer.run import Run
from writer.types import Brief
from writer.words import fill


def text_of(run):
    """Everything a reader sees in words, one item a line."""
    d, book, lang = run.draft, run.book, run.brief.language
    out = [fill(s.text, book, lang) for s in sentences_of(d)]
    for b in d.blocks:
        out += [b.note] + [c.get("text", "") for r in b.table.get("rows", []) for c in r["cells"]] + [c["label"] for c in b.table.get("columns", [])] if b.table else [b.note]
    return [x for x in out if x]


def judge(c, run):
    m, wrong = run.meta, []
    lines = text_of(run) if (run.dir / "draft.json").exists() else []
    want = c["state"]
    if want == "no records":
        n = m.get("notice") or {}
        made = [p.name for p in run.dir.iterdir() if p.suffix in (".pdf", ".png") or p.name in ("draft.json", "findings.json")]
        if m["state"] != want or made:
            wrong.append(f"state is {m['state']}, and it made {made or 'nothing'}: with no records there must be no document")
        return wrong + [f"does not say “{x}”, but {n}" for x in c["says"] if x not in (n.get("title"), n.get("last"))]
    blocked = run.dir.joinpath("facts.json").exists() and any(p.blocks for p in run.book.problems)
    if want == "ready" and (m["state"] != "ready" or blocked):
        wrong.append(f"state is {m['state']}{', stopped on the data' if blocked else ''}, expected ready")
    if want == "needs work" and m["state"] == "ready" and not blocked:
        wrong.append("the data contradicts itself and the document says nothing")
    for p in c["say"]:
        if not any(re.search(p, x) for x in lines):
            wrong.append(f"never says /{p}/")
    for p in c["never"]:
        if hit := next((x for x in lines if re.search(p, x)), None):
            wrong.append(f"says /{p}/: “{hit[:110]}”")
    return wrong


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--model")
    a.add_argument("--only", default="")
    a.add_argument("--show", action="store_true")
    a = a.parse_args()
    model = provider.ClaudeProvider(a.model) if a.model else None
    only, out = [x for x in a.only.split(",") if x], []
    for c in cases():
        if only and c["name"] not in only:
            continue
        t = time.time()
        r = Run.create(Brief(**c["brief"]), model=bool(model))
        try:
            r.go(c["source"] or LensSource(c["reader"] or "national"), model)
        except Exception as x:
            out.append({"case": c["name"], "wrong": [f"crashed: {type(x).__name__}: {x}"], "score": 0, "stop": [], "state": "stopped", "run": r.id})
            print(f"CRASH {c['name']}: {type(x).__name__}: {x}")
            continue
        s = time.time() - t
        v, w = r.view(), r.load("writing", {})
        wrong = judge(c, r)
        calls = [*(w.get("calls") or []), *([o["use"]] if (o := r.load("opinion")) and o.get("use") else [])]
        if c["state"] == "no records":
            out.append({"case": c["name"], "why": c["why"], "wrong": wrong, "state": r.meta["state"], "notice": r.meta.get("notice"), "score": None, "run": r.id})
            print(f"{'ok  ' if not wrong else 'FAIL'} {c['name']:24}  no document, {s:.1f}s: {(r.meta.get('notice') or {}).get('title')}. {(r.meta.get('notice') or {}).get('last')} {'; '.join(wrong)}", flush=True)
            continue
        fails = [f["why"] for f in r.load("report", {}).get("failures", []) if f["severity"] == "fail"]
        out.append({"case": c["name"], "design": r.brief.design, "why": c["why"], "wrong": wrong, "score": v["score"]["total"], "stop": v["score"]["stop"], "lost": {x["name"]: x["why"] for x in v["score"]["checks"] if x["points"] < 2}, "state": v["state"], "pages": v["pages"], "seconds": round(s, 1),
                    "usd": round(sum(x["usd"] for x in calls), 4), "share": w.get("share"), "rejected": len(w.get("rejected") or []), "fixed": len(w.get("fixed") or []), "replaced": len(w.get("replaced") or []), "why_rules": w.get("why"), "words": v["score"]["words"], "fails": fails[:4], "opinion": (r.load("opinion") or {}).get("remarks"), "run": r.id})
        x = out[-1]
        print(f"{'ok  ' if not wrong else 'FAIL'} {c['name']:24} {x['score']:2}/20 {x['state']:11} {x['pages']}p {x['seconds']:5}s ${x['usd']:.3f} {'; '.join(wrong)} {x['stop'] or ''} {fails[:2] or ''}", flush=True)
        if a.show:
            for line in text_of(r)[:60]:
                print("      ", line)
    name = (a.model or "rules") + ("-some" if only else "")
    (HERE / f"results-{name}.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    n = sum(not x["wrong"] for x in out)
    print(f"{n} of {len(out)} cases right. Average score {sum(x['score'] for x in out if x['score'] is not None) / max(1, sum(x['score'] is not None for x in out)):.1f} of 20. {sum(x.get('usd', 0) for x in out):.3f} dollars.")


main()

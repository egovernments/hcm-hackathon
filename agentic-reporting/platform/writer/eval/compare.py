"""Rules, Sonnet and Opus on the same ten cases, twice for the models. Writes eval/compare.jsonl and, for a blind reader, one folder
of shuffled texts with no writer's name. The key to the shuffle is kept apart. Only made-up campaigns: fixtures, and the test data on 8535.
  ANTHROPIC_API_KEY=... .venv/bin/python eval/compare.py run claude-sonnet-5-6
  .venv/bin/python eval/compare.py blind OUTDIR ; .venv/bin/python eval/compare.py table [PICKS.json]"""
import json, os, random, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
os.environ["WRITER_RUNS"] = str(HERE / "compare-runs")
os.environ.setdefault("WRITER_KEEP", "400")
os.environ.setdefault("WRITER_DAILY_USD", "4.7")
sys.path[:0] = [str(HERE), str(HERE.parent)]
from cases import cases
from writer import data, provider, run as R
from writer.types import Brief
from writer.words import fill

TEN = {"live-minister": "minister", "one-day": "minister", "late-sync": "minister", "french-minister": "minister", "live-district": "district", "over-target": "district", "live-review": "review", "refusals-in-one-ward": "review", "bed-nets-partner": "review", "hostile-title": "dashboard"}
OUT = HERE / "compare.jsonl"
assert data.LENS.endswith(":8535"), "only the made-up data on 8535 may go to a model"


def text(run):
    d, b, lang = run.draft, run.book, run.brief.language
    say = lambda s: fill(s["text"] if isinstance(s, dict) else s.text, b, lang)
    out = ["# " + say(d.title), ""]
    for x in d.blocks:
        if x.kind == "heading":
            out += ["", "## " + x.note]
        elif x.kind == "chart":
            out += [f"[Chart: {say(x.title) if x.title else x.note}]"]
        elif x.kind == "table":
            out += [f"[Table: {x.note}]"]
        elif x.kind == "actions":
            out += ["", "## " + x.note] + [say(s) for s in x.sentences] + [f"- {say(i['what'])} ({i['who']}) Reason: {say(i['because'])}" for i in x.items]
        elif x.sentences:
            out += (["", "## " + x.note] if x.note and x.kind != "method" else []) + [" ".join(say(s) for s in x.sentences)]
    return "\n".join(out).strip() + "\n"


def go(name):
    model = None if name == "rules" else provider.ClaudeProvider(name)
    R.opinion = lambda *a: ([], {"usd": 0, "model": "off"})          # the page review is another question, tried apart
    done = {(x["case"], x["writer"], x["round"]) for x in map(json.loads, OUT.read_text().splitlines())} if OUT.exists() else set()
    for n in (1, 2) if model else (1,):
        for c in cases():
            if c["name"] not in TEN or (c["name"], name, n) in done:
                continue
            t = time.time()
            r = R.Run.create(Brief(**c["brief"]), model=bool(model)).go(c["source"] or data.LensSource("national"), model)
            w, v = r.load("writing", {}), r.view()
            calls = w.get("calls") or []
            x = {"case": c["name"], "type": TEN[c["name"]], "writer": name, "round": n, "state": r.meta["state"], "score": v["score"]["total"], "faults": v["score"]["faults"], "rejected": len(w.get("rejected") or []), "fixed": len(w.get("fixed") or []), "replaced": len(w.get("replaced") or []), "share": w.get("share"),
                 "fell_back": w.get("why") if w.get("writer") == "rules" and model else None, "usd": round(sum(k["usd"] for k in calls), 4), "model_s": round(sum(k["seconds"] for k in calls), 1), "all_s": round(time.time() - t, 1), "words": v["score"]["words"], "pages": v["pages"], "run": r.id}
            with open(OUT, "a") as f:
                f.write(json.dumps(x, ensure_ascii=False) + "\n")
            print(json.dumps({k: x[k] for k in ("case", "writer", "round", "score", "rejected", "replaced", "usd", "model_s", "fell_back")}), flush=True)
            if x["fell_back"] and x["fell_back"].startswith("budget"):
                sys.exit("stopped: the day's limit is reached")


def blind(folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    rows, key, rnd = [json.loads(x) for x in OUT.read_text().splitlines()], {}, random.SystemRandom()
    items = [(c, n) for c in TEN for n in (1, 2)]
    rnd.shuffle(items)
    for i, (c, n) in enumerate(items, 1):
        got = [x for x in rows if x["case"] == c and (x["writer"] == "rules" or x["round"] == n)]
        if len(got) < 3:
            continue
        rnd.shuffle(got)
        parts = [f"READER: {({'minister': 'a minister with one minute', 'district': 'a district health officer deciding where to go this week', 'review': 'a programme manager or partner reviewing the campaign', 'dashboard': 'someone who asked for their dashboard as a document'})[TEN[c]]}\n"]
        for letter, x in zip("ABC", got):
            parts.append(f"===== DOCUMENT {letter} =====\n" + text(R.Run(x["run"])))
            key[f"{i:02}{letter}"] = [x["writer"], c, n]
        (folder / f"set-{i:02}.txt").write_text("\n".join(parts))
    (HERE / "blind-key.json").write_text(json.dumps(key, indent=0))
    print(len(items), "sets")


def table(picks=None):
    rows = [json.loads(x) for x in OUT.read_text().splitlines()]
    key = json.loads((HERE / "blind-key.json").read_text()) if picks else {}
    won = {}
    for p in json.loads(Path(picks).read_text()) if picks else []:
        s = f"{int(p['set']):02}"
        t = TEN[key[s + "A"][1]]
        w = "tie" if p["pick"].lower().startswith("tie") else key[s + p["pick"]][0]
        won.setdefault(t, {}).setdefault(w, []).append(f"{key[s + 'A'][1]}: {p['why']}")
    m = lambda xs: sum(xs) / max(1, len(xs))
    for t in dict.fromkeys(TEN.values()):
        for w in dict.fromkeys(x["writer"] for x in rows):
            g = [x for x in rows if x["type"] == t and x["writer"] == w]
            if g:
                print(f"{t:10} {w:18} n={len(g)} score {m([x['score'] for x in g]):.1f} rejected {m([x['rejected'] for x in g]):.1f} replaced {m([x['replaced'] for x in g]):.1f} ${m([x['usd'] for x in g]):.3f} {m([x['model_s'] for x in g]):.0f}s fell back {sum(bool(x['fell_back']) for x in g)} not ready {sum(x['state'] != 'ready' for x in g)} picks {len(won.get(t, {}).get(w, []))}")
        if won.get(t, {}).get("tie"):
            print(f"{t:10} ties {len(won[t]['tie'])}")


if __name__ == "__main__":
    {"run": lambda: go(sys.argv[2]), "blind": lambda: blind(sys.argv[2]), "table": lambda: table(*sys.argv[2:3])}[sys.argv[1]]()

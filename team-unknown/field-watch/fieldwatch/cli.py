"""Command line: generate data, run the rules, replay a supervisor day, tune, compare.

  python -m fieldwatch.cli generate --out data/seed
  python -m fieldwatch.cli demo --data data/seed --out out
"""
import argparse
import json
from pathlib import Path

from . import alerts, dataset, engine, metrics, tune
from .generate import generate
from .simulate import simulate_supervisors
from .store import Store


def run_pass(ds, rules_path, db_path, label, outbox=None):
    rules, version = engine.load_rules(rules_path)
    if Path(db_path).exists():
        Path(db_path).unlink()
    store = Store(db_path)
    engine.run(ds, rules, store, version)
    sent = alerts.dispatch(store, ds, alerts.OutboxEmail(outbox)) if outbox else []
    simulate_supervisors(store, ds)
    m = metrics.compute(store, ds)
    print(metrics.format_report(m, f"{label} (rules v{version}); {len(sent)} alerts sent"))
    return store, rules, m


def demo(data, out, rules_path):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    ds = dataset.load(data)
    store1, rules, m1 = run_pass(ds, rules_path, out / "pass1.db", "PASS 1: default rules",
                                 outbox=out / "outbox")
    sugg = tune.suggest(store1, rules)
    print("\nSuggested rule changes from supervisor dismissals:")
    for s in sugg:
        print(f"  {s['rule_id']}.{s['param']}: {s['current']} -> {s['suggested']}  ({s['note']})")
    tuned = out / "tuned_rules.yml"
    v = tune.apply(rules_path, sugg, tuned)
    print(f"\nApplied (no code change) -> {tuned} (version {v})\n")
    _, _, m2 = run_pass(ds, tuned, out / "pass2.db", "PASS 2: tuned rules")
    # Honest check: the tuned thresholds were fitted on the day above, so also score them
    # (and the untouched defaults) on a different simulated day with fresh random noise.
    hold_dir = out / "holdout"
    generate(hold_dir, seed=ds.meta["seed"] + 1)
    hds = dataset.load(hold_dir)
    print("HOLD-OUT DAY (new random seed), flags only, before any supervisor action:")
    hold = {}
    for name, path in (("default rules", rules_path), ("tuned rules", tuned)):
        r, v = engine.load_rules(path)
        st = Store()
        engine.run(hds, r, st, v)
        simulate_supervisors(st, hds)
        hm = metrics.compute(st, hds)
        hold[name] = hm
        print(f"  {name}: {hm['flags']} flags, recall {hm['recall_pct']}%, "
              f"precision {hm['precision_pct']}%, dismissal rate {hm['dismissal_rate_pct']}%")
    (out / "metrics.json").write_text(json.dumps(
        dict(pass1=m1, pass2=m2, holdout=hold, suggestions=sugg), indent=2, default=str))
    return m1, m2


def main(argv=None):
    ap = argparse.ArgumentParser(prog="fieldwatch")
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("generate")
    g.add_argument("--out", default="data/seed")
    g.add_argument("--seed", type=int, default=7)
    d = sub.add_parser("demo")
    d.add_argument("--data", default="data/seed")
    d.add_argument("--out", default="out")
    d.add_argument("--rules", default="rules/default.yml")
    a = ap.parse_args(argv)
    if a.cmd == "generate":
        print("wrote", generate(a.out, a.seed))
    else:
        demo(a.data, a.out, a.rules)


if __name__ == "__main__":
    main()

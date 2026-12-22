"""The measurements the brief asks for, computed from the store (not typed in by hand)."""
from statistics import median

MIN = 60_000


def _med(xs):
    return round(median(xs), 1) if xs else None


def compute(store, ds):
    flags = store.flags()
    closed = [f for f in flags if f["status"] == "CLOSED"]
    dismissed = [f for f in flags if f["status"] == "DISMISSED"]
    per_rule = {}
    for f in flags:
        r = per_rule.setdefault(f["rule_id"], dict(flags=0, dismissed=0))
        r["flags"] += 1
        r["dismissed"] += f["status"] == "DISMISSED"
    for r in per_rule.values():
        r["dismissal_rate_pct"] = round(100 * r["dismissed"] / r["flags"], 1)

    out = dict(
        flags=len(flags), closed=len(closed), dismissed=len(dismissed),
        median_event_to_flag_min=_med([(f["detected_ts"] - f["event_ts"]) / MIN for f in flags]),
        median_flag_to_closure_min=_med([(f["closed_ts"] - f["detected_ts"]) / MIN for f in closed]),
        dismissal_rate_pct=round(100 * len(dismissed) / len(flags), 1) if flags else None,
        per_rule=per_rule)

    if len(ds.truth):
        planted = {(r.check, r.subject_id) for r in ds.truth.itertuples() if r.kind == "planted"}
        flagged = {(f["check"], f["subject_id"]) for f in flags}
        caught = planted & flagged
        tp_flags = sum((f["check"], f["subject_id"]) in planted for f in flags)
        out.update(
            planted_total=len(planted), planted_caught=len(caught),
            recall_pct=round(100 * len(caught) / len(planted), 1),
            precision_pct=round(100 * tp_flags / len(flags), 1) if flags else None,
            missed=sorted(planted - flagged))
    return out


def format_report(m, title):
    lines = [f"== {title} ==",
             f"flags raised: {m['flags']}  (closed {m['closed']}, dismissed {m['dismissed']})",
             f"median event -> flag:   {m['median_event_to_flag_min']} min",
             f"median flag -> closure: {m['median_flag_to_closure_min']} min",
             f"dismissal rate:         {m['dismissal_rate_pct']}%"]
    if "recall_pct" in m:
        lines += [f"planted anomalies caught: {m['planted_caught']}/{m['planted_total']} "
                  f"(recall {m['recall_pct']}%)",
                  f"precision: {m['precision_pct']}%  (flags that match a planted anomaly)"]
        if m["missed"]:
            lines.append(f"missed: {m['missed']}")
    lines.append("dismissals by rule: " + ", ".join(
        f"{k} {v['dismissed']}/{v['flags']}" for k, v in sorted(m["per_rule"].items())))
    return "\n".join(lines)

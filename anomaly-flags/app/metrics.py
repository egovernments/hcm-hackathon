"""The three headline metrics plus accuracy against planted anomalies. All computed from data in the DB."""
import re
import statistics as st

from . import config as C
from .visibility import team_worker_ids


def _med(xs):
    return round(st.median(xs), 1) if xs else None


def compute(db, now, team_ids=None):
    """Metrics for the given teams. team_ids=None means every team (manager view); an empty list means none."""
    if team_ids is None:
        flags = db.all("SELECT * FROM flags WHERE status!='SUPERSEDED'")
        planted = db.all("SELECT * FROM planted")
    elif not team_ids:
        flags, planted = [], []
    else:
        ph = ",".join("?" * len(team_ids))
        flags = db.all(f"SELECT * FROM flags WHERE status!='SUPERSEDED' AND team_id IN ({ph})", list(team_ids))
        planted = db.all(f"SELECT p.* FROM planted p JOIN workers w ON w.id=p.worker_id WHERE w.team_id IN ({ph})", list(team_ids))
    if team_ids:                                  # a planted label can name a worker of a team the caller may not see
        mine = team_worker_ids(db, team_ids)
        planted = [p if set(re.findall(r"W-\d+", p["label"])) <= mine else {**p, "label": "match involving another team"}
                   for p in planted]
    e2f = [(f["flagged_sim"] - f["event_ts"]) / 60 for f in flags]
    done = [f for f in flags if f["status"] in ("CLOSED", "DISMISSED") and f["closed_sim"]]
    f2c_sim = [(f["closed_sim"] - f["flagged_sim"]) / 60 for f in done]
    f2c_wall = [f["closed_wall"] - f["flagged_wall"] for f in done]
    closed = sum(f["status"] == "CLOSED" for f in flags)
    dismissed = sum(f["status"] == "DISMISSED" for f in flags)
    per_rule = {}
    for f in flags:
        d = per_rule.setdefault(f["rule_id"], {"raised": 0, "closed": 0, "dismissed": 0, "open": 0})
        d["raised"] += 1
        if f["status"] == "CLOSED":
            d["closed"] += 1
        elif f["status"] == "DISMISSED":
            d["dismissed"] += 1
        else:
            d["open"] += 1
    for d in per_rule.values():
        fin = d["closed"] + d["dismissed"]
        d["dismissal_rate"] = round(100 * d["dismissed"] / fin, 1) if fin else None

    real = [p for p in planted if not p["is_decoy"]]
    decoys = [p for p in planted if p["is_decoy"]]
    by = {}
    for f in flags:
        by.setdefault((f["rule_id"], f["worker_id"]), []).append(f)
    caught, rows = 0, []
    for p in real:
        fs = by.get((p["rule_id"], p["worker_id"]), [])
        hit = bool(fs)
        caught += hit
        first = min(fs, key=lambda f: f["flagged_sim"]) if fs else None
        rows.append({"rule": p["rule_id"], "worker": p["worker_id"], "label": p["label"], "caught": hit,
                     "flag_id": first["id"] if first else None,
                     "during_shift": bool(first and first["flagged_sim"] <= C.SHIFT_END),
                     "event_to_flag_min": round((first["flagged_sim"] - first["event_ts"]) / 60, 1) if first else None})
    matched = {f["id"] for p in real for f in by.get((p["rule_id"], p["worker_id"]), [])}
    decoy_fired = [p for p in decoys if by.get((p["rule_id"], p["worker_id"]))]
    gap = [f for f in flags if f["rule_id"] == "COVERAGE_GAP"]
    gap_during = [f for f in gap if f["flagged_sim"] <= C.SHIFT_END]
    return {
        "sim_now": now,
        "flags_raised": len(flags),
        "median_event_to_flag_min": _med(e2f),
        "median_flag_to_closure_min_sim": _med(f2c_sim),
        "median_flag_to_closure_sec_wall": round(st.median(f2c_wall), 1) if f2c_wall else None,
        "finished_flags": len(done), "closed": closed, "dismissed": dismissed,
        "dismissal_rate_pct": round(100 * dismissed / (closed + dismissed), 1) if closed + dismissed else None,
        "per_rule": per_rule,
        "accuracy": {
            "planted": len(real), "caught": caught,
            "recall_pct": round(100 * caught / len(real), 1) if real else None,
            "precision_pct": round(100 * len(matched) / len(flags), 1) if flags else None,
            "flags_not_matching_a_planted_anomaly": len(flags) - len(matched),
            "decoy_false_alarms_raised": len(decoy_fired), "decoys": len(decoys),
            "detail": rows,
        },
        "coverage_gaps": {"flagged_during_shift": len(gap_during), "flagged_after_shift": len(gap) - len(gap_during)},
        "notes": "Event->flag is measured from the moment the condition is first true on the server-side data "
                 "(phone clock for events; absence rules such as DOWN_SYNC start when the threshold is crossed). "
                 "Flag->closure is shown in simulated minutes and in wall-clock seconds, because the replay is compressed.",
    }

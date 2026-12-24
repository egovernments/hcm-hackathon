"""Campaign -> team -> worker totals: which problems happen most, and where.

Two sources, never mixed in one figure:
- `demo`: the flags in this application's database. A supervisor sees only their own team. Dismissed (false alarm) and superseded
  flags are left out, because they do not show a need to act.
- `hcm`: a file of totals made by data-platform/campaign_snapshot.py from the read-only HCM database. Managers only. It holds counts and
  running numbers, no ids; it has not been reviewed by anyone, so its figures are signals to check, like every flag.
  These are real people, so no figure may point at one of them: no worker is listed, a team with fewer than MIN_SHOWN workers is not
  listed, and a count from 1 to MIN_SHOWN - 1 is None ("few") with its rate, and is left out of the totals it could be worked out from.
"""
import json
import logging
import re
import threading
from collections import defaultdict
from pathlib import Path

from . import config as C
from .db import Db

log = logging.getLogger("anomaly.campaigns")
ALL_RULES = ("RATE", "LOAD_MISMATCH", "DUPLICATE_BENEFICIARY", "GEOFENCE", "COVERAGE_GAP", "ODD_HOURS", "DOWN_SYNC")


# "Where it likely sits". Fixed limits, chosen for these pages; they are not engine rules.
MIN_FLAGS = 30              # fewer than this says nothing about a pattern
HIGH_AREA = 1.5             # an area this many times above the campaign's own rate stands out
TOP = 10
MIN_SHOWN = 5               # HCM only: the smallest count, and the smallest team, that is shown


def _rate(n, deliveries):
    return round(1000 * n / deliveries, 2) if deliveries else None


def _groups(rows, rule, key, name):
    """The problem per area or team, highest rate first."""
    out = {}
    for r in rows:
        g = out.setdefault(r[key], {"id": r[key], "name": r[name], "count": 0, "deliveries": 0})
        g["count"] += r["counts"].get(rule, 0)
        g["deliveries"] += r["deliveries"]
    for g in out.values():
        g["per_1000"] = _rate(g["count"], g["deliveries"])
    return sorted(out.values(), key=lambda g: (-(g["per_1000"] or 0), g["name"]))


def _spread(rows, rule):
    """Is this problem with most workers, a few of them, or a few areas? A signal for where to look, not a cause."""
    by = defaultdict(int)
    for r in rows:
        by[r["id"]] += r["counts"].get(rule, 0)
    total, running, half = sum(by.values()), 0, 0
    for n in sorted(by.values(), reverse=True):
        if running * 2 >= total:
            break
        running, half = running + n, half + 1
    areas = _groups(rows, rule, "area", "area")
    average = _rate(total, sum(r["deliveries"] for r in rows)) or 0
    enough = total >= MIN_FLAGS
    for a in areas:
        a["high"] = enough and len(areas) > 2 and (a["per_1000"] or 0) >= HIGH_AREA * average
    hit = sum(n > 0 for n in by.values())
    high = [a for a in areas if a["high"]]
    if not enough:
        pattern = "too_few"
    elif hit <= 0.1 * len(by) and half <= 0.01 * len(by):
        pattern = "few_workers"
    elif hit >= 0.5 * len(by):
        pattern = "most_workers"
    elif sum(a["count"] for a in high) >= 0.4 * total:
        pattern = "few_areas"
    else:
        pattern = "spread"
    return {"pattern": pattern, "half_from": half, "areas": areas}


def _summary(workers, rules):
    """Totals for a group of worker rows {id, deliveries, counts}. One worker can have a row in several teams and is counted once."""
    deliveries = sum(w["deliveries"] for w in workers)
    everyone = {w["id"] for w in workers}
    problems = []
    for r in rules:
        n = sum(w["counts"].get(r, 0) for w in workers)
        if n:
            hit = len({w["id"] for w in workers if w["counts"].get(r)})
            problems.append({"rule_id": r, "count": n, "workers": hit, "workers_pct": round(100 * hit / len(everyone), 1),
                             "per_1000": _rate(n, deliveries)})
    problems.sort(key=lambda p: (-p["count"], p["rule_id"]))
    return {"workers": len(everyone), "flagged_workers": len({w["id"] for w in workers if any(w["counts"].values())}), "deliveries": deliveries, "flags": sum(p["count"] for p in problems), "problems": problems}


def _few(n):
    return None if 0 < n < MIN_SHOWN else n


def _hide(g, *also):
    """`g` with a small count as None, together with everything it could be worked out from."""
    return g if _few(g["count"]) is not None else {**g, "count": None, **dict.fromkeys(also)}


def _hide_summary(s):
    problems = [_hide(p, "workers", "workers_pct", "per_1000") for p in s["problems"]]
    problems = [{**p, "workers": None, "workers_pct": None} if p["workers"] and _few(p["workers"]) is None else p for p in problems]
    return {**s, "problems": problems, "flags": sum(p["count"] or 0 for p in problems), "flagged_workers": _few(s["flagged_workers"])}


def _hide_spread(s):
    areas = [_hide(a, "per_1000") for a in s["areas"]]
    return {**s, "half_from": _few(s["half_from"]), "areas": [{**a, "high": a["high"] and a["count"] is not None} for a in areas]}


def _big_teams(rows):
    """The rows of teams that are large enough to be shown."""
    people = defaultdict(set)
    for r in rows:
        people[r["team"]].add(r["id"])
    return [r for r in rows if len(people[r["team"]]) >= MIN_SHOWN]


class Snapshot:
    """The HCM totals file, read again when it changes. A missing file is normal; a damaged one is reported and never half used."""

    def __init__(self, path=None):
        self.path = path
        self._lock = threading.Lock()
        self._key, self._value = None, (None, None)

    def load(self):
        """(data or None, error or None)"""
        p = Path(self.path or C.HCM_SNAPSHOT)
        try:
            st = p.stat()
        except OSError:
            return None, None
        with self._lock:
            key = (str(p), st.st_mtime_ns, st.st_size)
            if key != self._key:
                try:
                    self._value = (self._check(json.loads(p.read_text(encoding="utf-8"))), None)
                except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
                    log.error("the HCM totals file cannot be used: %s", type(e).__name__)
                    self._value = (None, "The HCM totals file could not be read")
                self._key = key
            return self._value

    @staticmethod
    def _check(d):
        rules = d["rules"]
        if d["format"] != 1 or d["data_class"] != "hcm_snapshot" or not rules or not set(rules) <= set(ALL_RULES):
            raise ValueError("unexpected format")
        out = {}
        for c in d["campaigns"]:
            rows = []
            for row in c["rows"]:
                if len(row) != 4 + len(rules) or not all(type(x) is int and x >= 0 for x in row):
                    raise ValueError("unexpected row")
                district, team, worker, n, *counts = row
                rows.append({"id": f"Worker {worker}", "team": f"T{team}", "team_name": f"Team {team}", "area": f"District {district}",
                             "deliveries": n, "counts": {r: k for r, k in zip(rules, counts) if k}})
            if not all(isinstance(c[k], str) for k in ("id", "name", "type", "start", "end")) or c["id"] in out or c["id"] == C.CAMPAIGN_ID:
                raise ValueError("unexpected campaign")
            out[c["id"]] = {**{k: c[k] for k in ("id", "name", "type", "start", "end")}, "source": "hcm", "rules": list(rules), "rows": rows}
        return {"taken": str(d["taken"]), "campaigns": out}


class Campaigns:
    def __init__(self, db: Db, snapshot=None):
        self.db, self.snapshot = db, snapshot or Snapshot()

    def _demo(self, team_ids):
        ph = ",".join("?" * len(team_ids))
        teams = {t["id"]: t for t in self.db.all(f"SELECT id, name, district FROM teams WHERE id IN ({ph})", list(team_ids))}
        n = {r["w"]: r["n"] for r in self.db.all("SELECT worker_id w, COUNT(*) n FROM events WHERE kind='DELIVERY' GROUP BY worker_id")}
        flags = defaultdict(list)
        for f in self.db.all(f"SELECT id, worker_id, rule_id FROM flags WHERE team_id IN ({ph}) AND status NOT IN ('DISMISSED','SUPERSEDED') "
                             "ORDER BY id", list(team_ids)):
            flags[f["worker_id"]].append({"id": f["id"], "rule_id": f["rule_id"]})
        rows = []
        for w in self.db.all(f"SELECT id, team_id FROM workers WHERE team_id IN ({ph}) ORDER BY id", list(team_ids)):
            counts = defaultdict(int)
            for f in flags[w["id"]]:
                counts[f["rule_id"]] += 1
            t = teams[w["team_id"]]
            rows.append({"id": w["id"], "team": t["id"], "team_name": t["name"], "area": t["district"], "deliveries": n.get(w["id"], 0),
                         "counts": dict(counts), "flags": flags[w["id"]]})
        day = C.SIM_DATE.isoformat()
        return {"id": C.CAMPAIGN_ID, "name": C.CAMPAIGN_NAME.replace(" (synthetic)", ""), "type": "Seasonal malaria", "start": day, "end": day,
                "source": "demo", "rules": list(ALL_RULES), "rows": rows}

    def _all(self, team_ids, manager):
        out = {}
        if team_ids:
            demo = self._demo(team_ids)
            out[demo["id"]] = demo
        data, error = self.snapshot.load() if manager else (None, None)
        return {**out, **(data["campaigns"] if data else {})}, (data or {}).get("taken"), error

    @staticmethod
    def _head(c):
        total = _summary(c["rows"], c["rules"])
        return {**{k: c[k] for k in ("id", "name", "type", "start", "end", "source")}, "teams": len({r["team"] for r in c["rows"]}),
                "not_checked": [r for r in ALL_RULES if r not in c["rules"]], **(_hide_summary(total) if c["source"] == "hcm" else total)}

    def listing(self, team_ids, manager):
        found, taken, error = self._all(team_ids, manager)
        return {"campaigns": [self._head(c) for c in found.values()], "hcm_taken": taken, "hcm_error": error}

    def campaign(self, cid, team_ids, manager):
        """One campaign and its teams, or None if there is none that this user may see."""
        c = self._all(team_ids, manager)[0].get(cid)
        if not c:
            return None
        hcm = c["source"] == "hcm"
        by = defaultdict(list)
        for r in _big_teams(c["rows"]) if hcm else c["rows"]:
            by[r["team"]].append(r)
        teams = [{"id": k, "name": v[0]["team_name"], "area": v[0]["area"],
                  **(_hide_summary(_summary(v, c["rules"])) if hcm else _summary(v, c["rules"]))} for k, v in by.items()]
        teams.sort(key=lambda t: (-t["flags"], t["name"]))
        head = self._head(c)
        spread = (lambda r: _hide_spread(_spread(c["rows"], r))) if hcm else (lambda r: _spread(c["rows"], r))
        head["problems"] = [{**p, **spread(p["rule_id"])} for p in head["problems"]]
        return {**head, "team_list": teams, "teams_hidden": head["teams"] - len(teams)}

    def problem(self, cid, rule, team_ids, manager):
        """One problem in one campaign: by area, team and worker, and in the other rounds of the same campaign."""
        found = self._all(team_ids, manager)[0]
        c = found.get(cid)
        if not c or rule not in c["rules"]:
            return None
        rows, total, hcm = c["rows"], _summary(c["rows"], [rule]), c["source"] == "hcm"
        by = {}
        for r in rows:
            w = by.setdefault(r["id"], {"id": r["id"], "count": 0, "deliveries": 0})
            w["count"] += r["counts"].get(rule, 0)
            w["deliveries"] += r["deliveries"]
        workers = sorted((w for w in by.values() if w["count"]), key=lambda w: (-w["count"], w["id"]))
        teams = sorted((t for t in _groups(rows, rule, "team", "team_name") if t["count"]), key=lambda t: (-t["count"], t["name"]))
        series = re.fullmatch(r"(.+), round \d+", c["name"])
        rounds = []
        for o in found.values() if series else ():
            if o["source"] == c["source"] and re.fullmatch(re.escape(series[1]) + r", round \d+", o["name"]):
                n = _summary(o["rows"], [rule])
                rounds.append({"id": o["id"], "name": o["name"][len(series[1]) + 2:].capitalize(), "start": o["start"], "count": n["flags"],
                               "per_1000": _rate(n["flags"], n["deliveries"]) or 0})
        rounds.sort(key=lambda o: o["start"])
        out = {"campaign": {k: c[k] for k in ("id", "name", "type", "source")}, "rule_id": rule, "count": total["flags"],
               "workers": total["workers"], "flagged_workers": len(workers), "deliveries": total["deliveries"],
               "per_1000": _rate(total["flags"], total["deliveries"]), **_spread(rows, rule), "top_teams": teams[:TOP], "teams_hit": len(teams),
               "top_workers": workers[:TOP], "rounds": rounds if len(rounds) > 1 else []}
        if not hcm:
            return out
        shown = {r["team"] for r in _big_teams(rows)}
        teams = [t for t in teams if t["id"] in shown and _few(t["count"]) is not None]
        return _hide({**_hide_spread(out), "flagged_workers": _few(out["flagged_workers"]), "top_teams": teams[:TOP], "teams_hit": len(teams),
                      "top_workers": [], "rounds": [_hide(o, "per_1000") for o in out["rounds"]]}, "per_1000", "flagged_workers")

    def team(self, cid, tid, team_ids, manager):
        c = self._all(team_ids, manager)[0].get(cid)
        rows = [r for r in c["rows"] if r["team"] == tid] if c else []
        hcm = bool(c) and c["source"] == "hcm"
        if not rows or (hcm and not _big_teams(rows)):
            return None
        total = _summary(rows, c["rules"])
        workers = [] if hcm else [{"id": r["id"], "deliveries": r["deliveries"], "counts": r["counts"], "total": sum(r["counts"].values()), "flags": r.get("flags", [])}
                   for r in rows]
        workers.sort(key=lambda w: (-w["total"], w["id"]))
        return {"campaign": {k: c[k] for k in ("id", "name", "source")}, "id": tid, "name": rows[0]["team_name"], "area": rows[0]["area"],
                "not_checked": [r for r in ALL_RULES if r not in c["rules"]], **(_hide_summary(total) if hcm else total), "worker_list": workers}

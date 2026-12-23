"""Campaign -> team -> worker totals: which problems happen most, and where.

Two sources, never mixed in one figure:
- `demo`: the flags in this application's database. A supervisor sees only their own team. Dismissed (false alarm) and superseded
  flags are left out, because they do not show a need to act.
- `hcm`: a file of totals made by data-platform/campaign_snapshot.py from the read-only HCM database. Managers only. It holds counts and
  running numbers, no ids; it has not been reviewed by anyone, so its figures are signals to check, like every flag.
"""
import json
import logging
import threading
from collections import defaultdict
from pathlib import Path

from . import config as C
from .db import Db

log = logging.getLogger("anomaly.campaigns")
ALL_RULES = ("RATE", "LOAD_MISMATCH", "DUPLICATE_BENEFICIARY", "GEOFENCE", "COVERAGE_GAP", "ODD_HOURS", "DOWN_SYNC")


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
                             "per_1000": round(1000 * n / deliveries, 2) if deliveries else None})
    problems.sort(key=lambda p: (-p["count"], p["rule_id"]))
    return {"workers": len(everyone), "deliveries": deliveries, "flags": sum(p["count"] for p in problems), "problems": problems}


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
        return {**{k: c[k] for k in ("id", "name", "type", "start", "end", "source")}, "teams": len({r["team"] for r in c["rows"]}),
                "not_checked": [r for r in ALL_RULES if r not in c["rules"]], **_summary(c["rows"], c["rules"])}

    def listing(self, team_ids, manager):
        found, taken, error = self._all(team_ids, manager)
        return {"campaigns": [self._head(c) for c in found.values()], "hcm_taken": taken, "hcm_error": error}

    def campaign(self, cid, team_ids, manager):
        """One campaign and its teams, or None if there is none that this user may see."""
        c = self._all(team_ids, manager)[0].get(cid)
        if not c:
            return None
        by = defaultdict(list)
        for r in c["rows"]:
            by[r["team"]].append(r)
        teams = [{"id": k, "name": v[0]["team_name"], "area": v[0]["area"], **_summary(v, c["rules"])} for k, v in by.items()]
        teams.sort(key=lambda t: (-t["flags"], t["name"]))
        return {**self._head(c), "team_list": teams}

    def team(self, cid, tid, team_ids, manager):
        c = self._all(team_ids, manager)[0].get(cid)
        rows = [r for r in c["rows"] if r["team"] == tid] if c else []
        if not rows:
            return None
        workers = [{"id": r["id"], "deliveries": r["deliveries"], "counts": r["counts"], "total": sum(r["counts"].values()), "flags": r.get("flags", [])}
                   for r in rows]
        workers.sort(key=lambda w: (-w["total"], w["id"]))
        return {"campaign": {k: c[k] for k in ("id", "name", "source")}, "id": tid, "name": rows[0]["team_name"], "area": rows[0]["area"],
                "not_checked": [r for r in ALL_RULES if r not in c["rules"]], **_summary(rows, c["rules"]), "worker_list": workers}

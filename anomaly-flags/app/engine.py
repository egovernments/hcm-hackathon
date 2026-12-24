"""Rule engine. Each check is a pure function over the events received so far and returns candidate flags.
Evaluation is idempotent (dedupe_key), so it can be re-run after any rule-config change."""
import logging
import time
from collections import defaultdict

from . import config as C
from .db import Db, jd, jl
from .geo import haversine_m
from .records import unreadable_stock, usable_events, valid_timestamp, windows

log = logging.getLogger("anomaly.engine")
ACTIVE = ("OPEN", "IN_REVIEW")
SEVERITIES = ("LOW", "MEDIUM", "HIGH")


def _ist_hm(ts):
    m = int(C.local_minutes(ts))
    return f"{m // 60:02d}:{m % 60:02d}"


def _pt(e):
    return {"id": e["id"], "ts": e["ts"], "lat": e["lat"], "lon": e["lon"]}


def _events(db, ctx, sql, args=()):
    return usable_events(db.all(sql, args), ctx["workers"], ctx["issues"])


# ----------------------------------------------------------------- checks
def check_odd_hours(db, p, now, ctx):
    lo, hi = C.local_minutes(C.hhmm_to_ts(p["day_start"])), C.local_minutes(C.hhmm_to_ts(p["day_end"]))
    by = defaultdict(list)
    for e in _events(db, ctx, "SELECT * FROM events WHERE kind='DELIVERY' ORDER BY ts"):
        m = C.local_minutes(e["ts"])
        if m < lo or m >= hi:
            by[e["worker_id"]].append(e)
    for w, es in by.items():
        yield dict(key=f"ODD:{w}", worker=w, event_ts=es[0]["ts"], lat=es[0]["lat"], lon=es[0]["lon"],
                   title=f"{len(es)} deliveries recorded outside {p['day_start']}-{p['day_end']}",
                   evidence={"count": len(es), "window": [p["day_start"], p["day_end"]],
                             "times": [_ist_hm(e["ts"]) for e in es], "points": [_pt(e) for e in es][:20]})


def check_rate(db, p, now, ctx):
    by = defaultdict(list)
    for e in _events(db, ctx, "SELECT * FROM events WHERE kind='DELIVERY' ORDER BY ts"):
        by[e["worker_id"]].append(e)
    blocks = {}
    for w, all_es in by.items():
        k = burst_end = None
        for es in windows(all_es, 60):                    # any 60 seconds, not a clock minute: a burst can cross one
            if len(es) < p["max_per_minute"]:
                continue
            if burst_end is None or es[0]["ts"] > burst_end:       # overlapping windows are one burst, known by where it starts
                k = (w, int(es[0]["ts"] // 1800))
            burst_end = es[-1]["ts"]
            if k not in blocks or len(es) > blocks[k][0]:
                blocks[k] = (len(es), es)
    for (w, blk), (n, es) in blocks.items():
        yield dict(key=f"RATE:{w}:{blk}", worker=w, event_ts=es[0]["ts"], lat=es[0]["lat"], lon=es[0]["lon"],
                   title=f"{n} deliveries recorded within one minute (limit {p['max_per_minute']})",
                   evidence={"peak_per_minute": n, "limit": p["max_per_minute"], "minute": _ist_hm(es[0]["ts"]),
                             "points": [_pt(e) for e in es][:20]})


def check_geofence(db, p, now, ctx):
    by = defaultdict(list)
    for e in _events(db, ctx, "SELECT * FROM events WHERE kind='DELIVERY' ORDER BY ts"):
        if e["lat"] is None:
            continue
        a = ctx["workers"][e["worker_id"]]
        d = haversine_m(e["lat"], e["lon"], a["area_lat"], a["area_lon"])
        if d > a["area_radius_m"] * p["radius_factor"]:
            by[e["worker_id"]].append((e, d))
    groups = []
    for w, far in by.items():
        i = 0
        while i < len(far):                               # the hour starts at the first far delivery, not on the clock
            j = i
            while j < len(far) and far[j][0]["ts"] - far[i][0]["ts"] < 3600:
                j += 1
            if j - i >= p["min_events"]:
                groups.append((w, int(far[i][0]["ts"] // 3600), far[i:j]))
                i = j
            else:
                i += 1
    for w, blk, items in groups:
        a = ctx["workers"][w]
        mx = max(d for _, d in items)
        yield dict(key=f"GEO:{w}:{blk}", worker=w, event_ts=items[0][0]["ts"], lat=items[0][0]["lat"], lon=items[0][0]["lon"],
                   title=f"{len(items)} deliveries up to {mx/1000:.1f} km from the assigned area",
                   evidence={"count": len(items), "max_distance_m": round(mx), "assigned_radius_m": a["area_radius_m"],
                             "allowed_radius_m": round(a["area_radius_m"] * p["radius_factor"]),
                             "centre": [a["area_lat"], a["area_lon"]], "points": [_pt(e) for e, _ in items]})   # all of them: the evidence counts them


def check_duplicate(db, p, now, ctx):
    rows = db.all("SELECT * FROM events WHERE kind='DELIVERY' AND status='ADMINISTRATION_SUCCESS' "
                  "AND beneficiary_id IN (SELECT beneficiary_id FROM events WHERE kind='DELIVERY' "
                  "AND status='ADMINISTRATION_SUCCESS' GROUP BY beneficiary_id, cycle HAVING count(*)>1) ORDER BY ts")
    by = defaultdict(list)
    for e in usable_events(rows, ctx["workers"], ctx["issues"]):
        if not str(e["beneficiary_id"]).strip():          # an empty ID does not identify the same child twice
            ctx["issues"].add((e["id"], "missing beneficiary ID; not compared"))
            continue
        by[(e["beneficiary_id"], e["cycle"])].append(e)
    for (b, cyc), es in by.items():
        # The query returns every cycle of a beneficiary with a duplicate in any one, so judge each cycle on its own rows.
        # An unknown cycle cannot establish "twice in the same cycle".
        if cyc is None or len(es) < 2:
            continue
        if not p.get("include_same_worker", True) and len({e["worker_id"] for e in es}) == 1:
            continue
        last = es[-1]
        yield dict(key=f"DUP:{b}:{cyc}", worker=last["worker_id"], event_ts=last["ts"], lat=last["lat"], lon=last["lon"],
                   title=f"Beneficiary {b} has {len(es)} successful deliveries in cycle {cyc}",
                   evidence={"beneficiary": b, "cycle": cyc,
                             "deliveries": [{"worker": e["worker_id"], "time": _ist_hm(e["ts"]), "household": e["household_id"],
                                             "id": e["id"], "ts": e["ts"], "lat": e["lat"], "lon": e["lon"]} for e in es],
                             "points": [_pt(e) for e in es]})


def check_load(db, p, now, ctx):
    for r in db.all("SELECT worker_id w, ts, id FROM events WHERE kind='LOAD_RETURNED'"):
        w = r["w"]
        if w not in ctx["workers"] or not valid_timestamp(r["ts"]):
            ctx["issues"].add((r["id"], "stock return with unknown worker or invalid timestamp; not evaluated"))
            continue
        bad = [e for e in db.all("SELECT id, kind, qty, status FROM events WHERE worker_id=? AND kind IN "
                                 "('LOAD_ISSUED','LOAD_RETURNED','DELIVERY')", (w,)) if unreadable_stock(e)]
        if bad:                                           # a balance computed around it could accuse the wrong way
            ctx["issues"].update((e["id"], "unreadable stock quantity or status; load check withheld for its worker") for e in bad)
            ctx["undetermined"].add(("LOAD_MISMATCH", w))
            continue
        issued = db.one("SELECT COALESCE(SUM(qty),0) s FROM events WHERE worker_id=? AND kind='LOAD_ISSUED'", (w,))["s"]
        deliv = db.one("SELECT COALESCE(SUM(qty),0) s FROM events WHERE worker_id=? AND kind='DELIVERY' "
                       "AND status='ADMINISTRATION_SUCCESS'", (w,))["s"]
        ret = db.one("SELECT COALESCE(SUM(qty),0) s FROM events WHERE worker_id=? AND kind='LOAD_RETURNED'", (w,))["s"]
        un = issued - deliv - ret
        pct = 100.0 * abs(un) / issued if issued else 0
        if pct > p["tolerance_pct"]:
            a = ctx["workers"][w]
            yield dict(key=f"LOAD:{w}", worker=w, event_ts=r["ts"], lat=a["area_lat"], lon=a["area_lon"],
                       title=f"{abs(int(un))} units {'unaccounted for' if un > 0 else 'more delivered than issued'} "
                             f"({pct:.0f}% of load)",
                       evidence={"issued": issued, "delivered": deliv, "returned": ret, "unaccounted": un,
                                 "unaccounted_pct": round(pct, 1), "tolerance_pct": p["tolerance_pct"]})


def _sync_gaps(db, w, now, max_gap_s):
    syncs = [r["ts"] for r in db.all("SELECT ts FROM events WHERE worker_id=? AND kind='SYNC' ORDER BY ts", (w,))
             if valid_timestamp(r["ts"])]
    pts = [C.SHIFT_START] + syncs
    end = min(now, C.SHIFT_END)
    gaps = []
    for i, a in enumerate(pts):
        b = pts[i + 1] if i + 1 < len(pts) else None
        stop = min(b, C.SHIFT_END) if b is not None else end
        if stop - a >= max_gap_s and a < C.SHIFT_END:
            gaps.append((a, b))      # b None = still ongoing
    return gaps


def check_sync(db, p, now, ctx):
    gs = p["max_gap_minutes"] * 60
    for w, a in ctx["workers"].items():
        unreadable = [r for r in db.all("SELECT id, ts, received_ts FROM events WHERE worker_id=? AND kind='SYNC'", (w,))
                      if not valid_timestamp(r["ts"])]
        ctx["issues"].update((r["id"], "sync with invalid timestamp; gaps around its arrival are not claimed") for r in unreadable)
        for start, resumed in _sync_gaps(db, w, now, gs):
            ev_ts = start + gs
            if ev_ts > now:
                continue
            stop = resumed if resumed is not None else now
            # The record's own time is unknown, but the server did hear from the device when it arrived.
            if any(not valid_timestamp(r["received_ts"]) or start < r["received_ts"] <= stop for r in unreadable):
                ctx["undetermined"].add(("DOWN_SYNC", w))
                continue
            last = db.one("SELECT lat, lon FROM events WHERE worker_id=? AND kind='GPS' AND ts<=? "
                          "AND typeof(lat) IN ('real','integer') AND typeof(lon) IN ('real','integer') "
                          "AND lat BETWEEN -90 AND 90 AND lon BETWEEN -180 AND 180 ORDER BY ts DESC LIMIT 1", (w, start))
            yield dict(key=f"SYNC:{w}:{int(start)}", worker=w, event_ts=ev_ts,
                       lat=(last or {}).get("lat") or a["area_lat"], lon=(last or {}).get("lon") or a["area_lon"],
                       title=f"No sync since {_ist_hm(start)} (limit {p['max_gap_minutes']} min)",
                       evidence={"last_sync": _ist_hm(start), "limit_minutes": p["max_gap_minutes"],
                                 "resumed": _ist_hm(resumed) if resumed else None,
                                 "gap_minutes": round(((resumed or now) - start) / 60)})


def check_coverage(db, p, now, ctx):
    grace = p["grace_minutes"] * 60
    gs = ctx["rules"]["DOWN_SYNC"]["params"]["max_gap_minutes"] * 60 if "DOWN_SYNC" in ctx["rules"] else 3600
    for cp in p["checkpoints"]:
        cts = C.hhmm_to_ts(cp["at"])
        if now < cts + grace:
            continue
        for w, a in ctx["workers"].items():
            if not a["households_assigned"]:              # no target to be behind
                continue
            # data is unreliable while the device is offline: don't call a coverage gap in that case
            if any(s <= cts + grace and (r is None or r > cts + grace) and cts + grace - s >= gs
                   for s, r in _sync_gaps(db, w, cts + grace, gs)):
                continue
            visited = db.one("SELECT COUNT(DISTINCT household_id) n FROM events WHERE worker_id=? AND kind='DELIVERY' "
                             "AND ts<=? AND household_id IN (SELECT id FROM households WHERE worker_id=?)", (w, cts, w))["n"]
            pct = 100.0 * visited / a["households_assigned"]
            if pct < cp["min_pct"]:
                # visits that cannot be placed in time or at a household could have closed the gap: then do not claim one
                lost = [r for r in db.all("SELECT id, ts, household_id FROM events WHERE worker_id=? AND kind='DELIVERY'", (w,))
                        if not valid_timestamp(r["ts"]) or (r["ts"] <= cts and not r["household_id"])]
                ctx["issues"].update((r["id"], "delivery without usable time or household; not counted as a visit") for r in lost)
                if 100.0 * (visited + len(lost)) / a["households_assigned"] >= cp["min_pct"]:
                    ctx["undetermined"].add(("COVERAGE_GAP", w))
                    continue
                yield dict(key=f"GAP:{w}:{cp['at']}", worker=w, event_ts=cts, lat=a["area_lat"], lon=a["area_lon"],
                           title=f"{pct:.0f}% of assigned households visited by {cp['at']} (expected at least {cp['min_pct']}%)",
                           evidence={"checkpoint": cp["at"], "visited": visited, "assigned": a["households_assigned"],
                                     "visited_pct": round(pct, 1), "expected_min_pct": cp["min_pct"],
                                     "unvisited": a["households_assigned"] - visited,
                                     "centre": [a["area_lat"], a["area_lon"]], "radius_m": a["area_radius_m"]})


CHECKS = {
    "ODD_HOURS": check_odd_hours, "RATE": check_rate, "GEOFENCE": check_geofence,
    "LOAD_MISMATCH": check_load, "DUPLICATE_BENEFICIARY": check_duplicate,
    "DOWN_SYNC": check_sync, "COVERAGE_GAP": check_coverage,
}


# ----------------------------------------------------------------- engine
class Engine:
    def __init__(self, db: Db, notifier=None, on_flag_created=None):
        self.db = db
        self.notifier = notifier
        # Optional callback(flag_id) run after a flag is stored and its alerts are queued. It must be quick (it runs inside
        # detection); any error it raises is logged and ignored so it can never block detection or notification.
        self.on_flag_created = on_flag_created
        self._reported = set()      # bad-record diagnostics already logged, so a replay tick does not repeat them
        self._deferred = []         # side effects (alerts, hooks) of flags stored inside a CALLER's transaction: run after its commit

    def rules(self):
        out = {}
        for r in self.db.all("SELECT * FROM rules"):
            r["params"], r["notify"], r["enabled"] = jl(r["params"]), jl(r["notify"]), bool(r["enabled"])
            out[r["id"]] = r
        return out

    def _ctx(self):
        workers = {w["id"]: w for w in self.db.all("SELECT * FROM workers")}
        teams = {t["id"]: t for t in self.db.all("SELECT * FROM teams")}
        manager = self.db.one("SELECT id FROM users WHERE role='manager' ORDER BY id LIMIT 1")
        return {"workers": workers, "teams": teams, "manager": (manager or {}).get("id"), "rules": self.rules(),
                "issues": set(), "undetermined": set()}

    def audit(self, flag_id, now, actor, role, action, frm=None, to=None, note=None):
        self.db.run("INSERT INTO audit(flag_id,ts_sim,ts_wall,actor,actor_role,action,from_status,to_status,note) VALUES(?,?,?,?,?,?,?,?,?)",
                    (flag_id, now, time.time(), actor, role, action, frm, to, note))

    def evaluate(self, now, rule_ids=None, reconcile=False):
        ctx = self._ctx()
        res = {"created": 0, "updated": 0, "superseded": 0}
        for rid, rule in ctx["rules"].items():
            if rule_ids and rid not in rule_ids:
                continue
            keys = set()
            if rule["enabled"]:
                for c in CHECKS[rid](self.db, rule["params"], now, ctx):
                    keys.add(c["key"])
                    out = self._upsert(rule, c, now, ctx)
                    if out:
                        res[out] += 1
            if reconcile:
                for f in self.db.all("SELECT id, dedupe_key, status, worker_id FROM flags WHERE rule_id=? AND status IN ('OPEN','IN_REVIEW')", (rid,)):
                    # a check that could not be made is not a condition that is "no longer met"
                    if f["dedupe_key"] not in keys and (rid, f["worker_id"]) not in ctx["undetermined"]:
                        with self.db.transaction():
                            cur = self.db.run("UPDATE flags SET status='SUPERSEDED', closed_sim=?, closed_wall=? WHERE id=? AND status=?",
                                              (now, time.time(), f["id"], f["status"]))
                            if cur.rowcount != 1:          # a supervisor moved it in the meantime
                                continue
                            self.audit(f["id"], now, "system", "system", "SUPERSEDED", f["status"], "SUPERSEDED",
                                       f"Rule {rid} configuration changed (v{rule['version']}); condition no longer met. Not counted as a dismissal.")
                        res["superseded"] += 1
        self._report(ctx["issues"])
        return res

    def _report(self, issues):
        new = sorted(issues - self._reported, key=str)
        if new:
            self._reported.update(new)
            log.warning("%d bad event record(s): %s", len(new), "; ".join(f"id={i} {why}" for i, why in new[:20])
                        + (f"; and {len(new) - 20} more" if len(new) > 20 else ""))

    def _alert(self, method, *args):
        """Alerting can never stop detection. Detection only wakes the delivery worker; it never sends. What is not yet sent stays in
        the outbox and the worker retries it."""
        if self.notifier:
            try:
                getattr(self.notifier, method)(*args)
            except Exception:
                log.exception("notifier %s failed; flags are unaffected", method)

    def _upsert(self, rule, c, now, ctx):
        nested = self.db.in_tx()             # the caller owns the commit (for example an atomic rule edit)
        with self.db.transaction():          # a new flag, its creation record and its queued alerts exist together or not at all
            out, fid = self._store(rule, c, now, ctx)
        if out == "created":
            if nested:
                self._deferred.append(fid)   # NOTHING external may happen until the caller's transaction has committed
            else:
                self._after_commit(fid)
        return out

    def _after_commit(self, fid):
        self._alert("wake")
        if self.on_flag_created:
            try:
                self.on_flag_created(fid)
            except Exception:
                log.exception("on_flag_created hook failed for flag %s; flag creation is unaffected", fid)

    def flush_deferred(self):
        """Call once the enclosing transaction has COMMITTED: wakes the delivery worker and runs the hooks of the flags it created.
        If it rolled back, call discard_deferred() instead (those flags do not exist)."""
        items, self._deferred = self._deferred, []
        for fid in items:
            self._after_commit(fid)

    def discard_deferred(self):
        self._deferred = []

    def _store(self, rule, c, now, ctx):
        row = self.db.one("SELECT id, status, evidence FROM flags WHERE dedupe_key=?", (c["key"],))
        ev = jd(c["evidence"])
        if row:
            if row["status"] in ACTIVE and row["evidence"] != ev:
                self.db.run("UPDATE flags SET evidence=?, title=? WHERE id=?", (ev, c["title"], row["id"]))
                return "updated", row["id"]
            return None, row["id"]
        w = ctx["workers"][c["worker"]]
        # Who acts is part of the rule: the team's supervisor, or the campaign manager. `supervisor_id` holds whoever is responsible.
        sup = (ctx["manager"] if rule["acts_role"] == "manager" else None) or ctx["teams"][w["team_id"]]["supervisor_id"]
        msg = (f"Signal to check - not a finding about the worker. {rule['name']}: {c['title']}. "
               f"Worker {c['worker']} ({w['area_name']}).")
        cur = self.db.run(
            "INSERT INTO flags(campaign_id,rule_id,worker_id,team_id,supervisor_id,severity,status,title,message,event_ts,"
            "flagged_sim,flagged_wall,evidence,dedupe_key,lat,lon,rule_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (C.CAMPAIGN_ID, rule["id"], c["worker"], w["team_id"], sup, rule["severity"], "OPEN", c["title"], msg,
             c["event_ts"], max(now, c["event_ts"]), time.time(), ev, c["key"], c.get("lat"), c.get("lon"), rule["version"]))
        fid = cur.lastrowid
        self.audit(fid, now, "system", "system", "CREATED", None, "OPEN",
                   f"Rule {rule['id']} v{rule['version']} ({rule['severity']}) matched; routed to {sup}.")
        if self.notifier:
            self.notifier.queue(fid, rule, sup, now)
        return "created", fid

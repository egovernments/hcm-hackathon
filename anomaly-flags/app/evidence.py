"""Evidence pack builder for the investigation agent (Stage 1: no LLM, no API).

`build_pack(db, flag_id, now)` reads the database and returns a JSON-serialisable pack of numbered facts
(F1, F2, ...). Every fact carries a deterministic English statement, structured data, and a source reference
(table, row ids, filter) so any later claim can be traced back to rows. It never writes to the database;
`save_pack` is the only writer and only adds a new version row to `investigations`.

Rules this module follows:
- Workers are identified by code only. No names, phones, emails, supervisor free text or audit notes are read.
- Context comes from the flag's own team (peers, teammates' areas, dismissals). A duplicate-beneficiary match with
  another team is reported only as a possible match: that team's worker, household, time and location are never put in a pack.
- Facts state what the data shows. They do not say why, and never say or imply that anyone did something wrong.
"""
import json
import math
import statistics as st
import time

from . import config as C
from .db import Db, jl
from .geo import haversine_m
from .records import has_position, unreadable_stock, usable_events, windows
from .visibility import is_cross_team

PACK_VERSION = 1
ID_CAP = 25
_FORBIDDEN_KEYS = {"name", "phone", "email", "address", "user_name", "password", "token", "pin"}

COMMON_MISSING = [
    "GPS accuracy is not recorded, so a position error cannot be told apart from a real position.",
    "No device battery or connectivity telemetry is recorded.",
    "Only this one campaign day exists, so there is no longer history to define 'normal' for this worker.",
]
RULE_MISSING = {
    "ODD_HOURS": ["The phone's clock setting is not recorded, so a wrong device clock cannot be confirmed or ruled out."],
    "RATE": ["No record shows whether a group setting (for example a school or gathering) was planned for this time."],
    "GEOFENCE": ["Areas are circles, not boundary polygons, and there is no history of area reassignments.",
                 "No record shows whether the worker was told to cover a neighbouring area."],
    "LOAD_MISMATCH": ["No stock transfer, wastage or damage records exist, so none can be matched to the difference."],
    "DUPLICATE_BENEFICIARY": ["There is no beneficiary registry (age, household, sex), so two records cannot be compared beyond the ID."],
    "DOWN_SYNC": ["Whether the device was switched off, out of battery or out of coverage is not recorded."],
    "COVERAGE_GAP": ["Refused, absent and closed-household outcomes are not recorded, so unvisited households cannot be classified."],
}


# ---------------------------------------------------------------- small helpers
def _hm(ts):
    if ts is None:
        return None
    m = int(C.local_minutes(ts))
    return f"{m // 60:02d}:{m % 60:02d}"


def _med(xs):
    return round(st.median(xs), 1) if xs else None


def _bearing(lat1, lon1, lat2, lon2):
    p1, p2, dl = math.radians(lat1), math.radians(lat2), math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def _compass(deg):
    return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][int((deg + 22.5) // 45) % 8]


def _circular(bearings):
    """(mean bearing, concentration 0..1). 1 = all in the same direction, 0 = evenly spread."""
    if not bearings:
        return None, 0.0
    x = sum(math.cos(math.radians(b)) for b in bearings) / len(bearings)
    y = sum(math.sin(math.radians(b)) for b in bearings) / len(bearings)
    return (math.degrees(math.atan2(y, x)) + 360) % 360, math.hypot(x, y)


def _r5(x):
    return None if x is None else round(x, 5)


def _loads(s):
    try:
        return json.loads(s) if s else {}
    except ValueError:
        return {}


def assert_clean(pack):
    """Last line of defence: refuse to emit a pack that looks like it contains contact details or person fields."""
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if str(k).lower() in _FORBIDDEN_KEYS:
                    raise ValueError(f"evidence pack contains forbidden field '{k}'")
                walk(v)
        elif isinstance(o, (list, tuple)):
            for v in o:
                walk(v)
        elif isinstance(o, str) and ("@" in o or o.startswith("+91")):
            raise ValueError("evidence pack contains what looks like contact details")
    walk(pack)


# ---------------------------------------------------------------- builder
class Builder:
    def __init__(self, db: Db, flag, rule, now):
        self.db, self.f, self.rule, self.now = db, flag, rule, now
        self.ev = _loads(flag["evidence"])
        self.p = _loads(rule["params"])
        self.w = db.one("SELECT * FROM workers WHERE id=?", (flag["worker_id"],))
        self.wid = flag["worker_id"]
        self.mates = db.all("SELECT * FROM workers WHERE team_id=? AND id!=? ORDER BY id", (self.w["team_id"], self.wid))
        self.facts = []

    # -- fact registry
    def fact(self, kind, statement, data, table, ids=None, where="", count=None):
        ids = list(ids or [])
        self.facts.append({
            "id": f"F{len(self.facts) + 1}", "kind": kind, "statement": statement, "data": data,
            "source": {"table": table, "row_count": count if count is not None else len(ids),
                       "ids": ids[:ID_CAP], "ids_truncated": len(ids) > ID_CAP, "filter": where},
        })

    # -- data access (all read-only)
    def deliveries(self, wid=None, where="", args=()):
        wid = wid or self.wid
        return usable_events(self.db.all("SELECT * FROM events WHERE worker_id=? AND kind='DELIVERY' " + where + " ORDER BY ts",
                                         (wid, *args)), {wid})

    def kind_rows(self, kind, wid=None, lo=None, hi=None):
        q, a = "SELECT * FROM events WHERE worker_id=? AND kind=?", [wid or self.wid, kind]
        if lo is not None:
            q, a = q + " AND ts>=?", a + [lo]
        if hi is not None:
            q, a = q + " AND ts<=?", a + [hi]
        rows = usable_events(self.db.all(q + " ORDER BY ts", a), {a[0]})
        return [r for r in rows if r["lat"] is not None] if kind == "GPS" else rows      # a ping without a position says nothing

    def syncs(self, wid=None):
        return [r["ts"] for r in self.kind_rows("SYNC", wid)]

    def area_dist(self, e, w=None):
        w = w or self.w
        return haversine_m(e["lat"], e["lon"], w["area_lat"], w["area_lon"])

    def assigned(self, wid=None):
        return {r["id"] for r in self.db.all("SELECT id FROM households WHERE worker_id=?", (wid or self.wid,))}


# ---------------------------------------------------------------- facts shared by every rule
def common_facts(b: Builder):
    d = b.deliveries()
    inside = [e for e in d if e["lat"] is not None and b.area_dist(e) <= b.w["area_radius_m"]]
    delays = [(e["received_ts"] - e["ts"]) / 60 for e in d]
    hourly = {}
    for e in d:
        h = _hm(e["ts"])[:2]
        hourly[h] = hourly.get(h, 0) + 1
    b.fact("worker_profile",
           f"Worker {b.wid} is assigned {b.w['households_assigned']} households in {b.w['area_name']} "
           f"(area radius {int(b.w['area_radius_m'])} m); the team has {len(b.mates) + 1} workers.",
           {"worker": b.wid, "team": b.w["team_id"], "area": b.w["area_name"], "assigned_households": b.w["households_assigned"],
            "area_radius_m": b.w["area_radius_m"], "team_size": len(b.mates) + 1}, "workers", [b.wid], f"id={b.wid}")
    if d:
        b.fact("worker_day_summary",
               f"{b.wid} has {len(d)} deliveries recorded, from {_hm(d[0]['ts'])} to {_hm(d[-1]['ts'])}; "
               f"{len(inside)} of them are inside the assigned area; median delay between event and server arrival is "
               f"{_med(delays)} minutes.",
               {"deliveries": len(d), "first": _hm(d[0]["ts"]), "last": _hm(d[-1]["ts"]), "inside_area": len(inside),
                "median_arrival_delay_min": _med(delays), "by_hour": hourly},
               "events", [e["id"] for e in d], f"worker={b.wid} kind=DELIVERY")
    counts = {m["id"]: len(b.deliveries(m["id"])) for m in b.mates}
    if counts:
        vals = sorted(counts.values())
        rank = 1 + sum(1 for v in vals if v > len(d))
        b.fact("peer_comparison",
               f"Teammates recorded between {vals[0]} and {vals[-1]} deliveries (median {_med(vals)}); "
               f"{b.wid} recorded {len(d)}, which ranks {rank} of {len(vals) + 1} in the team.",
               {"worker": len(d), "peers_min": vals[0], "peers_median": _med(vals), "peers_max": vals[-1], "rank": rank,
                "team_size": len(vals) + 1}, "events", [], f"team={b.w['team_id']} kind=DELIVERY", count=sum(vals))
    others = b.db.all("SELECT id, rule_id, status, title FROM flags WHERE worker_id=? AND id!=? ORDER BY id", (b.wid, b.f["id"]))
    b.fact("other_flags_same_worker",
           f"{b.wid} has {len(others)} other flag(s) today." if others else f"{b.wid} has no other flags today.",
           {"flags": [{"id": o["id"], "rule": o["rule_id"], "status": o["status"], "title": o["title"]} for o in others]},
           "flags", [o["id"] for o in others], f"worker={b.wid} id!={b.f['id']}")
    dis = b.db.all("SELECT d.id, d.reason_code FROM dismissals d JOIN flags f ON f.id=d.flag_id WHERE d.rule_id=? AND f.team_id=?",
                   (b.f["rule_id"], b.w["team_id"]))
    reasons = {}
    for x in dis:
        reasons[x["reason_code"]] = reasons.get(x["reason_code"], 0) + 1
    b.fact("prior_dismissals_same_rule",
           f"{len(dis)} earlier flag(s) of this rule in this team were dismissed" + (f" ({', '.join(f'{k}: {v}' for k, v in sorted(reasons.items()))})." if dis else "."),
           {"dismissed": len(dis), "by_reason": reasons}, "dismissals", [x["id"] for x in dis],
           f"rule={b.f['rule_id']} team={b.w['team_id']} (reason codes only; notes are excluded)")


# ---------------------------------------------------------------- per-rule builders
def build_odd_hours(b: Builder):
    lo, hi = C.local_minutes(C.hhmm_to_ts(b.p["day_start"])), C.local_minutes(C.hhmm_to_ts(b.p["day_end"]))
    d = b.deliveries()
    off = [e for e in d if not (lo <= C.local_minutes(e["ts"]) < hi)]
    inn = [e for e in d if lo <= C.local_minutes(e["ts"]) < hi]
    b.fact("off_hours_deliveries",
           f"{len(off)} deliveries were recorded outside {b.p['day_start']}-{b.p['day_end']}, at {', '.join(_hm(e['ts']) for e in off)}.",
           {"count": len(off), "times": [_hm(e["ts"]) for e in off], "window": [b.p["day_start"], b.p["day_end"]]},
           "events", [e["id"] for e in off], f"worker={b.wid} kind=DELIVERY outside {b.p['day_start']}-{b.p['day_end']}")
    if inn:
        b.fact("normal_pattern", f"The other {len(inn)} deliveries were between {_hm(inn[0]['ts'])} and {_hm(inn[-1]['ts'])}.",
               {"in_window": len(inn), "first": _hm(inn[0]["ts"]), "last": _hm(inn[-1]["ts"])},
               "events", [e["id"] for e in inn], f"worker={b.wid} kind=DELIVERY inside window")
    arr = [(e["received_ts"] - e["ts"]) / 60 for e in off]
    b.fact("arrival_delay",
           f"These records reached the server {round(min(arr))} to {round(max(arr))} minutes after the recorded time "
           f"(arrival times {', '.join(sorted({_hm(e['received_ts']) for e in off}))}).",
           {"delay_min": [round(x) for x in arr], "arrived_at": sorted({_hm(e["received_ts"]) for e in off})},
           "events", [e["id"] for e in off], "received_ts - ts")
    pings, near_syncs = [], []
    for e in off:
        pings += b.kind_rows("GPS", lo=e["ts"] - 900, hi=e["ts"] + 900)
        near_syncs += b.kind_rows("SYNC", lo=e["ts"] - 3600, hi=e["ts"] + 3600)
    gps_all = b.kind_rows("GPS")
    b.fact("gps_corroboration",
           (f"{len(pings)} GPS pings were recorded within 15 minutes of these deliveries." if pings else
            "No GPS ping was recorded within 15 minutes of any of these deliveries.") +
           (f" The worker's last GPS ping of the day is at {_hm(gps_all[-1]['ts'])}." if gps_all else ""),
           {"pings_within_15min": len(pings), "last_ping_of_day": _hm(gps_all[-1]["ts"]) if gps_all else None},
           "events", [p["id"] for p in pings], f"worker={b.wid} kind=GPS within 15 min of the off-hours deliveries", count=len(pings))
    syncs = b.syncs()
    b.fact("sync_corroboration",
           (f"{len(near_syncs)} device syncs were recorded within an hour of these deliveries." if near_syncs else
            "No device sync was recorded within an hour of these deliveries.") +
           (f" The last sync of the day is at {_hm(syncs[-1])}." if syncs else ""),
           {"syncs_within_60min": len(near_syncs), "last_sync_of_day": _hm(syncs[-1]) if syncs else None},
           "events", [s["id"] for s in near_syncs], f"worker={b.wid} kind=SYNC within 60 min", count=len(near_syncs))
    dists = [b.area_dist(e) for e in off if e["lat"] is not None]
    if dists:
        b.fact("off_hours_location", f"The off-hours deliveries are {int(min(dists)) if int(min(dists)) == int(max(dists)) else str(int(min(dists))) + '-' + str(int(max(dists)))} m from the area centre "
               f"(area radius {int(b.w['area_radius_m'])} m).",
               {"min_m": int(min(dists)), "max_m": int(max(dists)), "radius_m": b.w["area_radius_m"]},
               "events", [e["id"] for e in off], "distance to area centre")
    n = 0
    for m in b.mates:
        n += any(not (lo <= C.local_minutes(e["ts"]) < hi) for e in b.deliveries(m["id"]))
    b.fact("peers_off_hours", f"{n} of {len(b.mates)} teammates also recorded deliveries outside this window.",
           {"teammates_with_off_hours_deliveries": n, "teammates": len(b.mates)}, "events", [], f"team={b.w['team_id']} kind=DELIVERY", count=n)


def _burst(b: Builder):
    d = b.deliveries(where="AND ts BETWEEN ? AND ?", args=(b.f["event_ts"] - 300, b.f["event_ts"] + 1800))
    start = next((i for i, e in enumerate(d) if e["ts"] >= b.f["event_ts"] - 1e-6), 0)
    lo = hi = start
    while lo > 0 and d[lo]["ts"] - d[lo - 1]["ts"] <= 30:
        lo -= 1
    while hi + 1 < len(d) and d[hi + 1]["ts"] - d[hi]["ts"] <= 30:
        hi += 1
    return d[lo:hi + 1]


def build_rate(b: Builder):
    burst = _burst(b)
    dur = max(burst[-1]["ts"] - burst[0]["ts"], 1)
    gaps = [y["ts"] - x["ts"] for x, y in zip(burst, burst[1:])]
    b.fact("burst_summary",
           f"{len(burst)} deliveries were recorded between {_hm(burst[0]['ts'])} and {_hm(burst[-1]['ts'])} "
           f"({round(dur)} s), a median of {_med(gaps)} s apart; the peak was {b.ev.get('peak_per_minute')} in one minute "
           f"against a limit of {b.p['max_per_minute']}.",
           {"deliveries": len(burst), "start": _hm(burst[0]["ts"]), "end": _hm(burst[-1]["ts"]), "duration_s": round(dur),
            "median_gap_s": _med(gaps), "peak_per_minute": b.ev.get("peak_per_minute"), "limit": b.p["max_per_minute"]},
           "events", [e["id"] for e in burst], f"worker={b.wid} kind=DELIVERY run with gaps <= 30 s from {_hm(b.f['event_ts'])}")
    hh, ben = {e["household_id"] for e in burst}, {e["beneficiary_id"] for e in burst}
    mine = b.assigned()
    b.fact("burst_targets", f"The burst covers {len(hh)} different households and {len(ben)} different beneficiaries; "
           f"{sum(1 for h in hh if h in mine)} of the households are in the assigned list.",
           {"households": len(hh), "beneficiaries": len(ben), "households_in_assigned_list": sum(1 for h in hh if h in mine)},
           "events", [e["id"] for e in burst], "household_id / beneficiary_id of burst events")
    pts = [e for e in burst if e["lat"] is not None]
    path = sum(haversine_m(x["lat"], x["lon"], y["lat"], y["lon"]) for x, y in zip(pts, pts[1:]))
    speed = path / dur * 3.6
    clat, clon = (sum(e["lat"] for e in pts) / len(pts), sum(e["lon"] for e in pts) / len(pts)) if pts else (0, 0)
    spread = max((haversine_m(clat, clon, e["lat"], e["lon"]) for e in pts), default=0)
    if len(pts) >= 2:
        b.fact("implied_travel",
               f"Visiting these recorded locations in order covers about {round(path)} m in {round(dur)} s, an implied speed of "
               f"{round(speed)} km/h; the points lie up to {round(spread)} m from their centre.",
               {"path_m": round(path), "duration_s": round(dur), "implied_speed_kmh": round(speed), "max_spread_m": round(spread)},
               "events", [e["id"] for e in pts], "consecutive burst locations (haversine)")
    arrived = sorted({_hm(e["received_ts"]) for e in burst})
    b.fact("burst_arrival", f"The burst records reached the server at {', '.join(arrived)}, "
           f"{round(min((e['received_ts'] - e['ts']) / 60 for e in burst))}-{round(max((e['received_ts'] - e['ts']) / 60 for e in burst))} "
           f"minutes after the recorded time.",
           {"arrived_at": arrived}, "events", [e["id"] for e in burst], "received_ts - ts")
    prior = [s for s in b.syncs() if s <= burst[0]["ts"]]
    pings = b.kind_rows("GPS", lo=burst[0]["ts"] - 300, hi=burst[-1]["ts"] + 300)
    b.fact("burst_device_context",
           (f"The last sync before the burst was {round((burst[0]['ts'] - prior[-1]) / 60)} minute(s) earlier. " if prior else "No sync preceded the burst. ") +
           f"{len(pings)} GPS pings were recorded within 5 minutes of the burst.",
           {"minutes_since_last_sync": round((burst[0]["ts"] - prior[-1]) / 60) if prior else None, "gps_pings_nearby": len(pings)},
           "events", [p["id"] for p in pings], f"worker={b.wid} kind=SYNC/GPS around burst", count=len(pings))

    def max_per_min(wid, exclude=()):
        return max((len(w) for w in windows([e for e in b.deliveries(wid) if e["id"] not in exclude], 60)), default=0)
    ids = {e["id"] for e in burst}
    peers = [max_per_min(m["id"]) for m in b.mates]
    b.fact("rate_baseline",
           f"Outside the burst, {b.wid}'s highest rate is {max_per_min(b.wid, ids)} deliveries per minute; teammates' highest is "
           f"{max(peers) if peers else 0}.",
           {"worker_max_per_min_outside_burst": max_per_min(b.wid, ids), "peers_max_per_min": max(peers) if peers else 0},
           "events", [], f"team={b.w['team_id']} kind=DELIVERY per-minute counts", count=len(peers))


def build_geofence(b: Builder):
    pts = [e for e in b.db.all("SELECT * FROM events WHERE id IN (%s)" % ",".join("?" * len(b.ev.get("points", []))),
                               [p["id"] for p in b.ev["points"]])] if b.ev.get("points") else []
    dist = [b.area_dist(e) for e in pts]
    r = b.w["area_radius_m"]
    mx = max(dist)
    b.fact("out_of_area_summary",
           f"{b.ev.get('count', len(pts))} deliveries between {_hm(pts[0]['ts'])} and {_hm(pts[-1]['ts'])} were recorded "
           f"{int(min(dist))}-{int(mx)} m from the area centre (area radius {int(r)} m; the farthest is {mx / r:.2f} times the radius).",
           {"count": b.ev.get("count", len(pts)), "min_m": int(min(dist)), "max_m": int(mx), "mean_m": int(sum(dist) / len(dist)),
            "radius_m": r, "max_ratio_to_radius": round(mx / r, 2), "first": _hm(pts[0]["ts"]), "last": _hm(pts[-1]["ts"]),
            "pattern": "near_boundary" if mx / r <= 1.5 else "far_from_area"},
           "events", [e["id"] for e in pts], f"worker={b.wid} kind=DELIVERY distance to area centre > allowed radius")
    brg = [_bearing(b.w["area_lat"], b.w["area_lon"], e["lat"], e["lon"]) for e in pts]
    mean_b, conc = _circular(brg)
    b.fact("direction",
           f"The out-of-area deliveries lie to the {_compass(mean_b)} of the area centre; direction consistency is {conc:.2f} "
           f"(1.00 means every point is in the same direction).",
           {"mean_bearing_deg": round(mean_b), "compass": _compass(mean_b), "consistency": round(conc, 2)},
           "events", [e["id"] for e in pts], "bearing from area centre")
    mine = b.assigned()
    n_in = sum(1 for e in pts if e["household_id"] in mine)
    b.fact("assigned_households", f"{n_in} of these {len(pts)} deliveries were to households in the assigned list.",
           {"in_assigned_list": n_in, "deliveries": len(pts)}, "households", [], f"worker={b.wid}", count=len(mine))
    clat, clon = sum(e["lat"] for e in pts) / len(pts), sum(e["lon"] for e in pts) / len(pts)
    best = None
    for m in b.mates:
        gap = haversine_m(clat, clon, m["area_lat"], m["area_lon"]) - m["area_radius_m"]
        if best is None or gap < best[1]:
            best = (m["id"], gap)
    if best:
        inside = best[1] <= 0
        b.fact("nearest_teammate_area",
               f"The centre of these deliveries is inside {best[0]}'s area." if inside else
               f"The centre of these deliveries is {int(best[1])} m outside the nearest teammate's area ({best[0]}); it is inside no teammate's area.",
               {"nearest_teammate": best[0], "metres_outside_area": max(int(best[1]), 0), "inside_teammate_area": inside},
               "workers", [best[0]], f"team={b.w['team_id']} area circles")
    pings = []
    for e in pts:
        pings += b.kind_rows("GPS", lo=e["ts"] - 900, hi=e["ts"] + 900)
    uniq = {p["id"]: p for p in pings}.values()
    outside = sum(1 for p in uniq if b.area_dist(p) > r)
    b.fact("gps_trail",
           f"{len(uniq)} GPS pings were recorded within 15 minutes of these deliveries; {outside} of them are outside the assigned area.",
           {"pings": len(uniq), "pings_outside_area": outside}, "events", [p["id"] for p in uniq], f"worker={b.wid} kind=GPS within 15 min", count=len(uniq))
    allp = [e for e in b.deliveries() if e["lat"] is not None]
    b.fact("share_outside", f"{len(pts)} of {len(allp)} located deliveries ({100 * len(pts) / len(allp):.0f}%) by {b.wid} are outside the allowed radius.",
           {"outside": len(pts), "located_deliveries": len(allp)}, "events", [e["id"] for e in allp], f"worker={b.wid} kind=DELIVERY")
    n = sum(1 for m in b.mates if any(b.area_dist(e, m) > m["area_radius_m"] for e in b.deliveries(m["id"]) if e["lat"] is not None))
    b.fact("peers_outside", f"{n} of {len(b.mates)} teammates also have deliveries beyond their area radius.",
           {"teammates": len(b.mates), "with_out_of_area_deliveries": n}, "events", [], f"team={b.w['team_id']}", count=n)


def _ledger(b: Builder, wid):
    ev = b.db.all("SELECT * FROM events WHERE worker_id=? AND kind IN ('LOAD_ISSUED','LOAD_RETURNED','DELIVERY')", (wid,))
    if any(unreadable_stock(e) for e in ev):
        if wid == b.wid:                      # no balance can be stated; the investigation is recorded as failed
            raise ValueError("stock records are incomplete")
        return ev, 0, 0, 0                    # a teammate without a readable balance is left out of the comparison
    issued = sum(e["qty"] for e in ev if e["kind"] == "LOAD_ISSUED")
    ret = sum(e["qty"] for e in ev if e["kind"] == "LOAD_RETURNED")
    dl = sum(e["qty"] for e in ev if e["kind"] == "DELIVERY" and e["status"] == "ADMINISTRATION_SUCCESS")
    return ev, issued, dl, ret


def build_load(b: Builder):
    ev, issued, dl, ret = _ledger(b, b.wid)
    un = issued - dl - ret
    b.fact("load_ledger",
           f"{b.wid} was issued {int(issued)} units, recorded {int(dl)} delivered and {int(ret)} returned; {int(un)} units "
           f"({100 * abs(un) / issued:.0f}% of the load) are not accounted for (tolerance {b.p['tolerance_pct']}%).",
           {"issued": issued, "delivered": dl, "returned": ret, "unaccounted": un, "unaccounted_pct": round(100 * abs(un) / issued, 1),
            "tolerance_pct": b.p["tolerance_pct"]},
           "events", [e["id"] for e in ev if e["kind"] != "DELIVERY"], f"worker={b.wid} kind in LOAD_ISSUED, LOAD_RETURNED + {len(ev) - 2} DELIVERY rows",
           count=len(ev))
    pe = []
    for m in b.mates:
        _, i2, d2, r2 = _ledger(b, m["id"])
        if i2:
            pe.append((m["id"], 100 * abs(i2 - d2 - r2) / i2, i2 / m["households_assigned"] if m["households_assigned"] else None))
    if pe:
        b.fact("peer_ledgers",
               f"Teammates' unaccounted share ranges from {min(p[1] for p in pe):.1f}% to {max(p[1] for p in pe):.1f}% "
               f"(median {_med([p[1] for p in pe])}%).",
               {"peers_unaccounted_pct_min": round(min(p[1] for p in pe), 1), "peers_unaccounted_pct_median": _med([p[1] for p in pe]),
                "peers_unaccounted_pct_max": round(max(p[1] for p in pe), 1)}, "events", [], f"team={b.w['team_id']} load events", count=len(pe))
        per_hh = [p[2] for p in pe if p[2] is not None]
        if per_hh and b.w["households_assigned"]:
            mine = issued / b.w["households_assigned"]
            b.fact("issued_per_household", f"Units issued per assigned household: {b.wid} {mine:.2f}, teammates' median "
                   f"{_med(per_hh)}.", {"worker": round(mine, 2), "peers_median": _med(per_hh)},
                   "events", [], "LOAD_ISSUED qty / households_assigned", count=len(per_hh))
    ret_ev = [e for e in ev if e["kind"] == "LOAD_RETURNED"]
    after = [e for e in ev if e["kind"] == "DELIVERY" and ret_ev and e["ts"] > ret_ev[0]["ts"]]
    if ret_ev:
        b.fact("return_timing", f"The return was recorded at {_hm(ret_ev[0]['ts'])} (reached the server {_hm(ret_ev[0]['received_ts'])}); "
               f"{len(after)} deliveries are recorded after it.", {"returned_at": _hm(ret_ev[0]["ts"]), "deliveries_after_return": len(after)},
               "events", [ret_ev[0]["id"]], f"worker={b.wid} kind=LOAD_RETURNED")
    dup = b.db.one("SELECT COUNT(*) n FROM events e WHERE e.worker_id=? AND e.kind='DELIVERY' AND EXISTS (SELECT 1 FROM events x "
                   "WHERE x.beneficiary_id=e.beneficiary_id AND x.kind='DELIVERY' AND x.worker_id!=e.worker_id)", (b.wid,))["n"]
    kinds = {r["kind"]: r["n"] for r in b.db.all("SELECT kind, COUNT(*) n FROM events WHERE worker_id=? GROUP BY kind", (b.wid,))}
    b.fact("overlap_and_record_types",
           f"{dup} of {b.wid}'s deliveries {'is' if dup == 1 else 'are'} to beneficiaries also delivered to by another worker. The only stock-related records for "
           f"{b.wid} are issue and return events; there are no transfer, wastage or damage records.",
           {"deliveries_to_beneficiaries_also_served_by_others": dup, "event_kinds": kinds}, "events", [], f"worker={b.wid}", count=sum(kinds.values()))


def build_duplicate(b: Builder):
    ids = [x["id"] for x in b.ev["deliveries"]]
    rows = b.db.all("SELECT * FROM events WHERE id IN (%s) ORDER BY ts" % ",".join("?" * len(ids)), ids)
    team = {b.wid, *(m["id"] for m in b.mates)}
    cross = any(r["worker_id"] not in team for r in rows)
    if cross:                                  # everything below is computed from this team's records only
        rows = [r for r in rows if r["worker_id"] in team]
        ids = [r["id"] for r in rows]
    info = []
    for e in rows:
        x = _loads(e["extra"])
        x = x if isinstance(x, dict) else {}
        info.append({"event": e["id"], "worker": e["worker_id"], "time": _hm(e["ts"]), "household": e["household_id"],
                     "product": x.get("product"), "age_months": x.get("age_months"), "quantity": e["qty"],
                     "arrived_at": _hm(e["received_ts"])})
    listed = "; ".join(f"{i['worker']} at {i['time']} (household {i['household']})" for i in info)
    data = {"beneficiary": b.ev["beneficiary"], "cycle": b.ev["cycle"], "deliveries": info}
    if cross:
        statement = (f"This team recorded a successful delivery for beneficiary {b.ev['beneficiary']} in cycle {b.ev['cycle']}: {listed}. "
                     "A possible matching record exists outside this team; its details are not shown.")
        data["cross_team_match"] = True
    else:
        statement = f"Beneficiary {b.ev['beneficiary']} has {len(rows)} successful deliveries in cycle {b.ev['cycle']}: {listed}."
    b.fact("duplicate_deliveries", statement, data, "events", ids,
           f"beneficiary_id={b.ev['beneficiary']} kind=DELIVERY" + (" (this team's records only)" if cross else ""))
    n = len(rows)
    if n < 2:                                  # nothing of this team's own to compare with each other
        _duplicates_by_worker(b)
        b.fact("dose_note", "Whether a second dose was given in this cycle cannot be confirmed or ruled out from this team's records.",
               {"own_team_doses": n, "possible_match_outside_team": True}, "events", ids, "successful deliveries of this team in the cycle")
        return
    gap = (rows[-1]["ts"] - rows[0]["ts"]) / 60
    ends = (rows[0], rows[-1])
    dist = haversine_m(ends[0]["lat"], ends[0]["lon"], ends[1]["lat"], ends[1]["lon"]) if all(
        has_position(e["lat"], e["lon"]) for e in ends) else None
    households = [r["household_id"] for r in rows]
    known = [h for h in households if h]
    same = False if len(set(known)) > 1 else True if len(known) == n else None      # None: not recorded, so unknown
    b.fact("gap_and_distance",
           f"The {'deliveries' if n == 2 else 'first and last deliveries'} are {gap / 60:.1f} hours ({round(gap)} minutes) apart "
           + ("(distance not recorded); " if dist is None else f"and {int(dist)} m apart; ")
           + {True: "the same household is recorded.", False: "different households are recorded.",
              None: "the household is not recorded for every delivery."}[same],
           {"minutes_apart": round(gap), "metres_apart": None if dist is None else int(dist), "same_household": same},
           "events", ids, f"ts and lat/lon of the {'two' if n == 2 else 'first and last'} deliveries")
    ages = [i["age_months"] for i in info if i["age_months"] is not None]
    match = False if len(set(ages)) > 1 else True if len(ages) == n else None
    b.fact("age_consistency",
           "Age is not recorded for every delivery, so the ages cannot be compared." if match is None else
           f"Recorded ages are {' and '.join(str(a) for a in ages)} months, " + ("which match." if match else "which differ."),
           {"ages_months": ages, "ages_match": match}, "events", ids, "extra.age_months")
    _duplicates_by_worker(b)
    b.fact("dose_note", f"{'Two' if n == 2 else n} successful doses are recorded for the same beneficiary in the same cycle, "
           f"{round(gap)} minutes {'apart' if n == 2 else 'between the first and the last'}.",
           {"doses": n, "minutes_apart": round(gap)}, "events", ids, "successful deliveries in the cycle")


def _duplicates_by_worker(b: Builder):
    own = b.db.one("SELECT COUNT(*) n FROM events e WHERE e.worker_id=? AND e.kind='DELIVERY' AND e.status='ADMINISTRATION_SUCCESS' "
                   "AND EXISTS (SELECT 1 FROM events x WHERE x.beneficiary_id=e.beneficiary_id AND x.cycle=e.cycle "
                   "AND x.kind='DELIVERY' AND x.status='ADMINISTRATION_SUCCESS' AND x.worker_id!=e.worker_id)", (b.wid,))["n"]
    b.fact("duplicates_by_this_worker", f"{b.wid} has {own} {'delivery' if own == 1 else 'deliveries'} to beneficiaries that were also served by someone else.",
           {"count": own}, "events", [], f"worker={b.wid}", count=own)


def build_sync(b: Builder):
    gs = b.p["max_gap_minutes"] * 60
    key_ts = int(b.f["dedupe_key"].split(":")[2])
    syncs = b.syncs()
    start = next((x for x in syncs if int(x) == key_ts), float(key_ts))     # the key stores int(ts)
    resume = next((s for s in syncs if s > start), None)
    end = resume or b.now
    d = b.deliveries(where="AND ts>? AND ts<?", args=(start, end))
    gps = b.kind_rows("GPS", lo=start + 1e-6, hi=end)
    gaps = [y - x for x, y in zip(syncs, syncs[1:]) if y - x < gs]
    b.fact("sync_gap",
           f"No sync was recorded from {_hm(start)} " + (f"until {_hm(resume)} ({round((resume - start) / 60)} minutes)." if resume else
                                                          f"to {_hm(b.now)} ({round((b.now - start) / 60)} minutes, still ongoing).") +
           f" The limit is {b.p['max_gap_minutes']} minutes; this worker's normal sync interval is about {_med([g / 60 for g in gaps])} minutes.",
           {"gap_start": _hm(start), "resumed": _hm(resume), "gap_minutes": round((end - start) / 60), "ongoing": resume is None,
            "limit_minutes": b.p["max_gap_minutes"], "normal_interval_min": _med([g / 60 for g in gaps])},
           "events", [], f"worker={b.wid} kind=SYNC", count=len(syncs))
    late = [e for e in d + gps if resume and e["received_ts"] >= resume]
    b.fact("work_during_gap",
           f"During the gap the device recorded {len(d)} deliveries and {len(gps)} GPS pings; {len(late)} of these records reached "
           f"the server only after the sync resumed" + (f" (at {_hm(min(e['received_ts'] for e in late))})." if late and _hm(min(e['received_ts'] for e in late)) == _hm(max(e['received_ts'] for e in late))
            else f" (between {_hm(min(e['received_ts'] for e in late))} and {_hm(max(e['received_ts'] for e in late))})." if late else "."),
           {"deliveries": len(d), "gps_pings": len(gps), "arrived_after_resume": len(late),
            "arrival_window": [_hm(min(e["received_ts"] for e in late)), _hm(max(e["received_ts"] for e in late))] if late else None},
           "events", [e["id"] for e in d + gps], f"worker={b.wid} kind in DELIVERY, GPS with ts in the gap", count=len(d) + len(gps))
    if gps:
        path = sum(haversine_m(x["lat"], x["lon"], y["lat"], y["lon"]) for x, y in zip(gps, gps[1:]))
        far = max(b.area_dist(p) for p in gps)
        b.fact("movement_during_gap", f"The GPS pings recorded during the gap trace about {path / 1000:.1f} km of movement and stay within "
               f"{int(far)} m of the area centre (radius {int(b.w['area_radius_m'])} m).",
               {"path_km": round(path / 1000, 1), "max_from_centre_m": int(far)}, "events", [p["id"] for p in gps], "GPS pings in the gap")
    out = []
    for m in b.mates:
        s = b.kind_rows("SYNC", m["id"], lo=start, hi=end)
        if not s and end - start >= 1800:
            out.append(m["id"])
    b.fact("peers_in_same_window",
           f"{len(out)} of {len(b.mates)} teammates also had no sync during this window" + (f" ({', '.join(out)})." if out else "."),
           {"teammates_also_offline": out, "teammates": len(b.mates)}, "events", [], f"team={b.w['team_id']} kind=SYNC in the window", count=len(out))
    delays = [(e["received_ts"] - e["ts"]) / 60 for e in b.deliveries()]
    b.fact("shift_context", f"The gap is within the rostered shift {_hm(C.SHIFT_START)}-{_hm(C.SHIFT_END)}." if start < C.SHIFT_END else
           "The gap starts after the rostered shift.", {"shift": [_hm(C.SHIFT_START), _hm(C.SHIFT_END)], "median_delivery_delay_min": _med(delays)},
           "events", [], f"worker={b.wid}")


def _visited(b: Builder, wid, cts):
    return b.db.one("SELECT COUNT(DISTINCT household_id) n FROM events WHERE worker_id=? AND kind='DELIVERY' AND ts<=? AND household_id IN "
                    "(SELECT id FROM households WHERE worker_id=?)", (wid, cts, wid))["n"]


def build_coverage(b: Builder):
    cp = b.ev["checkpoint"]
    cts = C.hhmm_to_ts(cp)
    assigned = b.w["households_assigned"]
    vis = _visited(b, b.wid, cts)
    b.fact("coverage_at_checkpoint",
           f"By {cp}, {vis} of {assigned} assigned households ({100 * vis / assigned:.0f}%) had a delivery; at least "
           f"{b.ev['expected_min_pct']}% was expected.",
           {"checkpoint": cp, "visited": vis, "assigned": assigned, "visited_pct": round(100 * vis / assigned, 1),
            "expected_min_pct": b.ev["expected_min_pct"]},
           "events", [], f"worker={b.wid} kind=DELIVERY ts<={cp} distinct assigned households", count=vis)
    pace = {}
    for h in range(9, int(cp[:2]) + 1):
        t = C.ist(h, 0) if h < int(cp[:2]) else cts
        pace[f"{h:02d}:00" if h < int(cp[:2]) else cp] = _visited(b, b.wid, t)
    b.fact("pace", "Households visited so far, by time: " + ", ".join(f"{k}: {v}" for k, v in pace.items()) + ".",
           {"visited_by_time": pace}, "events", [], f"worker={b.wid} cumulative distinct households", count=len(pace))
    peers = [(m["id"], 100 * _visited(b, m["id"], cts) / m["households_assigned"]) for m in b.mates if m["households_assigned"]]
    if peers:
        vals = [p[1] for p in peers]
        b.fact("peers_at_checkpoint",
               f"At {cp}, teammates had visited {min(vals):.0f}% to {max(vals):.0f}% of their households (median {_med(vals)}%).",
               {"peers_min_pct": round(min(vals), 1), "peers_median_pct": _med(vals), "peers_max_pct": round(max(vals), 1),
                "teammates": len(vals)}, "events", [], f"team={b.w['team_id']} same checkpoint", count=len(vals))
    mine = b.db.all("SELECT * FROM households WHERE worker_id=?", (b.wid,))
    seen = {r["household_id"] for r in b.deliveries(where="AND ts<=?", args=(cts,))}
    un = [h for h in mine if h["id"] not in seen]
    if un:
        brg = [_bearing(b.w["area_lat"], b.w["area_lon"], h["lat"], h["lon"]) for h in un]
        mean_b, conc = _circular(brg)
        dist = [haversine_m(b.w["area_lat"], b.w["area_lon"], h["lat"], h["lon"]) for h in un]
        b.fact("unvisited_distribution",
               f"{len(un)} households have no delivery yet. They " + (f"are concentrated to the {_compass(mean_b)} of the area centre"
                if conc > 0.5 else "are spread around the area, not concentrated in one direction") + f" (concentration {conc:.2f}); "
               f"their mean distance from the centre is {int(sum(dist) / len(dist))} m.",
               {"unvisited": len(un), "concentration": round(conc, 2), "mean_bearing_compass": _compass(mean_b),
                "mean_distance_m": int(sum(dist) / len(dist)), "clustered": conc > 0.5},
               "households", [h["id"] for h in un], f"worker={b.wid} households without a delivery by {cp}")
    d = b.deliveries()
    first = [x["ts"] for m in b.mates for x in b.deliveries(m["id"])[:1]]
    if d:
        b.fact("start_time", f"{b.wid}'s first delivery was at {_hm(d[0]['ts'])}; teammates' median first delivery was at "
               f"{_hm(st.median(first)) if first else 'n/a'}.", {"first_delivery": _hm(d[0]["ts"]),
               "peers_median_first": _hm(st.median(first)) if first else None}, "events", [d[0]["id"]], f"worker={b.wid} first DELIVERY")
    late = [e for e in d if e["ts"] <= cts and e["received_ts"] > cts + b.p["grace_minutes"] * 60]
    b.fact("late_arriving_data", f"{len(late)} deliveries dated before {cp} reached the server more than {b.p['grace_minutes']} minutes after it.",
           {"count": len(late)}, "events", [e["id"] for e in late], f"worker={b.wid} ts<={cp} received later")
    sync_rule = b.db.one("SELECT params FROM rules WHERE id='DOWN_SYNC'")
    gap_min = _loads(sync_rule["params"]).get("max_gap_minutes", 60) if sync_rule else 60
    syncs = [C.SHIFT_START] + [s for s in b.syncs() if s <= cts]
    worst = max([y - x for x, y in zip(syncs, syncs[1:])] + [cts - syncs[-1]]) / 60
    b.fact("sync_before_checkpoint", f"The longest period without a sync before {cp} was {round(worst)} minutes (sync limit {gap_min} minutes).",
           {"longest_gap_min": round(worst), "limit_min": gap_min}, "events", [], f"worker={b.wid} kind=SYNC before {cp}", count=len(syncs) - 1)
    kinds = {r["status"]: r["n"] for r in b.db.all("SELECT status, COUNT(*) n FROM events WHERE worker_id=? AND kind='DELIVERY' GROUP BY status", (b.wid,))}
    b.fact("visit_outcomes", "The only delivery outcome recorded for this worker is " + ", ".join(f"{k} ({v})" for k, v in kinds.items()) +
           "; no refused, absent or closed-household visits are recorded.", {"outcomes": kinds}, "events", [], f"worker={b.wid} kind=DELIVERY", count=sum(kinds.values()))


BUILDERS = {
    "ODD_HOURS": build_odd_hours, "RATE": build_rate, "GEOFENCE": build_geofence, "LOAD_MISMATCH": build_load,
    "DUPLICATE_BENEFICIARY": build_duplicate, "DOWN_SYNC": build_sync, "COVERAGE_GAP": build_coverage,
}


# ---------------------------------------------------------------- public API
def build_pack(db: Db, flag_id, now=None):
    """Read-only. Raises LookupError for an unknown flag."""
    f = db.one("SELECT * FROM flags WHERE id=?", (flag_id,))
    if not f:
        raise LookupError(f"flag {flag_id} not found")
    rule = db.one("SELECT * FROM rules WHERE id=?", (f["rule_id"],))
    if now is None:
        now = (db.one("SELECT MAX(received_ts) t FROM events") or {}).get("t") or f["flagged_sim"]
    b = Builder(db, f, rule, now)
    BUILDERS[f["rule_id"]](b)       # facts specific to this anomaly come first
    common_facts(b)                 # then worker and team context
    missing = [{"id": f"M{i}", "text": t} for i, t in enumerate(RULE_MISSING[f["rule_id"]] + COMMON_MISSING, 1)]
    pack = {
        "pack_version": PACK_VERSION, "as_of": now, "as_of_ist": _hm(now),
        "scope": f"data from team {b.w['team_id']} only" + (" plus the second worker named in the flag" if f["rule_id"] == "DUPLICATE_BENEFICIARY" else ""),
        "flag": {"id": f["id"], "rule_id": f["rule_id"], "rule_name": rule["name"], "rule_version": f["rule_version"],
                 "rule_description": rule["description"], "thresholds": b.p, "severity": f["severity"], "status": f["status"],
                 "title": f["title"], "event_time": _hm(f["event_ts"]), "flagged_time": _hm(f["flagged_sim"]),
                 "minutes_event_to_flag": round((f["flagged_sim"] - f["event_ts"]) / 60), "supervisor": f["supervisor_id"]},
        "worker": {"code": b.wid, "team": b.w["team_id"], "area": b.w["area_name"]},
        "facts": b.facts, "missing_data": missing,
        "privacy": {"worker_identifiers": "codes only", "free_text_excluded": True},
    }
    if is_cross_team(db, f):
        pack["scope"] = f"data from team {b.w['team_id']} only; a possible match outside the team is noted without its details"
        pack["privacy"]["cross_team_redacted"] = True
    assert_clean(pack)
    return pack


def save_pack(db: Db, flag_id, now, pack=None):
    """Store a pack as the next version for the flag and return that version number."""
    pack = pack or build_pack(db, flag_id, now)
    with db.lock:
        v = (db.one("SELECT COALESCE(MAX(version),0) v FROM investigations WHERE flag_id=?", (flag_id,)) or {"v": 0})["v"] + 1
        db.run("INSERT INTO investigations(flag_id,version,status,source,pack,created_sim,created_wall) VALUES(?,?,?,?,?,?,?)",
               (flag_id, v, "EVIDENCE_READY", "evidence", json.dumps(pack, separators=(",", ":")), now, time.time()))
    return v

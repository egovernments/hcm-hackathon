"""Anomaly checks. Pure functions: (Dataset, params) -> list of candidate flags.

Every check returns dicts with: check, subject_type, subject_id, worker_id, team_id,
event_ts (when the underlying event happened), detected_ts (when the data needed to
detect it reached the server), metric, threshold, unit, evidence.

Rule: `metric > threshold` means flag, for every tunable check. That uniform shape
is what lets dismissal feedback suggest threshold changes (tune.py).
Detection time models a streaming system: a flag cannot exist before the synced
data that triggers it has arrived (arrival_ts) plus a small processing delay.
"""
from collections import defaultdict

from .geo import dist_to_polygon_m

PROCESSING_MS = 30_000


def _team(ds, wid):
    return ds.workers.set_index("worker_id").loc[wid, "team_id"]


def _flag(ds, check, subject_type, subject_id, worker_id, event_ts, detected_ts,
          metric, threshold, unit, evidence, team_id=None):
    return dict(check=check, subject_type=subject_type, subject_id=subject_id,
                worker_id=worker_id, team_id=team_id or _team(ds, worker_id),
                event_ts=int(event_ts), detected_ts=int(detected_ts),
                metric=round(float(metric), 1), threshold=threshold, unit=unit,
                evidence=evidence)


def location_outside_area(ds, p):
    tol = p.get("tolerance_m", 100)
    buckets = defaultdict(list)
    for e in ds.events.itertuples():
        d = dist_to_polygon_m(e.lat, e.lon, ds.areas[e.team_id])
        if d > tol:
            buckets[(e.worker_id, ds.local_hour_bucket(e.ts))].append((e, d))
    out = []
    for (wid, _), items in buckets.items():
        items.sort(key=lambda x: x[0].ts)
        first = items[0][0]
        out.append(_flag(
            ds, "location_outside_area", "worker", wid, wid, first.ts,
            min(i[0].arrival_ts for i in items) + PROCESSING_MS,
            max(i[1] for i in items), tol, "m outside area",
            dict(count=len(items),
                 events=[dict(event_id=e.event_id, lat=round(e.lat, 5), lon=round(e.lon, 5),
                              metres_outside=round(d)) for e, d in items[:10]])))
    return out


def delivery_time_window(ds, p):
    start = _hm(p.get("window_start", "06:00"))
    end = _hm(p.get("window_end", "19:00"))
    grace = p.get("grace_minutes", 0)
    buckets = defaultdict(list)
    for e in ds.events.itertuples():
        m = ds.local_minute(e.ts)
        off = start - m if m < start else (m - end if m > end else 0)
        if off > grace:
            buckets[(e.worker_id, ds.local_hour_bucket(e.ts))].append((e, off, m))
    out = []
    for (wid, _), items in buckets.items():
        items.sort(key=lambda x: x[0].ts)
        out.append(_flag(
            ds, "delivery_time_window", "worker", wid, wid, items[0][0].ts,
            min(i[0].arrival_ts for i in items) + PROCESSING_MS,
            max(i[1] for i in items), grace, "min outside window",
            dict(window=f"{p.get('window_start', '06:00')}-{p.get('window_end', '19:00')}",
                 count=len(items),
                 events=[dict(event_id=e.event_id, local_time=f"{int(m // 60):02d}:{int(m % 60):02d}")
                         for e, _, m in items[:10]])))
    return out


def delivery_rate(ds, p):
    window = p.get("window_minutes", 10) * 60_000
    thr = p.get("max_events", 6)
    out, seen = [], set()
    for wid, g in ds.events.groupby("worker_id"):
        g = g.sort_values("ts")
        ts = g.ts.tolist()
        j, peaks = 0, {}
        for i in range(len(ts)):
            while ts[i] - ts[j] > window:
                j += 1
            n = i - j + 1
            if n > thr:
                b = ds.local_hour_bucket(ts[i])
                cur = peaks.get(b)
                if cur is None:
                    peaks[b] = dict(n=n, first=ts[i], arr=g.arrival_ts.iloc[i])
                else:
                    cur["n"] = max(cur["n"], n)
        for b, info in peaks.items():
            out.append(_flag(
                ds, "delivery_rate", "worker", wid, wid, info["first"],
                info["arr"] + PROCESSING_MS, info["n"], thr,
                f"deliveries per {p.get('window_minutes', 10)} min",
                dict(window_minutes=p.get("window_minutes", 10), peak=info["n"])))
    return out


def load_mismatch(ds, p):
    thr = p.get("max_unaccounted_pct", 5)
    eval_ts = ds.at(p.get("evaluate_at", "19:45"))
    delivered = ds.events[ds.events.arrival_ts <= eval_ts].groupby("worker_id").size()
    out = []
    for r in ds.load.itertuples():
        d = int(delivered.get(r.worker_id, 0))
        unacc = r.issued - d - r.returned
        pct = abs(unacc) / r.issued * 100 if r.issued else 0
        if pct > thr:
            out.append(_flag(ds, "load_mismatch", "worker", r.worker_id, r.worker_id,
                             ds.at(p.get("shift_end", "19:00")), eval_ts, pct, thr,
                             "% of issued packs unaccounted",
                             dict(issued=int(r.issued), delivered=d, returned=int(r.returned),
                                  unaccounted=int(unacc))))
    return out


def device_not_synced(ds, p):
    thr = p.get("max_gap_minutes", 60) * 60_000
    shift_start = ds.at(p.get("shift_start", "08:00"))
    out = []
    pings = ds.pings
    for w in ds.workers.itertuples():
        s = sorted(x for x in ds.syncs[ds.syncs.worker_id == w.worker_id].sync_ts if x >= shift_start)
        s = [shift_start] + s
        pts = pings[pings.worker_id == w.worker_id].ts.tolist()
        for a, b in zip(s, s[1:]):
            if b - a > thr and any(a < t < b for t in pts):
                out.append(_flag(
                    ds, "device_not_synced", "worker", w.worker_id, w.worker_id, a, a + thr,
                    (b - a) / 60000, thr / 60000, "min since last sync",
                    dict(last_sync_before=a, next_sync=b, activity_pings_in_gap=sum(a < t < b for t in pts))))
    return out


def skipped_households(ds, p):
    thr = p.get("max_uncovered_pct", 20)
    eval_ts = ds.at(p.get("evaluate_at", "19:45"))
    covered = set(ds.events[ds.events.arrival_ts <= eval_ts].household_id)
    out = []
    for wid, g in ds.households.groupby("assigned_worker"):
        unc = g[~g.household_id.isin(covered)]
        pct = len(unc) / len(g) * 100
        if pct > thr:
            out.append(_flag(
                ds, "skipped_households", "worker", wid, wid, ds.at(p.get("shift_end", "19:00")),
                eval_ts, pct, thr, "% of assigned households not visited",
                dict(assigned=len(g), uncovered=len(unc),
                     households=[dict(household_id=r.household_id, lat=round(r.lat, 5),
                                      lon=round(r.lon, 5)) for r in unc.head(15).itertuples()])))
    return out


def duplicate_beneficiary(ds, p):
    groups = defaultdict(list)
    for e in ds.events.sort_values("ts").itertuples():
        key = (e.household_id, " ".join(str(e.beneficiary_name).lower().split()))
        groups[key].append(e)
    out = []
    for (hh, name), items in groups.items():
        if len(items) > 1:
            late = items[-1]
            out.append(_flag(
                ds, "duplicate_beneficiary", "household", hh, late.worker_id, late.ts,
                late.arrival_ts + PROCESSING_MS, len(items), 1, "records for same child",
                dict(name_key=name, records=[dict(event_id=i.event_id, worker_id=i.worker_id,
                                                  beneficiary_id=i.beneficiary_id) for i in items]),
                team_id=late.team_id))
    return out


def _hm(s):
    h, m = s.split(":")
    return int(h) * 60 + int(m)


REGISTRY = {f.__name__: f for f in (
    location_outside_area, delivery_time_window, delivery_rate,
    load_mismatch, device_not_synced, skipped_households, duplicate_beneficiary)}
TUNABLE = {"location_outside_area": "tolerance_m", "delivery_time_window": "grace_minutes",
           "delivery_rate": "max_events", "load_mismatch": "max_unaccounted_pct",
           "device_not_synced": "max_gap_minutes", "skipped_households": "max_uncovered_pct"}

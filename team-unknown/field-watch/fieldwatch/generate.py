"""Synthetic, HCM-shaped seed dataset: one SMC campaign day in a Kano-like district.

Shapes follow HCM models (health-services-models): a delivery is a Task with one
TaskResource (quantity), located by an Address (lat/lon); stock is issued
warehouse -> staff; households own beneficiaries. Anomalies are PLANTED with a
ground-truth file so detection accuracy can be measured. "Near misses" are
legitimate-but-unusual cases that default rules over-flag, to give the demo
realistic false alarms to dismiss and tune away.

Run:  python -m fieldwatch.cli generate --out data/seed
"""
import json
import math
import random
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

from .geo import M_PER_DEG_LAT, m_per_deg_lon

TZ = timezone(timedelta(hours=1))  # Africa/Lagos
DAY = datetime(2026, 3, 14, tzinfo=TZ)
CAMPAIGN = "SMC-NG-2026"
SETTING = "urban"
BASE_LAT, BASE_LON = 12.000, 8.520
CELL, GAP = 0.010, 0.004  # degrees (~1.1 km cells, ~0.4 km gaps)

FIRST = ["Aminu", "Fatima", "Ibrahim", "Zainab", "Musa", "Hauwa", "Abdul", "Maryam", "Yusuf",
         "Aisha", "Sani", "Hadiza", "Bashir", "Rabi", "Umar", "Safiya", "Nasir", "Khadija",
         "Lawal", "Balkisu", "Garba", "Jamila", "Kabiru", "Ramatu", "Danjuma", "Salamatu",
         "Idris", "Asiya", "Tijani", "Zulai", "Shehu", "Hafsat", "Mustapha", "Larai",
         "Auwal", "Binta", "Ado", "Nafisa", "Tanko", "Amina"]
LAST = ["Bello", "Danladi", "Sulaiman", "Abubakar", "Garba", "Usman", "Adamu", "Lawan", "Yakubu",
        "Mohammed", "Isah", "Suleiman", "Ahmad", "Haruna", "Kabir", "Dauda", "Ismail", "Yunusa",
        "Shuaibu", "Aliyu", "Jibril", "Zakari", "Sadiq", "Hamza", "Magaji", "Tukur", "Gambo",
        "Dahiru", "Baba", "Mahmud"]

SUPERVISORS = [
    ("SUP-1", "Aisha Bello", "aisha.bello@example.org", ["T1", "T2", "T3"]),
    ("SUP-2", "Musa Danjuma", "musa.danjuma@example.org", ["T4", "T5", "T6"]),
]
DEFAULT_PROFILE = dict(hh_gap=(7, 11), kid_gap=(1.0, 2.0))
PROFILES = {"W05": dict(hh_gap=(2.5, 3.5), kid_gap=(0.4, 0.6))}  # fast but legitimate

COVERAGE = {"W02": (0.55, "chunk"), "W04": (0.78, "chunk")}  # planted / near-miss


def mins(h, m=0):
    return h * 60 + m


def T(minute_of_day):
    return int((DAY + timedelta(minutes=minute_of_day)).timestamp() * 1000)


def build_areas():
    areas = {}
    for i in range(6):
        row, col = divmod(i, 3)
        lat0 = BASE_LAT + row * (CELL + GAP)
        lon0 = BASE_LON + col * (CELL + GAP)
        areas[f"T{i + 1}"] = [(lat0, lon0), (lat0, lon0 + CELL),
                              (lat0 + CELL, lon0 + CELL), (lat0 + CELL, lon0)]
    return areas


def _nn_route(hhs, start):
    left, route, cur = list(hhs), [], start
    while left:
        nxt = min(left, key=lambda h: (h["lat"] - cur[0]) ** 2 + (h["lon"] - cur[1]) ** 2)
        left.remove(nxt)
        route.append(nxt)
        cur = (nxt["lat"], nxt["lon"])
    return route


def generate(out_dir, seed=7):
    rng = random.Random(seed)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    areas = build_areas()

    # ---- people ----
    team_sup = {t: s[0] for s in SUPERVISORS for t in s[3]}
    workers = []
    for i in range(12):
        wid = f"W{i + 1:02d}"
        workers.append(dict(worker_id=wid, name=f"{rng.choice(FIRST)} {rng.choice(LAST)}",
                            team_id=f"T{i // 2 + 1}", device_id=f"DEV-{wid}"))
    supervisors = [dict(supervisor_id=s[0], name=s[1], email=s[2], teams=",".join(s[3]))
                   for s in SUPERVISORS]
    teams = [dict(team_id=t, ward=f"Ward {t[1]}", supervisor_id=team_sup[t]) for t in areas]

    # ---- households & beneficiaries ----
    households, beneficiaries = [], []
    for t, poly in areas.items():
        lat0, lon0 = poly[0]
        for n in range(60):
            hid = f"HH-{t}-{n + 1:03d}"
            surname = rng.choice(LAST)
            kids = rng.choices([1, 2, 3], weights=[30, 45, 25])[0]
            firsts = rng.sample(FIRST, kids)
            households.append(dict(
                household_id=hid, team_id=t,
                lat=lat0 + rng.uniform(0.0008, CELL - 0.0008),
                lon=lon0 + rng.uniform(0.0008, CELL - 0.0008), member_count=kids + 2))
            for k, f in enumerate(firsts):
                beneficiaries.append(dict(beneficiary_id=f"BEN-{hid}-{k + 1}", household_id=hid,
                                          name=f"{f} {surname}", age_months=rng.randint(3, 59)))
    hh_by_id = {h["household_id"]: h for h in households}
    kids_of = {}
    for b in beneficiaries:
        kids_of.setdefault(b["household_id"], []).append(b)

    # ---- assignment: split each team's households west/east between its two workers ----
    wk_by_team = {}
    for w in workers:
        wk_by_team.setdefault(w["team_id"], []).append(w["worker_id"])
    for t, wids in wk_by_team.items():
        hh = sorted([h for h in households if h["team_id"] == t], key=lambda h: h["lon"])
        half = len(hh) // 2
        for h in hh[:half]:
            h["assigned_worker"] = wids[0]
        for h in hh[half:]:
            h["assigned_worker"] = wids[1]

    # ---- base route events ----
    events = []
    base_count = {}
    for w in workers:
        wid, t = w["worker_id"], w["team_id"]
        prof = PROFILES.get(wid, DEFAULT_PROFILE)
        mine = [h for h in households if h["assigned_worker"] == wid]
        poly = areas[t]
        route = _nn_route(mine, (min(p[0] for p in poly), min(p[1] for p in poly)))
        cov, mode = COVERAGE.get(wid, (rng.uniform(0.93, 1.0), "scatter"))
        n_skip = round(len(route) * (1 - cov))
        if mode == "chunk":
            s = int(len(route) * 0.3)
            skipped = {route[i]["household_id"] for i in range(s, s + n_skip)}
        else:
            skipped = {h["household_id"] for h in rng.sample(route, n_skip)}
        tmin = mins(8) + rng.uniform(0, 25)
        lunch = False
        cnt = 0
        for h in route:
            if h["household_id"] in skipped:
                continue
            tmin += rng.uniform(*prof["hh_gap"])
            if not lunch and tmin >= mins(12, 45):
                tmin += 30
                lunch = True
            for b in kids_of[h["household_id"]]:
                tmin += rng.uniform(*prof["kid_gap"])
                events.append(dict(
                    worker_id=wid, team_id=t, household_id=h["household_id"],
                    beneficiary_id=b["beneficiary_id"], beneficiary_name=b["name"],
                    age_months=b["age_months"], minute=tmin,
                    lat=h["lat"] + rng.gauss(0, 0.00007), lon=h["lon"] + rng.gauss(0, 0.00007),
                    accuracy=round(rng.uniform(5, 20), 1), quantity=1, kind="route"))
                cnt += 1
        base_count[wid] = cnt

    by_worker = lambda wid: sorted([e for e in events if e["worker_id"] == wid],
                                   key=lambda e: e["minute"])

    # ---- planted / near-miss overrides ----
    truth = []

    def plant(check, subject_type, subject_id, worker_id, team_id, desc, kind="planted"):
        truth.append(dict(check=check, subject_type=subject_type, subject_id=subject_id,
                          worker_id=worker_id, team_id=team_id, description=desc, kind=kind))

    def displace(wid, n, offset_m, check, kind, desc):
        evs = by_worker(wid)
        start = len(evs) // 2
        team = next(w["team_id"] for w in workers if w["worker_id"] == wid)
        poly = areas[team]
        top = max(p[0] for p in poly)
        lons = [p[1] for p in poly]
        for e in evs[start:start + n]:
            e["lat"] = top + offset_m / M_PER_DEG_LAT + rng.uniform(0, 0.0002)
            e["lon"] = rng.uniform(min(lons), max(lons))
            e["kind"] = "displaced"
        plant(check, "worker", wid, wid, team, desc, kind)

    displace("W03", 5, 650, "location_outside_area", "planted",
             "5 deliveries ~650 m north of assigned ward")
    displace("W08", 3, 400, "location_outside_area", "planted",
             "3 deliveries ~400 m north of assigned ward")
    displace("W10", 2, 60, "location_outside_area", "near_miss_silent",
             "2 deliveries 60 m outside: within GPS tolerance, should NOT flag by default")

    late = by_worker("W08")[-2:]
    late[0]["minute"], late[1]["minute"] = mins(19, 12), mins(19, 20)
    plant("delivery_time_window", "worker", "W08", "W08", "T4",
          "last 2 deliveries at 19:12 and 19:20, 12-20 min past the working window", "near_miss")

    for i, m in enumerate([mins(2, 10), mins(2, 20), mins(2, 30), mins(2, 40)]):
        n = rng.randint(1, 3)
        events.append(dict(worker_id="W06", team_id="T3", household_id=f"HH-UNREG-W06-{i + 1}",
                           beneficiary_id=f"BEN-UNREG-W06-{i + 1}",
                           beneficiary_name=f"{rng.choice(FIRST)} {rng.choice(LAST)}",
                           age_months=rng.randint(3, 59), minute=m,
                           lat=areas["T3"][0][0] + rng.uniform(0.001, 0.009),
                           lon=areas["T3"][0][1] + rng.uniform(0.001, 0.009),
                           accuracy=12.0, quantity=1, kind="night"))
    plant("delivery_time_window", "worker", "W06", "W06", "T3",
          "4 deliveries between 02:10 and 02:40 at unregistered households")

    bx, by_ = areas["T6"][0][0] + 0.005, areas["T6"][0][1] + 0.005
    for i in range(60):
        events.append(dict(worker_id="W11", team_id="T6", household_id=f"HH-UNREG-W11-{i // 2 + 1}",
                           beneficiary_id=f"BEN-UNREG-W11-{i + 1}",
                           beneficiary_name=f"{rng.choice(FIRST)} {rng.choice(LAST)}",
                           age_months=rng.randint(3, 59), minute=mins(11) + i * 0.75,
                           lat=bx + rng.gauss(0, 0.00004), lon=by_ + rng.gauss(0, 0.00004),
                           accuracy=8.0, quantity=1, kind="burst"))
    plant("delivery_rate", "worker", "W11", "W11", "T6",
          "60 deliveries in 45 min at one location (about 13 per 10 min)")
    plant("delivery_rate", "worker", "W05", "W05", "T3",
          "fast but legitimate dense compound: ~8 deliveries per 10 min", "near_miss")

    def dup(orig_w, dup_w, dup_team, n):
        pool = [e for e in by_worker(orig_w) if e["kind"] == "route"]
        for e in rng.sample(pool, n):
            events.append(dict(
                worker_id=dup_w, team_id=dup_team, household_id=e["household_id"],
                beneficiary_id=f"BEN-DUP-{len(events)}",
                beneficiary_name=e["beneficiary_name"].upper() + " ", age_months=e["age_months"],
                minute=e["minute"] + rng.uniform(30, 90),
                lat=e["lat"] + rng.gauss(0, 0.00005), lon=e["lon"] + rng.gauss(0, 0.00005),
                accuracy=10.0, quantity=1, kind="duplicate"))
            plant("duplicate_beneficiary", "household", e["household_id"], dup_w, dup_team,
                  f"{e['beneficiary_name']} recorded again by {dup_w}")
    dup("W09", "W10", "T5", 2)
    dup("W11", "W12", "T6", 1)

    # ---- finalize events: ids, sorted, ms timestamps ----
    events.sort(key=lambda e: e["minute"])
    for i, e in enumerate(events):
        e["event_id"] = f"EVT-{i + 1:05d}"
        e["ts"] = T(e["minute"])
        e["project_id"] = CAMPAIGN
        e["product_variant"] = "SPAQ-3-11M" if e["age_months"] < 12 else "SPAQ-12-59M"
    ev_by_w = {}
    for e in events:
        ev_by_w.setdefault(e["worker_id"], []).append(e)

    # ---- sync records, arrival times ----
    syncs = {}
    for w in workers:
        wid = w["worker_id"]
        evs = ev_by_w[wid]
        day_evs = [e["minute"] for e in evs if e["minute"] >= mins(7)]
        last = max(day_evs)
        t, lst = mins(8) + rng.uniform(0, 10), []
        stop = {"W01": mins(10, 20), "W07": mins(9, 40)}.get(wid)
        while t <= last and (stop is None or t <= stop):
            lst.append(t)
            t += rng.uniform(12, 28)
        if stop is not None:
            lst.append(mins(17, 30))  # bulk upload after the day
        else:
            lst.append(last + 3)
        if wid == "W10":  # legitimate 75-minute signal gap
            lst = [s for s in lst if not (mins(12) <= s <= mins(13, 15))] + [mins(12), mins(13, 15)]
        if wid == "W06":
            lst.append(mins(2, 45))
        syncs[wid] = sorted(lst)

    def arrival(wid, minute):
        for s in syncs[wid]:
            if s >= minute:
                return T(s)
        return T(minute + 20)

    for e in events:
        e["arrival_ts"] = arrival(e["worker_id"], e["minute"])

    # ---- GPS pings ----
    pings = []
    for w in workers:
        wid = w["worker_id"]
        evs = sorted([e for e in ev_by_w[wid] if e["minute"] >= mins(7)], key=lambda e: e["minute"])
        base_last = max(e["minute"] for e in evs if e["kind"] in ("route", "displaced", "burst"))
        t = mins(8)
        while t <= base_last + 5:
            near = min(evs, key=lambda e: abs(e["minute"] - t))
            pings.append(dict(ping_id=f"PING-{len(pings) + 1:05d}", worker_id=wid,
                              device_id=w["device_id"], ts=T(t),
                              lat=near["lat"] + rng.gauss(0, 0.00005),
                              lon=near["lon"] + rng.gauss(0, 0.00005),
                              accuracy=round(rng.uniform(5, 25), 1), arrival_ts=arrival(wid, t)))
            t += 10

    sync_rows = []
    for w in workers:
        wid = w["worker_id"]
        for s in syncs[wid]:
            up = sum(1 for e in ev_by_w[wid] if e["arrival_ts"] == T(s))
            sync_rows.append(dict(sync_id=f"SYNC-{len(sync_rows) + 1:05d}", worker_id=wid,
                                  device_id=w["device_id"], sync_ts=T(s), records_up=up))

    # near-miss / planted for sync (sync data)
    plant("device_not_synced", "worker", "W01", "W01", "T1", "no sync from 10:20 to 17:30")
    plant("device_not_synced", "worker", "W07", "W07", "T4", "no sync from 09:40 to 17:30")
    plant("device_not_synced", "worker", "W10", "W10", "T5",
          "75-minute signal gap at midday, then normal", "near_miss")
    plant("skipped_households", "worker", "W02", "W02", "T1",
          "about 45% of assigned households not visited (contiguous stretch)")
    plant("skipped_households", "worker", "W04", "W04", "T2",
          "about 22% of assigned households not visited", "near_miss")

    # ---- load issued (warehouse -> staff) ----
    load = []
    for w in workers:
        wid = w["worker_id"]
        assigned_kids = sum(len(kids_of[h["household_id"]]) for h in households
                            if h["assigned_worker"] == wid)
        delivered = len(ev_by_w[wid])
        extra = max(0, delivered - base_count[wid])
        issued = math.ceil(assigned_kids * 1.10) + extra
        lost = {"W04": 0.35, "W09": 0.25, "W12": 0.07}.get(wid)
        unacc = round(lost * issued) if lost else rng.randint(0, 1)
        load.append(dict(worker_id=wid, product_variant="SPAQ", issued=issued,
                         returned=max(0, issued - delivered - unacc)))
    for r in load:
        if r["worker_id"] in ("W04", "W09", "W12"):
            d = len(ev_by_w[r["worker_id"]])
            pct = abs(r["issued"] - d - r["returned"]) / r["issued"] * 100
            wid = r["worker_id"]
            team = next(w["team_id"] for w in workers if w["worker_id"] == wid)
            plant("load_mismatch", "worker", wid, wid, team,
                  f"about {pct:.0f}% of issued packs unaccounted for",
                  "near_miss" if wid == "W12" else "planted")

    # ---- write ----
    for i, r in enumerate(truth):
        r["truth_id"] = f"GT-{i + 1:02d}"
    ev_df = pd.DataFrame(events)[[
        "event_id", "project_id", "worker_id", "team_id", "household_id", "beneficiary_id",
        "beneficiary_name", "age_months", "product_variant", "quantity", "ts", "arrival_ts",
        "lat", "lon", "accuracy", "kind"]]
    ev_df.to_csv(out / "delivery_events.csv", index=False)
    pd.DataFrame(pings).to_csv(out / "gps_pings.csv", index=False)
    pd.DataFrame(sync_rows).to_csv(out / "sync_records.csv", index=False)
    pd.DataFrame(load).to_csv(out / "load_issued.csv", index=False)
    pd.DataFrame(households).to_csv(out / "households.csv", index=False)
    pd.DataFrame(beneficiaries).to_csv(out / "beneficiaries.csv", index=False)
    pd.DataFrame(workers).to_csv(out / "workers.csv", index=False)
    pd.DataFrame(supervisors).to_csv(out / "supervisors.csv", index=False)
    pd.DataFrame(teams).to_csv(out / "teams.csv", index=False)
    pd.DataFrame(truth)[["truth_id", "check", "subject_type", "subject_id", "worker_id",
                         "team_id", "kind", "description"]].to_csv(out / "ground_truth.csv",
                                                                   index=False)
    (out / "team_areas.json").write_text(json.dumps(
        {t: [list(p) for p in poly] for t, poly in areas.items()}, indent=1))
    (out / "meta.json").write_text(json.dumps(dict(
        campaign=CAMPAIGN, setting=SETTING, date=DAY.date().isoformat(), tz="Africa/Lagos",
        utc_offset_minutes=60, seed=seed, synthetic=True)))
    return out

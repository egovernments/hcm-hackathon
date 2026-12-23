"""Synthetic, HCM-shaped replay dataset with planted anomalies (deterministic).

No real data is used. Event kinds mirror what HCM produces:
  DELIVERY      ~ project_task_entity (administration_status, individual, household, quantity, cycle, GPS)
  GPS           ~ periodic location ping
  SYNC          ~ device sync heartbeat (cf. dm_user_sync / dm_cdd_sync_hourly)
  LOAD_ISSUED   ~ stock_entity DISPATCHED to a distributor
  LOAD_RETURNED ~ stock_entity RECEIVED back from a distributor
Events carry the phone clock (`ts`) and the server arrival time (`received_ts`): HCM is offline-first,
so records reach the server only at the next sync.
"""
import random

from . import config as C
from .db import EMPTY, SYNTHETIC, Db, ProvenanceError, jd
from .geo import haversine_m, offset

DEFAULT_RULES = [
    dict(id="ODD_HOURS", name="Deliveries at odd hours", data_type="delivery", severity="MEDIUM",
         description="Deliveries recorded outside the normal working window.",
         params={"day_start": "07:00", "day_end": "19:00"}, notify=["whatsapp"]),
    dict(id="RATE", name="Implausible delivery rate", data_type="delivery", severity="HIGH",
         description="One worker recorded an implausible number of deliveries within a minute.",
         params={"max_per_minute": 8}, notify=["whatsapp", "sms"]),
    dict(id="GEOFENCE", name="Delivery outside assigned area", data_type="location", severity="MEDIUM",
         description="Deliveries recorded further from the assigned area than the allowed radius.",
         params={"radius_factor": 1.0, "min_events": 2}, notify=["whatsapp"]),
    dict(id="LOAD_MISMATCH", name="Load issued vs deliveries", data_type="stock", severity="HIGH",
         description="Product issued does not match deliveries recorded plus product returned.",
         params={"tolerance_pct": 10}, notify=["sms", "email"]),
    dict(id="DUPLICATE_BENEFICIARY", name="Duplicate beneficiary", data_type="beneficiary", severity="MEDIUM",
         description="The same beneficiary received a successful delivery more than once in a cycle.",
         params={"include_same_worker": True}, notify=["whatsapp"]),
    dict(id="DOWN_SYNC", name="Device not syncing", data_type="sync", severity="LOW",
         description="A worker on shift has not synced for longer than allowed.",
         params={"max_gap_minutes": 60}, notify=["sms"]),
    dict(id="COVERAGE_GAP", name="Coverage gap vs plan", data_type="coverage", severity="MEDIUM",
         description="Share of assigned households visited is below the expected progress at a checkpoint.",
         params={"grace_minutes": 10, "checkpoints": [{"at": "12:00", "min_pct": 25}, {"at": "15:00", "min_pct": 60}]},
         notify=["whatsapp"]),
]

# (worker id, team, area name, centre lat, lon)
TEAMS = {
    "T-NORTH": ("Team North", "S-1", "District North", (13.0500, 77.5800)),
    "T-SOUTH": ("Team South", "S-2", "District South", (12.9000, 77.6000)),
}


def seed(db: Db, rng_seed: int = 42, wipe: bool = True):
    """Load the synthetic demo day, ALL OR NOTHING: one transaction, so any failure rolls back to exactly what was there before.

    wipe=False (first start) only adds, and only to a database with no records that is empty or already marked synthetic.
    wipe=True (the demo reset) first DESTROYS every application record, and only on a database marked synthetic (or empty).
    Both refuse, with ProvenanceError and no change, on a real, unknown, malformed or inconsistent provenance."""
    with db.transaction():
        kind, why = db.provenance()
        if wipe and kind not in (EMPTY, SYNTHETIC):
            raise ProvenanceError(f"refusing to wipe: provenance is {kind}" + (f" ({why})" if why else ""))
        if not wipe and not (kind == EMPTY or (kind == SYNTHETIC and not db.has_data())):
            raise ProvenanceError(f"refusing to seed: provenance is {kind}" + (f" ({why})" if why else "") + (" and it already holds records" if db.has_data() else ""))
        if wipe:
            db.wipe()
        return _load(db, rng_seed)


def _load(db: Db, rng_seed: int):
    rng = random.Random(rng_seed)
    # ---- people: no worker names, codes only (privacy by design) ----
    db.many("INSERT INTO users VALUES(?,?,?,?,?)", [
        ("S-1", "Supervisor A", "supervisor", "+91-90000-00001", "supervisor.a@example.org"),
        ("S-2", "Supervisor B", "supervisor", "+91-90000-00002", "supervisor.b@example.org"),
        ("M-1", "Campaign manager", "manager", "+91-90000-00009", "manager@example.org"),
    ])
    db.many("INSERT INTO teams VALUES(?,?,?,?)", [(k, v[0], v[1], v[2]) for k, v in TEAMS.items()])
    for r in DEFAULT_RULES:
        db.run("INSERT INTO rules VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
               (r["id"], C.CAMPAIGN_ID, r["name"], r["description"], r["data_type"], 1, r["severity"],
                jd(r["params"]), jd(r["notify"]), "supervisor", 1, C.SIM_START, "system"))

    workers = {}
    for i in range(1, 13):
        wid = f"W-{i:02d}"
        team = "T-NORTH" if i <= 6 else "T-SOUTH"
        clat, clon = TEAMS[team][3]
        j = (i - 1) % 6
        lat, lon = offset(clat, clon, j * 60 + 20, 1800 if j % 2 else 2600)
        n_hh = 40
        workers[wid] = dict(team=team, lat=lat, lon=lon, radius=900.0, n_hh=n_hh, area=f"Ward {i:02d}")
        db.run("INSERT INTO workers VALUES(?,?,?,?,?,?,?,?)",
               (wid, team, "DISTRIBUTOR", f"Ward {i:02d}", lat, lon, 900.0, n_hh))
        hh = []
        for h in range(n_hh):
            la, lo = offset(lat, lon, rng.uniform(0, 360), 900 * 0.9 * rng.random() ** 0.5)
            hh.append((f"H-{wid[2:]}-{h:03d}", wid, la, lo))
        db.many("INSERT INTO households VALUES(?,?,?,?)", hh)
        workers[wid]["hh"] = hh

    ev = []   # tuples: ts, received_ts, worker, kind, lat, lon, hh, ben, qty, status, cycle, extra
    planted = []
    ben_counter = [0]

    def new_ben():
        ben_counter[0] += 1
        return f"B-{ben_counter[0]:05d}"

    def delivery(w, ts, hh_id, lat, lon, ben=None):
        ben = ben or new_ben()
        ev.append([ts, None, w, "DELIVERY", lat, lon, hh_id, ben, 1, "ADMINISTRATION_SUCCESS", 1,
                   jd({"delivered_to": "INDIVIDUAL", "product": "SPAQ", "age_months": rng.randint(3, 59)})])
        return ben

    # ---- special-case plan ----
    visit_share = {w: rng.uniform(0.82, 0.95) for w in workers}
    visit_share["W-12"] = 0.40                      # planted: skipped half the area
    outages = {"W-07": (C.ist(10, 0), C.ist(13, 35)), "W-01": (C.ist(12, 30), C.ist(15, 30))}

    delivered_count = {}
    first_ben = {}
    for w, info in workers.items():
        hh = info["hh"][:]
        rng.shuffle(hh)
        n_visit = int(len(hh) * visit_share[w])
        visit = hh[:n_visit]
        t0, t1 = C.ist(8, 30), C.ist(15, 30)
        n = 0
        for k, (hid, _, la, lo) in enumerate(visit):
            base = t0 + (t1 - t0) * (k / max(n_visit, 1))
            for c in range(rng.choice([1, 2, 2, 3])):
                ts = base + c * rng.uniform(40, 150) + rng.uniform(0, 60)
                bl, bo = offset(la, lo, rng.uniform(0, 360), rng.uniform(0, 12))
                b = delivery(w, ts, hid, bl, bo)
                first_ben.setdefault(w, []).append((b, ts, hid, bl, bo))
                n += 1
        delivered_count[w] = n

    # background noise: one slightly-outside GPS outlier for three workers (must NOT trip min_events=2)
    for w in ("W-03", "W-06", "W-11"):
        la, lo = offset(workers[w]["lat"], workers[w]["lon"], 45, workers[w]["radius"] * 1.15)
        delivery(w, C.ist(11, 5), f"H-{w[2:]}-noise", la, lo)
        delivered_count[w] += 1

    pid = [0]

    def plant(rule, w, label, decoy=0):
        pid[0] += 1
        planted.append((pid[0], rule, w, label, decoy))

    # P1 ODD_HOURS: W-03 delivers late evening and pre-dawn
    for ts in (C.ist(20, 12), C.ist(20, 14), C.ist(20, 19), C.ist(5, 40)):
        la, lo = offset(workers["W-03"]["lat"], workers["W-03"]["lon"], 100, 300)
        delivery("W-03", ts, "H-03-odd", la, lo)
        delivered_count["W-03"] += 1
    plant("ODD_HOURS", "W-03", "4 deliveries at 05:40 and 20:12-20:19")

    # P2 RATE: W-08 records 22 deliveries in ~2 minutes
    for k in range(22):
        hid, _, la, lo = workers["W-08"]["hh"][k]
        delivery("W-08", C.ist(11, 20) + k * 5.5, hid, la, lo)
        delivered_count["W-08"] += 1
    plant("RATE", "W-08", "22 deliveries in 2 minutes at 11:20")

    # P3 GEOFENCE: W-05 and W-10 deliver far from the assigned area
    for w, dist, t in (("W-05", 3500, C.ist(14, 0)), ("W-10", 5000, C.ist(13, 10))):
        for k in range(5 if w == "W-05" else 4):
            la, lo = offset(workers[w]["lat"], workers[w]["lon"], 200, dist + k * 20)
            delivery(w, t + k * 240, f"H-{w[2:]}-far{k}", la, lo)
            delivered_count[w] += 1
        plant("GEOFENCE", w, f"deliveries ~{dist/1000:.1f} km from assigned area")

    # Decoy (a legitimate border community): W-09 delivers 4x at ~1.35x radius. Flags at default config,
    # is a false alarm, and disappears after the radius is relaxed in config (no code change).
    for k in range(4):
        la, lo = offset(workers["W-09"]["lat"], workers["W-09"]["lon"], 270, workers["W-09"]["radius"] * 1.35 + k * 8)
        delivery("W-09", C.ist(10, 30) + k * 200, f"H-09-border{k}", la, lo)
        delivered_count["W-09"] += 1
    plant("GEOFENCE", "W-09", "decoy: legitimate border community (expected FALSE ALARM)", 1)

    # P4 DUPLICATES: a beneficiary served by two different workers
    for w_first, w_later, t_later in (("W-04", "W-06", C.ist(13, 40)), ("W-02", "W-08", C.ist(14, 20))):
        b, ts, hid, la, lo = first_ben[w_first][5]
        lla, llo = offset(workers[w_later]["lat"], workers[w_later]["lon"], 10, 150)
        delivery(w_later, t_later, f"H-{w_later[2:]}-dup", lla, llo, ben=b)
        delivered_count[w_later] += 1
        plant("DUPLICATE_BENEFICIARY", w_later, f"{b} served by {w_first} and {w_later}")

    # ---- load issued / returned (stock) ----
    for w in workers:
        d = delivered_count[w]
        issued = int(round(d * 1.06)) + 2
        returned = issued - d
        if w == "W-02":
            issued, returned = d + 45, 0                       # P5: 45 units unaccounted
            plant("LOAD_MISMATCH", w, f"issued {issued}, delivered {d}, returned 0")
        if w == "W-11":
            issued, returned = d + 28, 3                       # P5: 25 units unaccounted
            plant("LOAD_MISMATCH", w, f"issued {issued}, delivered {d}, returned 3")
        ev.append([C.ist(8, 0), C.ist(8, 0), w, "LOAD_ISSUED", None, None, None, None, issued, "ISSUED", 1, "{}"])
        ev.append([C.ist(16, 15), None, w, "LOAD_RETURNED", None, None, None, None, returned, "RETURNED", 1, "{}"])

    # P6 DOWN_SYNC
    plant("DOWN_SYNC", "W-07", "no sync 10:00-13:35")
    plant("DOWN_SYNC", "W-01", "no sync 12:30-15:30")
    # P7 COVERAGE_GAP
    plant("COVERAGE_GAP", "W-12", "visited only ~40% of assigned households")

    # ---- sync heartbeats (every ~10 min, with jitter) and GPS pings (every 5 min) ----
    sync_times = {}
    for w in workers:
        ts = C.ist(8, 0) + rng.uniform(0, 240)
        times = []
        while ts < C.ist(16, 30):
            out = outages.get(w)
            if not (out and out[0] <= ts < out[1]):
                times.append(ts)
            ts += rng.uniform(420, 780)
        if w in outages:
            times.append(outages[w][1] + rng.uniform(10, 60))
            times.sort()
        sync_times[w] = times
        for t in times:
            ev.append([t, t, w, "SYNC", None, None, None, None, None, "OK", 1, "{}"])
    w_dels = {}
    for e in ev:
        if e[3] == "DELIVERY":
            w_dels.setdefault(e[2], []).append(e)
    for w in workers:
        dels = sorted(w_dels.get(w, []), key=lambda e: e[0])
        t = C.ist(8, 0)
        while t <= C.ist(16, 30):
            near = min(dels, key=lambda e: abs(e[0] - t)) if dels else None
            if near and abs(near[0] - t) < 1800:
                la, lo = offset(near[4], near[5], rng.uniform(0, 360), rng.uniform(5, 40))
            else:
                la, lo = offset(workers[w]["lat"], workers[w]["lon"], rng.uniform(0, 360), rng.uniform(0, 200))
            ev.append([t, None, w, "GPS", la, lo, None, None, None, "PING", 1, "{}"])
            t += 300

    # ---- received_ts: offline-first. Records reach the server at the next sync after they were made ----
    for e in ev:
        if e[1] is not None:
            continue
        w, ts = e[2], e[0]
        nxt = next((s for s in sync_times[w] if s >= ts), None)
        e[1] = (nxt if nxt is not None else ts + 600) + rng.uniform(1, 20)
    ev.sort(key=lambda e: e[1])
    db.many("INSERT INTO events_source(ts,received_ts,worker_id,kind,lat,lon,household_id,beneficiary_id,qty,status,cycle,extra)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ev)
    db.many("INSERT INTO planted VALUES(?,?,?,?,?)", planted)
    db.init_meta("data_class", "synthetic")     # insert-only: never overwrites an existing marker
    return {"events": len(ev), "planted": len([p for p in planted if not p[4]]), "decoys": len([p for p in planted if p[4]])}

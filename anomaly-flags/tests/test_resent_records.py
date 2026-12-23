"""A record received twice is one record; two different records stay two. And geofence evidence counts every delivery."""
import pytest

from app import config as C
from app import evidence
from app.db import Db, jl
from app.replay import Replay
from app.seed import seed

T = C.ist(10)
COLS = "ts,received_ts,worker_id,kind,lat,lon,household_id,beneficiary_id,qty,status,cycle"


@pytest.fixture()
def rp():
    db = Db(":memory:")
    seed(db, wipe=False)
    db.run("DELETE FROM events_source")
    db.w = db.one("SELECT * FROM workers ORDER BY id LIMIT 1")
    return Replay(db)


def put(rp, **over):
    w = rp.db.w
    r = {"ts": T, "received_ts": T + 5, "worker_id": w["id"], "kind": "DELIVERY", "lat": w["area_lat"], "lon": w["area_lon"],
         "household_id": "H-1", "beneficiary_id": "B-1", "qty": 1, "status": "ADMINISTRATION_SUCCESS", "cycle": 1, **over}
    rp.db.run(f"INSERT INTO events_source({COLS}) VALUES({','.join('?' * 11)})", [r[c] for c in COLS.split(",")])


def n(rp):
    return rp.db.one("SELECT COUNT(*) n FROM events")["n"]


def dups(rp):
    return rp.db.all("SELECT * FROM flags WHERE rule_id='DUPLICATE_BENEFICIARY'")


@pytest.mark.parametrize("later", [0, 3600])
def test_the_same_record_sent_twice_counts_once(rp, later):
    put(rp)
    put(rp, received_ts=T + 5 + later)
    rp.advance_to(T + 60)
    rp.advance_to(T + 7200)
    assert n(rp) == 1 and dups(rp) == []
    assert rp.db.one("SELECT COUNT(*) n FROM events_source")["n"] == 2       # nothing received is lost


@pytest.mark.parametrize("change", [{"ts": T + 1}, {"household_id": "H-2"}, {"qty": 2}, {"lat": None, "lon": None}])
def test_two_different_records_for_one_child_are_still_flagged(rp, change):
    put(rp)
    put(rp, **change)
    rp.advance_to(T + 60)
    assert n(rp) == 2 and len(dups(rp)) == 1


def test_records_without_a_time_are_not_merged(rp):
    put(rp, ts=None)
    put(rp, ts=None)
    rp.advance_to(T + 60)
    assert n(rp) == 2


def test_the_demo_day_is_unchanged():
    db = Db(":memory:")
    seed(db, wipe=False)
    Replay(db).advance_to(C.SIM_END + 86400)
    assert db.one("SELECT COUNT(*) n FROM events")["n"] == db.one("SELECT COUNT(*) n FROM events_source")["n"]


def test_out_of_area_evidence_counts_every_delivery(rp):
    w = rp.db.w
    far = w["area_lat"] + 5 * w["area_radius_m"] / 111000
    for i in range(40):
        put(rp, ts=T + i * 60, received_ts=T + i * 60 + 5, household_id=f"H-{i}", beneficiary_id=f"B-{i}",
            lat=far if i < 28 else w["area_lat"])
    rp.advance_to(T + 7200)
    flags = rp.db.all("SELECT id, evidence FROM flags WHERE rule_id='GEOFENCE'")
    assert sum(jl(f["evidence"])["count"] for f in flags) == 28
    big = max(flags, key=lambda f: jl(f["evidence"])["count"])
    count = jl(big["evidence"])["count"]
    assert count > 20 and len(jl(big["evidence"])["points"]) == count
    fact = next(f for f in evidence.build_pack(rp.db, big["id"])["facts"] if f["kind"] == "share_outside")
    assert fact["data"] == {"outside": count, "located_deliveries": 40}

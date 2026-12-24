"""One bad record must not stop detection, invent data, or produce a flag that the good data does not support.

Each test adds synthetic bad rows to the seeded day and compares with the same day without them."""
import itertools
import json
import logging

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app import evidence, investigator, main
from app.db import Db
from app.replay import Replay
from db_support import advance_day, login
from helpers import build_main_day

SUCCESS = "ADMINISTRATION_SUCCESS"
_ids = itertools.count(880000)


def add(db, kind="DELIVERY", worker="W-04", ts=None, hour=10, lat=13.05, lon=77.58, household="H-04-001", ben=None, qty=1,
        status=SUCCESS, cycle=1):
    eid = next(_ids)
    ts = C.ist(hour) if ts is None else ts
    ts = None if ts == "missing" else ts
    db.run("INSERT INTO events(id,ts,received_ts,worker_id,kind,lat,lon,household_id,beneficiary_id,qty,status,cycle,extra) "
           "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'{}')",
           (eid, ts, C.ist(17), worker, kind, lat, lon, household, ben or f"B-BAD-{eid}", qty, status, cycle))
    return eid


def day():
    """The seeded day with every event released but nothing evaluated yet."""
    db = Db(":memory:")
    r = Replay(db)
    r.reset()
    db.run("INSERT INTO events SELECT * FROM events_source")
    return db, r


def flags(db):
    return {f["dedupe_key"]: (f["title"], f["evidence"]) for f in db.all("SELECT * FROM flags")}


@pytest.fixture(scope="module")
def clean():
    db, r = day()
    r.engine.evaluate(C.ist(21))
    return flags(db)


def evaluate(db, r):
    r.engine.evaluate(C.ist(21))
    return flags(db)


BAD = {
    "unknown_worker": dict(worker="W-99", hour=22),
    "no_worker": dict(worker=None, hour=22),
    "no_longitude": dict(lon=None),
    "no_latitude": dict(lat=None),
    "text_coordinates": dict(lat="north", lon="east"),
    "latitude_out_of_range": dict(lat=213.0),
    "no_timestamp": dict(ts="missing"),
    "text_timestamp": dict(ts="yesterday"),
    "infinite_timestamp": dict(ts=float("inf")),
    "no_beneficiary_or_household": dict(ben="", household=None),
}


@pytest.mark.parametrize("name", BAD)
def test_a_bad_delivery_does_not_stop_or_change_the_other_flags(clean, name):
    db, r = day()
    add(db, **BAD[name])
    assert evaluate(db, r) == clean


def test_unknown_worker_among_valid_anomalous_events_gets_no_flag(clean):
    db, r = day()
    for _ in range(12):                                   # would be both an odd-hours and a rate anomaly
        add(db, worker="W-99", hour=22, lat=12.0, lon=70.0)
    for hour in (9, 10):
        add(db, worker="W-99", hour=hour, ben="B-BAD-DUP")
    assert evaluate(db, r) == clean
    assert not db.one("SELECT 1 x FROM flags WHERE worker_id='W-99'")


def test_a_malformed_record_first_and_valid_anomalies_after_it(clean):
    db, r = day()
    add(db, ts=C.ist(0), lat=13.0, lon=None, household=None)          # sorts before every valid delivery
    add(db, kind="SYNC", ts="missing", worker="W-99")
    a = db.one("SELECT area_lat, area_lon FROM workers WHERE id='W-04'")
    ids = [add(db, worker="W-04", hour=23, lat=a["area_lat"], lon=a["area_lon"]) for _ in range(2)]
    got = evaluate(db, r)
    assert set(got) - set(clean) == {"ODD:W-04"}
    ev = json.loads(got["ODD:W-04"][1])
    assert {p["id"] for p in ev["points"]} >= set(ids)


def test_missing_coordinates_still_count_but_no_position_is_invented(clean):
    db, r = day()
    eid = add(db, worker="W-04", hour=23, lat=13.05, lon=None)
    got = evaluate(db, r)
    point = next(p for p in json.loads(got["ODD:W-04"][1])["points"] if p["id"] == eid)
    assert point["lat"] is None and point["lon"] is None
    f = db.one("SELECT lat, lon FROM flags WHERE dedupe_key='ODD:W-04'")
    assert (f["lat"], f["lon"]) == (None, None)
    fid = db.one("SELECT id FROM flags WHERE dedupe_key='ODD:W-04'")["id"]
    pack = evidence.build_pack(db, fid, C.ist(21))
    assert investigator.validate(investigator.investigate(pack), pack) == []


@pytest.mark.parametrize("bad", [dict(qty=None), dict(qty="ten"), dict(qty=-4), dict(status=None),
                                 dict(kind="LOAD_ISSUED", qty="lots", status="ISSUED"),
                                 dict(kind="LOAD_RETURNED", qty=None, status="RETURNED")])
def test_an_unreadable_stock_quantity_gives_no_load_claim_for_that_worker_only(clean, bad):
    db, r = day()
    for w in ("W-02", "W-04"):                            # W-02 has a planted mismatch; W-04 does not
        add(db, worker=w, household="H-02-000", **bad)
    got = evaluate(db, r)
    assert "LOAD:W-02" not in got and "LOAD:W-04" not in got
    assert got["LOAD:W-11"] == clean["LOAD:W-11"]


def test_an_unreadable_sync_record_does_not_create_or_confirm_a_gap_around_its_arrival(clean):
    db, r = day()
    db.run("INSERT INTO events(id,ts,received_ts,worker_id,kind) VALUES(870001,'bad',?,'W-07','SYNC')", (C.ist(11),))
    got = evaluate(db, r)
    assert not [k for k in got if k.startswith("SYNC:W-07")]                       # the device did reach the server at 11:00
    assert [k for k in got if k.startswith("SYNC:W-01")] == [k for k in clean if k.startswith("SYNC:W-01")]


def test_unplaceable_deliveries_that_could_close_a_coverage_gap_suppress_it(clean):
    db, r = day()
    for _ in range(30):                                   # W-12's visits with no usable time: coverage cannot be judged
        add(db, worker="W-12", ts="missing", household=None)
    got = evaluate(db, r)
    assert not [k for k in got if k.startswith("GAP:W-12")]
    assert {k: v for k, v in clean.items() if not k.startswith("GAP:W-12")}.items() <= got.items()


def test_a_later_rule_change_does_not_close_a_flag_that_can_no_longer_be_judged(clean):
    db, r = day()
    evaluate(db, r)
    add(db, worker="W-02", qty=None)
    r.engine.evaluate(C.ist(21), rule_ids=["LOAD_MISMATCH"], reconcile=True)
    assert db.one("SELECT status FROM flags WHERE dedupe_key='LOAD:W-02'")["status"] == "OPEN"


def test_evaluation_is_incremental_with_bad_records_in_the_source(clean):
    """The live path: bad rows released by the replay between good ones."""
    db = Db(":memory:")
    r = Replay(db)
    r.reset()
    for n, (worker, ts, lon) in enumerate([("W-99", C.ist(9), 77.6), ("W-04", "bad", 77.6), ("W-04", C.ist(9), None)]):
        db.run("INSERT INTO events_source(id,ts,received_ts,worker_id,kind,lat,lon,status,qty,cycle) VALUES(?,?,?,?,'DELIVERY',13.0,?,?,1,1)",
               (860000 + n, ts, C.ist(8, 45), worker, lon, SUCCESS))
    advance_day(r)
    assert set(flags(db)) == set(clean)


def test_diagnostics_name_the_record_and_the_reason_but_no_personal_data(clean, caplog):
    db, r = day()
    eid = add(db, worker="W-99", ben="B-SECRET", household="H-SECRET", lat=12.345678)
    with caplog.at_level(logging.WARNING, logger="anomaly.engine"):
        r.engine.evaluate(C.ist(21))
        r.engine.evaluate(C.ist(21))
    text = "\n".join(x.getMessage() for x in caplog.records)
    assert str(eid) in text and "unknown worker" in text and text.count(str(eid)) == 1     # once, not on every tick
    for secret in ("W-99", "B-SECRET", "H-SECRET", "12.345678"):
        assert secret not in text


def test_dashboard_and_flag_detail_survive_a_position_with_a_missing_coordinate():
    build_main_day(main)
    add(main.db, kind="GPS", worker="W-04", lat=13.05, lon=None, status="PING")
    add(main.db, kind="DELIVERY", worker="W-04", ts="missing")
    c = TestClient(main.app)
    h = login(c, "S-1")
    assert c.get("/api/state", headers=h).status_code == 200
    fid = main.db.one("SELECT id FROM flags WHERE team_id='T-NORTH' AND worker_id='W-06' LIMIT 1")["id"]
    add(main.db, kind="GPS", worker="W-06", lat=None, lon=77.6, status="PING")
    body = c.get(f"/api/flags/{fid}", headers=h).json()
    assert all(p["lat"] is not None and p["lon"] is not None for p in body["route"])
    main.replay.reset()

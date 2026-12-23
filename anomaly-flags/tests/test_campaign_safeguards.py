"""T04 baseline safeguards (locked defaults): one campaign timezone from one helper, the [start, end) convention, per-row timestamp
validation that cannot stop detection for other workers, and additive data_class / timezone fields in the API.

In-memory SQLite only. No PostgreSQL, HCM, Docker or network is touched."""
import datetime as dt
import logging
import zoneinfo
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app.engine import Engine
from app.records import MAX_EPOCH_SECONDS, valid_timestamp
from db_support import advance_day, make

STATIC = Path(__file__).resolve().parent.parent / "static"
UTC = dt.timezone.utc


# ===================================================================== D1: one timezone helper
def test_the_campaign_timezone_is_named_and_used_by_the_helpers():
    assert C.CAMPAIGN_TZ_NAME == "Asia/Kolkata" and C.IST is C.CAMPAIGN_TZ
    assert C.CAMPAIGN_TZ.utcoffset(dt.datetime(2026, 12, 22)) == dt.timedelta(hours=5, minutes=30)
    assert C.ist(5) == C.SIM_START and C.ist(21) == C.SIM_END
    assert C.utc_offset_seconds(C.SIM_START) == 19800.0


@pytest.mark.parametrize("when,minutes", [
    (dt.datetime(2026, 12, 22, 0, 0, 0, tzinfo=C.IST), 0.0),                     # midnight IST
    (dt.datetime(2026, 12, 22, 23, 59, 59, tzinfo=C.IST), 23 * 60 + 59 + 59 / 60),
    (dt.datetime(2026, 12, 22, 0, 0, 0, tzinfo=UTC), 330.0),                      # midnight UTC is 05:30 IST
    (dt.datetime(2026, 12, 21, 18, 29, 59, tzinfo=UTC), 23 * 60 + 59 + 59 / 60),  # the UTC date differs from the IST date
    (dt.datetime(2026, 12, 21, 18, 30, 0, tzinfo=UTC), 0.0),
    (dt.datetime(2026, 12, 22, 7, 0, 0, tzinfo=C.IST), 420.0),
])
def test_local_minutes_follows_the_campaign_timezone(when, minutes):
    assert C.local_minutes(when.timestamp()) == pytest.approx(minutes, abs=1e-9)


def test_local_minutes_is_identical_to_the_old_fixed_offset_formula_for_this_zone():
    base = dt.datetime(2026, 1, 1, tzinfo=UTC).timestamp()
    for k in range(0, 365 * 86400, 7919):                                         # a year, in awkward steps
        ts = base + k + 0.25
        assert C.local_minutes(ts) == ((ts + 19800) % 86400) / 60.0


def test_without_a_tz_database_the_same_zone_falls_back_to_the_equivalent_fixed_offset(monkeypatch, caplog):
    def missing(name):
        raise zoneinfo.ZoneInfoNotFoundError(name)
    monkeypatch.setattr(zoneinfo, "ZoneInfo", missing)
    with caplog.at_level(logging.WARNING, logger="anomaly.config"):
        z = C._load_zone("Asia/Kolkata")
    assert z.utcoffset(None) == dt.timedelta(hours=5, minutes=30) and "fixed UTC+05:30" in caplog.text
    with pytest.raises(zoneinfo.ZoneInfoNotFoundError):
        C._load_zone("Europe/Paris")                                              # no silent guess for any other zone


# ===================================================================== D3: [start, end)
def test_the_campaign_window_is_half_open():
    s, e = C.SIM_START, C.SIM_END
    assert C.in_campaign_window(s) is True                  # exactly at the start: inside
    assert C.in_campaign_window(s - 1) is False             # one second before the start
    assert C.in_campaign_window(e - 1) is True
    assert C.in_campaign_window(e) is False                 # exactly at the end: outside
    assert C.in_campaign_window(e + 1) is False
    assert C.in_campaign_window(5, 5, 6) and not C.in_campaign_window(6, 5, 6)


# ===================================================================== D4: timestamp validation
@pytest.mark.parametrize("ok", [1797898200.0, 1797898200, 1.0, MAX_EPOCH_SECONDS, 1797898200.123456])
def test_valid_timestamps(ok):
    assert valid_timestamp(ok) is True


@pytest.mark.parametrize("bad", [None, float("nan"), float("inf"), float("-inf"), 0, 0.0, -1, -1797898200.0, MAX_EPOCH_SECONDS * 1.0001,
                                 1797898200000, 1.7978982e12, "abc", "", "1797898200", True, False, [], {}, (1,)])
def test_invalid_timestamps(bad):
    assert valid_timestamp(bad) is False


def fresh_day():
    db, inv, rp = make(":memory:")
    assert rp.prepare() == "seeded"
    db.run("DELETE FROM events")
    db.run("DELETE FROM events_source")
    return db, rp


def delivery(db, ts, worker, hh="H-X"):
    db.run("INSERT INTO events(ts,received_ts,worker_id,kind,lat,lon,household_id,beneficiary_id,qty,status,cycle,extra) "
           "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (ts, 1.0, worker, "DELIVERY", 13.0, 77.6, hh, f"B-{worker}-{ts}", 1, "ADMINISTRATION_SUCCESS", 1, "{}"))


@pytest.mark.parametrize("bad", [None, "abc", float("nan"), -5.0, 0.0, 1.77e12, 1797898200000.0, 1e18],
                         ids=["null", "text", "nan", "negative", "zero", "ms-epoch", "ms-epoch-2", "huge"])
def test_one_bad_timestamp_never_stops_detection_for_a_worker_with_a_real_violation(bad, caplog):
    db, rp = fresh_day()
    delivery(db, C.ist(20, 10), "W-03")                     # a genuine off-hours delivery
    delivery(db, C.ist(20, 14), "W-03")
    delivery(db, bad, "W-09")                               # a different worker's unusable record
    with caplog.at_level(logging.WARNING, logger="anomaly.engine"):
        res = Engine(db).evaluate(C.SIM_END)
    flagged = {(f["rule_id"], f["worker_id"]) for f in db.all("SELECT rule_id, worker_id FROM flags")}
    assert ("ODD_HOURS", "W-03") in flagged and res["created"] >= 1
    assert ("ODD_HOURS", "W-09") not in flagged             # the bad record was not scored (an ms epoch used to land at some clock time)
    assert "invalid timestamp" in caplog.text and "record ignored" in caplog.text
    assert db.conn.in_transaction is False


def test_a_bad_timestamp_on_the_same_worker_is_left_out_and_the_valid_rows_still_count(caplog):
    db, rp = fresh_day()
    delivery(db, C.ist(20, 10), "W-03")
    delivery(db, 1.77e12, "W-03")
    delivery(db, -1.0, "W-03")
    Engine(db).evaluate(C.SIM_END)
    f = db.one("SELECT evidence FROM flags WHERE rule_id='ODD_HOURS' AND worker_id='W-03'")
    assert f and '"count":1' in f["evidence"]               # exactly the one valid off-hours delivery


def test_a_bad_row_does_not_break_the_whole_replay_day():
    db, inv, rp = make(":memory:")
    rp.prepare()
    db.run("INSERT INTO events_source(ts,received_ts,worker_id,kind,lat,lon,household_id,beneficiary_id,qty,status,cycle,extra) "
           "VALUES(1.77e12,100,'W-01','DELIVERY',13,77.6,'H-1','B-1',1,'ADMINISTRATION_SUCCESS',1,'{}')")
    advance_day(rp)                                         # raised before the T02/T04 safeguards
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] >= 10


# ===================================================================== D6 / D8: additive API fields
@pytest.fixture()
def api(monkeypatch):
    from app import main
    db, inv, rp = make(":memory:")
    rp.prepare()
    advance_day(rp)
    for name, obj in (("db", db), ("investigations", inv), ("replay", rp)):
        monkeypatch.setattr(main, name, obj)
    c = TestClient(main.app)
    h = {"X-Token": c.post("/api/login", json={"user_id": "M-1", "pin": C.DEMO_PIN}).json()["token"]}
    return db, c, h


OLD_STATE_KEYS = {"user", "campaign", "sim_now", "sim_start", "sim_end", "shift", "speed", "finished", "demo_reset", "workers", "flags",
                  "counts", "events_received"}


def test_state_exposes_data_class_and_timezone_and_keeps_every_existing_field(api):
    db, c, h = api
    s = c.get("/api/state", headers=h).json()
    assert OLD_STATE_KEYS <= set(s)
    assert s["data_class"] == "synthetic" and s["timezone"] == "Asia/Kolkata"
    assert isinstance(s["sim_now"], float) and isinstance(s["sim_start"], float) and isinstance(s["shift"][0], float)   # epoch seconds, unchanged
    assert s["flags"] and isinstance(s["flags"][0]["event_ts"], float)


def test_metrics_exposes_data_class_and_timezone_and_keeps_every_existing_field(api):
    db, c, h = api
    m = c.get("/api/metrics", headers=h).json()
    assert {"sim_now", "flags_raised", "median_event_to_flag_min", "per_rule", "accuracy", "coverage_gaps", "notes"} <= set(m)
    assert m["data_class"] == "synthetic" and m["timezone"] == "Asia/Kolkata"


def test_an_unmarked_database_reports_no_data_class_instead_of_claiming_one(api):
    db, c, h = api
    db.run("DELETE FROM app_meta")
    assert c.get("/api/state", headers=h).json()["data_class"] is None
    assert c.get("/api/metrics", headers=h).json()["data_class"] is None


def test_the_new_fields_do_not_open_the_endpoints_to_anyone(api):
    db, c, h = api
    assert c.get("/api/state").status_code == 401 and c.get("/api/metrics").status_code == 401


# ===================================================================== UI honesty
def test_the_misleading_live_tab_is_labelled_replay_and_still_works():
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    assert '<button data-tab="live" class="on">Replay</button>' in html     # the data-tab id is what app.js uses; only the label changed
    assert ">Live<" not in html
    assert "synthetic campaign day" in html                                  # the footer disclosure is still there

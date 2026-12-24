"""Edge cases of the rules: exact limits, bursts and trips that cross a clock boundary, and workers without assigned households."""
import pytest

from app import config as C
from app import evidence, main
from app.engine import CHECKS
from app.records import windows
from db_support import PARAMS, advance_day, login, make
from fastapi.testclient import TestClient
from helpers import build_main_day

W = "W-01"
at = C.hhmm_to_ts


@pytest.fixture()
def db():
    d, _, rp = make(":memory:")
    rp.prepare()
    d.run("DELETE FROM events")
    d.engine = rp.engine
    return d


def deliver(db, times, metres=0, worker=W):
    a = db.one("SELECT * FROM workers WHERE id=?", (worker,))
    for t in times:
        n = db.one("SELECT COALESCE(MAX(id),0)+1 n FROM events")["n"]
        db.run("INSERT INTO events(id,ts,received_ts,worker_id,kind,lat,lon,household_id,beneficiary_id,qty,status,cycle) "
               "VALUES(?,?,?,?,'DELIVERY',?,?,?,?,1,'ADMINISTRATION_SUCCESS',1)",
               (n, t, t, worker, a["area_lat"] + metres / 111195, a["area_lon"], f"H{n}", f"B{n}"))


def check(db, rule, now="20:00", **params):
    return list(CHECKS[rule](db, {**PARAMS[rule], **params}, at(now), db.engine._ctx()))


def counts(flags, key="count"):
    return [f["evidence"][key] for f in flags]


# ---------------------------------------------------------------------------------------------- too many in one minute
def test_a_burst_across_two_clock_minutes_is_one_flag_with_its_full_size(db):
    deliver(db, [at("10:00") + 53 + i for i in range(14)])
    flags = check(db, "RATE")
    assert counts(flags, "peak_per_minute") == [14] and flags[0]["event_ts"] == at("10:00") + 53


def test_a_burst_across_a_half_hour_is_still_one_flag(db):
    deliver(db, [at("10:30") - 10 + i for i in range(20)])
    assert counts(check(db, "RATE"), "peak_per_minute") == [20]


@pytest.mark.parametrize("gap,n,raised", [(1, 7, False), (1, 8, True), (60 / 7, 8, False), (59.9 / 7, 8, True)])
def test_the_limit_is_eight_within_less_than_sixty_seconds(db, gap, n, raised):
    deliver(db, [at("10:00") + 41 + i * gap for i in range(n)])
    assert bool(check(db, "RATE")) is raised


def test_bursts_far_apart_are_two_flags_and_two_workers_are_not_added_up(db):
    deliver(db, [at("10:00") + i for i in range(8)] + [at("14:00") + i for i in range(9)])
    assert counts(check(db, "RATE"), "peak_per_minute") == [8, 9]
    db.run("DELETE FROM events")
    deliver(db, [at("10:00") + i for i in range(5)])
    deliver(db, [at("10:00") + i for i in range(5)], worker="W-02")
    assert check(db, "RATE") == []


# ---------------------------------------------------------------------------------------------- out of area
def test_two_far_deliveries_across_a_clock_hour_or_half_hour_are_flagged(db):
    for a, b in (("10:28", "10:32"), ("10:58", "11:02")):
        db.run("DELETE FROM events")
        deliver(db, [at(a), at(b)], metres=5000)
        assert counts(check(db, "GEOFENCE")) == [2], (a, b)


@pytest.mark.parametrize("seconds,raised", [(3599, True), (3600, False)])
def test_far_deliveries_count_together_only_within_an_hour(db, seconds, raised):
    deliver(db, [at("10:10"), at("10:10") + seconds], metres=5000)
    assert bool(check(db, "GEOFENCE")) is raised


def test_a_lone_far_delivery_does_not_hide_the_pair_after_it(db):
    deliver(db, [at("09:00"), at("10:05"), at("10:50")], metres=5000)
    flags = check(db, "GEOFENCE")
    assert counts(flags) == [2] and flags[0]["event_ts"] == at("10:05")


def test_a_higher_limit_still_looks_at_every_hour_that_starts_with_a_far_delivery(db):
    deliver(db, [at("10:00"), at("10:50"), at("11:10"), at("11:20")], metres=5000)
    flags = check(db, "GEOFENCE", min_events=3)
    assert counts(flags) == [3] and flags[0]["event_ts"] == at("10:50")


def test_a_long_time_outside_gives_one_flag_an_hour_each_with_its_own_key(db):
    deliver(db, [at("10:00") + i * 600 for i in range(12)], metres=5000)
    flags = check(db, "GEOFENCE")
    assert counts(flags) == [6, 6] and len({f["key"] for f in flags}) == 2


def test_the_edge_of_the_area_is_inside_and_deliveries_in_the_area_do_not_count(db):
    deliver(db, [at("10:00"), at("10:05")], metres=899)
    deliver(db, [at("10:10")], metres=5000)
    assert check(db, "GEOFENCE") == []


# ---------------------------------------------------------------------------------------------- no assigned households
@pytest.mark.parametrize("assigned", [0, None])
def test_a_worker_without_assigned_households_is_skipped_and_the_others_are_still_judged(db, assigned):
    db.run("UPDATE workers SET households_assigned=? WHERE id=?", (assigned, W))
    for w in db.all("SELECT id FROM workers"):                              # online all day, nothing visited
        for t in range(int(C.SHIFT_START), int(C.SHIFT_END), 1800):
            db.run("INSERT INTO events(ts,received_ts,worker_id,kind) VALUES(?,?,?,'SYNC')", (t, t, w["id"]))
    flagged = {f["worker"] for f in check(db, "COVERAGE_GAP")}
    assert W not in flagged and len(flagged) == 11


def test_the_day_the_dashboard_and_the_explanations_work_with_such_a_worker():
    db, _, rp = make(":memory:")
    rp.prepare()
    db.run("UPDATE workers SET households_assigned=0 WHERE id IN ('W-01','W-02','W-07')")
    advance_day(rp)
    flags = db.all("SELECT id, rule_id, worker_id FROM flags")
    assert {"LOAD_MISMATCH", "COVERAGE_GAP"} <= {f["rule_id"] for f in flags}
    for f in flags:
        assert evidence.build_pack(db, f["id"])["facts"]

    build_main_day(main)
    main.db.run("UPDATE workers SET households_assigned=0 WHERE id='W-01'")
    try:
        c = TestClient(main.app)
        r = c.get("/api/state", headers=login(c, "S-1"))
        assert r.status_code == 200
        assert next(w for w in r.json()["workers"] if w["id"] == W)["coverage_pct"] == 0
    finally:
        build_main_day(main)


# ---------------------------------------------------------------------------------------------- other exact limits
@pytest.mark.parametrize("second,raised", [(at("07:00") - 1, True), (at("07:00"), False), (at("19:00") - 1, False), (at("19:00"), True)])
def test_working_hours_include_the_start_and_exclude_the_end(db, second, raised):
    deliver(db, [second])
    assert bool(check(db, "ODD_HOURS")) is raised


def test_windows_start_at_every_event_and_leave_out_the_end():
    e = [{"ts": t} for t in (0, 1, 59, 60, 61)]
    assert [[x["ts"] for x in w] for w in windows(e, 60)] == [[0, 1, 59], [1, 59, 60], [59, 60, 61], [60, 61], [61]]
    assert list(windows([], 60)) == []

"""DUPLICATE_BENEFICIARY: each (beneficiary, cycle) is judged on its own records, and the evidence and investigation
say only what those records show. Synthetic events in an in-memory database."""
import itertools
import json

import pytest

from app import config as C
from app import evidence
from app import investigator as inv
from app.db import Db
from app.replay import Replay

SUCCESS = "ADMINISTRATION_SUCCESS"
BEN = "B-90001"


@pytest.fixture()
def world():
    db = Db(":memory:")
    r = Replay(db)
    r.reset()                       # seeds workers, teams and rules; no events are released yet
    return db, r.engine


_ids = itertools.count(1)


def add(db, hour, cycle=1, worker="W-04", status=SUCCESS, ben=BEN, household="H-04-001", age=24, extra=None, eid=None):
    eid = eid or next(_ids)
    x = {"product": "SPAQ", **({} if age is None else {"age_months": age}), **(extra or {})}
    ts = C.ist(hour)
    db.run("INSERT INTO events(id,ts,received_ts,worker_id,kind,lat,lon,household_id,beneficiary_id,qty,status,cycle,extra) "
           "VALUES(?,?,?,?,'DELIVERY',13.05,77.58,?,?,1,?,?,?)",
           (eid, ts, ts + 60, worker, household, ben, status, cycle, json.dumps(x)))
    return eid


def run(world):
    db, engine = world
    engine.evaluate(C.ist(17), rule_ids=["DUPLICATE_BENEFICIARY"])
    return {f["dedupe_key"]: f for f in db.all("SELECT * FROM flags ORDER BY id")}


def pack_of(world, flag):
    return evidence.build_pack(world[0], flag["id"], C.ist(17))


def fact(pack, kind):
    return next(f for f in pack["facts"] if f["kind"] == kind)


def key(cycle, ben=BEN):
    return f"DUP:{ben}:{cycle}"


def assert_evidence_matches(world, flag, cycle, ids):
    """The flag, its pack and its investigation describe exactly the given delivery rows."""
    n = len(ids)
    ev = json.loads(flag["evidence"])
    assert ev["beneficiary"] == BEN and ev["cycle"] == cycle
    assert [d["id"] for d in ev["deliveries"]] == ids and [p["id"] for p in ev["points"]] == ids
    assert flag["title"] == f"Beneficiary {BEN} has {n} successful deliveries in cycle {cycle}"
    pack = pack_of(world, flag)
    dup = fact(pack, "duplicate_deliveries")
    assert dup["source"]["ids"] == ids and [d["event"] for d in dup["data"]["deliveries"]] == ids
    assert f"has {n} successful deliveries in cycle {cycle}" in dup["statement"]
    note = fact(pack, "dose_note")
    assert note["data"]["doses"] == n and note["source"]["ids"] == ids
    result = inv.investigate(pack)
    assert inv.validate(result, pack) == [] and result["fallback_reason"] is None
    text = json.dumps([pack["facts"], result])
    if n != 2:
        assert "Two successful" not in text and "two successful" not in text
    return pack, result


# ---------------------------------------------------------------- cycles are independent
def test_two_in_cycle_1_and_one_in_cycle_2_flags_only_cycle_1(world):
    db = world[0]
    ids = [add(db, 9, cycle=1), add(db, 10, cycle=1)]
    add(db, 11, cycle=2)
    flags = run(world)
    assert set(flags) == {key(1)}
    assert_evidence_matches(world, flags[key(1)], 1, ids)


def test_two_in_the_same_cycle_is_flagged_for_one_or_two_workers(world):
    db = world[0]
    ids = [add(db, 9, worker="W-04"), add(db, 13, worker="W-06", household="H-06-001")]
    flags = run(world)
    assert set(flags) == {key(1)} and flags[key(1)]["worker_id"] == "W-06"      # routed to the later worker
    pack, _ = assert_evidence_matches(world, flags[key(1)], 1, ids)
    assert fact(pack, "duplicates_by_this_worker")["data"]["count"] == 1


def test_one_in_each_of_two_cycles_is_not_a_duplicate(world):
    add(world[0], 9, cycle=1)
    add(world[0], 10, cycle=2)
    assert run(world) == {}


def test_three_cycles_are_each_assessed_on_their_own_records(world):
    db = world[0]
    add(db, 8, cycle=1)
    two = [add(db, 9, cycle=2), add(db, 10, cycle=2)]
    three = [add(db, 11, cycle=3), add(db, 12, cycle=3), add(db, 13, cycle=3)]
    flags = run(world)
    assert set(flags) == {key(2), key(3)}
    assert_evidence_matches(world, flags[key(2)], 2, two)
    assert_evidence_matches(world, flags[key(3)], 3, three)


def test_late_record_in_another_cycle_adds_no_flag_and_leaves_the_first_unchanged(world):
    db = world[0]
    add(db, 9, cycle=1), add(db, 10, cycle=1)
    before = run(world)[key(1)]["evidence"]
    add(db, 11, cycle=2)
    flags = run(world)
    assert set(flags) == {key(1)} and flags[key(1)]["evidence"] == before


def test_include_same_worker_false_still_judges_each_cycle_alone(world):
    db = world[0]
    db.run("""UPDATE rules SET params='{"include_same_worker":false}' WHERE id='DUPLICATE_BENEFICIARY'""")
    add(db, 9, cycle=1, worker="W-04"), add(db, 10, cycle=1, worker="W-06")
    add(db, 11, cycle=2, worker="W-04"), add(db, 12, cycle=2, worker="W-04")
    add(db, 13, cycle=3, worker="W-06")
    assert set(run(world)) == {key(1)}


# ---------------------------------------------------------------- missing cycle, unsuccessful and repeated records
def test_missing_cycle_is_not_treated_as_a_shared_cycle(world):
    add(world[0], 9, cycle=None)
    add(world[0], 10, cycle=None)
    assert run(world) == {}


def test_missing_cycle_rows_are_not_counted_into_a_known_cycle(world):
    db = world[0]
    ids = [add(db, 9, cycle=1), add(db, 10, cycle=1)]
    add(db, 11, cycle=None)
    flags = run(world)
    assert set(flags) == {key(1)}
    assert_evidence_matches(world, flags[key(1)], 1, ids)


@pytest.mark.parametrize("status", ["ADMINISTRATION_FAILED", "BENEFICIARY_REFUSED", None])
def test_unsuccessful_delivery_is_not_counted(world, status):
    add(world[0], 9)
    add(world[0], 10, status=status)
    assert run(world) == {}


def test_unsuccessful_record_is_left_out_of_the_evidence(world):
    db = world[0]
    first = add(db, 9)
    add(db, 10, status="ADMINISTRATION_FAILED")
    last = add(db, 11)
    flags = run(world)
    assert_evidence_matches(world, flags[key(1)], 1, [first, last])


def test_readministration_recorded_as_success_still_counts_under_the_existing_policy(world):
    """The rule has no re-administration exemption. It raises a signal to check and draws no conclusion."""
    db = world[0]
    ids = [add(db, 9), add(db, 10, extra={"reAdministered": True})]
    flags = run(world)
    _, result = assert_evidence_matches(world, flags[key(1)], 1, ids)
    assert "signal to check" in result["summary"]["text"].lower()


def test_identical_records_with_different_source_ids_are_two_deliveries(world):
    db = world[0]
    ids = [add(db, 9, eid=7001), add(db, 9, eid=7002)]
    flags = run(world)
    pack, _ = assert_evidence_matches(world, flags[key(1)], 1, ids)
    assert fact(pack, "gap_and_distance")["data"]["minutes_apart"] == 0


# ---------------------------------------------------------------- evidence states only what is recorded
def test_other_cycles_and_own_repeats_are_not_reported_as_served_by_someone_else(world):
    db = world[0]
    add(db, 9, worker="W-04"), add(db, 10, worker="W-04")                  # same worker twice in cycle 1
    add(db, 11, worker="W-06", cycle=2)                                   # someone else, another cycle
    add(db, 12, worker="W-06", status="ADMINISTRATION_FAILED")            # someone else, not successful
    pack = pack_of(world, run(world)[key(1)])
    assert fact(pack, "duplicates_by_this_worker")["data"]["count"] == 0


def test_missing_ages_are_not_reported_as_matching(world):
    add(world[0], 9, age=None)
    add(world[0], 10, age=None)
    pack = pack_of(world, run(world)[key(1)])
    age = fact(pack, "age_consistency")
    assert age["data"]["ages_match"] is None
    assert "None" not in age["statement"] and "which match" not in age["statement"]
    assert inv.validate(inv.investigate(pack), pack) == []


def test_missing_households_are_not_reported_as_the_same_household(world):
    add(world[0], 9, household=None)
    add(world[0], 10, household=None)
    pack = pack_of(world, run(world)[key(1)])
    gap = fact(pack, "gap_and_distance")
    assert gap["data"]["same_household"] is None and "same household" not in gap["statement"]
    result = inv.investigate(pack)
    assert result["fallback_reason"] is None and "same household" not in json.dumps(result["hypotheses"])


def test_three_deliveries_are_not_described_as_two_or_as_one_household_when_one_differs(world):
    db = world[0]
    ids = [add(db, 9), add(db, 11, household="H-04-002"), add(db, 13)]    # first and last share a household
    flags = run(world)
    pack, result = assert_evidence_matches(world, flags[key(1)], 1, ids)
    assert fact(pack, "gap_and_distance")["data"]["same_household"] is False
    assert "both deliveries" not in json.dumps(result) and "dosed twice" not in json.dumps(result)

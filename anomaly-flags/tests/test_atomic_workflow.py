"""A flag's status and its audit record are written together or not at all. Failures are injected with SQLite triggers, so the
real statements fail inside the real transaction."""
import sqlite3

import pytest

from app import config as C
from app import workflow
from app.db import Db
from app.replay import Replay
from db_support import advance_day


@pytest.fixture()
def world():
    db = Db(":memory:")
    r = Replay(db)
    r.reset()
    advance_day(r)
    f = db.one("SELECT * FROM flags WHERE supervisor_id='S-1' AND rule_id='GEOFENCE' ORDER BY id LIMIT 1")
    return db, r, f, db.one("SELECT * FROM users WHERE id='S-1'")


def state(db):
    return {t: db.all(f"SELECT * FROM {t} ORDER BY id") for t in ("flags", "audit", "dismissals")}


def fail(db, op, table):
    db.conn.execute(f"CREATE TRIGGER boom BEFORE {op} ON {table} BEGIN SELECT RAISE(ABORT, 'injected {table} failure'); END")


def move(db, f, user, to, **kw):
    kw.setdefault("note", "checked on site")
    return workflow.transition(db, f["id"], user, to, C.ist(21), **kw)


def test_a_successful_transition_stores_status_and_audit(world):
    db, _, f, s1 = world
    assert move(db, f, s1, "IN_REVIEW")["status"] == "IN_REVIEW"
    last = db.one("SELECT * FROM audit WHERE flag_id=? ORDER BY id DESC LIMIT 1", (f["id"],))
    assert (last["actor"], last["from_status"], last["to_status"]) == ("S-1", "OPEN", "IN_REVIEW")
    assert not db.conn.in_transaction


@pytest.mark.parametrize("op,table", [("INSERT", "audit"), ("UPDATE", "flags")])
def test_if_either_write_fails_neither_is_kept(world, op, table):
    db, _, f, s1 = world
    before = state(db)
    fail(db, op, table)
    with pytest.raises(sqlite3.IntegrityError, match=f"injected {table} failure"):
        move(db, f, s1, "IN_REVIEW")
    assert state(db) == before and not db.conn.in_transaction
    db.conn.execute("DROP TRIGGER boom")
    assert move(db, f, s1, "IN_REVIEW")["status"] == "IN_REVIEW"            # and it can simply be tried again


@pytest.mark.parametrize("table", ["audit", "dismissals"])
def test_a_dismissal_is_all_or_nothing(world, table):
    db, _, f, s1 = world
    before = state(db)
    fail(db, "INSERT", table)
    with pytest.raises(sqlite3.IntegrityError):
        move(db, f, s1, "DISMISSED", reason_code="DEVICE_OR_NETWORK")
    assert state(db) == before


def test_every_audited_step_keeps_its_rules(world):
    db, _, f, s1 = world
    with pytest.raises(workflow.WorkflowError, match="needs a reason"):
        move(db, f, s1, "DISMISSED")
    with pytest.raises(workflow.WorkflowError) as other_team:
        move(db, f, db.one("SELECT * FROM users WHERE id='S-2'"), "IN_REVIEW")
    assert other_team.value.status == 404
    for to in ("IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"):
        move(db, f, s1, to)
    rows = db.all("SELECT to_status FROM audit WHERE flag_id=? ORDER BY id", (f["id"],))
    assert [r["to_status"] for r in rows] == ["OPEN", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"]


class BrokenRollback:
    def __init__(self, conn):
        self._conn = conn

    def __getattr__(self, name):
        return getattr(self._conn, name)

    def rollback(self):
        self._conn.rollback()
        raise RuntimeError("rollback failed too")


def test_the_original_error_survives_a_failing_rollback(world):
    db, _, f, s1 = world
    fail(db, "INSERT", "audit")
    db.conn = BrokenRollback(db.conn)
    with pytest.raises(sqlite3.IntegrityError, match="injected audit failure"):
        move(db, f, s1, "IN_REVIEW")


def test_system_supersession_is_atomic_with_its_audit(world):
    db, r, f, _ = world
    db.run("""UPDATE rules SET params='{"radius_factor":50,"min_events":2}' WHERE id='GEOFENCE'""")
    before = state(db)
    fail(db, "INSERT", "audit")
    with pytest.raises(sqlite3.IntegrityError):
        r.engine.evaluate(C.ist(21), rule_ids=["GEOFENCE"], reconcile=True)
    assert state(db) == before
    db.conn.execute("DROP TRIGGER boom")
    assert r.engine.evaluate(C.ist(21), rule_ids=["GEOFENCE"], reconcile=True)["superseded"] > 0


def test_a_new_flag_is_never_stored_without_its_creation_record(world):
    db, r, _, _ = world
    r.reset()
    fail(db, "INSERT", "audit")
    with pytest.raises(sqlite3.IntegrityError):
        advance_day(r)
    assert state(db)["flags"] == [] and db.one("SELECT COUNT(*) n FROM outbox")["n"] == 0

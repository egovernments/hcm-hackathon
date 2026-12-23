"""T01 corrections: (1) a database with non-synthetic provenance is never seeded, overwritten or reset, and (2) the demo reset is
one transaction that leaves the previous complete database untouched when anything fails.

Every test uses its own temporary SQLite file. No PostgreSQL, HCM, Docker or network is touched."""
import logging
import shutil
import sqlite3
import threading

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app.db import DATA_TABLES, EMPTY, FOREIGN, SYNTHETIC, UNMARKED, Db, ProvenanceError
from app.replay import ResetRefused
from app.seed import seed

# Shared helpers (plain functions) live in tests/db_support.py.
from db_support import build_history, login, make, snapshot


def full_snapshot(path):
    """Every application row plus the autoincrement counters, read through a separate connection (so only COMMITTED state counts)."""
    snap = snapshot(path)
    con = sqlite3.connect(str(path))
    try:
        snap["sqlite_sequence"] = con.execute("SELECT * FROM sqlite_sequence ORDER BY name").fetchall()
    finally:
        con.close()
    return snap


def raw_meta(path, rows):
    """Create a database file whose app_meta holds exactly `rows` (key, value) and no application rows."""
    db = Db(str(path))
    for k, v in rows:
        db.run("INSERT INTO app_meta(key,value) VALUES(?,?)", (k, v))
    db.conn.close()
    return path


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    p = tmp_path_factory.mktemp("history2") / "template.db"
    ids = build_history(p)
    return p, ids, full_snapshot(p)


@pytest.fixture()
def hist(template, tmp_path):
    p = tmp_path / "app.db"
    shutil.copy(template[0], p)
    return p


@pytest.fixture()
def enabled(monkeypatch):
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", True)


@pytest.fixture()
def no_wipe(monkeypatch):
    def boom(self):
        raise AssertionError("Db.wipe() was called")
    monkeypatch.setattr(Db, "wipe", boom)


def fail_when(monkeypatch, method, needle):
    """Make Db.<method>(sql, ...) raise when the SQL contains `needle`."""
    orig = getattr(Db, method)

    def wrapper(self, sql, *a, **k):
        if needle in sql:
            raise RuntimeError(f"injected failure at {needle}")
        return orig(self, sql, *a, **k)
    monkeypatch.setattr(Db, method, wrapper)


# ================================================================================ Correction 1: provenance
def test_provenance_classification_table(tmp_path):
    cases = [([], False, EMPTY), ([("data_class", "synthetic")], False, SYNTHETIC), ([("data_class", "synthetic")], True, SYNTHETIC),
             ([], True, UNMARKED), ([("data_class", "real")], False, FOREIGN), ([("data_class", "real")], True, FOREIGN),
             ([("data_class", "Synthetic")], True, FOREIGN), ([("data_class", None)], False, FOREIGN),
             ([("source", "hcm")], False, FOREIGN), ([("data_class", "synthetic"), ("source", "hcm")], True, FOREIGN)]
    for i, (meta, rows, want) in enumerate(cases):
        db = Db(str(tmp_path / f"c{i}.db"))
        for k, v in meta:
            db.run("INSERT INTO app_meta VALUES(?,?)", (k, v))
        if rows:
            db.run("INSERT INTO users VALUES('X-1','x','supervisor','','')")
        assert db.provenance()[0] == want, (meta, rows)
        db.conn.close()


def test_a_genuinely_empty_database_with_no_metadata_is_seeded_and_marked_synthetic(tmp_path):
    db, _, rp = make(tmp_path / "e.db")
    assert db.provenance()[0] == EMPTY
    assert rp.prepare() == "seeded"
    assert db.meta("data_class") == "synthetic" and db.one("SELECT COUNT(*) n FROM app_meta")["n"] == 1
    db.conn.close()


def test_metadata_only_real_database_is_never_seeded_and_startup_fails_closed(tmp_path, no_wipe):
    p = raw_meta(tmp_path / "real.db", [("data_class", "real")])
    before = full_snapshot(p)
    db, _, rp = make(p)
    with pytest.raises(ProvenanceError, match="refusing to start"):
        rp.prepare()
    assert db._tx is False
    db.conn.close()
    assert full_snapshot(p) == before and before["app_meta"] == [("data_class", "real")]
    assert all(before[t] == [] for t in DATA_TABLES)                      # nothing was seeded


@pytest.mark.parametrize("marker", ["fake", "Real", "REAL", "SYNTHETIC", "Synthetic", " synthetic", "synthetic ", "synthetic\n", "",
                                    "1", "x" * 200, "synthetic;DROP TABLE users", None, 1, 0, 1.5, b"synthetic"])
def test_metadata_only_unknown_or_malformed_marker_fails_closed_and_is_kept(tmp_path, marker, no_wipe):
    p = raw_meta(tmp_path / "odd.db", [("data_class", marker)])
    before = full_snapshot(p)
    db, _, rp = make(p)
    assert db.provenance()[0] == FOREIGN
    with pytest.raises(ProvenanceError):
        rp.prepare()
    with pytest.raises(ProvenanceError):
        seed(db, wipe=False)
    db.conn.close()
    assert full_snapshot(p) == before


def test_an_unexpected_metadata_key_is_inconsistent_provenance_and_fails_closed(tmp_path, no_wipe):
    p = raw_meta(tmp_path / "extra.db", [("source", "hcm")])
    db, _, rp = make(p)
    with pytest.raises(ProvenanceError, match="unexpected metadata"):
        rp.prepare()
    db.conn.close()
    assert full_snapshot(p)["app_meta"] == [("source", "hcm")]


def test_an_unexpected_key_next_to_a_synthetic_marker_also_fails_closed(hist, template, no_wipe):
    con = sqlite3.connect(str(hist))
    con.execute("INSERT INTO app_meta VALUES('imported_from','hcm')")
    con.commit()
    con.close()
    before = full_snapshot(hist)
    db, _, rp = make(hist)
    with pytest.raises(ProvenanceError):
        rp.prepare()
    db.conn.close()
    assert full_snapshot(hist) == before


def test_existing_real_marker_with_no_application_rows_is_refused_for_startup_and_reset(tmp_path, enabled, no_wipe):
    p = raw_meta(tmp_path / "real.db", [("data_class", "real")])
    before = full_snapshot(p)
    db, _, rp = make(p)
    with pytest.raises(ProvenanceError):
        rp.prepare()
    with pytest.raises(ResetRefused, match="provenance"):                  # switch ON, and still refused although empty
        rp.reset()
    db.conn.close()
    assert full_snapshot(p) == before


def test_real_marker_refuses_reset_whether_or_not_the_switch_is_on(tmp_path, monkeypatch):
    p = raw_meta(tmp_path / "real.db", [("data_class", "real")])
    db, _, rp = make(p)
    for flag in (True, False):
        monkeypatch.setattr(C, "ALLOW_DEMO_RESET", flag)
        with pytest.raises(ResetRefused, match="provenance"):
            rp.reset()
    db.conn.close()
    assert full_snapshot(p)["app_meta"] == [("data_class", "real")]


@pytest.mark.parametrize("flag", [True, False])
def test_the_replay_level_guard_refuses_foreign_provenance_on_its_own_even_when_empty(tmp_path, monkeypatch, flag):
    """Two independent layers: Replay._reset_refusal (checked first) and the seeder itself. This pins the first one."""
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", flag)
    db, _, rp = make(raw_meta(tmp_path / "real.db", [("data_class", "real")]))
    assert "provenance" in rp._reset_refusal()
    db.conn.close()
    db2, _, rp2 = make(tmp_path / "plain.db")
    assert rp2._reset_refusal() is None                                           # a genuinely empty database has nothing to protect
    db2.conn.close()


def test_real_marker_with_application_rows_is_not_resumed_not_seeded_and_not_reset(hist, enabled, no_wipe):
    con = sqlite3.connect(str(hist))
    con.execute("UPDATE app_meta SET value='real' WHERE key='data_class'")
    con.commit()
    con.close()
    before = full_snapshot(hist)
    db, _, rp = make(hist)
    with pytest.raises(ProvenanceError):
        rp.prepare()
    with pytest.raises(ResetRefused):
        rp.reset()
    with pytest.raises(ProvenanceError):
        seed(db)                                                             # the seeder refuses on its own, below the replay checks
    db.conn.close()
    assert full_snapshot(hist) == before


def test_synthetic_marker_with_existing_rows_follows_the_normal_restart_behaviour(hist, template, no_wipe, monkeypatch):
    monkeypatch.setattr(Db, "init_meta", lambda *a, **k: (_ for _ in ()).throw(AssertionError("marker written on resume")))
    db, _, rp = make(hist)
    assert rp.prepare() == "resumed"
    db.conn.close()
    assert full_snapshot(hist) == template[2]


def test_synthetic_marker_with_no_rows_is_seeded_without_touching_the_marker(tmp_path, no_wipe):
    p = raw_meta(tmp_path / "s.db", [("data_class", "synthetic")])
    db, _, rp = make(p)
    assert rp.prepare() == "seeded"
    assert db.one("SELECT COUNT(*) n FROM app_meta")["n"] == 1 and db.meta("data_class") == "synthetic"
    assert db.one("SELECT COUNT(*) n FROM users")["n"] == 3
    db.conn.close()
    db2, _, rp2 = make(p)
    assert rp2.prepare() == "resumed"                                          # and the second start does not seed again
    assert db2.one("SELECT COUNT(*) n FROM users")["n"] == 3
    db2.conn.close()


def test_missing_marker_with_existing_rows_is_kept_and_can_not_be_reset_or_reseeded(hist, enabled, no_wipe):
    con = sqlite3.connect(str(hist))
    con.execute("DELETE FROM app_meta")
    con.commit()
    con.close()
    before = full_snapshot(hist)
    db, _, rp = make(hist)
    assert db.provenance()[0] == UNMARKED
    assert rp.prepare() == "resumed"
    with pytest.raises(ResetRefused, match="not marked as synthetic"):
        rp.reset()
    with pytest.raises(ProvenanceError):
        seed(db)
    with pytest.raises(ProvenanceError):
        seed(db, wipe=False)
    db.conn.close()
    assert full_snapshot(hist) == before


def test_attempts_to_overwrite_an_existing_provenance_marker_are_refused(tmp_path):
    p = raw_meta(tmp_path / "real.db", [("data_class", "real")])
    db = Db(str(p))
    with pytest.raises(ProvenanceError, match="not overwritten"):
        db.init_meta("data_class", "synthetic")
    assert db.meta("data_class") == "real"
    db.init_meta("data_class", "real")                                          # same value: harmless no-op
    assert db.one("SELECT COUNT(*) n FROM app_meta")["n"] == 1 and db.meta("data_class") == "real"
    with pytest.raises(ProvenanceError):
        seed(db, wipe=False)
    assert db.meta("data_class") == "real" and not db.has_data()
    db.conn.close()


def test_a_successful_reset_leaves_exactly_one_synthetic_marker(hist, enabled):
    db, _, rp = make(hist)
    rp.prepare()
    rp.reset()
    assert db.all("SELECT key, value FROM app_meta") == [{"key": "data_class", "value": "synthetic"}]
    db.conn.close()


def test_the_lifespan_refuses_to_start_on_a_real_marked_database_and_changes_nothing(tmp_path, monkeypatch):
    from app import main
    p = raw_meta(tmp_path / "real.db", [("data_class", "real")])
    before = full_snapshot(p)
    db, inv, rp = make(p)
    for name, obj in (("db", db), ("investigations", inv), ("replay", rp)):
        monkeypatch.setattr(main, name, obj)
    with pytest.raises(ProvenanceError):
        with TestClient(main.app):
            pass
    db.conn.close()
    assert full_snapshot(p) == before


# ================================================================================ Correction 2: atomic reset
def test_transaction_commits_only_when_the_block_finishes(tmp_path):
    p = tmp_path / "t.db"
    db = Db(str(p))
    other = sqlite3.connect(str(p))
    with db.transaction():
        db.run("INSERT INTO users VALUES('A','a','supervisor','','')")
        assert other.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0        # not visible before the block ends
    assert other.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 1
    other.close()
    db.conn.close()


def test_transaction_rolls_everything_back_on_an_exception_and_clears_its_flag(tmp_path):
    db = Db(str(tmp_path / "t.db"))
    db.run("INSERT INTO users VALUES('KEEP','k','supervisor','','')")
    with pytest.raises(RuntimeError):
        with db.transaction():
            db.run("INSERT INTO users VALUES('A','a','supervisor','','')")
            db.wipe()
            raise RuntimeError("boom")
    assert db._tx is False
    assert [r["id"] for r in db.all("SELECT id FROM users")] == ["KEEP"]
    db.run("INSERT INTO users VALUES('B','b','supervisor','','')")                    # and normal commits work again
    assert db.one("SELECT COUNT(*) n FROM users")["n"] == 2
    db.conn.close()


def test_nested_transaction_joins_the_outer_one(tmp_path):
    db = Db(str(tmp_path / "t.db"))
    with pytest.raises(RuntimeError):
        with db.transaction():
            with db.transaction():
                db.run("INSERT INTO users VALUES('A','a','supervisor','','')")
            db.run("INSERT INTO users VALUES('B','b','supervisor','','')")
            raise RuntimeError("late failure")
    assert db.one("SELECT COUNT(*) n FROM users")["n"] == 0                            # the inner block did not commit early
    db.conn.close()


def test_plain_writes_outside_a_transaction_still_commit_immediately(tmp_path):
    p = tmp_path / "t.db"
    db = Db(str(p))
    db.run("INSERT INTO users VALUES('A','a','supervisor','','')")
    other = sqlite3.connect(str(p))
    assert other.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 1
    other.close()
    db.conn.close()


FAILURE_POINTS = [("many", "INSERT INTO users"), ("many", "INSERT INTO teams"), ("run", "INSERT INTO rules"),
                  ("run", "INSERT INTO workers"), ("many", "INSERT INTO households"),
                  ("many", "events_source"), ("many", "INSERT INTO planted")]


@pytest.mark.parametrize("method,needle", FAILURE_POINTS)
def test_a_failure_while_reseeding_rolls_back_to_the_previous_complete_database(hist, template, enabled, monkeypatch, method, needle):
    db, inv, rp = make(hist)
    rp.prepare()
    calls = []
    rp.on_reset = lambda: calls.append("cleared")
    clock = (rp.sim_anchor, rp.released, rp.speed)
    fail_when(monkeypatch, method, needle)
    with pytest.raises(RuntimeError, match="injected"):
        rp.reset(150)
    assert db._tx is False
    assert (rp.sim_anchor, rp.released, rp.speed) == clock and calls == []             # clock and investigation queue untouched
    assert full_snapshot(hist) == template[2]                                          # committed state is exactly the original
    monkeypatch.undo()
    db.conn.close()


def test_a_failure_writing_the_provenance_marker_rolls_everything_back(hist, template, enabled, monkeypatch):
    db, _, rp = make(hist)
    rp.prepare()
    monkeypatch.setattr(Db, "init_meta", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("injected marker failure")))
    with pytest.raises(RuntimeError, match="injected"):
        rp.reset()
    db.conn.close()
    assert full_snapshot(hist) == template[2]


def test_a_failure_in_the_middle_of_the_wipe_itself_rolls_back_the_deleted_tables(hist, template, enabled, monkeypatch):
    db, _, rp = make(hist)
    rp.prepare()

    def half_wipe(self):
        with self.lock:
            for t in ("flags", "audit", "outbox", "investigations"):
                self.conn.execute(f"DELETE FROM {t}")
            raise RuntimeError("injected wipe failure")
    monkeypatch.setattr(Db, "wipe", half_wipe)
    with pytest.raises(RuntimeError, match="injected"):
        rp.reset()
    db.conn.close()
    assert full_snapshot(hist) == template[2]


def test_after_a_failed_reset_the_database_is_still_usable_and_a_retry_succeeds(hist, template, enabled, monkeypatch):
    db, _, rp = make(hist)
    rp.prepare()
    fail_when(monkeypatch, "many", "events_source")
    with pytest.raises(RuntimeError):
        rp.reset()
    monkeypatch.undo()
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", True)
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == len(template[2]["flags"])      # old data still there and readable
    rp.reset()                                                                           # and the retry works
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 0 and db.one("SELECT COUNT(*) n FROM events_source")["n"] > 1000
    assert db.meta("data_class") == "synthetic"
    db.conn.close()


def test_a_successful_reset_still_clears_the_investigation_queue_hook_after_commit(hist, enabled):
    db, _, rp = make(hist)
    rp.prepare()
    calls = []
    rp.on_reset = lambda: calls.append(db.one("SELECT COUNT(*) n FROM flags")["n"])
    rp.reset()
    assert calls == [0]                                                                  # the hook ran once, after the new state was in place
    db.conn.close()


def test_api_reset_that_fails_answers_500_and_keeps_the_old_database(hist, template, enabled, monkeypatch):
    from app import main
    db, inv, rp = make(hist)
    for name, obj in (("db", db), ("investigations", inv), ("replay", rp)):
        monkeypatch.setattr(main, name, obj)
    with TestClient(main.app, raise_server_exceptions=False) as c:
        h = login(c, "M-1")
        fail_when(monkeypatch, "many", "events_source")
        assert c.post("/api/replay", json={"action": "reset"}, headers=h).status_code == 500
        monkeypatch.undo()
        for name, obj in (("db", db), ("investigations", inv), ("replay", rp)):
            monkeypatch.setattr(main, name, obj)
        monkeypatch.setattr(C, "ALLOW_DEMO_RESET", True)
        assert len(c.get("/api/state", headers=h).json()["flags"]) == len(template[2]["flags"])
        assert c.post("/api/replay", json={"action": "reset"}, headers=h).status_code == 200
        assert c.get("/api/state", headers=h).json()["flags"] == []
    db.conn.close()


def test_the_reset_guards_still_apply_before_any_transaction_starts(hist, template, monkeypatch):
    db, _, rp = make(hist)
    rp.prepare()
    monkeypatch.setattr(C, "ALLOW_DEMO_RESET", False)
    started = []
    orig = Db.transaction
    monkeypatch.setattr(Db, "transaction", lambda self: (started.append(1), orig(self))[1])
    with pytest.raises(ResetRefused, match="disabled"):
        rp.reset()
    assert started == []                                                                 # refused before touching the database
    db.conn.close()
    assert full_snapshot(hist) == template[2]


def test_the_first_seed_is_also_all_or_nothing(tmp_path, monkeypatch):
    p = tmp_path / "first.db"
    db, _, rp = make(p)
    fail_when(monkeypatch, "many", "events_source")
    with pytest.raises(RuntimeError, match="injected"):
        rp.prepare()
    db.conn.close()
    snap = full_snapshot(p)
    assert all(snap[t] == [] for t in DATA_TABLES + ["app_meta"])                        # rolled back to a genuinely empty database
    monkeypatch.undo()
    db2, _, rp2 = make(p)
    assert rp2.prepare() == "seeded" and db2.meta("data_class") == "synthetic"           # the next start seeds it cleanly
    assert db2.one("SELECT COUNT(*) n FROM users")["n"] == 3
    db2.conn.close()


# ================================================================================ Review fixes M1, L1, L2, L3
class FlakyConn:
    """Stands in for the sqlite3 connection: the first `fail_commits` COMMITs raise (an I/O error), and rollback() can fail too.
    Everything else is the real connection."""

    def __init__(self, real, fail_commits=1, fail_rollback=False):
        self._real, self.fail_commits, self.fail_rollback = real, fail_commits, fail_rollback

    def __getattr__(self, name):
        return getattr(self._real, name)

    def commit(self):
        if self.fail_commits > 0:
            self.fail_commits -= 1
            raise sqlite3.OperationalError("commit boom: disk I/O error (simulated)")
        return self._real.commit()

    def rollback(self):
        if self.fail_rollback:
            raise RuntimeError("rollback boom")
        return self._real.rollback()


def lock_is_free(db):
    """True if ANOTHER thread can take the database lock (i.e. this one is not still holding it)."""
    got = []

    def probe():
        ok = db.lock.acquire(timeout=2)
        got.append(ok)
        if ok:
            db.lock.release()                   # released by the thread that acquired it
    t = threading.Thread(target=probe)
    t.start()
    t.join()
    return bool(got and got[0])


def test_m1_a_failing_commit_rolls_back_and_a_later_write_cannot_commit_the_failed_reset(hist, template, enabled):
    db, _, rp = make(hist)
    rp.prepare()
    calls = []
    rp.on_reset = lambda: calls.append("cleared")
    rp.released = 777.0
    clock = (rp.sim_anchor, rp.wall_anchor, rp.released, rp.speed)
    real = db.conn
    db.conn = FlakyConn(real, fail_commits=1)
    with pytest.raises(sqlite3.OperationalError, match="commit boom"):
        rp.reset(150)
    assert db._tx is False and real.in_transaction is False                              # nothing left open
    assert lock_is_free(db)
    assert (rp.sim_anchor, rp.wall_anchor, rp.released, rp.speed) == clock and calls == []
    assert full_snapshot(hist) == template[2]                                            # data AND sqlite_sequence untouched
    db.run("INSERT INTO access_log(ts_wall,actor,what,target) VALUES(1,'S-1','later_unrelated_write','x')")    # the COMMIT that used to carry it
    after = full_snapshot(hist)
    for t in DATA_TABLES + ["app_meta"]:
        if t != "access_log":
            assert after[t] == template[2][t], t                                         # only the new access_log row differs
    assert len(after["access_log"]) == len(template[2]["access_log"]) + 1
    db.conn = real
    db.conn.close()


def test_m1_if_the_rollback_also_fails_the_original_error_is_raised_and_flags_are_cleared(hist, template, enabled, caplog):
    db, _, rp = make(hist)
    rp.prepare()
    real = db.conn
    db.conn = FlakyConn(real, fail_commits=1, fail_rollback=True)
    with caplog.at_level(logging.CRITICAL, logger="anomaly.db"):
        with pytest.raises(sqlite3.OperationalError, match="commit boom"):                # the ORIGINAL error, not the rollback's
            rp.reset()
    assert db._tx is False and lock_is_free(db)
    assert any("rollback failed" in r.getMessage() for r in caplog.records)             # the second failure is logged, not hidden
    assert full_snapshot(hist) == template[2]                                            # nothing was ever committed
    real.rollback()                                                                      # test cleanup of the (simulated) stuck connection
    db.conn = real
    db.conn.close()


def test_m1_a_base_exception_inside_the_block_also_rolls_back(tmp_path):
    db = Db(str(tmp_path / "t.db"))
    db.run("INSERT INTO users VALUES('KEEP','k','supervisor','','')")
    with pytest.raises(KeyboardInterrupt):
        with db.transaction():
            db.run("INSERT INTO users VALUES('A','a','supervisor','','')")
            raise KeyboardInterrupt
    assert db._tx is False and db.conn.in_transaction is False and lock_is_free(db)
    assert [r["id"] for r in db.all("SELECT id FROM users")] == ["KEEP"]
    db.conn.close()


@pytest.mark.parametrize("method,needle", FAILURE_POINTS)
def test_m1_after_a_failed_statement_the_connection_is_clean_and_counters_are_unchanged(hist, template, enabled, monkeypatch, method, needle):
    db, _, rp = make(hist)
    rp.prepare()
    fail_when(monkeypatch, method, needle)
    with pytest.raises(RuntimeError, match="injected"):
        rp.reset()
    assert db._tx is False and db.conn.in_transaction is False and lock_is_free(db)
    assert full_snapshot(hist) == template[2]
    monkeypatch.undo()
    db.run("INSERT INTO access_log(ts_wall,actor,what,target) VALUES(1,'S-1','after','x')")
    assert len(full_snapshot(hist)["access_log"]) == len(template[2]["access_log"]) + 1
    db.conn.close()


def test_m1_a_successful_transaction_leaves_nothing_open(tmp_path):
    db = Db(str(tmp_path / "t.db"))
    with db.transaction():
        db.run("INSERT INTO users VALUES('A','a','supervisor','','')")
    assert db._tx is False and db.conn.in_transaction is False and lock_is_free(db)
    db.conn.close()


def test_l1_a_refused_init_meta_outside_a_transaction_leaves_no_open_transaction_or_write_lock(tmp_path):
    p = raw_meta(tmp_path / "real.db", [("data_class", "real")])
    db = Db(str(p))
    with pytest.raises(ProvenanceError, match="not overwritten"):
        db.init_meta("data_class", "synthetic")
    assert db._tx is False and db.conn.in_transaction is False
    other = sqlite3.connect(str(p), timeout=0.3)
    other.execute("INSERT INTO access_log(ts_wall,actor,what,target) VALUES(1,'x','x','x')")   # would raise "database is locked" before the fix
    other.commit()
    other.close()
    assert db.meta("data_class") == "real"
    db.conn.close()


def test_l1_init_meta_outside_a_transaction_still_commits_when_allowed(tmp_path):
    p = tmp_path / "m.db"
    db = Db(str(p))
    db.init_meta("data_class", "synthetic")
    assert db.conn.in_transaction is False
    assert [tuple(r) for r in sqlite3.connect(str(p)).execute("SELECT key,value FROM app_meta")] == [("data_class", "synthetic")]
    db.init_meta("data_class", "synthetic")                                              # same value: harmless, still clean
    assert db.conn.in_transaction is False
    db.conn.close()


def test_l1_init_meta_inside_the_seeders_transaction_joins_it_and_a_refusal_rolls_everything_back(tmp_path):
    p = tmp_path / "m.db"
    db = Db(str(p))
    db.run("INSERT INTO app_meta VALUES('data_class','real')")
    other = sqlite3.connect(str(p))
    with pytest.raises(ProvenanceError):
        with db.transaction():
            db.run("INSERT INTO users VALUES('A','a','supervisor','','')")
            db.init_meta("other_key", "v")                                               # succeeds, but must not commit on its own
            assert other.execute("SELECT COUNT(*) FROM app_meta").fetchone()[0] == 1
            db.init_meta("data_class", "synthetic")                                      # refused
    assert db._tx is False and db.conn.in_transaction is False
    assert other.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
    assert [tuple(r) for r in other.execute("SELECT key,value FROM app_meta")] == [("data_class", "real")]
    other.close()
    db.conn.close()


def test_l2_wipe_outside_a_transaction_is_refused_before_deleting_anything(hist, template):
    db = Db(str(hist))
    with pytest.raises(RuntimeError, match="inside Db.transaction"):
        db.wipe()
    assert db._tx is False and db.conn.in_transaction is False
    db.conn.close()
    assert full_snapshot(hist) == template[2]


def test_l2_wipe_inside_a_transaction_still_works_and_is_atomic(hist, template):
    db = Db(str(hist))
    with db.transaction():
        db.wipe()
        assert db.has_data() is False
    assert db.has_data() is False
    db.conn.close()


def test_l2_a_thread_waiting_for_the_lock_cannot_wipe_after_the_other_transaction_ends(hist, template):
    db = Db(str(hist))
    inside, release, result = threading.Event(), threading.Event(), []

    def holder():
        with db.transaction():
            inside.set()
            release.wait(5)

    def intruder():
        try:
            db.wipe()
            result.append("wiped")
        except RuntimeError as e:
            result.append(str(e))

    a = threading.Thread(target=holder)
    a.start()
    inside.wait(5)
    b = threading.Thread(target=intruder)
    b.start()                                   # blocks on the lock while the holder's transaction is open
    release.set()
    a.join()
    b.join()
    assert result and "inside Db.transaction" in result[0]
    db.conn.close()
    assert full_snapshot(hist) == template[2]


@pytest.mark.parametrize("bad", ["abc", "", float("nan"), float("inf"), float("-inf"), -1, -0.5, [], {}, (1, 2)])
def test_l3_an_invalid_speed_is_rejected_before_anything_changes(hist, template, enabled, bad):
    db, _, rp = make(hist)
    rp.prepare()
    calls = []
    rp.on_reset = lambda: calls.append("cleared")
    rp.released = 12345.0
    clock = (rp.sim_anchor, rp.wall_anchor, rp.released, rp.speed)
    started = []
    orig = Db.transaction
    Db.transaction = lambda self: (started.append(1), orig(self))[1]
    try:
        with pytest.raises((ValueError, TypeError)):
            rp.reset(bad)
    finally:
        Db.transaction = orig
    assert started == []                                                                 # not even a transaction was opened
    assert (rp.sim_anchor, rp.wall_anchor, rp.released, rp.speed) == clock and calls == []
    assert db._tx is False and db.conn.in_transaction is False
    db.conn.close()
    assert full_snapshot(hist) == template[2]


def test_l3_valid_speeds_still_reset_exactly_as_before(hist, enabled):
    db, _, rp = make(hist)
    rp.prepare()
    cleared = []
    rp.on_reset = lambda: cleared.append(1)
    rp.reset("150")                                                                      # numeric text is still accepted
    assert rp.speed == 150.0 and rp.released == 0.0 and cleared == [1]
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] == 0 and db.meta("data_class") == "synthetic"
    rp.reset(0)
    assert rp.speed == 0.0
    rp.reset()                                                                           # None keeps the current speed
    assert rp.speed == 0.0
    db.conn.close()

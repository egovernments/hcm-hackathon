"""DB-Safety-01: (1) a failed write outside transaction() never leaves an open transaction or a write lock, (2) a rule edit, the flags it
creates or supersedes, and its config_audit record are one transaction, and (3) has_data() looks at the database, not at a list.

Every test uses a temporary or in-memory SQLite database. No PostgreSQL, HCM, Docker or network is touched."""
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app.alerts import Notifier
from app.db import EMPTY, UNMARKED, Db, ProvenanceError
from app.seed import seed
from db_support import advance_day, login, make

ROOT = Path(__file__).resolve().parent.parent
USER = "INSERT INTO users VALUES(?,?,'supervisor','','')"


# ===================================================================== 1. failed writes roll back
def test_a_failed_run_outside_a_transaction_leaves_no_open_transaction(tmp_path):
    db = Db(str(tmp_path / "a.db"))
    db.run(USER, ("A", "a"))
    with pytest.raises(Exception, match="UNIQUE"):
        db.run(USER, ("A", "again"))
    assert db.conn.in_transaction is False and db._tx is False
    other = Db(str(tmp_path / "a.db"))
    t0 = time.time()
    other.run(USER, ("B", "b"))                                    # would block 5 s, then "database is locked", if a lock were held
    assert time.time() - t0 < 2
    assert sorted(r["id"] for r in db.all("SELECT id FROM users")) == ["A", "B"]
    db.conn.close()
    other.conn.close()


def test_a_failed_many_outside_a_transaction_keeps_none_of_its_rows_and_cannot_be_committed_later(tmp_path):
    p = tmp_path / "m.db"
    db = Db(str(p))
    with pytest.raises(Exception, match="UNIQUE"):
        db.many(USER, [("A", "a"), ("B", "b"), ("A", "dup")])      # the first two rows were inserted before the third failed
    assert db.conn.in_transaction is False
    db.run(USER, ("C", "c"))                                       # the next, unrelated write used to commit A and B as well
    assert [r["id"] for r in db.all("SELECT id FROM users")] == ["C"]
    db.conn.close()


def test_inside_a_transaction_a_caught_failure_does_not_discard_the_earlier_writes_of_that_transaction(tmp_path):
    db = Db(str(tmp_path / "t.db"))
    with db.transaction():
        db.run(USER, ("A", "a"))
        with pytest.raises(Exception, match="UNIQUE"):
            db.run(USER, ("A", "dup"))
        db.run(USER, ("B", "b"))
    assert sorted(r["id"] for r in db.all("SELECT id FROM users")) == ["A", "B"]      # unchanged behaviour inside transaction()
    db.conn.close()


def test_a_second_process_can_write_right_after_the_first_process_hit_a_failed_write(tmp_path):
    p = tmp_path / "two.db"
    child = r'''
import os, sys, sqlite3
os.environ["DB_PATH"] = ":memory:"
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[2])
from app.db import Db
db = Db(sys.argv[1])
db.run("INSERT INTO users VALUES('A','a','supervisor','','')")
try:
    db.run("INSERT INTO users VALUES('A','dup','supervisor','','')")
except sqlite3.IntegrityError:
    print("FAILED_WRITE in_transaction=%s" % db.conn.in_transaction, flush=True)
sys.stdin.readline()                       # stay alive with the connection still open
'''
    proc = subprocess.Popen([sys.executable, "-c", child, str(p), str(ROOT)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True)
    try:
        line = proc.stdout.readline().strip()
        assert line == "FAILED_WRITE in_transaction=False", (line, proc.poll())
        db2 = Db(str(p))
        t0 = time.time()
        db2.run(USER, ("B", "b"))                                  # process 2 writes immediately
        assert time.time() - t0 < 2
        assert sorted(r["id"] for r in db2.all("SELECT id FROM users")) == ["A", "B"]
        db2.conn.close()
    finally:
        proc.communicate("\n", timeout=30)


# ===================================================================== 3. has_data() introspects
def test_an_unregistered_table_with_a_row_counts_as_data_and_startup_keeps_the_database(tmp_path):
    db, _, rp = make(tmp_path / "x.db")
    assert db.has_data() is False and db.provenance()[0] == EMPTY
    db.conn.execute("CREATE TABLE unknown_future_table(id INTEGER PRIMARY KEY, note TEXT)")
    db.conn.execute("INSERT INTO unknown_future_table(note) VALUES('keep me')")
    db.conn.commit()
    assert db.has_data() is True
    assert db.provenance()[0] == UNMARKED
    assert rp.prepare() == "resumed"                               # NOT treated as empty: nothing was seeded
    assert db.one("SELECT COUNT(*) n FROM users")["n"] == 0
    with pytest.raises(ProvenanceError):
        seed(db, wipe=False)
    assert db.one("SELECT note FROM unknown_future_table")["note"] == "keep me"
    db.conn.close()


def test_empty_unregistered_tables_metadata_and_sqlite_internals_do_not_count_as_data(tmp_path):
    db = Db(str(tmp_path / "e.db"))
    db.conn.execute("CREATE TABLE unknown_empty(id INTEGER PRIMARY KEY)")
    db.conn.execute("CREATE TABLE auto_t(id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)")
    db.conn.execute("INSERT INTO auto_t(v) VALUES('x')")
    db.conn.execute("DELETE FROM auto_t")                          # leaves a row in sqlite_sequence, which is not application data
    db.run("INSERT INTO app_meta VALUES('data_class','synthetic')")
    assert db.has_data() is False
    db.conn.close()


def test_a_table_name_that_needs_quoting_is_still_inspected(tmp_path):
    db = Db(str(tmp_path / "q.db"))
    db.conn.execute('CREATE TABLE "odd name""x"(id INTEGER)')
    db.conn.execute('INSERT INTO "odd name""x" VALUES(1)')
    db.conn.commit()
    assert db.has_data() is True
    db.conn.close()


def test_every_registered_table_still_counts(tmp_path):
    from app.db import DATA_TABLES
    db = Db(str(tmp_path / "r.db"))
    for t in DATA_TABLES:
        assert db.has_data() is False, t
        n = db.conn.execute(f"PRAGMA table_info({t})").fetchall()
        db.conn.execute(f"INSERT INTO {t}({','.join(c['name'] for c in n)}) VALUES({','.join('1' for _ in n)})")
        db.conn.commit()
        assert db.has_data() is True, t
        db.conn.execute(f"DELETE FROM {t}")
        db.conn.commit()
    db.conn.close()


# ===================================================================== 2. atomic rule edit
@pytest.fixture()
def world(monkeypatch):
    from app import main
    db, inv, rp = make(":memory:")
    assert rp.prepare() == "seeded"
    advance_day(rp)
    inv.process_pending()
    for name, obj in (("db", db), ("investigations", inv), ("replay", rp)):
        monkeypatch.setattr(main, name, obj)
    c = TestClient(main.app, raise_server_exceptions=False)       # no lifespan: no background threads
    return db, rp, c, {"X-Token": c.post("/api/login", json={"user_id": "M-1", "pin": C.DEMO_PIN}).json()["token"]}


def tables(db):
    return {t: db.all(f"SELECT * FROM {t} ORDER BY 1") for t in ("rules", "config_audit", "flags", "audit", "outbox", "investigations", "dismissals")}


def sent_log(monkeypatch, db):
    sent = []
    real = Notifier._deliver

    def spy(self, *a, **k):
        sent.append((db.in_tx(), db.conn.in_transaction))
        return real(self, *a, **k)
    monkeypatch.setattr(Notifier, "_deliver", spy)
    return sent


@pytest.mark.parametrize("table", ["audit", "config_audit"])
def test_a_failure_while_re_evaluating_or_logging_leaves_the_rule_and_config_audit_unchanged(world, monkeypatch, table):
    db, rp, c, h = world
    sent = sent_log(monkeypatch, db)
    before = tables(db)
    db.conn.execute(f"CREATE TRIGGER boom BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT, 'injected {table} failure'); END")
    # radius_factor 1.0 -> 1.5 supersedes the decoy flag (an audit row), then the config_audit row is written
    r = c.put("/api/rules/GEOFENCE", headers=h, json={"params": {"radius_factor": 1.5}})
    assert r.status_code == 500
    assert tables(db) == before                                    # rule row, version, config_audit, flags, audit, outbox: all as before
    assert db.conn.in_transaction is False and db._tx is False and rp.engine._deferred == []
    assert sent == []                                              # nothing was sent for flags that do not exist
    db.conn.execute("DROP TRIGGER boom")
    ok = c.put("/api/rules/GEOFENCE", headers=h, json={"params": {"radius_factor": 1.5}})
    assert ok.status_code == 200 and ok.json()["effect"]["superseded"] >= 1       # and the same edit simply works afterwards
    assert db.one("SELECT version FROM rules WHERE id='GEOFENCE'")["version"] == 2
    assert db.one("SELECT COUNT(*) n FROM config_audit")["n"] == len(before["config_audit"]) + 1


def test_a_failure_after_new_flags_are_queued_sends_no_alert_and_keeps_no_flag(world, monkeypatch):
    db, rp, c, h = world
    sent = sent_log(monkeypatch, db)
    before = tables(db)
    db.conn.execute("CREATE TRIGGER boom BEFORE INSERT ON config_audit BEGIN SELECT RAISE(ABORT, 'injected'); END")
    r = c.put("/api/rules/GEOFENCE", headers=h, json={"params": {"radius_factor": 0.5, "min_events": 1}})     # creates new flags
    assert r.status_code == 500
    assert tables(db) == before and sent == []
    db.conn.execute("DROP TRIGGER boom")
    ok = c.put("/api/rules/GEOFENCE", headers=h, json={"params": {"radius_factor": 0.5, "min_events": 1}})
    assert ok.status_code == 200 and ok.json()["effect"]["created"] >= 1
    assert sent == []                                              # detection sends nothing; it only queues
    rp.engine.notifier.deliver_due()                               # the delivery worker's pass, run by hand
    assert sent and all(s == (False, False) for s in sent)         # alerts were sent AFTER the commit, outside any transaction
    assert db.one("SELECT COUNT(*) n FROM outbox WHERE status!='pending'")["n"] >= 1


def test_a_refused_rule_edit_changes_nothing_and_leaves_no_transaction(world):
    db, rp, c, h = world
    before = tables(db)
    assert c.put("/api/rules/GEOFENCE", headers=h, json={"params": {"radius_factor": -3}}).status_code in (400, 422)
    assert c.put("/api/rules/NOPE", headers=h, json={"severity": "LOW"}).status_code == 404
    s1 = {"X-Token": c.post("/api/login", json={"user_id": "S-1", "pin": C.DEMO_PIN}).json()["token"]}
    assert c.put("/api/rules/GEOFENCE", headers=s1, json={"severity": "LOW"}).status_code == 403
    assert tables(db) == before and db.conn.in_transaction is False and rp.engine._deferred == []


def test_an_edit_that_changes_nothing_writes_no_config_audit(world):
    db, rp, c, h = world
    n = db.one("SELECT COUNT(*) n FROM config_audit")["n"]
    assert c.put("/api/rules/GEOFENCE", headers=h, json={"severity": db.one("SELECT severity FROM rules WHERE id='GEOFENCE'")["severity"]}).status_code == 200
    assert db.one("SELECT COUNT(*) n FROM config_audit")["n"] == n


def test_overdue_alert_retries_do_not_run_inside_a_rule_edit_transaction(world, monkeypatch):
    db, rp, c, h = world
    row = db.one("SELECT o.id FROM outbox o JOIN flags f ON f.id=o.flag_id WHERE f.status='OPEN' AND o.recipient_id=f.supervisor_id "
                 "AND o.channel!='in_app' ORDER BY o.id LIMIT 1")
    db.run("UPDATE outbox SET status='failed', ts_wall=0 WHERE id=?", (row["id"],))       # an old failed alert: due for a retry
    sent = sent_log(monkeypatch, db)
    db.conn.execute("CREATE TRIGGER boom BEFORE INSERT ON config_audit BEGIN SELECT RAISE(ABORT, 'injected'); END")
    assert c.put("/api/rules/GEOFENCE", headers=h, json={"params": {"radius_factor": 1.5}}).status_code == 500
    assert sent == []                                              # the retry did not fire inside the doomed transaction
    db.conn.execute("DROP TRIGGER boom")
    rp.engine.evaluate(C.SIM_END)                                  # detection itself never sends or retries
    assert sent == []
    rp.engine.notifier.deliver_due()                               # the worker retries the overdue alert, outside any transaction
    assert sent and all(s == (False, False) for s in sent)

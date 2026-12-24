"""Shared plain-function helpers for the T01 database tests (no fixtures, no test collection).
Imported like tests/helpers.py: `from db_support import ...`."""
import sqlite3
import time

from app import config as C
from app import workflow
from app.db import DATA_TABLES, Db, jd
from app.investigation_service import InvestigationService
from app.replay import Replay
from app.seed import DEFAULT_RULES

PARAMS = {r["id"]: r["params"] for r in DEFAULT_RULES}


def make(path, speed=0):
    """What main.py builds at import: a database, the investigation service and the replay."""
    db = Db(str(path))
    rp = Replay(db, speed=speed)
    inv = InvestigationService(db, now_fn=lambda: rp.now())
    rp.engine.on_flag_created, rp.on_reset = inv.on_flag_created, inv.clear
    return db, inv, rp


def snapshot(path):
    """Every row of every application table, read through a separate connection."""
    con = sqlite3.connect(str(path))
    try:
        return {t: con.execute(f"SELECT * FROM {t} ORDER BY rowid").fetchall() for t in DATA_TABLES + ["app_meta"]}
    finally:
        con.close()


def advance_day(rp):
    t = C.SIM_START
    while t < C.SIM_END:
        t = min(t + 300, C.SIM_END)
        rp.advance_to(t)
    return t


def build_history(path):
    """A database with every kind of history the application writes: flags, audit, a dismissal, investigations (two versions),
    a rule change with its configuration audit, the alert outbox and the access log."""
    db, inv, rp = make(path)
    assert rp.prepare() == "seeded"
    now = advance_day(rp)
    inv.process_pending()
    s1, mgr = db.one("SELECT * FROM users WHERE id='S-1'"), db.one("SELECT * FROM users WHERE id='M-1'")
    ids = [r["id"] for r in db.all("SELECT id FROM flags WHERE supervisor_id='S-1' AND status='OPEN' ORDER BY id")]
    a, b, c = ids[0], ids[1], ids[2]
    for to in ("IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"):
        workflow.transition(db, a, s1, to, now, "checked on site")
    workflow.transition(db, b, s1, "DISMISSED", now, "known border area", "OUTSIDE_AREA_LEGITIMATE")
    workflow.comment(db, c, s1, now, "asked the worker")
    before, after = workflow.update_rule(db, "GEOFENCE", mgr, now, {"params": {"radius_factor": 1.5}}, PARAMS["GEOFENCE"])
    effect = rp.engine.evaluate(now, rule_ids=["GEOFENCE"], reconcile=True)
    db.run("INSERT INTO config_audit(rule_id,ts_sim,ts_wall,actor,before,after,effect) VALUES(?,?,?,?,?,?,?)",
           ("GEOFENCE", now, time.time(), "M-1", jd(before), jd(after), jd(effect)))
    db.run("INSERT INTO access_log(ts_wall,actor,what,target) VALUES(?,?,?,?)", (time.time(), "S-1", "view_flag_with_location", f"flag:{c}"))
    inv.clock = lambda: time.time() + 10_000           # past the regeneration cooldown
    inv.request_regeneration(a)
    inv.process_pending()
    db.conn.close()                                    # the "process" ends
    return a, b, c


def login(c, user):
    return {"X-Token": c.post("/api/login", json={"user_id": user, "pin": C.DEMO_PIN}).json()["token"]}

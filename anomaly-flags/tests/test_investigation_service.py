"""Stage 3: automatic enqueue, background worker, API access rules, regeneration, cooldown, disabled mode, reset."""
import json
import logging
import threading
import time

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app import evidence
from app import investigator as inv
from app.db import Db
from app.investigation_service import InvestigationService, Job
from app.replay import Replay


class FakeClock:
    def __init__(self):
        self.t = 1_000_000.0

    def __call__(self):
        return self.t

    def advance(self, s):
        self.t += s


def advance(replay, until, step=300):
    t = max(replay.released, C.SIM_START)
    while t < until:
        t = min(t + step, until)
        replay.advance_to(t)
    return t


def build_main_day(main):
    main.replay.reset()
    t = advance(main.replay, C.SIM_END)
    main.replay.sim_anchor, main.replay.wall_anchor = t, time.time()


@pytest.fixture()
def api(monkeypatch):
    """A clean slate for every test: the full replay day (13 flags), no investigations, an empty queue, default settings."""
    from app import main
    svc = main.investigations
    svc.stop()
    if main.db.one("SELECT COUNT(*) n FROM flags")["n"] < 13 or main.replay.released < C.SIM_END - 600:
        build_main_day(main)
    main.db.run("DELETE FROM investigations")
    svc.clear()
    clock = FakeClock()
    monkeypatch.setattr(svc, "clock", clock)
    monkeypatch.setattr(C, "INVESTIGATION_ENABLED", True)
    monkeypatch.setattr(C, "INVESTIGATION_COOLDOWN_SECONDS", 30)
    monkeypatch.setattr(C, "INVESTIGATION_QUEUE_MAX", 1000)
    c = TestClient(main.app)
    heads = {u: {"X-Token": c.post("/api/login", json={"user_id": u, "pin": C.DEMO_PIN}).json()["token"]} for u in ("S-1", "S-2", "M-1")}
    yield type("Api", (), {"main": main, "svc": svc, "db": main.db, "c": c, "h": heads, "clock": clock})
    svc.stop()
    main.db.run("DELETE FROM investigations")
    svc.clear()


def flag_of(api, team, rule=None):
    q, a = "SELECT id FROM flags WHERE team_id=?", [team]
    if rule:
        q, a = q + " AND rule_id=?", a + [rule]
    return api.db.one(q + " ORDER BY id LIMIT 1", a)["id"]


def versions(api, fid):
    return [r["version"] for r in api.db.all("SELECT version FROM investigations WHERE flag_id=? ORDER BY version", (fid,))]


def counts(db):
    return {t: db.one(f"SELECT COUNT(*) n FROM {t}")["n"] for t in ("flags", "audit", "outbox", "dismissals", "events")}


# ---------------------------------------------------------------- automatic enqueue on flag creation
def test_every_new_flag_is_queued_automatically_without_running_the_investigation(monkeypatch):
    from app import main
    svc = main.investigations
    svc.stop()
    main.replay.reset()
    assert svc.pending_count() == 0
    calls = []
    monkeypatch.setattr(svc, "build_pack", lambda *a, **k: calls.append(a) or evidence.build_pack(*a, **k))
    monkeypatch.setattr(svc, "investigate", lambda p: calls.append(p) or inv.investigate(p))
    advance(main.replay, C.ist(11, 45))
    flags = {f["id"] for f in main.db.all("SELECT id FROM flags")}
    assert len(flags) >= 3
    assert {j.flag_id for j in list(svc._queue)} == flags and svc.pending_count() == len(flags)
    assert calls == []                                                           # detection only queued the work, it did not do it
    assert main.db.one("SELECT COUNT(*) n FROM investigations")["n"] == 0
    assert all(j.generation == svc._generation and not j.manual for j in svc._queue)
    svc.clear()


def test_hook_runs_after_the_flag_and_its_alerts_are_stored():
    db, seen = Db(":memory:"), []

    def hook(fid):
        seen.append((db.one("SELECT status FROM flags WHERE id=?", (fid,)),
                     db.one("SELECT COUNT(*) n FROM audit WHERE flag_id=? AND action='CREATED'", (fid,))["n"],
                     db.one("SELECT COUNT(*) n FROM outbox WHERE flag_id=?", (fid,))["n"]))
    r = Replay(db, on_flag_created=hook)
    r.reset()
    advance(r, C.ist(9, 0))
    assert seen and all(s[0]["status"] == "OPEN" and s[1] == 1 and s[2] >= 1 for s in seen)


def _shape(db):
    return ([(f["id"], f["rule_id"], f["worker_id"], f["severity"], f["status"]) for f in db.all("SELECT * FROM flags ORDER BY id")],
            [(o["flag_id"], o["channel"], o["recipient_id"], o["body"]) for o in db.all("SELECT * FROM outbox ORDER BY id")],
            [(a["flag_id"], a["action"], a["from_status"], a["to_status"], a["note"]) for a in db.all("SELECT * FROM audit ORDER BY id")])


def test_detection_and_notification_are_unaffected_when_the_hook_raises(caplog):
    calls = []

    def boom(fid):
        calls.append(fid)
        raise RuntimeError("hook exploded")
    plain, hooked = Db(":memory:"), Db(":memory:")
    ra, rb = Replay(plain), Replay(hooked, on_flag_created=boom)
    ra.reset()
    rb.reset()
    with caplog.at_level(logging.ERROR, logger="anomaly.engine"):
        advance(ra, C.SIM_END)
        advance(rb, C.SIM_END)
    flags, outbox, audit = _shape(hooked)
    assert len(flags) == 13 and outbox and audit                                  # the whole day was detected, alerted and audited
    assert _shape(plain) == (flags, outbox, audit)                                # identical to a run with no hook at all
    assert calls == [f[0] for f in flags]                                         # the hook really ran for every flag, and failed each time
    assert caplog.text.count("on_flag_created hook failed") == len(flags)


def test_hook_errors_are_logged_not_raised(caplog):
    db = Db(":memory:")
    r = Replay(db, on_flag_created=lambda fid: 1 / 0)
    r.reset()
    with caplog.at_level(logging.ERROR, logger="anomaly.engine"):
        advance(r, C.ist(9, 0))
    assert db.one("SELECT COUNT(*) n FROM flags")["n"] >= 1
    assert "on_flag_created hook failed" in caplog.text


def test_the_real_service_hook_does_not_change_detection_alerts_or_audit():
    plain, hooked = Db(":memory:"), Db(":memory:")
    svc = InvestigationService(hooked, now_fn=lambda: C.SIM_END)
    ra, rb = Replay(plain), Replay(hooked, on_flag_created=svc.on_flag_created, on_reset=svc.clear)
    ra.reset()
    rb.reset()
    advance(ra, C.SIM_END)
    advance(rb, C.SIM_END)
    assert svc.pending_count() == 13
    assert svc.process_pending() == 13
    assert hooked.one("SELECT COUNT(*) n FROM investigations WHERE status='DONE'")["n"] == 13
    assert _shape(hooked) == _shape(plain)                                         # only the investigations table differs


def test_generating_and_regenerating_changes_only_the_investigations_table(api):
    before = counts(api.db)
    fid = flag_of(api, "T-NORTH")
    api.svc.enqueue(fid)
    api.svc.process_pending()
    api.clock.advance(31)
    assert api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-1"]).status_code == 202
    api.svc.process_pending()
    assert versions(api, fid) == [1, 2]
    assert counts(api.db) == before


# ---------------------------------------------------------------- the worker
def test_worker_builds_validates_and_stores_version_one_for_every_flag(api):
    flags = [f["id"] for f in api.db.all("SELECT id FROM flags")]
    for fid in flags:
        assert api.svc.enqueue(fid) == "queued"
    assert api.svc.process_pending() == len(flags)
    assert api.svc.pending_count() == 0
    for fid in flags:
        row = api.db.one("SELECT * FROM investigations WHERE flag_id=?", (fid,))
        assert row["version"] == 1 and row["status"] == "DONE" and row["source"] == "rules" and row["fallback_reason"] is None
        pack, result = json.loads(row["pack"]), json.loads(row["result"])
        assert pack["flag"]["id"] == fid and result["flag_id"] == fid
        assert inv.validate(result, pack, allowed_sources=("rules",)) == []
        assert row["latency_ms"] is not None and row["created_sim"] is not None and row["created_wall"] is not None
    assert api.svc.stats()["processed"] >= len(flags)


def test_background_thread_processes_jobs_and_stops_cleanly(api):
    api.svc.start()
    api.svc.start()                                                                 # idempotent: still one worker
    assert sum(1 for t in threading.enumerate() if t.name == "investigation-worker") == 1
    fid = flag_of(api, "T-SOUTH")
    assert api.svc.enqueue(fid) == "queued"
    deadline = time.time() + 10
    while time.time() < deadline and versions(api, fid) != [1]:
        time.sleep(0.05)
    assert versions(api, fid) == [1]
    api.svc.stop()
    api.svc.stop()                                                                  # idempotent
    assert not any(t.name == "investigation-worker" for t in threading.enumerate())
    api.svc.start()                                                                 # can be restarted
    api.svc.enqueue(fid, manual=True)
    deadline = time.time() + 10
    while time.time() < deadline and versions(api, fid) != [1, 2]:
        time.sleep(0.05)
    assert versions(api, fid) == [1, 2]


def test_one_failing_job_is_recorded_and_the_others_still_run(api, monkeypatch, caplog):
    flags = [f["id"] for f in api.db.all("SELECT id FROM flags ORDER BY id")]
    target = flags[2]
    orig = api.svc.build_pack

    def flaky(db, fid, now):
        if fid == target:
            raise RuntimeError("boom: contains secret-text")
        return orig(db, fid, now)
    monkeypatch.setattr(api.svc, "build_pack", flaky)
    before = counts(api.db)
    for f in flags:
        api.svc.enqueue(f)
    with caplog.at_level(logging.ERROR, logger="anomaly.investigation"):
        api.svc.process_pending()
    bad = api.db.one("SELECT * FROM investigations WHERE flag_id=?", (target,))
    assert bad["status"] == "FAILED" and bad["fallback_reason"] == "worker_error: RuntimeError"
    assert bad["pack"] is None and bad["result"] is None and "secret-text" not in json.dumps(bad)        # no error text is stored
    good = api.db.all("SELECT flag_id FROM investigations WHERE status='DONE'")
    assert {g["flag_id"] for g in good} == set(flags) - {target}
    assert api.svc.stats()["failed"] == 1 and api.svc.pending_count() == 0
    assert counts(api.db) == before                                                                       # flags, alerts, audit untouched
    # the API reports the failure and a later regeneration recovers
    owner = api.db.one("SELECT supervisor_id s FROM flags WHERE id=?", (target,))["s"]
    r = api.c.get(f"/api/flags/{target}/investigation", headers=api.h[owner]).json()
    assert r["state"] == "failed" and r["investigation"] is None and r["last_attempt_status"] == "FAILED"
    monkeypatch.setattr(api.svc, "build_pack", orig)
    api.clock.advance(31)
    assert api.c.post(f"/api/flags/{target}/investigation/regenerate", headers=api.h[owner]).status_code == 202
    api.svc.process_pending()
    r = api.c.get(f"/api/flags/{target}/investigation", headers=api.h[owner]).json()
    assert r["state"] == "ready" and r["investigation"]["version"] == 2 and [v["status"] for v in r["versions"]] == ["DONE", "FAILED"]


def test_invalid_investigator_output_is_replaced_by_the_safe_fallback_and_marked(api, monkeypatch):
    def unsafe(pack):
        res = inv.investigate(pack)
        res["hypotheses"][0]["text"] = "The worker stole the stock."
        return res
    monkeypatch.setattr(api.svc, "investigate", unsafe)
    fid = flag_of(api, "T-SOUTH")
    api.svc.enqueue(fid)
    api.svc.process_pending()
    row = api.db.one("SELECT * FROM investigations WHERE flag_id=?", (fid,))
    assert row["status"] == "FALLBACK" and row["fallback_reason"].startswith("post_validation_failed")
    result = json.loads(row["result"])
    assert result["hypotheses"] == [] and "stole" not in row["result"] and inv.validate(result, json.loads(row["pack"])) == []
    assert api.svc.stats()["fallback"] >= 1


def test_job_for_a_flag_that_no_longer_exists_is_skipped_quietly(api):
    api.svc._queue.append(Job(987654, api.svc._generation, False))
    api.svc._pending.add(987654)
    api.svc.process_pending()
    assert api.db.one("SELECT COUNT(*) n FROM investigations")["n"] == 0 and api.svc.stats()["stale"] >= 1
    assert api.svc.pending_count() == 0


# ---------------------------------------------------------------- queue behaviour
def test_queue_deduplicates_and_is_bounded(api, monkeypatch):
    f1, f2, f3 = [f["id"] for f in api.db.all("SELECT id FROM flags ORDER BY id LIMIT 3")]
    assert api.svc.enqueue(f1) == "queued" and api.svc.enqueue(f1) == "already_pending" and api.svc.pending_count() == 1
    monkeypatch.setattr(C, "INVESTIGATION_QUEUE_MAX", 2)
    before = api.svc.stats()["dropped"]
    assert api.svc.enqueue(f2) == "queued"
    assert api.svc.enqueue(f3) == "full" and api.svc.stats()["dropped"] == before + 1      # automatic job dropped and counted
    assert api.svc.enqueue(f3, manual=True) == "full" and api.svc.stats()["dropped"] == before + 1
    assert api.svc.process_pending() == 2
    assert api.svc.enqueue(f3) == "queued"


def test_concurrent_saves_for_one_flag_get_distinct_consecutive_versions(api):
    fid = flag_of(api, "T-NORTH")
    pack = evidence.build_pack(api.db, fid, api.main.replay.now())
    result = inv.investigate(pack)
    errors = []

    def save():
        try:
            assert api.svc._save(Job(fid, api.svc._generation, True), 1.0, "DONE", pack, result, None, time.monotonic())
        except Exception as e:                       # pragma: no cover
            errors.append(e)
    threads = [threading.Thread(target=save) for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors and versions(api, fid) == list(range(1, 9))


# ---------------------------------------------------------------- API: authentication and team isolation
def test_investigation_endpoints_require_login(api):
    fid = flag_of(api, "T-NORTH")
    for headers in ({}, {"X-Token": "bogus"}):
        assert api.c.get(f"/api/flags/{fid}/investigation", headers=headers).status_code == 401
        assert api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=headers).status_code == 401


def test_cross_team_and_unknown_flag_ids_all_return_the_same_404(api):
    north, south = flag_of(api, "T-NORTH"), flag_of(api, "T-SOUTH")
    api.svc.enqueue(north)
    api.svc.enqueue(south)
    api.svc.process_pending()
    bodies = set()
    for who, other in (("S-1", south), ("S-2", north)):
        for method, path in (("get", f"/api/flags/{other}/investigation"), ("post", f"/api/flags/{other}/investigation/regenerate")):
            r = getattr(api.c, method)(path, headers=api.h[who])
            assert r.status_code == 404
            bodies.add(r.text)
    for method, path in (("get", "/api/flags/987654/investigation"), ("post", "/api/flags/987654/investigation/regenerate")):
        r = getattr(api.c, method)(path, headers=api.h["S-1"])
        assert r.status_code == 404
        bodies.add(r.text)
    assert len(bodies) == 1                                                            # an unknown ID looks exactly like another team's
    assert versions(api, north) == [1] and versions(api, south) == [1]                 # and nothing was queued or changed by the attempts
    assert api.svc.pending_count() == 0


def test_supervisor_reads_own_team_and_manager_reads_everything(api):
    north, south = flag_of(api, "T-NORTH"), flag_of(api, "T-SOUTH")
    for f in (north, south):
        api.svc.enqueue(f)
    api.svc.process_pending()
    for who, fid in (("S-1", north), ("S-2", south), ("M-1", north), ("M-1", south)):
        r = api.c.get(f"/api/flags/{fid}/investigation", headers=api.h[who])
        assert r.status_code == 200 and r.json()["state"] == "ready" and r.json()["flag_id"] == fid


def test_response_shape_carries_result_facts_versions_and_regeneration_state(api):
    fid = flag_of(api, "T-SOUTH", "DOWN_SYNC")
    api.svc.enqueue(fid)
    api.svc.process_pending()
    r = api.c.get(f"/api/flags/{fid}/investigation", headers=api.h["S-2"]).json()
    assert r["enabled"] is True and r["state"] == "ready" and r["last_attempt_status"] == "DONE"
    inv_ = r["investigation"]
    assert inv_["version"] == 1 and inv_["source"] == "rules" and inv_["result"]["rule_id"] == "DOWN_SYNC"
    ids = {f["id"] for f in inv_["facts"]}
    cited = {i for h in inv_["result"]["hypotheses"] for i in h["supports"] + h["contradicts"]}
    assert cited <= ids and all(set(f) == {"id", "kind", "statement", "source"} for f in inv_["facts"])   # raw fact data is not exposed
    assert r["versions"] == [{"version": 1, "status": "DONE", "source": "rules", "fallback_reason": None, "created_sim": inv_["created_sim"]}]
    assert r["regenerate"] == {"allowed": False, "reason": "cooldown", "retry_after_seconds": 30}


def test_state_is_none_until_something_is_queued_then_pending_then_ready(api):
    fid = flag_of(api, "T-NORTH")
    get = lambda: api.c.get(f"/api/flags/{fid}/investigation", headers=api.h["S-1"]).json()
    first = get()
    assert first["state"] == "none" and first["investigation"] is None and first["versions"] == [] and first["regenerate"]["allowed"] is True
    api.svc.enqueue(fid)
    pending = get()
    assert pending["state"] == "pending" and pending["regenerate"]["reason"] == "pending"
    api.svc.process_pending()
    assert get()["state"] == "ready"


# ---------------------------------------------------------------- regeneration: permissions, versions, cooldown
def test_only_the_owning_supervisor_can_regenerate(api):
    fid = flag_of(api, "T-NORTH")
    assert api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["M-1"]).status_code == 403     # managers read only
    view = api.c.get(f"/api/flags/{fid}/investigation", headers=api.h["M-1"]).json()
    assert view["regenerate"] == {"allowed": False, "reason": "not_owner", "retry_after_seconds": 0}
    assert api.svc.pending_count() == 0
    r = api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-1"])
    assert r.status_code == 202 and r.json() == {"queued": True, "already_pending": False}
    assert api.svc.pending_count() == 1


def test_regeneration_is_idempotent_while_pending_and_versions_increase(api):
    fid = flag_of(api, "T-NORTH")
    post = lambda: api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-1"])
    assert post().json() == {"queued": True, "already_pending": False}
    assert post().json() == {"queued": False, "already_pending": True}
    api.svc.process_pending()
    assert versions(api, fid) == [1]                                                  # two requests, one run
    for expected in ([1, 2], [1, 2, 3]):
        api.clock.advance(31)
        assert post().status_code == 202
        api.svc.process_pending()
        assert versions(api, fid) == expected
    r = api.c.get(f"/api/flags/{fid}/investigation", headers=api.h["S-1"]).json()
    assert r["investigation"]["version"] == 3 and [v["version"] for v in r["versions"]] == [3, 2, 1]
    assert api.db.one("SELECT COUNT(*) n FROM investigations WHERE flag_id=?", (fid,))["n"] == 3     # older versions are kept


def test_cooldown_blocks_rapid_regeneration_and_is_configurable(api, monkeypatch):
    fid = flag_of(api, "T-NORTH")
    post = lambda: api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-1"])
    assert post().status_code == 202
    api.svc.process_pending()
    r = post()
    assert r.status_code == 429 and r.headers["Retry-After"] == "30" and "30 seconds" in r.json()["detail"]
    api.clock.advance(29)
    r = post()
    assert r.status_code == 429 and r.headers["Retry-After"] == "1"
    assert versions(api, fid) == [1] and api.svc.pending_count() == 0                 # a refused request queues nothing
    api.clock.advance(2)
    assert post().status_code == 202
    api.svc.process_pending()
    monkeypatch.setattr(C, "INVESTIGATION_COOLDOWN_SECONDS", 5)
    assert post().status_code == 429
    api.clock.advance(6)
    assert post().status_code == 202
    api.svc.process_pending()
    monkeypatch.setattr(C, "INVESTIGATION_COOLDOWN_SECONDS", 0)
    assert post().status_code == 202                                                  # zero disables the cooldown
    api.svc.process_pending()
    assert versions(api, fid) == [1, 2, 3, 4]


def test_a_failed_attempt_also_counts_for_the_cooldown(api, monkeypatch):
    fid = flag_of(api, "T-NORTH")
    monkeypatch.setattr(api.svc, "build_pack", lambda *a: 1 / 0)
    api.svc.enqueue(fid)
    api.svc.process_pending()
    r = api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-1"])
    assert r.status_code == 429


def test_clock_stepping_backwards_cannot_lock_a_flag_beyond_one_cooldown(api):
    fid = flag_of(api, "T-NORTH")
    api.svc.enqueue(fid)
    api.svc.process_pending()
    api.clock.advance(-86400)
    assert api.svc.cooldown_remaining(fid) == 30


def test_full_queue_returns_503_for_manual_regeneration(api, monkeypatch):
    fid = flag_of(api, "T-NORTH")
    others = [f["id"] for f in api.db.all("SELECT id FROM flags WHERE id!=? ORDER BY id LIMIT 2", (fid,))]
    monkeypatch.setattr(C, "INVESTIGATION_QUEUE_MAX", 2)
    for o in others:
        api.svc.enqueue(o)
    r = api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-1"])
    assert r.status_code == 503 and r.headers["Retry-After"] == "10"


# ---------------------------------------------------------------- disabled mode
def test_disabled_mode_queues_nothing_runs_nothing_and_blocks_regeneration(api, monkeypatch):
    api.main.replay.reset()
    monkeypatch.setattr(C, "INVESTIGATION_ENABLED", False)
    advance(api.main.replay, C.ist(12, 0))
    assert api.db.one("SELECT COUNT(*) n FROM flags")["n"] >= 3                       # detection and alerts carry on as normal
    assert api.db.one("SELECT COUNT(*) n FROM outbox")["n"] >= 3
    assert api.svc.pending_count() == 0 and api.svc.enqueue(1) == "disabled"
    fid = flag_of(api, "T-SOUTH")
    r = api.c.get(f"/api/flags/{fid}/investigation", headers=api.h["S-2"])
    assert r.status_code == 200 and r.json()["enabled"] is False and r.json()["state"] == "disabled"
    assert r.json()["regenerate"]["reason"] == "disabled"
    r = api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-2"])
    assert r.status_code == 503 and "switched off" in r.json()["detail"]
    assert api.db.one("SELECT COUNT(*) n FROM investigations")["n"] == 0


def test_switching_off_leaves_stored_results_readable_and_skips_queued_jobs(api, monkeypatch):
    fid, other = flag_of(api, "T-SOUTH"), flag_of(api, "T-NORTH")
    api.svc.enqueue(fid)
    api.svc.process_pending()
    api.svc.enqueue(other)                                                            # queued while enabled ...
    monkeypatch.setattr(C, "INVESTIGATION_ENABLED", False)                            # ... then switched off before it ran
    before = api.svc.stats()["skipped"]
    api.svc.process_pending()
    assert versions(api, other) == [] and api.svc.stats()["skipped"] == before + 1 and api.svc.pending_count() == 0
    r = api.c.get(f"/api/flags/{fid}/investigation", headers=api.h["S-2"]).json()
    assert r["enabled"] is False and r["state"] == "ready" and r["investigation"]["version"] == 1      # still readable
    monkeypatch.setattr(C, "INVESTIGATION_ENABLED", True)
    api.clock.advance(31)
    assert api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-2"]).status_code == 202


# ---------------------------------------------------------------- database reset
def test_reset_clears_investigations_queued_jobs_and_marks_running_jobs_obsolete(api):
    a, b = flag_of(api, "T-NORTH"), flag_of(api, "T-SOUTH")
    api.svc.enqueue(a)
    api.svc.process_pending()
    api.svc.enqueue(b)
    gen = api.svc._generation
    assert versions(api, a) == [1] and api.svc.pending_count() == 1
    api.main.replay.reset()
    assert api.db.one("SELECT COUNT(*) n FROM investigations")["n"] == 0
    assert api.svc.pending_count() == 0 and not api.svc._queue and api.svc._generation == gen + 1
    assert api.svc.process_pending() == 0


def test_a_job_running_during_a_reset_cannot_write_to_the_new_data(api, monkeypatch):
    fid = flag_of(api, "T-NORTH")
    orig = api.svc.build_pack

    def reset_midway(db, f, now):
        pack = orig(db, f, now)
        api.main.replay.reset()                       # the reset lands while this job is between "build" and "save"
        return pack
    monkeypatch.setattr(api.svc, "build_pack", reset_midway)
    api.svc.enqueue(fid)
    stale = api.svc.stats()["stale"]
    api.svc.process_pending()
    assert api.svc.stats()["stale"] == stale + 1
    assert api.db.one("SELECT COUNT(*) n FROM investigations")["n"] == 0             # nothing stored, not even a FAILED row
    assert api.db.one("SELECT COUNT(*) n FROM flags")["n"] == 0 and api.svc.pending_count() == 0


def test_reset_hook_failure_does_not_break_reset(caplog):
    db = Db(":memory:")

    def bad():
        raise RuntimeError("nope")
    r = Replay(db, on_reset=bad)
    with caplog.at_level(logging.ERROR, logger="anomaly.replay"):
        r.reset()
    assert db.one("SELECT COUNT(*) n FROM users")["n"] == 3 and "on_reset hook failed" in caplog.text


# ---------------------------------------------------------------- existing workflow keeps working
def test_workflow_and_audit_trail_are_independent_of_investigations(api):
    fid = flag_of(api, "T-NORTH")
    api.svc.enqueue(fid)
    api.svc.process_pending()
    audit_before = api.db.all("SELECT action, from_status, to_status FROM audit WHERE flag_id=? ORDER BY id", (fid,))
    for to, note in (("IN_REVIEW", ""), ("VALIDATED", "checked the register"), ("ACTION_TAKEN", "called the worker"), ("CLOSED", "resolved")):
        r = api.c.post(f"/api/flags/{fid}/transition", headers=api.h["S-1"], json={"to": to, "note": note})
        assert r.status_code == 200, r.text
    api.clock.advance(31)
    assert api.c.post(f"/api/flags/{fid}/investigation/regenerate", headers=api.h["S-1"]).status_code == 202   # allowed after closure
    api.svc.process_pending()
    actions = api.db.all("SELECT action FROM audit WHERE flag_id=? ORDER BY id", (fid,))
    assert [a["action"] for a in actions] == [a["action"] for a in audit_before] + ["IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"]
    assert versions(api, fid) == [1, 2]
    assert api.c.get(f"/api/flags/{fid}", headers=api.h["S-1"]).status_code == 200                     # flag detail unchanged
    assert "investigation" not in api.c.get(f"/api/flags/{fid}", headers=api.h["S-1"]).json()


def test_dismissal_flow_and_feedback_still_work_after_investigation(api):
    fid = flag_of(api, "T-SOUTH", "DOWN_SYNC")
    api.svc.enqueue(fid)
    api.svc.process_pending()
    r = api.c.post(f"/api/flags/{fid}/transition", headers=api.h["S-2"], json={"to": "DISMISSED", "reason_code": "DEVICE_OR_NETWORK", "note": "phone off"})
    assert r.status_code == 200
    fb = {x["rule_id"]: x for x in api.c.get("/api/feedback", headers=api.h["S-2"]).json()}["DOWN_SYNC"]
    assert fb["dismissed"] == 1

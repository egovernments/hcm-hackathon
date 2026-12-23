"""Stage 4 (UI), part 1: the renderer is tested under Node against payloads captured from the real API, so the page
and the backend cannot drift apart. Also: static-file checks and API-contract checks for the fields the page relies on."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config as C
from app import investigator as inv
from helpers import FakeClock, build_main_day

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node")

PAYLOAD_KEYS = {"flag_id", "enabled", "state", "investigation", "last_attempt_status", "ai_available", "versions", "regenerate"}
INVESTIGATION_KEYS = {"version", "status", "source", "fallback_reason", "created_sim", "result", "facts"}
FACT_KEYS = {"id", "kind", "statement", "source"}
REGEN_KEYS = {"allowed", "reason", "retry_after_seconds"}


def capture_states(main, monkeypatch):
    """Drive the real service into each state and record exactly what GET /investigation returns."""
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
    c = TestClient(main.app)
    h = {u: {"X-Token": c.post("/api/login", json={"user_id": u, "pin": C.DEMO_PIN}).json()["token"]} for u in ("S-2", "M-1")}
    south = [f["id"] for f in main.db.all("SELECT id FROM flags WHERE team_id='T-SOUTH' ORDER BY id")]
    sync_flag = main.db.one("SELECT id FROM flags WHERE rule_id='DOWN_SYNC' AND worker_id='W-07'")["id"]
    others = [i for i in south if i != sync_flag]
    get = lambda fid, who="S-2": c.get(f"/api/flags/{fid}/investigation", headers=h[who]).json()
    out = {}

    out["none"] = get(others[0])
    svc.enqueue(others[1])
    out["pending"] = get(others[1])
    svc.process_pending()

    svc.enqueue(sync_flag)
    svc.process_pending()
    out["ready"] = out["cooldown"] = get(sync_flag)
    out["manager"] = get(sync_flag, "M-1")
    clock.advance(31)
    out["ready_allowed"] = get(sync_flag)

    assert c.post(f"/api/flags/{sync_flag}/investigation/regenerate", headers=h["S-2"]).status_code == 202
    out["pending_existing"] = get(sync_flag)
    svc.process_pending()

    clock.advance(31)
    good = svc.build_pack
    monkeypatch.setattr(svc, "build_pack", lambda *a: 1 / 0)
    assert c.post(f"/api/flags/{sync_flag}/investigation/regenerate", headers=h["S-2"]).status_code == 202
    svc.process_pending()
    out["ready_last_failed"] = get(sync_flag)

    svc.enqueue(others[2])
    svc.process_pending()
    out["failed"] = get(others[2])
    monkeypatch.setattr(svc, "build_pack", good)

    def unsafe(pack):
        res = inv.investigate(pack)
        res["hypotheses"][0]["text"] = "The worker stole the stock."
        return res
    real = svc.investigate
    monkeypatch.setattr(svc, "investigate", unsafe)
    svc.enqueue(others[3])
    svc.process_pending()
    out["fallback"] = get(others[3])
    monkeypatch.setattr(svc, "investigate", real)

    monkeypatch.setattr(C, "INVESTIGATION_ENABLED", False)
    out["disabled"] = get(others[4])
    monkeypatch.setattr(C, "INVESTIGATION_ENABLED", True)

    main.db.run("DELETE FROM investigations")
    svc.clear()
    return out


@pytest.fixture()
def states(monkeypatch):
    from app import main
    yield capture_states(main, monkeypatch)
    main.investigations.stop()
    main.db.run("DELETE FROM investigations")
    main.investigations.clear()


# ---------------------------------------------------------------- the real states look as the page expects
def test_each_captured_state_is_what_it_claims_to_be(states):
    assert states["none"]["state"] == "none" and states["none"]["investigation"] is None
    assert states["pending"]["state"] == "pending" and states["pending"]["investigation"] is None
    assert states["ready"]["state"] == "ready" and states["ready"]["investigation"]["status"] == "DONE"
    assert states["cooldown"]["regenerate"]["reason"] == "cooldown" and states["cooldown"]["regenerate"]["retry_after_seconds"] == 30
    assert states["ready_allowed"]["regenerate"]["allowed"] is True
    assert states["manager"]["regenerate"]["reason"] == "not_owner"
    assert states["pending_existing"]["state"] == "pending" and states["pending_existing"]["investigation"]["version"] == 1
    assert states["failed"]["state"] == "failed" and states["failed"]["last_attempt_status"] == "FAILED"
    assert states["ready_last_failed"]["state"] == "ready" and states["ready_last_failed"]["last_attempt_status"] == "FAILED"
    assert [v["status"] for v in states["ready_last_failed"]["versions"]] == ["FAILED", "DONE", "DONE"]
    assert states["fallback"]["investigation"]["status"] == "FALLBACK" and states["fallback"]["investigation"]["result"]["hypotheses"] == []
    assert states["disabled"]["state"] == "disabled" and states["disabled"]["enabled"] is False


def test_api_payloads_have_exactly_the_fields_the_page_reads(states):
    for name, p in states.items():
        assert set(p) == PAYLOAD_KEYS, name
        assert set(p["regenerate"]) == REGEN_KEYS, name
        if p["investigation"]:
            assert set(p["investigation"]) == INVESTIGATION_KEYS, name
            assert all(set(f) == FACT_KEYS for f in p["investigation"]["facts"]), name
            assert "data" not in json.dumps(p["investigation"]["facts"][0]["source"])
        for v in p["versions"]:
            assert set(v) == {"version", "status", "source", "fallback_reason", "created_sim"}, name


def test_payloads_never_contain_raw_evidence_data_or_personal_details(states):
    blob = json.dumps(states)
    assert '"pack"' not in blob and '"data"' not in blob and "@" not in blob and "+91" not in blob
    assert "Traceback" not in blob and "secret" not in blob.lower()                 # no stack traces or error text in any state


# ---------------------------------------------------------------- Node: renderer tests on real payloads
@pytest.mark.skipif(not NODE, reason="Node.js is not installed")
def test_renderer_passes_its_node_tests_against_real_api_payloads(states, tmp_path):
    path = tmp_path / "fixtures.json"
    path.write_text(json.dumps(states))
    # The report format is named because the default one differs between Node versions.
    proc = subprocess.run([NODE, "--test", "--test-reporter=tap", "tests/js/investigation.test.js"], cwd=ROOT, text=True, capture_output=True, timeout=180,
                          env={**os.environ, "INV_FIXTURES": str(path)})
    out = proc.stdout + proc.stderr
    assert proc.returncode == 0, out
    assert "# fail 0" in proc.stdout and "# skipped 0" in proc.stdout, out       # nothing was silently skipped
    assert int(proc.stdout.split("# pass ")[1].split()[0]) >= 20


@pytest.mark.skipif(not NODE, reason="Node.js is not installed")
def test_javascript_files_have_valid_syntax():
    for f in ("static/app.js", "static/investigation.js", "tests/js/investigation.test.js"):
        r = subprocess.run([NODE, "--check", f], cwd=ROOT, text=True, capture_output=True, timeout=60)
        assert r.returncode == 0, f + "\n" + r.stderr


# ---------------------------------------------------------------- static files and wiring
def test_page_loads_the_renderer_before_the_app_and_both_are_served():
    from app import main
    c = TestClient(main.app)
    page = c.get("/").text
    assert page.index("/static/investigation.js") < page.index("/static/app.js")
    js = c.get("/static/investigation.js")
    assert js.status_code == 200 and "javascript" in js.headers["content-type"] and "InvestigationView" in js.text
    app_js = c.get("/static/app.js").text
    assert "/investigation/regenerate" in app_js and "mountInvestigation" in app_js and "InvestigationView.render" in app_js


def test_renderer_has_no_network_or_dom_access():
    text = (ROOT / "static" / "investigation.js").read_text()
    for forbidden in ("fetch(", "XMLHttpRequest", "document.", "window.", "localStorage", "sessionStorage", "innerHTML", "eval("):
        assert forbidden not in text, forbidden

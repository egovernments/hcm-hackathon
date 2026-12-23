import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.fixture
def api():
    main.reset_state()
    return TestClient(main.app)


def post(api, programme_id, as_programme=None):
    return api.post("/requests", json={"programme_id": programme_id, "start_date": "2026-12-23", "days": 3},
                    headers={"X-Programme-Id": as_programme or programme_id})


def test_a_programme_cannot_post_or_edit_for_another(api):
    assert post(api, "PRG-SMC", as_programme="PRG-ITN").status_code == 403
    request_id = post(api, "PRG-SMC").json()["id"]
    assert api.put(f"/requests/{request_id}", json={"note": "x"}, headers={"X-Programme-Id": "PRG-ITN"}).status_code == 403
    assert api.put(f"/requests/{request_id}", json={"note": "x"}, headers={"X-Programme-Id": "PRG-SMC"}).status_code == 200
    assert len(api.get("/requests").json()) == 1           # everyone can view


def test_plan_deliver_and_report(api):
    for programme_id in ("PRG-SMC", "PRG-ITN", "PRG-POLIO"):
        assert post(api, programme_id).status_code == 201
    summary = api.post("/plan", json={"start_date": "2026-12-23", "days": 3}).json()
    assert summary["assigned"] > 0

    day = api.get("/workers/WKR-1/tasks", params={"on": "2026-12-23"}).json()["visits"]
    assert day and [v["order"] for v in day] == sorted(v["order"] for v in day)
    assert day[0]["pick_up"] and len({t["programme_id"] for v in day for t in v["tasks"]}) > 1   # one list, two programmes

    task = day[0]["tasks"][0]
    assert api.post(f"/tasks/{task['id']}/outcome", json={"status": "NOT_A_STATUS"}).status_code == 400
    done = api.post(f"/tasks/{task['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS", "date": "2026-12-23"}).json()
    assert done["state"] == "DONE"

    figures = api.get("/coverage").json()
    assert figures["combined"]["needs_met"]["delivered"] == 1
    assert api.post(f"/tasks/{task['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS"}).status_code == 409  # one per task
    told = api.get("/telemetry").json()["tasks"]
    assert (told["completed"], told["on_planned_date"]) == (1, 1)
    assert all("latitude" not in v for v in day)


def test_area_shows_cells_shared_by_programmes_and_no_points(api):
    cells = api.get("/area").json()["cells"]
    assert any(len(c["programmes"]) == 3 for c in cells)
    assert all("latitude" not in c for c in cells)


def test_posting_a_request_plans_it_inside_its_own_window(api):
    assert post(api, "PRG-POLIO").status_code == 201
    late = api.post("/requests", json={"programme_id": "PRG-SMC", "start_date": "2026-12-28", "days": 2},
                    headers={"X-Programme-Id": "PRG-SMC"})
    assert late.status_code == 201 and late.json()["feasibility"]["placed"] > 0      # planned without calling /plan
    days = {t["programme_id"]: set() for t in api.get("/tasks").json()}
    for t in api.get("/tasks").json():
        if t["date"]:
            days[t["programme_id"]].add(t["date"])
    assert days["PRG-SMC"] <= {"2026-12-28", "2026-12-29"}
    assert days["PRG-POLIO"] <= {"2026-12-23", "2026-12-24", "2026-12-25"}


def test_web_pages_are_served_and_worker_list_has_no_coordinates(api):
    assert "Integrated delivery" in api.get("/").text
    assert post(api, "PRG-POLIO").status_code == 201
    for worker in api.get("/workers").json():
        for visit in api.get(f"/workers/{worker['id']}/tasks").json()["visits"]:
            assert "latitude" not in visit and "longitude" not in visit and visit["cell"]


def test_access_key_guards_the_api_when_set(api, monkeypatch):
    from dataclasses import replace

    from app import main
    monkeypatch.setattr(main, "settings", replace(main.settings, access_key="k-test"))
    assert api.get("/health").status_code == 200
    assert api.get("/tasks").status_code == 401
    assert api.get("/tasks", headers={"X-Access-Key": "k-test"}).status_code == 200


def test_bad_windows_are_refused_and_reset_is_off_by_default(api):
    for start in ("9999-12-30", "0001-01-01", "not-a-date"):
        bad = api.post("/requests", json={"programme_id": "PRG-SMC", "start_date": start, "days": 31},
                       headers={"X-Programme-Id": "PRG-SMC"})
        assert bad.status_code == 400
    assert post(api, "PRG-SMC").status_code == 201          # planning still works afterwards
    rid = api.get("/requests").json()[0]["id"]
    smc = {"X-Programme-Id": "PRG-SMC"}
    assert api.put(f"/requests/{rid}", json={"start_date": "9999-12-30"}, headers=smc).status_code == 400
    assert api.get("/requests").json()[0]["start_date"] == "2026-12-23"
    assert api.post("/reset").status_code == 403


def test_access_key_check_ignores_the_host_header(api, monkeypatch):
    from dataclasses import replace

    from app import main
    monkeypatch.setattr(main, "settings", replace(main.settings, access_key="k-test"))
    assert api.get("/tasks", headers={"Host": "x/?"}).status_code in (400, 401)


def test_second_request_and_cancel_do_not_duplicate_or_strand_work(api):
    first = post(api, "PRG-POLIO").json()
    again = api.post("/requests", json={"programme_id": "PRG-POLIO", "start_date": "2026-12-26", "days": 3},
                     headers={"X-Programme-Id": "PRG-POLIO"}).json()
    assert again["feasibility"]["tasks"] == 0                                   # already covered by the first request
    assert api.get(f"/requests/{first['id']}/feasibility").json()["placed"] == first["feasibility"]["placed"] > 0
    api.put(f"/requests/{first['id']}", json={"status": "CANCELLED"}, headers={"X-Programme-Id": "PRG-POLIO"})
    tasks = api.get("/tasks").json()
    assert tasks and all(t["date"] >= "2026-12-26" for t in tasks if t["date"])      # the later request takes the work over
    for worker in api.get("/workers").json():
        assert not api.get(f"/workers/{worker['id']}/tasks", params={"on": "2026-12-23"}).json()["visits"]


def test_data_source_follows_database_url_when_not_set(monkeypatch):
    from app.config import load_settings
    monkeypatch.delenv("DATA_SOURCE", raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr("app.config._load_dotenv", lambda: None)
    assert load_settings().data_source == "sample"
    monkeypatch.delenv("ACCESS_KEY", raising=False)
    monkeypatch.setenv("DATABASE_URL", "postgresql://example.invalid/db")
    real = load_settings()
    assert real.data_source == "sandbox" and len(real.access_key) >= 16          # real data always gets a key
    assert load_settings().access_key != real.access_key                         # a fresh one each run
    monkeypatch.setenv("ACCESS_KEY", "chosen")
    assert load_settings().access_key == "chosen"
    monkeypatch.setenv("DATA_SOURCE", "sample")
    monkeypatch.delenv("ACCESS_KEY")
    assert load_settings().data_source == "sample" and load_settings().access_key == ""


def _console(monkeypatch, answer, hcm_url="http://hcm.invalid", signin=True):
    """Settings with a key and console sign-in on; HCM answers every token check with `answer`."""
    from dataclasses import replace

    import httpx

    from app import console_auth
    calls = []

    def hcm(request):
        calls.append(request)
        if isinstance(answer, Exception):
            raise answer
        return httpx.Response(answer(request) if callable(answer) else answer, json={"Project": []})

    settings = replace(main.settings, access_key="k-test", console_signin=signin, hcm_url=hcm_url, hcm_tenant="kb")
    monkeypatch.setattr(main, "settings", settings)
    monkeypatch.setattr(main, "_sessions", (settings, console_auth.ConsoleSessions(settings, transport=httpx.MockTransport(hcm))))
    return calls


def test_console_session_is_accepted_and_the_answer_is_cached(api, monkeypatch):
    import json
    calls = _console(monkeypatch, 200)
    for _ in range(3):
        assert api.get("/tasks", headers={"X-Console-Token": "tok-real"}).status_code == 200
    assert len(calls) == 1                                                     # asked once, then remembered
    sent = json.loads(calls[0].content)
    assert calls[0].url.path == "/user/_search" and sent["RequestInfo"]["authToken"] == "tok-real"
    assert sent["tenantId"] == "kb" and sent["pageSize"] == 1
    assert sent["uuid"] == ["00000000-0000-0000-0000-000000000000"]            # a fixed id that matches no user
    assert api.get("/tasks", headers={"X-Access-Key": "k-test"}).status_code == 200      # the key still works
    assert api.get("/tasks").status_code == 401                                         # and nothing is not enough
    assert len(calls) == 1
    health = api.get("/health").json()
    assert health["console_signin"] is True and health["console_signin_note"] == "" and health["hcm_url_set"] is True


def test_console_session_hcm_refuses_is_refused_here(api, monkeypatch):
    for status in (401, 403):
        calls = _console(monkeypatch, status)
        assert api.get("/tasks", headers={"X-Console-Token": "tok-false"}).status_code == 401
        assert api.get("/tasks", headers={"X-Console-Token": "tok-false"}).status_code == 401
        assert len(calls) == 1                                                 # a refusal is remembered briefly too
    seen = _console(monkeypatch, lambda request: 200 if b"tok-real" in request.content else 401)
    assert api.get("/tasks", headers={"X-Console-Token": "tok-false"}).status_code == 401
    assert api.get("/tasks", headers={"X-Console-Token": "tok-real"}).status_code == 200  # one verdict per token
    assert len(seen) == 2


def test_console_session_cannot_be_confirmed_gives_503_and_is_asked_again(api, monkeypatch):
    import httpx
    for failure in (500, 502, httpx.ConnectError("down")):
        calls = _console(monkeypatch, failure)
        assert api.get("/tasks", headers={"X-Console-Token": "tok"}).status_code == 503
        assert api.get("/tasks", headers={"X-Console-Token": "tok"}).status_code == 503
        assert len(calls) == 2                                                 # not remembered
    calls = _console(monkeypatch, 200, hcm_url="")                             # HCM_URL missing: fail clearly
    assert api.get("/tasks", headers={"X-Console-Token": "tok"}).status_code == 503
    health = api.get("/health").json()
    assert not calls and "HCM_URL" in health["console_signin_note"] and health["hcm_url_set"] is False


def test_console_token_is_ignored_when_console_signin_is_off(api, monkeypatch):
    calls = _console(monkeypatch, 200, signin=False)
    assert api.get("/tasks", headers={"X-Console-Token": "tok-real"}).status_code == 401
    assert not calls and api.get("/health").json()["console_signin"] is False


def test_console_token_never_reaches_the_cache_or_an_error(api, monkeypatch):
    _console(monkeypatch, 401)
    r = api.get("/tasks", headers={"X-Console-Token": "tok-secret-value"})
    assert "tok-secret-value" not in r.text
    assert all("tok-secret-value" not in key for key in main._sessions[1]._seen)
    assert api.get("/tasks", headers={"X-Console-Token": "x" * 5000}).status_code == 401   # oversized: refused unasked


def test_console_session_cannot_clear_all_requests(api, monkeypatch):
    from dataclasses import replace
    _console(monkeypatch, 200)
    monkeypatch.setattr(main, "settings", replace(main.settings, allow_reset=True))
    monkeypatch.setattr(main, "_sessions", (main.settings, main._sessions[1]))   # keep the mocked HCM with the new settings
    assert post(api, "PRG-SMC").status_code == 401                             # no key and no token: refused
    made = api.post("/requests", json={"programme_id": "PRG-SMC", "start_date": "2026-12-23", "days": 3},
                    headers={"X-Programme-Id": "PRG-SMC", "X-Console-Token": "tok-real"})
    assert made.status_code == 201                                             # a console session may post
    assert api.post("/reset", headers={"X-Console-Token": "tok-real"}).status_code == 403
    assert len(api.get("/requests", headers={"X-Console-Token": "tok-real"}).json()) == 1
    assert api.post("/reset", headers={"X-Access-Key": "k-test"}).status_code == 200   # the key still can
    assert api.get("/requests", headers={"X-Access-Key": "k-test"}).json() == []


def test_tenant_comes_from_the_environment_or_the_area_file(monkeypatch):
    from app.config import load_settings
    monkeypatch.setattr("app.config._load_dotenv", lambda: None)
    monkeypatch.delenv("HCM_TENANT", raising=False)
    assert load_settings().hcm_tenant == "kb"                                  # from sandbox_area.json
    monkeypatch.setenv("HCM_TENANT", "other")
    assert load_settings().hcm_tenant == "other"

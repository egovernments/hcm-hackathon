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
    assert api.post(f"/tasks/{task['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS"}).status_code == 409   # one result per task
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

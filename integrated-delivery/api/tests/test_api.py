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
    assert api.get("/telemetry").json()["tasks"] == {"completed": 1, "on_planned_date": 1, "reassigned": 0}


def test_area_shows_cells_shared_by_programmes_and_no_points(api):
    cells = api.get("/area").json()["cells"]
    assert any(len(c["programmes"]) == 3 for c in cells)
    assert all("latitude" not in c for c in cells)

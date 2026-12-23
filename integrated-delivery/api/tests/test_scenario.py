"""The demo story from start to finish, through the API, on the synthetic sample.

One test walks the ten deliverables in the brief in order. Each block is marked with the deliverable it checks.
"""
from collections import Counter, defaultdict

import pytest
from fastapi.testclient import TestClient

from app import main
from app.domain import REASONS

START, DAYS = "2026-12-23", 3
WINDOW = {"2026-12-23", "2026-12-24", "2026-12-25"}
DELIVERED = {"DELIVERED", "ADMINISTRATION_SUCCESS"}


@pytest.fixture
def api():
    main.reset_state()
    return TestClient(main.app)


def test_the_whole_story(api):
    # -- 10. Runnable: the service answers and serves its pages
    health = api.get("/health").json()
    assert health["ok"] and health["data_source"] == "sample" and health["hcm_write"] is False
    assert "Integrated delivery" in api.get("/").text

    # -- 1. Programmes stay separate: each has its own hierarchy, boundary codes and rules
    programmes = {p["id"]: p for p in api.get("/programmes").json()}
    assert len(programmes) == 3
    assert len({p["hierarchy_type"] for p in programmes.values()}) >= 2
    assert all(p["rules"] and p["boundaries"] for p in programmes.values())
    smc, itn = programmes["PRG-SMC"], programmes["PRG-ITN"]
    assert not set(smc["boundaries"]) & set(itn["boundaries"])              # no boundary code in common

    # -- 6. Different maps line up: the same cell is known to two programmes under different codes
    cells = api.get("/area").json()["cells"]
    shared = [c for c in cells if {"PRG-SMC", "PRG-ITN"} <= set(c["programmes"])]
    assert shared
    for c in shared:
        codes = {b["programme_id"]: b["code"] for b in c["boundaries"]}
        assert codes["PRG-SMC"] != codes["PRG-ITN"]
    assert all("latitude" not in c and "longitude" not in c for c in cells)          # counts only, no points
    overview = api.get("/area", params={"res": 7}).json()
    assert overview["resolution"] == 7 and len(overview["cells"]) < len(cells)
    assert sum(c["households"] for c in overview["cells"]) == sum(c["households"] for c in cells) == health["households"]

    # -- 2. Programmes post requests: only their own, and everyone can read all of them
    refused = api.post("/requests", json={"programme_id": "PRG-ITN", "start_date": START, "days": DAYS},
                       headers={"X-Programme-Id": "PRG-SMC"})
    assert refused.status_code == 403
    requests = {}
    for pid in programmes:
        made = api.post("/requests", json={"programme_id": pid, "start_date": START, "days": DAYS, "note": "round 1"},
                        headers={"X-Programme-Id": pid})
        assert made.status_code == 201
        requests[pid] = made.json()
    listed = api.get("/requests").json()
    assert {r["programme_id"] for r in listed} == set(programmes) and all(r["status"] == "OPEN" for r in listed)

    # -- 3. Requests become household tasks, grouped into visits
    tasks = api.get("/tasks").json()
    by_programme = defaultdict(list)
    for t in tasks:
        by_programme[t["programme_id"]].append(t)
    assert all(by_programme[pid] for pid in programmes)
    assert all(t["household_id"] and t["product"] and t["quantity"] > 0 for t in tasks)
    assert all(t["member_id"] for t in by_programme["PRG-SMC"] + by_programme["PRG-POLIO"])      # per person
    assert all(t["member_id"] is None for t in by_programme["PRG-ITN"])                          # per household
    assert len({t["household_id"] for t in by_programme["PRG-ITN"]}) == len(by_programme["PRG-ITN"])
    assert len({(t["programme_id"], t["household_id"], t["member_id"]) for t in tasks}) == len(tasks)   # no duplicates
    placed = [t for t in tasks if t["state"] == "ASSIGNED"]
    visits_of = defaultdict(set)
    for t in placed:
        assert t["visit_id"] and t["worker_id"] and t["date"] in WINDOW
        visits_of[t["visit_id"]].add(t["household_id"])
    assert all(len(homes) == 1 for homes in visits_of.values())                # one visit is one household

    # -- 4. Tasks match what people can do, and every refusal has one of the six reasons
    workers = {w["id"]: w for w in api.get("/workers").json()}
    cold = {pid for pid, p in programmes.items() if p["needs_cold_chain"]}
    assert cold == {"PRG-POLIO"}
    for t in placed:
        worker = workers[t["worker_id"]]
        assert t["intervention"] in worker["interventions"]
        assert worker["cold_chain"] or t["programme_id"] not in cold
    not_placed = [t for t in tasks if t["state"] == "UNASSIGNED"]
    assert not_placed and len(placed) + len(not_placed) == len(tasks)          # every task has an answer
    assert all(t["reason"] in REASONS and t["reason_meaning"] == REASONS[t["reason"]] for t in not_placed)
    for pid, made in requests.items():
        answer = api.get(f"/requests/{made['id']}/feasibility").json()
        mine = by_programme[pid]
        assert answer["tasks"] == len(mine) and answer["placed"] == sum(t["state"] == "ASSIGNED" for t in mine)
        assert answer["verdict"] == ("DELIVERABLE" if answer["not_placed"] == 0 else "PARTLY_DELIVERABLE")
        assert sum(r["tasks"] for r in answer["reasons"]) == answer["not_placed"]
        unassigned = Counter(t["reason"] for t in mine if t["state"] == "UNASSIGNED")
        assert unassigned == {r["reason"]: r["tasks"] for r in answer["reasons"]}
    for w in workers.values():
        assert all(n <= w["max_visits_per_day"] for n in w["visits_by_day"].values())

    # -- 5. Supplies are part of the plan: every visit says where to collect, within the stock held
    all_visits, collected = [], Counter()
    for wid in workers:
        listing = api.get(f"/workers/{wid}/tasks").json()["visits"]
        for v in listing:
            needed = Counter()
            for t in v["tasks"]:
                needed[t["product"]] += t["quantity"]
            picked = Counter()
            for p in v["pick_up"]:
                assert p["facility_name"]
                picked[p["product"]] += p["quantity"]
                collected[(p["facility_id"], p["product"])] += p["quantity"]
            assert picked == needed
            assert "latitude" not in v and v["cell"]
        all_visits += [(wid, v) for v in listing]
    assert len(all_visits) == len(visits_of)
    facilities = api.get("/facilities").json()
    for f in facilities:
        for s in f["stock"]:
            assert s["reserved"] == collected[(f["id"], s["product"])] <= s["available"]
    short = [t for t in by_programme["PRG-ITN"] if t["reason"] == "STOCK_SHORT"]
    nets = next(s for f in facilities for s in f["stock"] if s["product"] == "ITN")
    assert short and nets["available"] - nets["reserved"] < min(t["quantity"] for t in short)   # really out of nets

    # -- 7. One task list across programmes, in visiting order, and one combined view
    by_day = defaultdict(list)
    for wid, v in all_visits:
        by_day[(wid, v["date"])].append(v)
    for day in by_day.values():
        assert [v["order"] for v in day] == list(range(1, len(day) + 1))
    assert any(len({t["programme_id"] for v in day for t in v["tasks"]}) > 1 for day in by_day.values())
    together = [v for _, v in all_visits if len({t["programme_id"] for t in v["tasks"]}) > 1]
    assert together                                                            # one visit, more than one programme
    assert api.post("/events/view", json={"supervisor_id": "SUP-1", "view": "combined", "programmes": 3}).status_code == 200
    assert api.post("/events/view", json={"supervisor_id": "SUP-2", "view": "single", "programmes": 3}).status_code == 200
    one_programme = api.get("/area", params={"programme_id": "PRG-ITN"}).json()["cells"]
    assert one_programme and all(c["programmes"] == ["PRG-ITN"] for c in one_programme)

    # -- 8. Results stay with each programme: record a day's work and read it back per programme and combined
    before = api.get("/coverage").json()
    assert all(p["delivered"] == 0 for p in before["programmes"])
    worker_id, day = max(by_day, key=lambda k: len(by_day[k]))
    todo = [t for v in by_day[(worker_id, day)] for t in v["tasks"]]
    missed, done = todo[0], todo[1:]
    assert api.post(f"/tasks/{missed['id']}/outcome", json={"status": "BENEFICIARY_ABSENT", "date": day}).status_code == 200
    for t in done:
        status = "DELIVERED" if programmes[t["programme_id"]]["beneficiary_type"] == "HOUSEHOLD" else "ADMINISTRATION_SUCCESS"
        result = api.post(f"/tasks/{t['id']}/outcome", json={"status": status, "date": day}).json()
        assert result["state"] == "DONE" and result["hcm_status"] == status and result["programme_id"] == t["programme_id"]
        assert result["hcm_stored"] is None                                    # dry run: nothing was sent to HCM
    after = api.get("/coverage").json()
    delivered = Counter(t["programme_id"] for t in done)
    for p in after["programmes"]:
        assert p["delivered"] == delivered[p["programme_id"]]
        assert p["eligible"] == len(by_programme[p["programme_id"]])
        assert p["coverage"] == round(p["delivered"] / p["eligible"], 4)
    needs = after["combined"]["needs_met"]
    assert needs["delivered"] == len(done) == sum(p["delivered"] for p in after["programmes"])
    assert needs["eligible"] == len(tasks) and needs["note"]
    full = after["combined"]["households_fully_served"]
    state_now = {t["id"]: t for t in api.get("/tasks").json()}
    homes = defaultdict(list)
    for t in state_now.values():
        homes[t["household_id"]].append(t["hcm_status"] in DELIVERED)
    assert full["households"] == sum(all(v) for v in homes.values()) and full["eligible_households"] == len(homes)
    progress = Counter()
    for c in api.get("/area").json()["cells"]:
        progress.update(c["tasks"])
    assert progress["delivered"] == len(done) and progress["not_placed"] == len(not_placed)
    assert progress["planned"] + progress["delivered"] + progress["not_placed"] == len(tasks)

    # -- 9. Telemetry: the five measures in the brief
    told = api.get("/telemetry").json()
    assert told["request_to_assignment_seconds"]["count"] == 3 and told["request_to_assignment_seconds"]["average"] >= 0
    assert told["requests"]["deliverable"] + told["requests"]["not_fully_deliverable"] == 3
    assert told["requests"]["deliverable"] == sum(r["feasibility"]["verdict"] == "DELIVERABLE" for r in requests.values())
    assert told["requests"]["reasons"] == dict(Counter(t["reason"] for t in not_placed))
    assert told["visits"] == {"total": len(all_visits), "more_than_one_intervention": len(together),
                              "share": round(len(together) / len(all_visits), 4)}
    assert told["tasks"]["completed"] == len(todo) and told["tasks"]["on_planned_date"] == len(todo)
    assert told["combined_view"] == {"supervisors_with_more_than_one_programme": 2, "of_which_used_combined_view": 1}

    # -- Planning again keeps finished work where it is and changes nothing else
    again = api.post("/plan").json()
    assert again["unassigned"] == len(not_placed)
    later = {t["id"]: t for t in api.get("/tasks").json()}
    assert later == state_now
    assert api.get("/coverage").json() == after
